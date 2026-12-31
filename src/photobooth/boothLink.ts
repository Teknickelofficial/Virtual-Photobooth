/**
 * Live booth room: one host and up to three guests share a six-character code.
 *
 * Transport: PeerJS's free public broker handles signalling; camera video flows directly between
 * participants over WebRTC (full mesh). Data channels carry the roster, host-owned session
 * settings, the synchronised start time, and the finished strip.
 *
 * Protocol v3 (see protocol.ts)
 * - A guest opens a data connection to the host and sends `hello { peerId, cam }`.
 * - The host assigns the lowest free seat (1–3), replies `welcome { seat, roster, settings }`,
 *   and broadcasts `roster` whenever somebody joins, leaves or changes camera availability.
 * - Every pair of participants computes the same caller from the shared roster (`shouldCall`):
 *   a camera calls a camera-less peer; when both have cameras, the higher seat calls the lower.
 *   One call carries both directions, so every participant sees every other live camera.
 * - The host owns `people`, `styleId`, `filterId` and `dateStamp`. Guests see them update live and
 *   they lock when the host broadcasts `start`. The host composites and sends the strip to all.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Peer, { type DataConnection, type MediaConnection } from "peerjs";
import {
  DEFAULT_SETTINGS,
  MAX_GUESTS,
  PROTOCOL_VERSION,
  bestClockOffset,
  computeClockOffset,
  guestPeerId,
  hostPeerId,
  joinErrorFor,
  normalizeBoothCode,
  parseLinkMessage,
  randomBoothCode,
  rosterHasPeople,
  sanitizeSettings,
  shouldCall,
  type ClockSample,
  type LinkMessage,
  type LinkRole,
  type RosterEntry,
  type SessionSettings,
} from "./protocol";
export type { LinkRole, RosterEntry, SessionSettings } from "./protocol";

/** waiting (host listening) · joining (guest looking) · connected · ended · error (solo only) */
export type LinkStatus = "waiting" | "joining" | "connected" | "ended" | "error";

export const JOIN_TIMEOUT_MS = 15000;
const PING_EVERY_MS = 2000;

const UNREACHABLE =
  "Can't reach the pairing service right now, so only this device's camera is shown. The booth still works solo.";
const INCOMPATIBLE = "This browser can't do live video pairing, so only this device's camera is shown.";
const VERSION_MISMATCH =
  "Someone joined from a booth running a different version. Reload both devices, then join again.";
const FULL_MESSAGE = "This booth already has four people — the host and three guests.";

function peerErrorType(err: unknown) {
  return err && typeof err === "object" && "type" in err
    ? String((err as { type?: unknown }).type ?? "")
    : "";
}

const isNetworkError = (type: string) =>
  type === "network" ||
  type === "server-error" ||
  type === "socket-error" ||
  type === "socket-closed" ||
  type === "ssl-unavailable";

function hasCam(stream: MediaStream | null): boolean {
  return !!stream && stream.getVideoTracks().some((t) => t.readyState !== "ended");
}

function connOpen(conn: DataConnection | null | undefined): conn is DataConnection {
  if (!conn) return false;
  try {
    return conn.open;
  } catch {
    return false;
  }
}

export type Participant = {
  seat: number;
  peerId: string;
  cam: boolean;
  self: boolean;
  stream: MediaStream | null;
};

export type LinkHandlers = {
  /** the session should start now (local-clock epoch ms) with the host's authoritative settings */
  onStart: (localStartAt: number, session: string, settings: SessionSettings) => void;
  /** host only: a guest asked to start; the host decides and calls broadcastStart */
  onStartRequest?: (session: string) => void;
  /** guest only: the host sent the finished strip */
  onResult?: (session: string, image: string) => void;
};

