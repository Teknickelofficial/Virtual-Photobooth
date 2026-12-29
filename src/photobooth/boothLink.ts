/**
 * Live booth pairing: two devices join the same booth with one six-character code and see each
 * other's camera.
 *
 * Zero-setup, best-effort transport
 * - Signalling uses the free public PeerJS broker (0.peerjs.com); camera video flows directly
 *   between the browsers over WebRTC with the broker's built-in public STUN/TURN servers. Nothing
 *   is recorded or stored on a server, and no account or API key exists. Strict office / carrier
 *   networks can still block peer-to-peer traffic; when that happens the booth explains it and
 *   stays fully usable solo.
 *
 * Protocol (v2, see protocol.ts)
 * - Guests send `hello { cam }`; the host answers `welcome { cam }`, and both announce `cam`
 *   whenever their camera availability changes, so a camera allowed late still starts a call.
 * - Only one side places the call: the host when it has a camera, otherwise the guest
 *   (shouldPlaceCall). The other side answers, with its camera or receive-only.
 * - Each side sends `ready { cam, video }` once its media state is settled. The red button stays
 *   locked while the partner is `pending` and unlocks once their state is resolved (`video` with
 *   a live stream, or `demo` when they have no camera / their video could not connect).
 * - The guest measures the clock offset with ping/pong rounds (lowest-RTT median). The host owns
 *   the timeline: it broadcasts `start { at, session }` in host-clock epoch ms and every device
 *   runs the same countdown from it.
 * - The host captures and composites the four photos, renders the strip and sends it as one
 *   `result { session, image }` JPEG. The guest also captures locally as a backup and falls back
 *   to its own strip if the result doesn't arrive in time.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Peer, { type DataConnection, type MediaConnection } from "peerjs";
import {
  PROTOCOL_VERSION,
  bestClockOffset,
  computeClockOffset,
  guestPeerId,
  hostPeerId,
  joinErrorFor,
  normalizeBoothCode,
  parseLinkMessage,
  partnerIsResolved,
  randomBoothCode,
  shouldPlaceCall,
  type ClockSample,
  type LinkMessage,
  type LinkRole,
} from "./protocol";
export type { LinkRole } from "./protocol";

/** waiting (host listening) · joining (guest looking) · connected · ended · error (solo only) */
export type LinkStatus = "waiting" | "joining" | "connected" | "ended" | "error";
/** none (not paired) · pending (handshaking / waiting for video) · video · demo (resolved, no video) */
export type PartnerState = "none" | "pending" | "video" | "demo";

export const JOIN_TIMEOUT_MS = 15000;
export const VIDEO_WAIT_MS = 8000;
const PING_EVERY_MS = 2000;

const UNREACHABLE =
  "Can't reach the pairing service right now, so only this device's cameras are shown. The booth still works solo.";
const INCOMPATIBLE = "This browser can't do live video pairing, so only this device's cameras are shown.";
const VERSION_MISMATCH =
  "Your partner's booth is running a different version. Reload both devices, then join again.";
const VIDEO_FALLBACK =
  "Your partner's live video couldn't connect, so a demo feed is standing in for them. You can still take photos together.";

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

export type LinkHandlers = {
  /** the session should start now (local-clock epoch ms) */
  onStart: (localStartAt: number, session: string) => void;
  /** host only: the guest asked to start; the host decides and calls broadcastStart */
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
  /** the partner's camera arriving over WebRTC */
  remoteStream: MediaStream | null;
  /** short status or error line for the plaque ("" when everything is normal) */
  message: string;
  partnerState: PartnerState;
  /** true once the red button may start a paired session */
  partnerResolved: boolean;
  /** the partner's declared camera availability (null while unknown) */
  partnerCam: boolean | null;
  /** host clock minus local clock in ms (0 while hosting) */
  clockOffset: number;
  /** try to join the booth behind `raw`; returns an error text or null */
  join: (raw: string) => string | null;
  /** drop the partner and go back to hosting with a fresh code */
  leave: () => void;
  /** guest: ask the host to start this session */
  requestStart: (session: string) => boolean;
  /** host: broadcast the authoritative start time (host-clock epoch ms) */
  broadcastStart: (at: number, session: string) => boolean;
  /** host: send the finished strip JPEG to the guest */
  sendResult: (session: string, image: string) => boolean;
  /** best estimate of the host's clock right now (local clock while hosting) */
  hostNow: () => number;
};

type ActiveCall = { call: MediaConnection; dir: "out" | "in" };

