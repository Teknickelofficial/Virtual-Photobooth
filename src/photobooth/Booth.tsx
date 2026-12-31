import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowRight, Check, Copy, RefreshCw, SlidersHorizontal } from "lucide-react";
import type { BoothLink, SessionSettings } from "./boothLink";
import { useBoothLink } from "./boothLink";
import type { CameraFeeds, FeedSlot, SeatIndex } from "./cameras";
import { createDemoSlot, createStreamSlot, useCameraFeeds } from "./cameras";
import { FILTERS, getFilter, withFilter } from "./filters";
import { STYLES, getStyle, preloadStyleAssets } from "./styles";
import { sfx } from "./sound";
import {
  captureComposite,
  copyText,
  formatSessionDate,
  loadStripImage,
  renderBaseStrip,
  stripToJpegDataUrl,
} from "./strip";
import { FeedView } from "./ui";
import { anchorStyle, useStage, useStageFallback } from "../three/Stage";
import type { BoothMode } from "../three/engine";

type Phase = "idle" | "shooting" | "finishing";
type CopyState = "idle" | "copied" | "failed";

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/* Shoot timeline (ms from the session start). Every device runs the exact same timeline from the
 * same epoch-ms timestamp (host clock, offset-corrected on the guest), so countdowns, flashes and
 * shutters stay in step everywhere. */
const SETTLE_MS = 700;
const TICK_MS = 1000;
const PAUSE_MS = 520;
const ROUND_MS = SETTLE_MS + 5 * TICK_MS + PAUSE_MS; // 6220
const SHOT_AT_MS = SETTLE_MS + 5 * TICK_MS; // 5700 into each round
const OUTRO_MS = 1250;
/** How long a guest waits for the host's finished base strip before using its own copy. */
const GUEST_RESULT_WAIT_MS = 7000;
/** How long a guest waits for the host to answer a start request. */
const REQUEST_TIMEOUT_MS = 6500;
/** Lead time so every device is ready before the first countdown tick. */
const HOST_LEAD_MS = 1150;

const NUMBER_WORDS = ["", "ONE", "TWO", "THREE", "FOUR"] as const;
const peopleWord = (n: number) => NUMBER_WORDS[Math.max(1, Math.min(4, n))];

const newSessionId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const SEATS: SeatIndex[] = [0, 1, 2, 3];

/** "HOST" for seat 0, "GUEST 1"…"GUEST 3" for the others. */
function seatTitle(seat: number) {
  return seat === 0 ? "HOST" : `GUEST ${seat}`;
}

/** A tiny thumbnail of a photo already taken, shown in the film strip beside the counter. */
function MiniShot({ photo }: { photo: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    c.width = 216;
    c.height = 108;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(photo, 0, 0, c.width, c.height);
  }, [photo]);
  return <canvas ref={ref} aria-hidden="true" />;
}

function chipClass(kind: FeedSlot["kind"] | undefined) {
  if (kind === "camera" || kind === "partner") return " real";
  if (kind === "demo") return " demo";
  return "";
}

function peopleBlurb(people: number) {
  if (people <= 1) return "Solo — your camera fills every photo.";
  if (people === 2) return "Two seats side by side in every photo.";
  if (people === 3) return "Three seats across in every photo.";
  return "Four seats in a 2×2 grid in every photo.";
}

/**
 * Live feeds for all four seats. This device fills its own seat (host = 0, guest = assigned seat);
 * other seats show the live WebRTC stream when one has arrived and a demo sitter otherwise. The
 * array is indexed by seat, so every device composites the same seat order.
 */