export type BoothLink = {
  /** full code shown on the plaque, e.g. "BOOTH-K7M2QP" */
  code: string;
  /** just the six characters */
  shortCode: string;
  role: LinkRole;
  status: LinkStatus;
  connected: boolean;
  /** this device's seat: 0 = host, 1–3 = guest */
  seat: number;
  /** all connected seats, sorted by seat, including this device */
  roster: RosterEntry[];
  /** roster entries enriched with the live remote stream for that seat */
  participants: Participant[];
  settings: SessionSettings;
  locked: boolean;
  guestCount: number;
  /** short status or error line for the plaque ("" when everything is normal) */
  message: string;
  /** host clock minus local clock in ms (0 while hosting) */
  clockOffset: number;
  /** try to join the booth behind `raw`; returns an error text or null */
  join: (raw: string) => string | null;
  /** leave the current room and host a fresh booth */
  leave: () => void;
  /** guest: ask the host to start this session */
  requestStart: (session: string) => boolean;
  /** host: broadcast the authoritative start time and lock settings */
  broadcastStart: (at: number, session: string, settings: SessionSettings) => boolean;
  /** host: update session settings and sync them to every guest */
  updateSettings: (settings: SessionSettings) => void;
  /** host: send the finished strip JPEG to every guest */
  sendResult: (session: string, image: string) => boolean;
  /** whether the room currently has enough connected seats for `people` */
  hasPeople: (people: number) => boolean;
  /** best estimate of the host's clock right now (local clock while hosting) */
  hostNow: () => number;
};

type GuestRec = { seat: number; peerId: string; cam: boolean; conn: DataConnection };
type ActiveCall = { call: MediaConnection; dir: "out" | "in" };

