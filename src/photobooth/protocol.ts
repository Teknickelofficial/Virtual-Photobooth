/**
 * Pure pairing helpers shared by the live booth link and the unit tests.
 *
 * Protocol v3 turns a booth into a small room: the host plus up to three guests (four seats).
 * The host owns the roster, session settings and the capture timeline; camera video flows
 * directly between every pair of participants (mesh), with the host always receiving every
 * guest's feed so it can composite the strip.
 */
export const PROTOCOL_VERSION = 3;
export const MAX_SEATS = 4;
export const MAX_GUESTS = MAX_SEATS - 1;
export const BOOTH_CODE_LENGTH = 6;
/** No 0/O, 1/I/L — characters that are easily confused when read aloud or typed on a phone. */
export const BOOTH_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_PREFIX = "vpb-booth-v3-";
export const DISPLAY_PREFIX = "BOOTH-";

export type LinkRole = "host" | "guest";

export type RosterEntry = {
  seat: number;
  peerId: string;
  cam: boolean;
};

export type SessionSettings = {
  /** how many people are in the strip: 1–4 */
  people: number;
  styleId: string;
  filterId: string;
  dateStamp: boolean;
};

export const DEFAULT_SETTINGS: SessionSettings = {
  people: 2,
  styleId: "classic",
  filterId: "original",
  dateStamp: false,
};

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function clampPeople(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(MAX_SEATS, Math.max(1, n)) : 1;
}

export function sanitizeSettings(raw: unknown): SessionSettings | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  if (!isFiniteNumber(m.people) || typeof m.styleId !== "string" || typeof m.filterId !== "string") return null;
  return {
    people: clampPeople(m.people),
    styleId: m.styleId.slice(0, 48),
    filterId: m.filterId.slice(0, 48),
    dateStamp: m.dateStamp === true,
  };
}

export function sanitizeRoster(raw: unknown): RosterEntry[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_SEATS) return null;
  const out: RosterEntry[] = [];
  const seats = new Set<number>();
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const r = item as Record<string, unknown>;
    if (!isFiniteNumber(r.seat) || typeof r.peerId !== "string" || typeof r.cam !== "boolean") return null;
    const seat = Math.round(r.seat);
    if (seat < 0 || seat >= MAX_SEATS || seats.has(seat)) return null;
    seats.add(seat);
    out.push({ seat, peerId: r.peerId.slice(0, 120), cam: r.cam });
  }
  out.sort((a, b) => a.seat - b.seat);
  return out;
}

export type LinkMessage =
  | { t: "hello"; v: number; peerId: string; cam: boolean }
  | { t: "welcome"; v: number; seat: number; roster: RosterEntry[]; settings: SessionSettings; locked: boolean }
  | { t: "full" }
  | { t: "roster"; roster: RosterEntry[] }
  | { t: "cam"; cam: boolean }
  | { t: "settings"; settings: SessionSettings; locked: boolean }
  | { t: "ping"; id: number; t0: number }
  | { t: "pong"; id: number; t0: number; t1: number }
  | { t: "request-start"; session: string }
  | { t: "start"; at: number; session: string; settings: SessionSettings }
  | { t: "result"; session: string; image: string }
  | { t: "result-ack"; session: string };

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
  if (letters.length === 0) return "Enter the 6-character booth code from the host's plaque.";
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
 * Who places the WebRTC call for a pair of seats? A participant with a camera calls a camera-less
 * peer; if both have cameras, the higher seat calls the lower seat so exactly one call exists.
 * Both sides compute the same answer from the shared roster.
 */
export function shouldCall(a: { seat: number; cam: boolean }, b: { seat: number; cam: boolean }): boolean {
  if (!a.cam && !b.cam) return false;
  if (a.cam && !b.cam) return true;
  if (!a.cam && b.cam) return false;
  return a.seat > b.seat;
}

/** Whether the room has enough connected seats for the host's chosen people count. */
export function rosterHasPeople(roster: RosterEntry[], people: number): boolean {
  return roster.length >= Math.min(MAX_SEATS, Math.max(1, people));
}

const UUID_RE = /^[A-Za-z0-9_-]{4,120}$/;

/** Runtime-validate an untrusted data-channel payload. */
export function parseLinkMessage(raw: unknown): LinkMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case "hello":
      return isFiniteNumber(m.v) && typeof m.peerId === "string" && UUID_RE.test(m.peerId) && typeof m.cam === "boolean"
        ? { t: "hello", v: m.v, peerId: m.peerId, cam: m.cam }
        : null;
    case "welcome": {
      if (!isFiniteNumber(m.v) || !isFiniteNumber(m.seat) || typeof m.locked !== "boolean") return null;
      const roster = sanitizeRoster(m.roster);
      const settings = sanitizeSettings(m.settings);
      if (!roster || !settings) return null;
      return { t: "welcome", v: m.v, seat: Math.round(m.seat), roster, settings, locked: m.locked };
    }
    case "full":
      return { t: "full" };
    case "roster": {
      const roster = sanitizeRoster(m.roster);
      return roster ? { t: "roster", roster } : null;
    }
    case "cam":
      return typeof m.cam === "boolean" ? { t: "cam", cam: m.cam } : null;
    case "settings": {
      const settings = sanitizeSettings(m.settings);
      return settings && typeof m.locked === "boolean" ? { t: "settings", settings, locked: m.locked } : null;
    }
    case "ping":
      return isFiniteNumber(m.id) && isFiniteNumber(m.t0) ? { t: "ping", id: m.id, t0: m.t0 } : null;
    case "pong":
      return isFiniteNumber(m.id) && isFiniteNumber(m.t0) && isFiniteNumber(m.t1)
        ? { t: "pong", id: m.id, t0: m.t0, t1: m.t1 }
        : null;
    case "request-start":
      return typeof m.session === "string" && m.session.length <= 64 ? { t: "request-start", session: m.session } : null;
    case "start": {
      const settings = sanitizeSettings(m.settings);
      return isFiniteNumber(m.at) && typeof m.session === "string" && m.session.length <= 64 && settings
        ? { t: "start", at: m.at, session: m.session, settings }
        : null;
    }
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