export function useBoothLink(localStream: MediaStream | null, handlers: LinkHandlers): BoothLink {
  const [shortCode, setShortCode] = useState(() => randomBoothCode());
  const [role, setRole] = useState<LinkRole>("host");
  const [status, setStatus] = useState<LinkStatus>("waiting");
  const [remoteStream, setRemoteStreamState] = useState<MediaStream | null>(null);
  const [message, setMessage] = useState("");
  const [partnerState, setPartnerState] = useState<PartnerState>("none");
  const [partnerCam, setPartnerCam] = useState<boolean | null>(null);
  const [clockOffset, setClockOffset] = useState(0);

  /* ---- refs mirroring state so event handlers always read current values ---- */
  const localRef = useRef(localStream);
  const handlersRef = useRef(handlers);
  const roleRef = useRef<LinkRole>("host");
  const codeRef = useRef(shortCode);
  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const callRef = useRef<ActiveCall | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteCamRef = useRef<boolean | null>(null);
  const partnerStateRef = useRef<PartnerState>("none");
  const genRef = useRef(0);
  const joinTimerRef = useRef(0);
  const videoTimerRef = useRef(0);
  const retryTimerRef = useRef(0);
  const pingTimerRef = useRef(0);
  const pingIdRef = useRef(1);
  const clockSamplesRef = useRef<ClockSample[]>([]);
  const offsetRef = useRef(0);
  const hostAttemptRef = useRef(0);

  localRef.current = localStream;
  handlersRef.current = handlers;

  /* ---- low-level helpers (plain functions: they only touch refs and state setters) ---- */

  const clearTimer = (id: { current: number }) => {
    if (id.current) {
      window.clearTimeout(id.current);
      window.clearInterval(id.current);
      id.current = 0;
    }
  };

  const setPartner = (next: PartnerState) => {
    if (partnerStateRef.current === next) return;
    partnerStateRef.current = next;
    setPartnerState(next);
  };

  const setRemote = (stream: MediaStream | null) => {
    remoteStreamRef.current = stream;
    setRemoteStreamState(stream);
  };

  const send = (msg: LinkMessage): boolean => {
    const conn = connRef.current;
    if (!conn?.open) return false;
    try {
      conn.send(msg);
      return true;
    } catch {
      return false;
    }
  };

  const closeCall = (quiet = false) => {
    const active = callRef.current;
    callRef.current = null;
    if (!active) return;
    try {
      active.call.close();
    } catch {
      /* already closed */
    }
    if (!quiet) {
      if (remoteStreamRef.current) setRemote(null);
    }
  };

  const clearVideoTimer = () => clearTimer(videoTimerRef);
  const clearRetryTimer = () => clearTimer(retryTimerRef);
  const stopPings = () => clearTimer(pingTimerRef);

  /** Recompute the partner's resolved state from the declared camera + live stream. */
  const recomputePartner = () => {
    if (!connRef.current?.open) {
      clearVideoTimer();
      setPartner("none");
      return;
    }
    if (remoteCamRef.current === false) {
      clearVideoTimer();
      setPartner("demo");
      setMessage((m) => (m === VIDEO_FALLBACK || m === VERSION_MISMATCH ? "" : m));
      return;
    }
    if (remoteStreamRef.current) {
      clearVideoTimer();
      clearRetryTimer();
      setPartner("video");
      setMessage((m) => (m === VIDEO_FALLBACK ? "" : m));
      return;
    }
    setPartner("pending");
    if (!videoTimerRef.current) {
      const gen = genRef.current;
      videoTimerRef.current = window.setTimeout(() => {
        videoTimerRef.current = 0;
        if (genRef.current !== gen || !connRef.current?.open || remoteStreamRef.current) return;
        if (remoteCamRef.current === false) return;
        // resolve as "demo" so the booth stays usable even when media can't flow
        setPartner("demo");
        setMessage(VIDEO_FALLBACK);
      }, VIDEO_WAIT_MS);
    }
  };

  const attachCall = (call: MediaConnection, dir: "out" | "in") => {
    const gen = genRef.current;
    const prev = callRef.current;
    if (prev && prev.call !== call) {
      callRef.current = null;
      try {
        prev.call.close();
      } catch {
        /* ignore */
      }
    }
    callRef.current = { call, dir };
    call.on("stream", (stream) => {
      if (genRef.current !== gen || callRef.current?.call !== call) return;
      if (stream.getVideoTracks().length === 0) return;
      setRemote(stream);
      recomputePartner();
    });
    const drop = () => {
      if (callRef.current?.call !== call) return;
      callRef.current = null;
      if (genRef.current !== gen) return;
      if (remoteStreamRef.current) setRemote(null);
      recomputePartner();
      scheduleRetry(1400);
    };
    call.on("close", drop);
    call.on("error", drop);
  };

  const answerCall = (call: MediaConnection) => {
    attachCall(call, "in");
    const stream = localRef.current;
    try {
      if (hasCam(stream)) call.answer(stream ?? undefined);
      else call.answer();
    } catch {
      /* the call was closed before we could answer */
    }
  };

  const callPartner = () => {
    const peer = peerRef.current;
    const conn = connRef.current;
    const stream = localRef.current;
    if (!peer || peer.destroyed || !conn?.open || !hasCam(stream)) return;
    try {
      const call = peer.call(conn.peer, stream as MediaStream);
      if (call) attachCall(call, "out");
    } catch {
      /* WebRTC unavailable: the partner simply shows a demo feed for us */
    }
  };

  /** Retry placing the call if we are the designated caller and nothing is in flight. */
  const scheduleRetry = (delay = 1400) => {
    if (retryTimerRef.current) return;
    const gen = genRef.current;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = 0;
      if (genRef.current !== gen || !connRef.current?.open || callRef.current) return;
      if (shouldPlaceCall(roleRef.current, hasCam(localRef.current), remoteCamRef.current)) callPartner();
    }, delay);
  };

  /** Make sure exactly one media call exists for the current camera state. */
  const reconcileCalls = () => {
    if (!connRef.current?.open) return;
    const active = callRef.current;
    const weCall = shouldPlaceCall(roleRef.current, hasCam(localRef.current), remoteCamRef.current);
    if (roleRef.current === "guest" && remoteCamRef.current === true && active?.dir === "out") {
      // the host gained a camera and takes over placing the call
      closeCall();
      recomputePartner();
      scheduleRetry(2600);
      return;
    }
    if (!active && weCall) callPartner();
  };

  const handleData = (raw: unknown) => {
    const msg = parseLinkMessage(raw);
    if (!msg) return;
    const which = roleRef.current;
    switch (msg.t) {
      case "hello": {
        if (which !== "host") return;
        if (msg.v !== PROTOCOL_VERSION) {
          setMessage(VERSION_MISMATCH);
          try {
            connRef.current?.close();
          } catch {
            /* ignore */
          }
          return;
        }
        send({ t: "welcome", v: PROTOCOL_VERSION, cam: hasCam(localRef.current) });
        remoteCamRef.current = msg.cam;
        setPartnerCam(msg.cam);
        send({ t: "ready", cam: hasCam(localRef.current), video: hasCam(localRef.current) });
        recomputePartner();
        reconcileCalls();
        return;
      }
      case "welcome": {
        if (which !== "guest") return;
        if (msg.v !== PROTOCOL_VERSION) {
          setMessage(VERSION_MISMATCH);
          try {
            connRef.current?.close();
          } catch {
            /* ignore */
          }
          return;
        }
        remoteCamRef.current = msg.cam;
        setPartnerCam(msg.cam);
        send({ t: "ready", cam: hasCam(localRef.current), video: hasCam(localRef.current) });
        recomputePartner();
        reconcileCalls();
        return;
      }
      case "cam": {
        remoteCamRef.current = msg.cam;
        setPartnerCam(msg.cam);
        recomputePartner();
        reconcileCalls();
        return;
      }
      case "ready": {
        if (!msg.cam) {
          remoteCamRef.current = false;
          setPartnerCam(false);
        } else if (remoteCamRef.current === null) {
          remoteCamRef.current = true;
          setPartnerCam(true);
        }
        recomputePartner();
        return;
      }
      case "ping": {
        if (which === "host") send({ t: "pong", id: msg.id, t0: msg.t0, t1: Date.now() });
        return;
      }
      case "pong": {
        if (which !== "guest") return;
        const t2 = Date.now();
        const samples = clockSamplesRef.current;
        samples.push({ offset: computeClockOffset(msg.t0, msg.t1, t2), rtt: Math.max(0, t2 - msg.t0) });
        if (samples.length > 9) samples.shift();
        const next = bestClockOffset(samples);
        const rounded = Math.round(next * 10) / 10;
        if (Math.abs(rounded - offsetRef.current) >= 0.5) {
          offsetRef.current = next;
          setClockOffset(rounded);
        } else {
          offsetRef.current = next;
        }
        return;
      }
      case "request-start": {
        if (which === "host") handlersRef.current.onStartRequest?.(msg.session);
        return;
      }
      case "start": {
        if (which !== "guest") return;
        // `at` is host-clock epoch ms → convert to this device's clock
        const localAt = msg.at - offsetRef.current;
        handlersRef.current.onStart(localAt, msg.session);
        return;
      }
      case "result": {
        if (which !== "guest") return;
        send({ t: "result-ack", session: msg.session });
        handlersRef.current.onResult?.(msg.session, msg.image);
        return;
      }
      default:
        return;
    }
  };

  const startPings = () => {
    stopPings();
    const gen = genRef.current;
    const ping = () => {
      if (genRef.current !== gen || !connRef.current?.open || roleRef.current !== "guest") return;
      send({ t: "ping", id: pingIdRef.current++, t0: Date.now() });
    };
    ping();
    pingTimerRef.current = window.setInterval(ping, PING_EVERY_MS);
  };

  const dropEverything = () => {
    clearTimer(joinTimerRef);
    clearVideoTimer();
    clearRetryTimer();
    stopPings();
    const active = callRef.current;
    callRef.current = null;
    const conn = connRef.current;
    connRef.current = null;
    const peer = peerRef.current;
    peerRef.current = null;
    try {
      active?.call.close();
    } catch {
      /* already closed */
    }
    try {
      conn?.close();
    } catch {
      /* already closed */
    }
    try {
      peer?.destroy();
    } catch {
      /* already destroyed */
    }
  };

  const teardown = () => {
    genRef.current += 1;
    dropEverything();
    if (remoteStreamRef.current) setRemote(null);
    remoteCamRef.current = null;
    setPartnerCam(null);
    clockSamplesRef.current = [];
    offsetRef.current = 0;
    setPartner("none");
  };

  const onPartnerLeft = (which: LinkRole) => {
    const gen = genRef.current;
    clearVideoTimer();
    clearRetryTimer();
    stopPings();
    closeCall(true);
    connRef.current = null;
    remoteCamRef.current = null;
    setPartnerCam(null);
    setPartner("none");
    if (remoteStreamRef.current) setRemote(null);
    if (which === "host") {
      // the guest left: keep the same code open so they (or someone else) can rejoin
      setStatus("waiting");
      setMessage("");
    } else {
      teardown();
      setStatus("ended");
      setMessage("Your partner left the booth. Start a fresh booth below, or keep going solo.");
    }
    void gen;
  };

  const attachConn = (conn: DataConnection, which: LinkRole) => {
    const gen = genRef.current;
    const prev = connRef.current;
    if (prev && prev !== conn) {
      connRef.current = null;
      closeCall(true);
      setRemote(null);
      remoteCamRef.current = null;
      setPartnerCam(null);
      try {
        prev.close();
      } catch {
        /* already closed */
      }
    }
    connRef.current = conn;
    conn.on("open", () => {
      if (genRef.current !== gen || connRef.current !== conn) {
        try {
          conn.close();
        } catch {
          /* ignore */
        }
        return;
      }
      clearTimer(joinTimerRef);
      hostAttemptRef.current = 0;
      clockSamplesRef.current = [];
      offsetRef.current = 0;
      remoteCamRef.current = null;
      setPartnerCam(null);
      setPartner("pending");
      setStatus("connected");
      setMessage("");
      if (which === "guest") {
        send({ t: "hello", v: PROTOCOL_VERSION, cam: hasCam(localRef.current) });
        startPings();
      }
    });
    conn.on("data", (data) => {
      if (genRef.current !== gen || connRef.current !== conn) return;
      handleData(data);
    });
    const gone = () => {
      if (genRef.current !== gen || connRef.current !== conn) return;
      onPartnerLeft(which);
    };
    conn.on("close", gone);
    conn.on("error", gone);
  };

  /* ---- hosting and joining ---- */

  const hostWith = (roomCode: string) => {
    teardown();
    const gen = genRef.current;
    roleRef.current = "host";
    codeRef.current = roomCode;
    setRole("host");
    setShortCode(roomCode);
    setStatus("waiting");
    setMessage("");
    let peer: Peer;
    try {
      peer = new Peer(hostPeerId(roomCode), { debug: 0 });
    } catch {
      setStatus("error");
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
      attachConn(conn, "host");
    });
    peer.on("call", (call) => {
      if (genRef.current === gen) answerCall(call);
    });
    peer.on("error", (err) => {
      if (genRef.current !== gen) return;
      const type = peerErrorType(err);
      if (type === "unavailable-id") {
        // this code is already live somewhere else: retry once (a reload frees the id late), then re-roll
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
      if (connRef.current?.open) return; // already paired: a broker hiccup doesn't end the call
      if (isNetworkError(type)) {
        setStatus("error");
        setMessage(UNREACHABLE);
      } else if (type === "browser-incompatible") {
        setStatus("error");
        setMessage(INCOMPATIBLE);
      }
    });
    peer.on("disconnected", () => {
      if (genRef.current !== gen || connRef.current?.open) return;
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
    setStatus("joining");
    setMessage("");
    let peer: Peer;
    try {
      peer = new Peer(guestPeerId(), { debug: 0 });
    } catch {
      setStatus("error");
      setMessage(INCOMPATIBLE);
      return;
    }
    peerRef.current = peer;

    clearTimer(joinTimerRef);
    joinTimerRef.current = window.setTimeout(() => {
      if (genRef.current !== gen || connRef.current?.open) return;
      teardown();
      setStatus("ended");
      setMessage(
        `Couldn't find BOOTH-${roomCode}. Check the code and that your partner's booth is still open.`,
      );
    }, JOIN_TIMEOUT_MS);

    peer.on("open", () => {
      if (genRef.current !== gen || peer.destroyed) return;
      let conn: DataConnection | null = null;
      try {
        conn = peer.connect(hostPeerId(roomCode), { reliable: true });
      } catch {
        conn = null;
      }
      if (conn) attachConn(conn, "guest");
    });
    peer.on("call", (call) => {
      if (genRef.current === gen) answerCall(call);
    });
    peer.on("error", (err) => {
      if (genRef.current !== gen) return;
      const type = peerErrorType(err);
      if (type === "peer-unavailable") {
        if (connRef.current?.open) return;
        clearTimer(joinTimerRef);
        teardown();
        setStatus("ended");
        setMessage(`No open booth found for BOOTH-${roomCode}. Check the code and try again.`);
      } else if (type === "unavailable-id") {
        // random guest id collision: try again with another one
        if (genRef.current === gen) joinWith(roomCode);
      } else if (isNetworkError(type)) {
        if (connRef.current?.open) return;
        clearTimer(joinTimerRef);
        setStatus("error");
        setMessage(UNREACHABLE);
      } else if (type === "browser-incompatible") {
        clearTimer(joinTimerRef);
        setStatus("error");
        setMessage(INCOMPATIBLE);
      }
    });
    peer.on("disconnected", () => {
      if (genRef.current !== gen || connRef.current?.open) return;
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

  const joinRef = useRef(joinWith);
  joinRef.current = joinWith;
  const functionsRef = useRef({ hostWith, teardown });
  functionsRef.current = { hostWith, teardown };

  const join = useCallback((raw: string): string | null => {
    const code = normalizeBoothCode(raw);
    if (!code) return joinErrorFor(raw);
    if (roleRef.current === "host" && code === codeRef.current) {
      return "That's this booth's own code — enter the code shown on your partner's plaque.";
    }
    joinRef.current(code);
    return null;
  }, []);

  const leave = useCallback(() => {
    functionsRef.current.teardown();
    functionsRef.current.hostWith(randomBoothCode());
  }, []);

  const requestStart = useCallback((session: string): boolean => send({ t: "request-start", session }), []);
  const broadcastStart = useCallback(
    (at: number, session: string): boolean => send({ t: "start", at, session }),
    [],
  );
  const sendResult = useCallback(
    (session: string, image: string): boolean => send({ t: "result", session, image }),
    [],
  );
  const hostNow = useCallback(
    () => Date.now() + (roleRef.current === "guest" ? offsetRef.current : 0),
    [],
  );

  /* host on mount (and when the booth scene mounts again); release the broker id on unmount */
  const initialCodeRef = useRef(shortCode);
  useEffect(() => {
    functionsRef.current.hostWith(initialCodeRef.current);
    return () => functionsRef.current.teardown();
  }, []);

  /* late camera: announce changes and renegotiate the media call */
  const prevCamRef = useRef(hasCam(localStream));
  useEffect(() => {
    const cam = hasCam(localStream);
    if (cam === prevCamRef.current) return;
    prevCamRef.current = cam;
    if (!connRef.current?.open) return;
    send({ t: "cam", cam });
    send({ t: "ready", cam, video: cam });
    if (cam) scheduleRetry(50);
    else {
      // we no longer send video: the partner will show a demo feed for us
      const active = callRef.current;
      if (active?.dir === "out") closeCall();
    }
    reconcileCalls();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localStream]);

  const connected = status === "connected";
  return {
    code: `BOOTH-${shortCode}`,
    shortCode,
    role,
    status,
    connected,
    remoteStream,
    message,
    partnerState: connected ? partnerState : "none",
    partnerResolved: partnerIsResolved(connected, partnerState),
    partnerCam,
    clockOffset,
    join,
    leave,
    requestStart,
    broadcastStart,
    sendResult,
    hostNow,
  };
}