export function useBoothLink(localStream: MediaStream | null, handlers: LinkHandlers): BoothLink {
  const [shortCode, setShortCode] = useState(() => randomBoothCode());
  const [role, setRole] = useState<LinkRole>("host");
  const [status, setStatus] = useState<LinkStatus>("waiting");
  const [message, setMessage] = useState("");
  const [seat, setSeat] = useState(0);
  const [roster, setRosterState] = useState<RosterEntry[]>([]);
  const [settings, setSettingsState] = useState<SessionSettings>(DEFAULT_SETTINGS);
  const [locked, setLockedState] = useState(false);
  const [clockOffset, setClockOffset] = useState(0);
  const [, setRev] = useState(0);
  const bump = useCallback(() => setRev((v) => (v + 1) % 1000000), []);

  /* ---- refs mirroring state so event handlers always read current values ---- */
  const localRef = useRef(localStream);
  const handlersRef = useRef(handlers);
  const roleRef = useRef<LinkRole>("host");
  const codeRef = useRef(shortCode);
  const ownPeerIdRef = useRef("");
  const seatRef = useRef(0);
  const rosterRef = useRef<RosterEntry[]>([]);
  const settingsRef = useRef<SessionSettings>(DEFAULT_SETTINGS);
  const lockedRef = useRef(false);
  const peerRef = useRef<Peer | null>(null);
  const hostConnRef = useRef<DataConnection | null>(null);
  const guestsRef = useRef<Map<number, GuestRec>>(new Map());
  const connSeatRef = useRef<Map<DataConnection, number>>(new Map());
  const callsRef = useRef<Map<string, ActiveCall>>(new Map());
  const streamsRef = useRef<Map<string, MediaStream>>(new Map());
  const genRef = useRef(0);
  const joinTimerRef = useRef(0);
  const retryTimerRef = useRef(0);
  const pingTimerRef = useRef(0);
  const pingIdRef = useRef(1);
  const clockSamplesRef = useRef<ClockSample[]>([]);
  const offsetRef = useRef(0);
  const hostAttemptRef = useRef(0);
  const statusRef = useRef<LinkStatus>("waiting");

  localRef.current = localStream;
  handlersRef.current = handlers;
  statusRef.current = status;

  const setStatusSafe = (next: LinkStatus) => {
    statusRef.current = next;
    setStatus(next);
  };

  /* ---- low-level helpers ---- */

  const clearTimer = (id: { current: number }) => {
    if (id.current) {
      window.clearTimeout(id.current);
      window.clearInterval(id.current);
      id.current = 0;
    }
  };

  const sendConn = (conn: DataConnection | null | undefined, msg: LinkMessage): boolean => {
    if (!connOpen(conn)) return false;
    try {
      conn.send(msg);
      return true;
    } catch {
      return false;
    }
  };

  const sendHost = (msg: LinkMessage): boolean => sendConn(hostConnRef.current, msg);

  const broadcast = (msg: LinkMessage): number => {
    let sent = 0;
    for (const g of guestsRef.current.values()) {
      if (sendConn(g.conn, msg)) sent += 1;
    }
    return sent;
  };

  const setRoster = (next: RosterEntry[]) => {
    rosterRef.current = next;
    setRosterState(next);
    bump();
  };

  const setSettings = (next: SessionSettings) => {
    settingsRef.current = next;
    setSettingsState(next);
  };

  const setLocked = (next: boolean) => {
    lockedRef.current = next;
    setLockedState(next);
  };

  const setStream = (peerId: string, stream: MediaStream | null) => {
    if (stream) streamsRef.current.set(peerId, stream);
    else streamsRef.current.delete(peerId);
    bump();
  };

  const removeGuestLocal = (guestSeat: number, closeConn = true) => {
    const g = guestsRef.current.get(guestSeat);
    if (!g) return;
    guestsRef.current.delete(guestSeat);
    connSeatRef.current.delete(g.conn);
    closeCallTo(g.peerId, true, false);
    if (closeConn) {
      try {
        g.conn.close();
      } catch {
        /* already gone */
      }
    }
  };

  function closeCallTo(peerId: string, removeStream = true, schedule = true) {
    const active = callsRef.current.get(peerId);
    if (active) {
      callsRef.current.delete(peerId);
      try {
        active.call.close();
      } catch {
        /* already closed */
      }
    }
    if (removeStream) setStream(peerId, null);
    if (schedule) scheduleRetry();
  }

  const scheduleRetry = (delay = 1300) => {
    if (retryTimerRef.current) return;
    const gen = genRef.current;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = 0;
      if (genRef.current === gen) functionsRef.current.reconcile();
    }, delay);
  };

  const meEntry = (): RosterEntry | null =>
    rosterRef.current.find((r) => r.peerId === ownPeerIdRef.current) ?? null;

  const onCallClosed = (peerId: string, call: MediaConnection) => {
    const active = callsRef.current.get(peerId);
    if (active?.call === call) {
      callsRef.current.delete(peerId);
      setStream(peerId, null);
      scheduleRetry();
    }
  };

  const attachOutCall = (peerId: string, call: MediaConnection) => {
    callsRef.current.set(peerId, { call, dir: "out" });
    call.on("stream", (stream) => {
      if (callsRef.current.get(peerId)?.call !== call) return;
      if (stream.getVideoTracks().length === 0) return;
      setStream(peerId, stream);
    });
    call.on("close", () => onCallClosed(peerId, call));
    call.on("error", () => onCallClosed(peerId, call));
  };

  const placeCall = (peerId: string) => {
    const peer = peerRef.current;
    const stream = localRef.current;
    if (!peer || peer.destroyed || !hasCam(stream)) return;
    const existing = callsRef.current.get(peerId);
    if (existing?.dir === "out") return;
    if (existing) {
      callsRef.current.delete(peerId);
      try {
        existing.call.close();
      } catch {
        /* ignore */
      }
    }
    try {
      const call = peer.call(peerId, stream as MediaStream);
      if (call) attachOutCall(peerId, call);
    } catch {
      /* WebRTC unavailable: this peer will show a demo feed for us */
    }
  };

  const answerCall = (call: MediaConnection) => {
    const peerId = call.peer;
    if (!peerId) {
      try {
        call.close();
      } catch {
        /* ignore */
      }
      return;
    }
    const me = meEntry();
    const other = rosterRef.current.find((r) => r.peerId === peerId);
    if (!me || !other) {
      try {
        call.close();
      } catch {
        /* ignore */
      }
      return;
    }
    // We should be the caller for this pair: ignore the duplicate inbound call.
    if (shouldCall(me, other)) {
      try {
        call.close();
      } catch {
        /* ignore */
      }
      return;
    }
    const existing = callsRef.current.get(peerId);
    if (existing) {
      if (existing.dir === "in" && existing.call === call) return;
      callsRef.current.delete(peerId);
      try {
        existing.call.close();
      } catch {
        /* ignore */
      }
    }
    callsRef.current.set(peerId, { call, dir: "in" });
    call.on("stream", (stream) => {
      if (callsRef.current.get(peerId)?.call !== call) return;
      if (stream.getVideoTracks().length === 0) return;
      setStream(peerId, stream);
    });
    call.on("close", () => onCallClosed(peerId, call));
    call.on("error", () => onCallClosed(peerId, call));
    const local = localRef.current;
    try {
      if (hasCam(local)) call.answer(local as MediaStream);
      else call.answer();
    } catch {
      /* call closed before answering */
    }
  };

  /** Make the set of media calls match the roster and the deterministic caller rule. */
  const reconcileCalls = () => {
    if (roleRef.current === "guest" && !connOpen(hostConnRef.current)) return;
    const me = meEntry();
    if (!me) return;
    for (const other of rosterRef.current) {
      if (other.peerId === me.peerId) continue;
      const wants = shouldCall(me, other);
      const active = callsRef.current.get(other.peerId);
      if (wants) {
        if (!active) placeCall(other.peerId);
        else if (active.dir === "in") {
          closeCallTo(other.peerId, false, false);
          placeCall(other.peerId);
        }
      } else if (active?.dir === "out") {
        // The other side (which now has a camera) takes over placing the call.
        closeCallTo(other.peerId, false, false);
      }
    }
    // Drop calls/streams for seats that are no longer in the room.
    const ids = new Set(rosterRef.current.map((r) => r.peerId));
    for (const peerId of [...callsRef.current.keys()]) {
      if (!ids.has(peerId)) closeCallTo(peerId, true, false);
    }
    for (const peerId of [...streamsRef.current.keys()]) {
      if (!ids.has(peerId)) setStream(peerId, null);
    }
  };

  /* ---- host roster ---- */

  const hostRoster = (): RosterEntry[] => {
    const list: RosterEntry[] = [
      { seat: 0, peerId: hostPeerId(codeRef.current), cam: hasCam(localRef.current) },
    ];
    for (const g of [...guestsRef.current.values()].sort((a, b) => a.seat - b.seat)) {
      list.push({ seat: g.seat, peerId: g.peerId, cam: g.cam });
    }
    return list;
  };

  const syncRoster = () => {
    if (roleRef.current !== "host") return;
    const list = hostRoster();
    setRoster(list);
    broadcast({ t: "roster", roster: list });
    if (list.length <= 1) setStatusSafe("waiting");
    else setStatusSafe("connected");
  };

  const dropGuest = (guestSeat: number) => {
    if (!guestsRef.current.has(guestSeat)) return;
    removeGuestLocal(guestSeat, false);
    if (roleRef.current === "host" && !peerRef.current?.destroyed) {
      syncRoster();
      reconcileCalls();
    }
  };

  /* ---- host data channel handling ---- */

  const handleHostData = (conn: DataConnection, raw: unknown) => {
    const msg = parseLinkMessage(raw);
    if (!msg) return;
    if (msg.t === "hello") {
      if (msg.v !== PROTOCOL_VERSION) {
        setMessage(VERSION_MISMATCH);
        try {
          conn.close();
        } catch {
          /* ignore */
        }
        return;
      }
      // Same guest reconnecting: drop the old seat first.
      for (const g of [...guestsRef.current.values()]) {
        if (g.peerId === msg.peerId) removeGuestLocal(g.seat, true);
      }
      const used = new Set<number>([0, ...[...guestsRef.current.values()].map((g) => g.seat)]);
      let free = 1;
      while (free <= MAX_GUESTS && used.has(free)) free += 1;
      if (free > MAX_GUESTS) {
        sendConn(conn, { t: "full" });
        window.setTimeout(() => {
          try {
            conn.close();
          } catch {
            /* ignore */
          }
        }, 250);
        return;
      }
      guestsRef.current.set(free, { seat: free, peerId: msg.peerId, cam: msg.cam, conn });
      connSeatRef.current.set(conn, free);
      const list = hostRoster();
      setRoster(list);
      sendConn(conn, {
        t: "welcome",
        v: PROTOCOL_VERSION,
        seat: free,
        roster: list,
        settings: settingsRef.current,
        locked: lockedRef.current,
      });
      broadcast({ t: "roster", roster: list });
      setStatusSafe("connected");
      setMessage("");
      reconcileCalls();
      return;
    }
    const guestSeat = connSeatRef.current.get(conn);
    if (guestSeat === undefined) return;
    const guest = guestsRef.current.get(guestSeat);
    if (!guest) return;
    switch (msg.t) {
      case "cam": {
        if (guest.cam === msg.cam) return;
        guest.cam = msg.cam;
        const list = hostRoster();
        setRoster(list);
        broadcast({ t: "roster", roster: list });
        reconcileCalls();
        return;
      }
      case "ping":
        sendConn(conn, { t: "pong", id: msg.id, t0: msg.t0, t1: Date.now() });
        return;
      case "request-start":
        handlersRef.current.onStartRequest?.(msg.session);
        return;
      default:
        return;
    }
  };

  const attachHostConn = (conn: DataConnection) => {
    const gen = genRef.current;
    conn.on("open", () => {
      if (genRef.current !== gen) {
        try {
          conn.close();
        } catch {
          /* ignore */
        }
      }
    });
    conn.on("data", (data) => {
      if (genRef.current !== gen) return;
      handleHostData(conn, data);
    });
    const gone = () => {
      if (genRef.current !== gen) return;
      const guestSeat = connSeatRef.current.get(conn);
      if (guestSeat !== undefined) dropGuest(guestSeat);
    };
    conn.on("close", gone);
    conn.on("error", gone);
  };

  /* ---- guest data handling ---- */

  const startPings = () => {
    clearTimer(pingTimerRef);
    const gen = genRef.current;
    const ping = () => {
      if (genRef.current !== gen || roleRef.current !== "guest" || !connOpen(hostConnRef.current)) return;
      sendHost({ t: "ping", id: pingIdRef.current++, t0: Date.now() });
    };
    ping();
    pingTimerRef.current = window.setInterval(ping, PING_EVERY_MS);
  };

  const onHostGone = () => {
    teardown();
    setStatusSafe("ended");
    setMessage("The host closed the booth. Start a fresh booth below, or keep going solo.");
  };

  const handleGuestData = (raw: unknown) => {
    const msg = parseLinkMessage(raw);
    if (!msg) return;
    switch (msg.t) {
      case "welcome": {
        if (msg.v !== PROTOCOL_VERSION) {
          setMessage(VERSION_MISMATCH);
          try {
            hostConnRef.current?.close();
          } catch {
            /* ignore */
          }
          return;
        }
        clearTimer(joinTimerRef);
        seatRef.current = msg.seat;
        setSeat(msg.seat);
        setRoster(msg.roster);
        setSettings(msg.settings);
        setLocked(msg.locked);
        setStatusSafe("connected");
        setMessage("");
        startPings();
        reconcileCalls();
        return;
      }
      case "full": {
        clearTimer(joinTimerRef);
        teardown();
        setStatusSafe("ended");
        setMessage(FULL_MESSAGE);
        return;
      }
      case "roster": {
        setRoster(msg.roster);
        reconcileCalls();
        return;
      }
      case "settings": {
        setSettings(msg.settings);
        setLocked(msg.locked);
        return;
      }
      case "pong": {
        const t2 = Date.now();
        const samples = clockSamplesRef.current;
        samples.push({ offset: computeClockOffset(msg.t0, msg.t1, t2), rtt: Math.max(0, t2 - msg.t0) });
        if (samples.length > 9) samples.shift();
        const next = bestClockOffset(samples);
        const rounded = Math.round(next * 10) / 10;
        offsetRef.current = next;
        if (Math.abs(rounded - (clockOffsetRef.current || 0)) >= 0.5) {
          clockOffsetRef.current = rounded;
          setClockOffset(rounded);
        }
        return;
      }
      case "start": {
        setSettings(msg.settings);
        setLocked(true);
        const localAt = msg.at - offsetRef.current;
        handlersRef.current.onStart(localAt, msg.session, msg.settings);
        return;
      }
      case "result": {
        sendHost({ t: "result-ack", session: msg.session });
        handlersRef.current.onResult?.(msg.session, msg.image);
        return;
      }
      default:
        return;
    }
  };
  const clockOffsetRef = useRef(0);

  const attachHostConnection = (conn: DataConnection) => {
    const gen = genRef.current;
    hostConnRef.current = conn;
    conn.on("open", () => {
      if (genRef.current !== gen || hostConnRef.current !== conn) {
        try {
          conn.close();
        } catch {
          /* ignore */
        }
        return;
      }
      const ownId = ownPeerIdRef.current;
      if (!sendConn(conn, { t: "hello", v: PROTOCOL_VERSION, peerId: ownId, cam: hasCam(localRef.current) })) {
        return;
      }
    });
    conn.on("data", (data) => {
      if (genRef.current !== gen || hostConnRef.current !== conn) return;
      handleGuestData(data);
    });
    const gone = () => {
      if (genRef.current !== gen || hostConnRef.current !== conn) return;
      if (statusRef.current === "joining") return; // join timer / peer error handles it
      onHostGone();
    };
    conn.on("close", gone);
    conn.on("error", gone);
  };

  /* ---- teardown & hosting/joining ---- */

  const teardown = () => {
    genRef.current += 1;
    clearTimer(joinTimerRef);
    clearTimer(retryTimerRef);
    clearTimer(pingTimerRef);
    for (const active of callsRef.current.values()) {
      try {
        active.call.close();
      } catch {
        /* ignore */
      }
    }
    callsRef.current.clear();
    streamsRef.current.clear();
    for (const g of guestsRef.current.values()) {
      try {
        g.conn.close();
      } catch {
        /* ignore */
      }
    }
    guestsRef.current.clear();
    connSeatRef.current.clear();
    const hc = hostConnRef.current;
    hostConnRef.current = null;
    try {
      hc?.close();
    } catch {
      /* ignore */
    }
    const peer = peerRef.current;
    peerRef.current = null;
    try {
      peer?.destroy();
    } catch {
      /* ignore */
    }
    rosterRef.current = [];
    setRosterState([]);
    seatRef.current = 0;
    setSeat(0);
    clockSamplesRef.current = [];
    offsetRef.current = 0;
    clockOffsetRef.current = 0;
    setLocked(false);
    setClockOffset(0);
    bump();
  };

  const hostWith = (roomCode: string) => {
    teardown();
    const gen = genRef.current;
    roleRef.current = "host";
    codeRef.current = roomCode;
    ownPeerIdRef.current = hostPeerId(roomCode);
    setRole("host");
    setShortCode(roomCode);
    setStatusSafe("waiting");
    setMessage("");
    setRoster([{ seat: 0, peerId: ownPeerIdRef.current, cam: hasCam(localRef.current) }]);
    setSettings(DEFAULT_SETTINGS);
    setLocked(false);
    let peer: Peer;
    try {
      peer = new Peer(ownPeerIdRef.current, { debug: 0 });
    } catch {
      setStatusSafe("error");
      setMessage(INCOMPATIBLE);
      return;
    }
    peerRef.current = peer;
    peer.on("open", () => {
      if (genRef.current === gen) hostAttemptRef.current = 0;
    });
    peer.on("connection", (conn) => {
      if (genRef.current !== gen) {
        try {
          conn.close();
        } catch {
          /* ignore */
        }
        return;
      }
      attachHostConn(conn);
    });
    peer.on("call", (call) => {
      if (genRef.current === gen) answerCall(call);
    });
    peer.on("error", (err) => {
      if (genRef.current !== gen) return;
      const type = peerErrorType(err);
      if (type === "unavailable-id") {
        if (hostAttemptRef.current < 1) {
          hostAttemptRef.current += 1;
          window.setTimeout(() => {
            if (genRef.current === gen) functionsRef.current.hostWith(roomCode);
          }, 650);
        } else {
          hostAttemptRef.current = 0;
          functionsRef.current.hostWith(randomBoothCode());
        }
        return;
      }
      if (guestsRef.current.size > 0) return; // already in a room: a broker hiccup doesn't end it
      if (isNetworkError(type)) {
        setStatusSafe("error");
        setMessage(UNREACHABLE);
      } else if (type === "browser-incompatible") {
        setStatusSafe("error");
        setMessage(INCOMPATIBLE);
      }
    });
    peer.on("disconnected", () => {
      if (genRef.current !== gen || guestsRef.current.size > 0) return;
      if (peer.destroyed) return;
      window.setTimeout(() => {
        try {
          if (genRef.current === gen && !peer.destroyed && peer.disconnected) peer.reconnect();
        } catch {
          /* the peer is gone; the next reload will re-host */
        }
      }, 900);
    });
  };

  const joinWith = (roomCode: string) => {
    teardown();
    const gen = genRef.current;
    roleRef.current = "guest";
    codeRef.current = roomCode;
    setRole("guest");
    setShortCode(roomCode);
    setStatusSafe("joining");
    setMessage("");
    const ownId = guestPeerId();
    ownPeerIdRef.current = ownId;
    let peer: Peer;
    try {
      peer = new Peer(ownId, { debug: 0 });
    } catch {
      setStatusSafe("error");
      setMessage(INCOMPATIBLE);
      return;
    }
    peerRef.current = peer;

    clearTimer(joinTimerRef);
    joinTimerRef.current = window.setTimeout(() => {
      if (genRef.current !== gen || statusRef.current === "connected") return;
      teardown();
      setStatusSafe("ended");
      setMessage(`Couldn't find BOOTH-${roomCode}. Check the code and that the host's booth is still open.`);
    }, JOIN_TIMEOUT_MS);

    peer.on("open", () => {
      if (genRef.current !== gen || peer.destroyed) return;
      let conn: DataConnection | null = null;
      try {
        conn = peer.connect(hostPeerId(roomCode), { reliable: true });
      } catch {
        conn = null;
      }
      if (conn) attachHostConnection(conn);
    });
    peer.on("call", (call) => {
      if (genRef.current === gen) answerCall(call);
    });
    peer.on("error", (err) => {
      if (genRef.current !== gen) return;
      const type = peerErrorType(err);
      if (type === "peer-unavailable") {
        if (statusRef.current === "connected") return;
        clearTimer(joinTimerRef);
        teardown();
        setStatusSafe("ended");
        setMessage(`No open booth found for BOOTH-${roomCode}. Check the code and try again.`);
      } else if (type === "unavailable-id") {
        if (genRef.current === gen) functionsRef.current.joinWith(roomCode);
      } else if (isNetworkError(type)) {
        if (statusRef.current === "connected") return;
        clearTimer(joinTimerRef);
        setStatusSafe("error");
        setMessage(UNREACHABLE);
      } else if (type === "browser-incompatible") {
        clearTimer(joinTimerRef);
        setStatusSafe("error");
        setMessage(INCOMPATIBLE);
      }
    });
    peer.on("disconnected", () => {
      if (genRef.current !== gen || statusRef.current === "connected") return;
      if (peer.destroyed) return;
      window.setTimeout(() => {
        try {
          if (genRef.current === gen && !peer.destroyed && peer.disconnected) peer.reconnect();
        } catch {
          /* the peer is gone */
        }
      }, 900);
    });
  };

  /* ---- public actions (stable callbacks that call the latest render's functions) ---- */

  const functionsRef = useRef({ hostWith, joinWith, teardown, reconcile: reconcileCalls });
  functionsRef.current = { hostWith, joinWith, teardown, reconcile: reconcileCalls };

  const join = useCallback((raw: string): string | null => {
    const code = normalizeBoothCode(raw);
    if (!code) return joinErrorFor(raw);
    if (roleRef.current === "host" && code === codeRef.current) {
      return "That's this booth's own code — enter the code shown on the host's plaque.";
    }
    functionsRef.current.joinWith(code);
    return null;
  }, []);

  const leave = useCallback(() => {
    functionsRef.current.teardown();
    functionsRef.current.hostWith(randomBoothCode());
  }, []);

  const requestStart = useCallback((session: string): boolean => sendHost({ t: "request-start", session }), []);

  const broadcastStart = useCallback((at: number, session: string, next: SessionSettings): boolean => {
    if (roleRef.current !== "host") return false;
    const clean = sanitizeSettings(next) ?? settingsRef.current;
    setSettings(clean);
    setLocked(true);
    const sent = broadcast({ t: "start", at, session, settings: clean });
    return sent > 0;
  }, []);

  const updateSettings = useCallback((next: SessionSettings) => {
    if (roleRef.current !== "host" || lockedRef.current) return;
    const clean = sanitizeSettings(next);
    if (!clean) return;
    setSettings(clean);
    broadcast({ t: "settings", settings: clean, locked: false });
  }, []);

  const sendResult = useCallback((session: string, image: string): boolean => {
    return broadcast({ t: "result", session, image }) > 0;
  }, []);

  const hostNow = useCallback(
    () => Date.now() + (roleRef.current === "guest" ? offsetRef.current : 0),
    [],
  );

  const hasPeople = useCallback(
    (people: number) => rosterHasPeople(rosterRef.current, people),
    [],
  );

  /* host on mount; release the broker id on unmount */
  const initialCodeRef = useRef(shortCode);
  useEffect(() => {
    functionsRef.current.hostWith(initialCodeRef.current);
    return () => functionsRef.current.teardown();
  }, []);

  /* late camera / camera permission changes: announce and renegotiate calls */
  const prevCamRef = useRef(hasCam(localStream));
  useEffect(() => {
    const cam = hasCam(localStream);
    if (cam === prevCamRef.current) return;
    prevCamRef.current = cam;
    if (roleRef.current === "guest") {
      if (connOpen(hostConnRef.current)) sendHost({ t: "cam", cam });
    } else {
      syncRoster();
    }
    reconcileCalls();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localStream]);

  const connected = status === "connected";
  const participants: Participant[] = roster.map((r) => ({
    ...r,
    self: r.peerId === ownPeerIdRef.current,
    stream: r.peerId === ownPeerIdRef.current ? null : streamsRef.current.get(r.peerId) ?? null,
  }));

  return {
    code: `BOOTH-${shortCode}`,
    shortCode,
    role,
    status,
    connected,
    seat,
    roster,
    participants,
    settings,
    locked,
    guestCount: Math.max(0, roster.length - 1),
    message,
    clockOffset,
    join,
    leave,
    requestStart,
    broadcastStart,
    updateSettings,
    sendResult,
    hasPeople,
    hostNow,
  };
}
