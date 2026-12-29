/**
 * Pure pairing helpers shared by the live booth link and the unit tests.
 *
 * Codes are six characters from an unambiguous alphabet (no 0/O, 1/I/L), giving ~887 million
 * combinations instead of 9,000. The wire protocol is versioned and every message is validated
 * before it is allowed to touch the booth.
 */
export const PROTOCOL_VERSION = 2;
export const BOOTH_CODE_LENGTH = 6;
/** No 0/O, 1/I/L — characters that are easily confused when read aloud or typed on a phone. */
export const BOOTH_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_PREFIX = "vpb-booth-v2-";
export const DISPLAY_PREFIX = "BOOTH-";

export type LinkRole = "host" | "guest";

export type LinkMessage =
  | { t: "hello"; v: number; cam: boolean }
  | { t: "welcome"; v: number; cam: boolean }
  | { t: "cam"; cam: boolean }
  | { t: "ping"; id: number; t0: number }
  | { t: "pong"; id: number; t0: number; t1: number }
  | { t: "request-start"; session: string }
  | { t: "start"; at: number; session: string }
  | { t: "result"; session: string; image: string }
  | { t: "result-ack"; session: string }
  | { t: "ready"; cam: boolean; video: boolean };

/** Fill six code characters using the supplied random source (0 ≤ r < 1). */
export function makeBoothCode(rand: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < BOOTH_CODE_LENGTH; i++) {
    const idx = Math.min(BOOTH_CODE_ALPHABET.length - 1, Math.max(0, Math.floor(rand() * BOOTH_CODE_ALPHABET.length)));
    out += BOOTH_CODE_ALPHABET[idx];
  }
  return out;
}

/** 256-bit-ish random via WebCrypto when available, falling back to Math.random. */
export function randomBoothCode(): string {
  try {
    const buf = new Uint32Array(BOOTH_CODE_LENGTH);
    crypto.getRandomValues(buf);
    let i = 0;
    return makeBoothCode(() => buf[i++] / 4294967296);
  } catch {
    return makeBoothCode(Math.random);
  }
}

/** "ABC234" → "BOOTH-ABC234" (what the plaque, clipboard and share text show). */
export function formatBoothCode(code: string): string {
  const clean = code.replace(/^BOOTH-?/i, "").toUpperCase();
  return `${DISPLAY_PREFIX}${clean}`;
}

/**
 * Accept what a person might actually type: "BOOTH-K7M2QP", "booth k7m 2qp", "K7M-2QP" or
 * "k7m2qp". Returns the normalised six-character code, or null when it cannot be a valid code.
 */
export function normalizeBoothCode(raw: string): string | null {
  let s = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (s.startsWith("BOOTH")) s = s.slice(5);
  if (s.length !== BOOTH_CODE_LENGTH) return null;
  for (const ch of s) {
    if (!BOOTH_CODE_ALPHABET.includes(ch)) return null;
  }
  return s;
}

/** Why a typed code was rejected (shown next to the join field). */
export function joinErrorFor(raw: string): string | null {
  if (normalizeBoothCode(raw)) return null;
  const letters = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^BOOTH/, "");
  if (letters.length === 0) return "Enter the 6-character booth code from your partner's plaque.";
  if (letters.length !== BOOTH_CODE_LENGTH) {
    return `Booth codes have 6 characters — that one has ${letters.length}.`;
  }
  return "That isn't a booth code: codes never contain 0, 1, I, L or O. Check the plaque and try again.";
}

export const hostPeerId = (code: string) => `${ROOM_PREFIX}${code.toLowerCase()}-host`;
export const guestPeerId = () =>
  `${ROOM_PREFIX}g-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;

/**
 * Clock offset from one ping round: `t0` = local send time, `t1` = host receive/echo time,
 * `t2` = local receive time. Positive means the host clock is ahead of the local clock.
 */
export function computeClockOffset(t0: number, t1: number, t2: number): number {
  return t1 - (t0 + t2) / 2;
}

export type ClockSample = { offset: number; rtt: number };

/** Median offset of the three lowest-RTT samples (resistant to one slow, asymmetric round trip). */
export function bestClockOffset(samples: ClockSample[]): number {
  if (samples.length === 0) return 0;
  const best = [...samples].sort((a, b) => a.rtt - b.rtt).slice(0, 3).map((s) => s.offset).sort((a, b) => a - b);
  const mid = Math.floor(best.length / 2);
  return best.length % 2 ? best[mid] : (best[mid - 1] + best[mid]) / 2;
}

/**
 * Who places the WebRTC media call? The host whenever it has a camera; otherwise the guest (but
 * only once it knows the host has no camera). This keeps exactly one caller per pairing while
 * still letting a camera that appears late trigger a fresh call.
 */
export function shouldPlaceCall(role: LinkRole, localCam: boolean, remoteCam: boolean | null): boolean {
  if (!localCam) return false;
  if (role === "host") return true;
  return remoteCam === false;
}

/** Whether the red button may start a (paired) session yet. */
export function partnerIsResolved(connected: boolean, partnerState: "none" | "pending" | "video" | "demo"): boolean {
  return !connected || partnerState === "video" || partnerState === "demo";
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Runtime-validate an untrusted data-channel payload. */
export function parseLinkMessage(raw: unknown): LinkMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case "hello":
    case "welcome":
      return isFiniteNumber(m.v) && typeof m.cam === "boolean" ? { t: m.t, v: m.v, cam: m.cam } : null;
    case "cam":
    case "ready":
      return typeof m.cam === "boolean" && (m.t === "cam" || typeof m.video === "boolean")
        ? (m.t === "cam" ? { t: "cam", cam: m.cam } : { t: "ready", cam: m.cam, video: m.video === true })
        : null;
    case "ping":
      return isFiniteNumber(m.id) && isFiniteNumber(m.t0) ? { t: "ping", id: m.id, t0: m.t0 } : null;
    case "pong":
      return isFiniteNumber(m.id) && isFiniteNumber(m.t0) && isFiniteNumber(m.t1)
        ? { t: "pong", id: m.id, t0: m.t0, t1: m.t1 }
        : null;
    case "request-start":
      return typeof m.session === "string" && m.session.length <= 64 ? { t: "request-start", session: m.session } : null;
    case "start":
      return isFiniteNumber(m.at) && typeof m.session === "string"
        ? { t: "start", at: m.at, session: m.session }
        : null;
    case "result":
      return typeof m.session === "string" && typeof m.image === "string" && m.image.startsWith("data:image/")
        ? { t: "result", session: m.session, image: m.image }
        : null;
    case "result-ack":
      return typeof m.session === "string" ? { t: "result-ack", session: m.session } : null;
    default:
      return null;
  }
}
