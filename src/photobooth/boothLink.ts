/**
 * Live booth pairing: two devices join the same booth with one code and see each other's camera.
 *
 * How it works
 * - Signalling goes through the free public PeerJS broker (0.peerjs.com). Camera video then flows
 *   directly between the two browsers over WebRTC (peer to peer); nothing is recorded or stored on
 *   a server. Sharing a finished strip still uses SHARE PHOTO / DOWNLOAD on the Ready screen.
 * - The device that opens the booth first is the host and claims the peer id
 *   `vpb-booth-<digits>-a`. The partner types the code, takes a random peer id and connects to it.
 * - A reliable data channel carries tiny control messages: `hello` (does the guest have a camera),
 *   `hostnocam` and `start { at }` — the epoch-ms timestamp at which both booths run the photo
 *   countdown so the four photos are taken at the same moment on both screens.
 * - Exactly one side places the media call: the host if it has a camera, otherwise the guest.
 *   Incoming calls are answered with our own camera when we have one, or receive-only when not.
 * - Without a partner (or if the broker is unreachable) the booth works solo exactly as before.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Peer, { type DataConnection, type MediaConnection } from "peerjs";
import { randomBoothCode } from "./strip";

export type LinkRole = "host" | "guest";
/** waiting (host listening) · joining (guest looking) · connected · ended · error (solo only) */
export type LinkStatus = "waiting" | "joining" | "connected" | "ended" | "error";

type LinkMessage =
  | { t: "hello"; cam: boolean }
  | { t: "hostnocam" }
  | { t: "start"; at: number };

export const JOIN_TIMEOUT_MS = 15000;