function useBoothSlots(cams: CameraFeeds, link: BoothLink, people: number): (FeedSlot | null)[] | null {
  const ownSeat = Math.max(0, Math.min(3, link.seat)) as SeatIndex;
  const localStream = cams.localStream;
  const localBase = cams.local;
  const connected = link.connected;
  const count = Math.max(1, Math.min(4, people));

  const remote = link.participants
    .filter((p) => !p.self && p.stream && p.seat >= 0 && p.seat < 4)
    .map((p) => ({ seat: p.seat as SeatIndex, stream: p.stream as MediaStream, peerId: p.peerId }))
    .sort((a, b) => a.seat - b.seat);
  // stable string keys so the slot effect only reruns when streams or the roster really change
  const remoteKey = remote.map((r) => `${r.seat}:${r.peerId}`).join(",");

  const [overlay, setOverlay] = useState<(FeedSlot | null)[] | null>(null);
  const remoteRef = useRef(remote);
  remoteRef.current = remote;

  useEffect(() => {
    const disposers: (() => void)[] = [];
    const onDispose = (fn: () => void) => {
      disposers.push(fn);
    };
    const next: (FeedSlot | null)[] = [null, null, null, null];
    for (const seat of SEATS) {
      if (seat >= count) continue;
      if (seat === ownSeat) {
        if (localStream) {
          const made = createStreamSlot(localStream, seat, "camera", "Live · you", seatTitle(seat));
          next[seat] = made.slot;
          disposers.push(made.dispose);
        } else if (localBase) {
          next[seat] = { ...localBase, index: seat, label: seatTitle(seat) };
        }
        continue;
      }
      const r = remoteRef.current.find((x) => x.seat === seat);
      if (r) {
        const made = createStreamSlot(r.stream, seat, "partner", "Live", seatTitle(seat));
        next[seat] = made.slot;
        disposers.push(made.dispose);
      } else {
        next[seat] = createDemoSlot(seat, onDispose, "Demo guest", seatTitle(seat));
      }
    }
    setOverlay(next);
    return () => {
      while (disposers.length) disposers.pop()!();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownSeat, localStream, localBase, remoteKey, connected, count]);

  return overlay;
}

/**
 * Scene 2 — inside the booth. The 3D stage draws the room, the camera wall (1 full, 2–3 side by
 * side, 4 in a 2×2 grid — matching exactly how the photos are composited) and the big red dome.
 * This component overlays the session setup (host-controlled, mirrored to every guest), the
 * invite plaque, live status chips, the countdown and the accessible controls.
 */
export function Booth({
  onComplete,
  notify,
  boothMode,
  setBoothMode,
}: {
  onComplete: (base: HTMLCanvasElement, settings: SessionSettings) => void;
  notify: (message: string) => void;
  boothMode: BoothMode;
  setBoothMode: (mode: BoothMode) => void;
}) {
  const { engine, anchors } = useStage();
  // WebGL off / stage never came up → one plain HTML booth (feeds + red button + setup + pairing)
  const fallback = useStageFallback(!!anchors.plaque || !!anchors.button);
  const cams = useCameraFeeds(true);
  const { loading, notice, retry, localStream } = cams;
  const alive = useRef(true);
  const slotsRef = useRef<FeedSlot[]>([]);
  const readyRef = useRef(false);
  const snapshotRef = useRef<SessionSettings | null>(null);

  const startRef = useRef<(localAt: number, session: string, settings: SessionSettings) => void>(() => {});
  const requestRef = useRef<(session: string) => void>(() => {});
  const resultRef = useRef<(session: string, image: string) => void>(() => {});
  const runSessionRef = useRef<
    (startAt: number, session: string, isHost: boolean, settings: SessionSettings) => Promise<void>
  >(async () => {});
  const link = useBoothLink(localStream, {
    onStart: (at, session, settings) => startRef.current(at, session, settings),
    onStartRequest: (session) => requestRef.current(session),
    onResult: (session, image) => resultRef.current(session, image),
  });
  const linkRef = useRef(link);
  linkRef.current = link;
  const settings = link.settings;
  const overlay = useBoothSlots(cams, link, settings.people);

  const [copied, setCopied] = useState<CopyState>("idle");
  const [phase, setPhaseState] = useState<Phase>("idle");
  const phaseRef = useRef<Phase>("idle");
  const [round, setRound] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [shots, setShots] = useState<HTMLCanvasElement[]>([]);
  const [flashAt, setFlashAt] = useState(0);
  const [joinText, setJoinText] = useState("");
  const [joinError, setJoinError] = useState("");
  const [waitingHost, setWaitingHost] = useState(false);
  const [finishingNote, setFinishingNote] = useState("");
  const copyTimer = useRef(0);
  const waitTimer = useRef(0);
  const fallbackScrollRef = useRef<HTMLDivElement>(null);
  const runningRef = useRef(false);
  const waitingRef = useRef<string | null>(null);
  const pendingResultRef = useRef<{ session: string; resolve: (image: string) => void } | null>(null);
  const lastResultRef = useRef<{ session: string; image: string } | null>(null);
  const pendingRequestRef = useRef<{ session: string; at: number } | null>(null);
  const reduced = useReducedMotion() ?? false;
  const joinId = useId();

  const style = getStyle(settings.styleId);
  const filter = getFilter(settings.filterId);
  const photoCount = style.photoCount;

  /* every feed that goes on screen or into a photo carries the selected live filter */
  const filtered = useMemo(
    () => (overlay ? overlay.map((s) => (s ? withFilter(s, settings.filterId) : null)) : null),
    [overlay, settings.filterId],
  );
  const livePeople = Math.max(1, Math.min(4, settings.people));
  const wallSlots = useMemo(() => {
    if (!filtered) return null;
    const out: FeedSlot[] = [];
    for (let i = 0; i < livePeople; i++) {
      const s = filtered[i];
      if (!s) return null;
      out.push(s);
    }
    return out;
  }, [filtered, livePeople]);

  const slots = wallSlots;
  const slotsReady = !!wallSlots && wallSlots.length === livePeople;
  const wallRef = useRef<FeedSlot[] | null>(null);
  wallRef.current = wallSlots;
  slotsRef.current = wallSlots ?? [];
  readyRef.current = slotsReady;

  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  useEffect(() => {
    alive.current = true;
    setBoothMode("invite");
    void preloadStyleAssets();
    return () => {
      alive.current = false;
      window.clearTimeout(copyTimer.current);
      window.clearTimeout(waitTimer.current);
    };
  }, [setBoothMode]);

  /* keep the 3D screens fed with the live (filtered) textures */
  useEffect(() => {
    engine?.setFeeds(wallSlots);
  }, [engine, wallSlots]);
  useEffect(
    () => () => {
      engine?.setFeeds(null);
    },
    [engine],
  );

  /* result from the host (guest only) — may arrive slightly before we start waiting */
  resultRef.current = (session, image) => {
    lastResultRef.current = { session, image };
    const pending = pendingResultRef.current;
    if (pending && pending.session === session) {
      pendingResultRef.current = null;
      pending.resolve(image);
    }
  };

  const copyCode = async () => {
    sfx.unlock();
    sfx.click();
    const ok = await copyText(linkRef.current.code);
    window.clearTimeout(copyTimer.current);
    if (ok) {
      setCopied("copied");
      notify(`Booth code ${linkRef.current.code} copied — send it to everyone joining your booth!`);
      copyTimer.current = window.setTimeout(() => setCopied("idle"), 2200);
    } else {
      setCopied("failed");
      notify("Couldn't copy automatically — select the code and copy it.");
      copyTimer.current = window.setTimeout(() => setCopied("idle"), 2600);
    }
  };

  const submitJoin = (e: FormEvent) => {
    e.preventDefault();
    if (link.status === "joining" || phaseRef.current !== "idle") return;
    sfx.unlock();
    sfx.click();
    const err = link.join(joinText);
    setJoinError(err ?? "");
    if (!err) setJoinText("");
  };

  const leavePartner = () => {
    sfx.click();
    setJoinError("");
    setJoinText("");
    link.leave();
  };

  const waitForResult = (session: string): Promise<string | null> =>
    new Promise((resolve) => {
      const early = lastResultRef.current;
      if (early && early.session === session) {
        lastResultRef.current = null;
        resolve(early.image);
        return;
      }
      if (!linkRef.current.connected) {
        resolve(null);
        return;
      }
      let done = false;
      const finish = (value: string | null) => {
        if (done) return;
        done = true;
        window.clearTimeout(timeout);
        window.clearInterval(poll);
        if (pendingResultRef.current?.session === session) pendingResultRef.current = null;
        resolve(value);
      };
      pendingResultRef.current = { session, resolve: (image) => finish(image) };
      const timeout = window.setTimeout(() => finish(null), GUEST_RESULT_WAIT_MS);
      // if the room drops mid-wait there is no point waiting out the full timeout
      const poll = window.setInterval(() => {
        if (!linkRef.current.connected) finish(null);
      }, 400);
    });

  /** Runs the whole photo session on an absolute timeline anchored at `startAt` (local epoch ms). */
  const runSession = async (startAt: number, session: string, isHost: boolean, snap: SessionSettings) => {
    const count = getStyle(snap.styleId).photoCount;
    const people = Math.max(1, Math.min(4, snap.people));
    setPhase("shooting");
    setFinishingNote("");
    setRound(0);
    setCountdown(null);
    setShots([]);
    const taken: HTMLCanvasElement[] = [];
    const waitUntil = async (at: number) => {
      const d = at - Date.now();
      if (d > 0) await sleep(d);
    };

    for (let i = 0; i < count; i++) {
      const roundStart = startAt + i * ROUND_MS;
      await waitUntil(roundStart);
      if (!alive.current) return;
      setRound(i);

      // 5-second countdown, one tick per second, the last tick a little higher
      for (let n = 5; n >= 1; n--) {
        await waitUntil(roundStart + SETTLE_MS + (5 - n) * TICK_MS);
        if (!alive.current) return;
        setCountdown(n);
        sfx.tick(n === 1);
      }

      await waitUntil(roundStart + SHOT_AT_MS);
      if (!alive.current) return;
      setCountdown(null);
      sfx.shutter();
      setFlashAt(performance.now());
      const current = slotsRef.current;
      if (current && current.length >= people) taken.push(captureComposite(current, people));
      setShots([...taken]);

      await waitUntil(roundStart + ROUND_MS);
      if (!alive.current) return;
    }

    setPhase("finishing");
    sfx.chime();
    const finishAt = startAt + count * ROUND_MS + OUTRO_MS;
    await waitUntil(finishAt);
    if (!alive.current) return;
    try {
      await document.fonts.ready;
    } catch {
      /* fonts unavailable: fall back to system serif */
    }
    if (!alive.current) return;

    if (taken.length !== count) {
      // a feed wasn't ready on some shot — let the host try again
      runningRef.current = false;
      setPhase("idle");
      setRound(0);
      setCountdown(null);
      setShots([]);
      setBoothMode("invite");
      notify("The camera feeds weren't ready for every photo — let's try that again.");
      return;
    }

    const own = renderBaseStrip(taken, {
      styleId: snap.styleId,
      dateStamp: snap.dateStamp,
      date: new Date(),
    });
    const paired = linkRef.current.connected;

    if (isHost) {
      if (paired) {
        // the host owns the strip: send the same base strip the host keeps
        const sent = linkRef.current.sendResult(session, stripToJpegDataUrl(own, 960, 0.86));
        if (!sent) notify("Someone's connection dropped — they'll print from their own copy of the photos.");
      }
      onComplete(own, snap);
      return;
    }

    // Guest: prefer the host's composited strip; fall back to the locally captured copy.
    if (!paired) {
      onComplete(own, snap);
      return;
    }
    setFinishingNote(`Waiting for the host's strip…`);
    const image = await waitForResult(session);
    if (!alive.current) return;
    if (image) {
      try {
        const decoded = await loadStripImage(image);
        if (!alive.current) return;
        onComplete(decoded, snap);
        return;
      } catch {
        /* fall through to our own copy */
      }
    }
    notify("The host's strip didn't arrive in time, so yours was printed from your own cameras.");
    onComplete(own, snap);
  };

  runSessionRef.current = runSession;

  /** Latest values for the async-safe start helpers. */
  const canStart = useCallback((): boolean => {
    const l = linkRef.current;
    return (
      !runningRef.current &&
      waitingRef.current === null &&
      phaseRef.current === "idle" &&
      readyRef.current &&
      l.status !== "joining"
    );
  }, []);

  const beginHostSession = useCallback(
    (session: string) => {
      if (runningRef.current || phaseRef.current !== "idle" || !readyRef.current) return false;
      sfx.unlock();
      const l = linkRef.current;
      const snap: SessionSettings = { ...l.settings };
      snapshotRef.current = snap;
      const startAt = Date.now() + (l.connected ? HOST_LEAD_MS : 140);
      if (l.connected) l.broadcastStart(startAt, session, snap);
      runningRef.current = true;
      // step from the invite plaque into the booth interior (3D camera pulls back to the screens)
      setBoothMode("interior");
      engine?.pressButton();
      void runSessionRef.current(startAt, session, true, snap);
      return true;
    },
    [engine, setBoothMode],
  );

  /* a pending guest start request is honoured as soon as this device can start */
  const tryStartPending = useCallback(() => {
    const pending = pendingRequestRef.current;
    if (!pending) return;
    if (Date.now() - pending.at > REQUEST_TIMEOUT_MS) {
      pendingRequestRef.current = null;
      return;
    }
    if (!canStart()) return;
    pendingRequestRef.current = null;
    sfx.click();
    beginHostSession(pending.session);
  }, [canStart, beginHostSession]);

  useEffect(() => {
    if (phase === "idle") tryStartPending();
  }, [phase, link.connected, link.settings, slotsReady, tryStartPending]);

  requestRef.current = (session) => {
    if (linkRef.current.role !== "host") return;
    pendingRequestRef.current = { session, at: Date.now() };
    tryStartPending();
  };

  startRef.current = (localAt, session, snap) => {
    if (linkRef.current.role !== "guest") return;
    if (waitingRef.current !== session && runningRef.current) return;
    window.clearTimeout(waitTimer.current);
    waitingRef.current = null;
    setWaitingHost(false);
    if (runningRef.current || !readyRef.current) return;
    runningRef.current = true;
    snapshotRef.current = snap;
    setBoothMode("interior");
    engine?.pressButton();
    const startAt = Math.max(localAt, Date.now() + 80);
    void runSessionRef.current(startAt, session, false, snap);
  };

  const onGo = () => {
    if (!canStart()) {
      sfx.error();
      return;
    }
    sfx.unlock();
    sfx.lever();
    const session = newSessionId();
    const l = linkRef.current;
    if (!l.connected || l.role === "host") {
      beginHostSession(session);
      return;
    }
    // Guest: ask the host to start; the host answers with the authoritative start time + settings.
    engine?.pressButton();
    waitingRef.current = session;
    setWaitingHost(true);
    const sent = l.requestStart(session);
    if (!sent) {
      waitingRef.current = null;
      setWaitingHost(false);
      beginHostSession(session);
      return;
    }
    window.clearTimeout(waitTimer.current);
    waitTimer.current = window.setTimeout(() => {
      if (waitingRef.current !== session) return;
      waitingRef.current = null;
      setWaitingHost(false);
      sfx.error();
      notify("The host didn't start the session. Press GO to ask again.");
    }, REQUEST_TIMEOUT_MS);
  };

  /* ---- session setup (host edits; guests see the same values live) ---- */
  const canEdit = link.role === "host" && !link.locked && phase === "idle";
  const change = (patch: Partial<SessionSettings>, sound: "dial" | "toggle" = "dial") => {
    if (!canEdit) {
      sfx.unlock();
      sfx.error();
      return;
    }
    sfx.unlock();
    if (sound === "toggle") sfx.toggle();
    else sfx.dial();
    linkRef.current.updateSettings({ ...linkRef.current.settings, ...patch });
  };

  const setupPanel = (
    <div className="pb-setup" role="group" aria-label="Session settings">
      <div className="pb-setup-row">
        <span className="pb-setup-label">PEOPLE</span>
        <div className="pb-seg" role="radiogroup" aria-label="How many people are in the photos">
          {[1, 2, 3, 4].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={settings.people === n}
              className={`pb-seg-btn${settings.people === n ? " active" : ""}`}
              disabled={!canEdit}
              onClick={() => change({ people: n })}
            >
              {n}
            </button>
          ))}
        </div>
        <span className="pb-setup-value">{peopleBlurb(settings.people)}</span>
      </div>

      <div className="pb-setup-row">
        <span className="pb-setup-label">STYLE</span>
        <div className="pb-style-row" role="radiogroup" aria-label="Photostrip style">
          {STYLES.map((s) => {
            const active = settings.styleId === s.id;
            return (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${s.name}: ${s.blurb}`}
                title={`${s.name} — ${s.blurb}`}
                className={`pb-style-btn${active ? " active" : ""}`}
                disabled={!canEdit}
                onClick={() => change({ styleId: s.id })}
              >
                <span className={`pb-style-thumb${s.classic ? " classic" : ""}`}>
                  {s.classic ? <i aria-hidden="true" /> : <img src={s.undatedPlate || s.datedPlate} alt="" draggable={false} />}
                </span>
                <span className="pb-style-name">{s.name}</span>
              </button>
            );
          })}
        </div>
        <span className="pb-setup-value">
          {style.name} · {style.photoCount} photos
          {!style.classic && !settings.dateStamp && style.id === "holiday" ? " · “Happy Holidays!” artwork" : ""}
          {style.classic ? " · bucket fill & brush" : ""}
        </span>
      </div>

      <div className="pb-setup-row">
        <span className="pb-setup-label">FILTER</span>
        <div className="pb-filter-row" role="radiogroup" aria-label="Live camera filter">
          {FILTERS.map((f) => {
            const active = settings.filterId === f.id;
            return (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={active}
                title={f.blurb}
                className={`pb-filter-chip${active ? " active" : ""}`}
                disabled={!canEdit}
                onClick={() => change({ filterId: f.id })}
              >
                <i
                  aria-hidden="true"
                  style={{ background: `linear-gradient(135deg, ${f.swatch[0]}, ${f.swatch[1]})` }}
                />
                {f.name}
              </button>
            );
          })}
        </div>
        <span className="pb-setup-value">{filter.blurb}</span>
      </div>

      <div className="pb-setup-row">
        <span className="pb-setup-label">DATE STAMP</span>
        <div className="pb-seg" role="radiogroup" aria-label="Print the session date on the strip">
          <button
            type="button"
            role="radio"
            aria-checked={settings.dateStamp}
            className={`pb-seg-btn wide${settings.dateStamp ? " active" : ""}`}
            disabled={!canEdit}
            onClick={() => change({ dateStamp: true }, "toggle")}
          >
            YES
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={!settings.dateStamp}
            className={`pb-seg-btn wide${!settings.dateStamp ? " active" : ""}`}
            disabled={!canEdit}
            onClick={() => change({ dateStamp: false }, "toggle")}
          >
            NO
          </button>
        </div>
        <span className="pb-setup-value">
          {settings.dateStamp
            ? `Prints today's date (${formatSessionDate(new Date())}).`
            : style.id === "holiday"
              ? "Uses the “Happy Holidays!” plate."
              : "No date is printed."}
        </span>
      </div>

      {!canEdit && (
        <p className="pb-setup-lock" role="status">
          {link.role === "guest"
            ? "The host chooses these — they sync to every seat."
            : "Settings are locked while the photos are being taken."}
        </p>
      )}
    </div>
  );

  /* ---- copy ---- */
  const roundText = `PHOTO ${Math.min(round + 1, photoCount)} OF ${photoCount}`;
  const counterLabel =
    phase === "idle"
      ? waitingHost
        ? "ASKING THE HOST TO START…"
        : !slots
          ? loading
            ? "WAKING UP THE CAMERAS…"
            : "CAMERAS UNAVAILABLE"
          : link.connected
            ? link.role === "host"
              ? "PRESS GO WHEN EVERYONE IS READY"
              : "PRESS GO TO ASK THE HOST TO START"
            : "PRESS THE RED BUTTON WHEN YOU ARE READY"
      : phase === "shooting"
        ? `HOLD STILL — ${roundText}`
        : finishingNote || `ALL ${peopleWord(photoCount)} PHOTOS TAKEN — PRINTING…`;

  const liveSeats = link.roster.filter((r) => r.cam).length;
  const feedNote: ReactNode = loading ? (
    <span>Waking up the cameras…</span>
  ) : notice ? (
    <>
      <span>{notice}</span>
      <button
        type="button"
        className="pb-retry"
        onClick={() => {
          sfx.unlock();
          sfx.click();
          retry();
        }}
      >
        <RefreshCw size={12} strokeWidth={2.8} aria-hidden="true" style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />
        Try cameras again
      </button>
    </>
  ) : slots ? (
    link.connected ? (
      liveSeats < settings.people ? (
        <span>
          {liveSeats} of {settings.people} seats have live cameras — the rest show demo guests until they join
          with code {link.code}.
        </span>
      ) : (
        <span>
          Everyone is live: {settings.people} {settings.people === 1 ? "seat" : "seats"} of{" "}
          {settings.people} ready. Photos combine the active seats {settings.people === 1 ? "full frame" : settings.people === 4 ? "in a 2×2 grid" : "side by side"}.
        </span>
      )
    ) : settings.people === 1 ? (
      <span>Solo shot — your camera fills every photo.</span>
    ) : (
      <span>
        Solo booth: empty seats show demo guests. Share code {link.code} to fill them with live cameras.
      </span>
    )
  ) : null;

  /* ---- invite plaque wording ---- */
  const isGuest = link.role === "guest";
  const joining = isGuest && link.status === "joining";
  const inviteTitle = link.connected
    ? "YOUR BOOTH IS LIVE"
    : joining
      ? "JOINING BOOTH…"
      : isGuest
        ? "JOIN A BOOTH"
        : "SET UP YOUR BOOTH";
  const inviteSub = link.connected
    ? isGuest
      ? "YOU JOINED THIS BOOTH"
      : link.guestCount > 0
        ? "YOUR GUESTS ARE HERE"
        : "YOUR BOOTH IS HOSTED"
    : isGuest
      ? "ENTER BOOTH CODE"
      : "SHARE BOOTH CODE TO ADD GUESTS";
  const inviteNote = link.connected
    ? isGuest
      ? `You're in seat ${link.seat} — say hi to everyone!`
      : settings.people <= link.roster.length
        ? "Everyone is here — press GO when you're ready!"
        : settings.people === 1
          ? "Solo session — press GO when you're ready."
          : `Waiting for ${settings.people - link.roster.length} more ${settings.people - link.roster.length === 1 ? "person" : "people"} — or press GO and demo guests fill the empty seats.`
    : joining
      ? "Looking for the host's booth…"
      : isGuest
        ? "Enter the host's code to join their booth"
        : copied === "failed"
          ? "Copy didn't work — select the code and copy it."
          : "Share this code so up to three guests can join from their own devices";

  const statusNode = link.message ? (
    <p className="pb-invite-warn" role="status">
      {link.message}
    </p>
  ) : link.connected && liveSeats < link.roster.length ? (
    <p className="pb-invite-wait" role="status">
      <i aria-hidden="true" />
      Connecting cameras…
    </p>
  ) : link.status === "waiting" && !link.connected ? (
    <p className="pb-invite-wait" role="status">
      <i aria-hidden="true" />
      Waiting for guests to join…
    </p>
  ) : joining ? (
    <p className="pb-invite-wait" role="status">
      <i aria-hidden="true" />
      Looking for BOOTH-{link.shortCode}…
    </p>
  ) : null;

  const copyButton = !link.connected && !isGuest && link.status !== "joining" ? (
    <button type="button" className="pb-btn-gold pb-code-copy" onClick={() => void copyCode()}>
      {copied === "copied" ? (
        <Check size={16} strokeWidth={3} aria-hidden="true" />
      ) : (
        <Copy size={15} strokeWidth={2.8} aria-hidden="true" />
      )}
      {copied === "copied" ? "COPIED!" : "COPY CODE"}
    </button>
  ) : null;

  const joinForm =
    link.connected ? (
      <button type="button" className="pb-link-leave" onClick={leavePartner} disabled={phase !== "idle"}>
        {isGuest ? "LEAVE BOOTH" : "START A FRESH BOOTH"}
      </button>
    ) : (
      <form className="pb-join" onSubmit={submitJoin}>
        <label className="pb-join-label" htmlFor={joinId}>
          GOT A BOOTH CODE?
        </label>
        <div className="pb-join-row">
          <input
            id={joinId}
            className="pb-join-input"
            value={joinText}
            onChange={(e) => {
              setJoinText(e.target.value);
              if (joinError) setJoinError("");
            }}
            placeholder="BOOTH-K7M2QP"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            maxLength={16}
            enterKeyHint="go"
            disabled={joining || phase !== "idle"}
          />
          <button type="submit" className="pb-btn-gold pb-join-btn" disabled={joining || phase !== "idle"}>
            {joining ? "JOINING…" : "JOIN"}
          </button>
        </div>
        {joinError ? (
          <p className="pb-join-error" role="alert">
            {joinError}
          </p>
        ) : null}
      </form>
    );

  /* leave the invite plaque and step up to the counter (where the big red button waits) */
  const enterBooth = () => {
    if (phaseRef.current !== "idle" || runningRef.current) return;
    sfx.unlock();
    sfx.click();
    engine?.pressButton();
    setBoothMode("interior");
    // in the plain HTML fallback the red button sits above the setup panel: bring it into view
    if (fallback) fallbackScrollRef.current?.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  };
  const enterLabel =
    settings.people === 1 || link.connected
      ? "STEP UP TO THE RED BUTTON"
      : "TRY IT WITH DEMO GUESTS";
  const enterCta = (
    <button
      type="button"
      className={`pb-btn-${link.connected ? "red" : "gold"} pb-enter-booth`}
      onClick={enterBooth}
      disabled={joining || phase !== "idle" || !slots}
    >
      {enterLabel}
      <ArrowRight size={15} strokeWidth={2.8} aria-hidden="true" />
    </button>
  );

  const plaque = anchors.plaque;
  // the setup panel is rich: only a comfortably large plaque can host the two-column layout,
  // otherwise the same content becomes a scrollable sheet at the top of the screen
  const compactInvite = !!plaque && (plaque.h < 430 || plaque.w < 760);

  /* ---- interior (shooting) overlay pieces ---- */
  const btnAnchor = anchors.button;
  const dockMode = !!btnAnchor && btnAnchor.w < 70;
  const tinyScreens = !!anchors.screen0 && anchors.screen0.w < 140;
  const showInterior = phase !== "idle" || boothMode === "interior";
  const plaqueText =
    phase === "shooting"
      ? countdown
        ? `PHOTO ${Math.min(round + 1, photoCount)} OF ${photoCount} · SMILE IN ${countdown}`
        : `PHOTO ${Math.min(round + 1, photoCount)} OF ${photoCount} · LOOK AT THE LENS`
      : phase === "finishing"
        ? finishingNote
          ? finishingNote.toUpperCase()
          : `ALL ${peopleWord(photoCount)} PHOTOS TAKEN — PRINTING…`
        : `${style.name.toUpperCase()} · ${settings.people} ${settings.people === 1 ? "PERSON" : "PEOPLE"} · PRESS GO`;

  const bigButton = (
    <button
      type="button"
      className={`pb-redbutton pb-redbutton-css${canStart() ? " ready" : ""}`}
      disabled={!canStart()}
      onClick={onGo}
      aria-label={
        waitingHost
          ? "Waiting for the host to start"
          : canStart()
            ? "Start the photo session"
            : phase === "idle"
              ? "Waiting for cameras to be ready"
              : "Photo session in progress"
      }
    >
      <span className="well" aria-hidden="true" />
      <span className="dome" aria-hidden="true">
        {phase === "idle" ? (waitingHost ? "…" : "GO") : "…"}
      </span>
    </button>
  );

  const screenOverlays = (
    <>
      {Array.from({ length: livePeople }, (_, i) => {
        const a = anchors[`screen${i}`];
        if (!a) return null;
        const slot = slots?.[i];
        const label = slot ? slot.status : loading ? "Starting" : "No feed";
        return (
          <div key={i} className="pb-screen-hit" style={anchorStyle(anchors, `screen${i}`)} aria-hidden="true">
            {tinyScreens ? (
              <span className={`pb-screen-dot${chipClass(slot?.kind)}`} />
            ) : (
              <>
                <span className={`pb-screen-chip${chipClass(slot?.kind)}`}>
                  <i aria-hidden="true" />
                  {label}
                </span>
                <span className="pb-screen-tag">{seatTitle(i)}</span>
              </>
            )}
          </div>
        );
      })}
      {!tinyScreens && anchors.smallPlaque && (
        <div className="pb-small-plaque-txt" style={anchorStyle(anchors, "smallPlaque")} aria-hidden="true">
          {plaqueText}
        </div>
      )}
    </>
  );

  /* ---- overlays shared by the 3D layout and the no-WebGL fallback layout ---- */
  const overlays = (
    <>
      {/* film strip of photos taken so far (only once shooting) */}
      <AnimatePresence>
        {shots.length > 0 && (
          <motion.div
            className="pb-mini-strip"
            initial={{ opacity: 0, x: 24, rotate: 8 }}
            animate={{ opacity: 1, x: 0, rotate: 2 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ type: "spring", stiffness: 260, damping: 24 }}
            aria-hidden="true"
          >
            {Array.from({ length: photoCount }, (_, i) =>
              shots[i] ? <MiniShot key={i} photo={shots[i]} /> : <span key={i} className="slot-empty" />,
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 5 → 1 countdown */}
      <AnimatePresence>
        {countdown !== null && (
          <motion.div
            className="pb-countdown"
            key={countdown}
            role="timer"
            aria-label={`Photo in ${countdown}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <motion.div
              className="pb-countdown-ring"
              aria-hidden="true"
              initial={reduced ? { scale: 1, opacity: 1 } : { scale: 0.72, opacity: 0 }}
              animate={reduced ? { scale: 1, opacity: 1 } : { scale: 1.14, opacity: 1 }}
              exit={reduced ? { opacity: 0 } : { scale: 1.34, opacity: 0 }}
              transition={{ duration: 0.9, ease: "easeOut" }}
            />
            <motion.span
              className={`pb-countdown-num${countdown === 1 ? " last" : ""}`}
              aria-hidden="true"
              initial={reduced ? { opacity: 0 } : { scale: 1.75, opacity: 0 }}
              animate={reduced ? { opacity: 1 } : { scale: 1, opacity: 1 }}
              exit={reduced ? { opacity: 0 } : { scale: 0.5, opacity: 0 }}
              transition={{ type: "spring", stiffness: 430, damping: 20, mass: 0.7 }}
            >
              {countdown}
            </motion.span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* white flash */}
      {flashAt > 0 && <div key={flashAt} className="pb-flash" aria-hidden="true" />}
    </>
  );

  const inviteHead = (
    <>
      <h1 className="pb-plaque-title">{inviteTitle}</h1>
      <div className="pb-plaque-sub">{inviteSub}</div>
      {!isGuest && link.status !== "joining" && (
        <div className="pb-code-row">
          <div className="pb-code-plate" aria-label={`Booth code ${link.code}`}>
            {link.code}
          </div>
          {copyButton}
        </div>
      )}
      {isGuest && link.connected && (
        <div className="pb-code-row">
          <div className="pb-code-plate" aria-label={`Booth code ${link.code}`}>
            {link.code}
          </div>
        </div>
      )}
    </>
  );
  const inviteFoot = (
    <>
      <p className="pb-invite-note">{inviteNote}</p>
      {statusNode}
      {joinForm}
      <div className="pb-invite-cta">{enterCta}</div>
    </>
  );
  /* two columns for the big 3D plaque: invite + join on the left, session setup on the right */
  const inviteWideBody = (
    <div className="pb-invite-cols">
      <div className="pb-invite-main">
        {inviteHead}
        {inviteFoot}
      </div>
      <div className="pb-invite-side">{setupPanel}</div>
    </div>
  );
  /* one column for the compact sheet and the no-WebGL fallback */
  const inviteStackBody = (
    <>
      {inviteHead}
      {setupPanel}
      {inviteFoot}
    </>
  );

  /* ---- no 3D (WebGL off): one plain HTML booth with live feeds, red button and pairing ---- */
  if (fallback) {
    return (
      <div className="pb-booth pb-booth-fallback" ref={fallbackScrollRef}>
        <div className="pb-fallback-scroll">
          <div className="pb-brass pb-interior-frame">
            <div className="pb-enamel pb-interior-body">
              <div className={`pb-interior-screens n${livePeople}`} aria-label="Live camera wall">
                {Array.from({ length: livePeople }, (_, i) => {
                  const slot = slots?.[i];
                  return (
                    <div key={i} className="pb-interior-screen">
                      <div className="pb-interior-feed">
                        {slot ? (
                          <FeedView slot={slot} />
                        ) : (
                          <span className="pb-interior-nofeed">
                            {loading ? "Waking up the camera…" : "No feed"}
                          </span>
                        )}
                      </div>
                      <span className="pb-interior-cam">
                        {seatTitle(i)}
                        {slot ? ` · ${slot.status}` : ""}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="pb-interior-dock-row pb-fallback-controls">
                {bigButton}
                <div className="pb-interior-dock-text">
                  <div className="pb-counter-label">{counterLabel}</div>
                  <div className="pb-feed-note" role="status">
                    {feedNote}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {phase === "idle" && (
            <div className="pb-brass pb-invite-fallback">
              <div className="pb-enamel pb-invite-stack">
                {inviteStackBody}
              </div>
            </div>
          )}

          {/* accessible progress for assistive tech */}
          <p className="sr-only" role="status" aria-live="polite">
            {phase === "shooting"
              ? `${roundText}. ${countdown ? `Photo in ${countdown}` : "Smile!"}`
              : counterLabel}
          </p>
        </div>
        {overlays}
      </div>
    );
  }

  /* ---- 3D stage: sparse HTML controls laid over their 3D counterparts ---- */
  return (
    <div className="pb-booth">
      {phase === "idle" && boothMode !== "interior" && (
        <>
          {plaque && !compactInvite && (
            <div className="pb-invite-wide" style={anchorStyle(anchors, "plaque", { pad: 1 })}>
              <div className="pb-invite-inner">{inviteWideBody}</div>
            </div>
          )}

          {compactInvite && plaque && (
            <div
              className="pb-booth-sheet pb-setup-sheet"
              style={{
                top: `${Math.max(8, Math.round(plaque.y - 16))}px`,
                maxHeight: `calc(100dvh - ${Math.max(8, Math.round(plaque.y - 16))}px - 10px)`,
              }}
            >
              <div className="pb-invite-stack">{inviteStackBody}</div>
            </div>
          )}

          {!plaque && (
            <div
              className="pb-booth-sheet pb-setup-sheet"
              style={{ top: "12px", maxHeight: "calc(100dvh - 24px)" }}
            >
              <div className="pb-invite-stack">{inviteStackBody}</div>
            </div>
          )}
        </>
      )}

      {showInterior && (
        <>
          {screenOverlays}

          {phase === "idle" && (
            <button
              type="button"
              className="pb-btn-ghost pb-interior-back"
              onClick={() => {
                sfx.unlock();
                sfx.click();
                setBoothMode("invite");
              }}
            >
              <SlidersHorizontal size={14} strokeWidth={2.6} aria-hidden="true" />
              SETUP &amp; INVITE
            </button>
          )}

          {anchors.feedNote && !dockMode && (
            <div
              className="pb-feed-note pb-feed-note-anchored"
              style={anchorStyle(anchors, "feedNote", { pad: 4 })}
              role="status"
            >
              {feedNote}
            </div>
          )}

          {btnAnchor && !dockMode && (
            <>
              <button
                type="button"
                className={`pb-redbutton pb-redbutton-hit${canStart() ? " ready" : ""}`}
                style={anchorStyle(anchors, "button", { pad: 2, minW: 48, minH: 48 })}
                disabled={!canStart()}
                onClick={onGo}
                aria-label={
                  waitingHost
                    ? "Waiting for the host to start"
                    : canStart()
                      ? "Start the photo session"
                      : phase === "idle"
                        ? "Waiting for cameras to be ready"
                        : "Photo session in progress"
                }
              >
                {!canStart() && <span className="pb-redbutton-dim" aria-hidden="true" />}
                <span className="pb-redbutton-label" aria-hidden="true">
                  {phase === "idle" ? (waitingHost ? "…" : "GO") : "…"}
                </span>
              </button>
              <div
                className="pb-counter-label pb-counter-label-anchored"
                style={{
                  left: `${Math.round(btnAnchor.x + btnAnchor.w / 2)}px`,
                  top: `${Math.round(btnAnchor.y + btnAnchor.h + 10)}px`,
                }}
              >
                {counterLabel}
              </div>
            </>
          )}

          {dockMode && (
            <div className="pb-interior-dock">
              <div className="pb-interior-dock-row">
                {bigButton}
                <div className="pb-interior-dock-text">
                  <div className="pb-counter-label">{counterLabel}</div>
                  <div className="pb-feed-note" role="status">
                    {feedNote}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* accessible progress for assistive tech */}
          <p className="sr-only" role="status" aria-live="polite">
            {phase === "shooting" ? `${roundText}. ${countdown ? `Photo in ${countdown}` : "Smile!"}` : counterLabel}
          </p>
        </>
      )}

      {overlays}
    </div>
  );
}