const ID_PREFIX = "vpb-booth-";
const hostPeerId = (code: string) => `${ID_PREFIX}${code.replace(/\D/g, "").slice(-4)}-a`;
const guestPeerId = () =>
  `${ID_PREFIX}g-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;

const UNREACHABLE =
  "Can't reach the pairing service right now, so only this device's cameras are shown. The booth still works solo.";
const INCOMPATIBLE = "This browser can't do live video pairing, so only this device's cameras are shown.";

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

export type BoothLink = {
  /** the code shown on the plaque (own code while hosting, the partner's code while joining) */
  code: string;
  role: LinkRole;
  status: LinkStatus;
  connected: boolean;
  /** the partner's camera arriving over WebRTC */
  remoteStream: MediaStream | null;
  /** short status or error line for the plaque ("" when everything is normal) */
  message: string;
  /** try to join the booth behind `raw` (e.g. "8429" or "BOOTH-8429"); returns an error text or null */
  join: (raw: string) => string | null;
  /** tell the partner to start the countdown at `at` (epoch ms); false when nobody is connected */
  sendStart: (at: number) => boolean;
  /** drop the partner and go back to hosting with a fresh code */
  leave: () => void;
};

export function useBoothLink(
  localStream: MediaStream | null,
  onStart: (at: number) => void,
): BoothLink {
  const [code, setCode] = useState<string>(() => randomBoothCode());
  const [role, setRole] = useState<LinkRole>("host");
  const [status, setStatus] = useState<LinkStatus>("waiting");
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [message, setMessage] = useState("");

  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const callRef = useRef<MediaConnection | null>(null);
  const timerRef = useRef(0);
  const genRef = useRef(0);
  const roleRef = useRef<LinkRole>("host");
  const joinedRef = useRef<string | null>(null);
  const localRef = useRef(localStream);
  const onStartRef = useRef(onStart);
  const hostAttemptRef = useRef(0);
  const functionsRef = useRef({ hostWith: (_code: string) => {}, teardown: () => {} });

  localRef.current = localStream;
  onStartRef.current = onStart;

  /* ---- low-level helpers (plain functions: they only touch refs and state setters) ---- */

  const teardown = () => {
    genRef.current += 1;
    window.clearTimeout(timerRef.current);
    const call = callRef.current;
    callRef.current = null;
    const conn = connRef.current;
    connRef.current = null;
    const peer = peerRef.current;
    peerRef.current = null;
    try {
      call?.close();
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

  const attachCall = (call: MediaConnection) => {
    const gen = genRef.current;
    callRef.current = call;
    call.on("stream", (stream) => {
      if (genRef.current !== gen || callRef.current !== call) return;
      setRemoteStream(stream);
    });
    const drop = () => {
      if (callRef.current !== call) return;
      callRef.current = null;
      if (genRef.current === gen) setRemoteStream(null);
    };
    call.on("close", drop);
    call.on("error", drop);
  };

  const answerCall = (call: MediaConnection) => {
    attachCall(call);
    const stream = localRef.current;
    try {
      if (stream) call.answer(stream);
      else call.answer();
    } catch {
      /* the call was closed before we could answer */
    }
  };

  const callPartner = (peerId: string) => {
    const peer = peerRef.current;
    const stream = localRef.current;
    if (!peer || peer.destroyed || !stream || stream.getVideoTracks().length === 0) return;
    try {
      const call = peer.call(peerId, stream);
      if (call) attachCall(call);
    } catch {
      /* WebRTC unavailable: the partner simply shows a demo feed for us */
    }
  };

  const handleData = (raw: unknown) => {
    const msg = raw as Partial<LinkMessage> | null;
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "hello") {
      if (roleRef.current !== "host") return;
      // the host places the call when it has a camera; otherwise the guest does
      if (localRef.current) {
        const conn = connRef.current;
        if (conn) callPartner(conn.peer);
      } else {
        send({ t: "hostnocam" });
      }
    } else if (msg.t === "hostnocam") {
      if (roleRef.current !== "guest") return;
      const room = joinedRef.current;
      if (room && localRef.current) callPartner(hostPeerId(room));
    } else if (msg.t === "start" && typeof msg.at === "number" && Number.isFinite(msg.at)) {
      onStartRef.current(msg.at);
    }
  };

  const dropCall = () => {
    const call = callRef.current;
    callRef.current = null;
    try {
      call?.close();
    } catch {
      /* already closed */
    }
  };

  const onPartnerLeft = (which: LinkRole) => {
    dropCall();
    connRef.current = null;
    setRemoteStream(null);
    if (which === "host") {
      // the guest left: keep the same code open so they (or someone else) can rejoin
      setStatus("waiting");
      setMessage("");
    } else {
      teardown();
      setStatus("ended");
      setMessage("Your partner left the booth.");
    }
  };

  const attachConn = (conn: DataConnection, which: LinkRole) => {
    const gen = genRef.current;
    const prev = connRef.current;
    if (prev && prev !== conn) {
      // a new partner replaces the old one
      connRef.current = null;
      dropCall();
      setRemoteStream(null);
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
      window.clearTimeout(timerRef.current);
      hostAttemptRef.current = 0;
      setStatus("connected");
      setMessage("");
      if (which === "guest") send({ t: "hello", cam: !!localRef.current });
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
    joinedRef.current = null;
    setRole("host");
    setCode(roomCode);
    setStatus("waiting");
    setRemoteStream(null);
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
    joinedRef.current = roomCode;
    setRole("guest");
    setCode(roomCode);
    setStatus("joining");
    setRemoteStream(null);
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

    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      if (genRef.current !== gen || connRef.current?.open) return;
      teardown();
      setStatus("ended");
      setMessage(
        `Couldn't find ${roomCode}. Check the code and that your partner's booth is still open.`,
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
        window.clearTimeout(timerRef.current);
        teardown();
        setStatus("ended");
        setMessage(`No open booth found for ${roomCode}. Check the code and try again.`);
      } else if (type === "unavailable-id") {
        // random guest id collision: try again with another one
        if (genRef.current === gen) joinWith(roomCode);
      } else if (isNetworkError(type)) {
        if (connRef.current?.open) return;
        window.clearTimeout(timerRef.current);
        setStatus("error");
        setMessage(UNREACHABLE);
      } else if (type === "browser-incompatible") {
        window.clearTimeout(timerRef.current);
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
  const sendRef = useRef(send);
  sendRef.current = send;
  functionsRef.current = { hostWith, teardown };

  const join = useCallback((raw: string): string | null => {
    const last4 = raw.replace(/\D/g, "").slice(-4);
    if (last4.length !== 4) return "Enter the 4-digit code from your partner's booth (for example 8429).";
    joinRef.current(`BOOTH-${last4}`);
    return null;
  }, []);

  const sendStart = useCallback((at: number): boolean => sendRef.current({ t: "start", at }), []);

  const leave = useCallback(() => {
    functionsRef.current.teardown();
    functionsRef.current.hostWith(randomBoothCode());
  }, []);

  /* host on mount (and when the booth scene mounts again); release the broker id on unmount */
  const initialCodeRef = useRef(code);
  useEffect(() => {
    functionsRef.current.hostWith(initialCodeRef.current);
    return () => functionsRef.current.teardown();
  }, []);

  return {
    code,
    role,
    status,
    connected: status === "connected",
    remoteStream,
    message,
    join,
    sendStart,
    leave,
  };
}
