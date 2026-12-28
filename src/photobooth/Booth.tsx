import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Copy, RefreshCw } from "lucide-react";
import type { BoothLink } from "./boothLink";
import { useBoothLink } from "./boothLink";
import type { CameraFeeds, FeedSlot } from "./cameras";
import { createDemoSlot, createStreamSlot, useCameraFeeds } from "./cameras";
import { sfx } from "./sound";
import { PHOTO_COUNT, captureComposite, copyText, renderBaseStrip } from "./strip";
import { FeedView } from "./ui";

type Phase = "idle" | "shooting" | "finishing";
type CopyState = "idle" | "copied" | "failed";

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/* Shoot timeline (ms from the session start). Both paired devices run the exact same timeline
 * from the same epoch-ms timestamp, so countdowns and flashes stay in step on both screens. */
const SETTLE_MS = 700;
const TICK_MS = 1000;
const PAUSE_MS = 520;
const ROUND_MS = SETTLE_MS + 5 * TICK_MS + PAUSE_MS; // 6220
const SHOT_AT_MS = SETTLE_MS + 5 * TICK_MS; // 5700 into each round
const OUTRO_MS = 1250;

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
  if (kind === "shared") return " shared";
  return "";
}

type Overlay = { local?: FeedSlot; localDemo?: FeedSlot; remote?: FeedSlot; remoteDemo?: FeedSlot };

/**
 * The two screens' feeds. Solo, these are the local camera feeds from `useCameraFeeds`. While
 * paired with a partner, the host always fills the left screen (camera 1) and the guest the right
 * screen (camera 2) — on BOTH devices — so the strip comes out the same on both sides.
 */
function useBoothSlots(cams: CameraFeeds, link: BoothLink): [FeedSlot, FeedSlot] | null {
  const paired = link.connected;
  const role = link.role;
  const { slots: base, localStream } = cams;
  const remote = link.remoteStream;
  const [overlay, setOverlay] = useState<Overlay | null>(null);

  useEffect(() => {
    if (!paired) {
      setOverlay(null);
      return;
    }
    const disposers: (() => void)[] = [];
    const onDispose = (fn: () => void) => {
      disposers.push(fn);
    };
    const localIdx: 0 | 1 = role === "host" ? 0 : 1;
    const remoteIdx: 0 | 1 = role === "host" ? 1 : 0;
    const next: Overlay = {};
    if (localStream) {
      const made = createStreamSlot(localStream, localIdx, "partner", "Live · you");
      next.local = made.slot;
      disposers.push(made.dispose);
    } else {
      next.localDemo = createDemoSlot(localIdx, onDispose);
    }
    if (remote) {
      const made = createStreamSlot(remote, remoteIdx, "partner", "Live · partner");
      next.remote = made.slot;
      disposers.push(made.dispose);
    } else {
      // no video from the partner (no camera on their device, or the call is still connecting)
      next.remoteDemo = createDemoSlot(remoteIdx, onDispose, "Partner · demo");
    }
    setOverlay(next);
    return () => {
      while (disposers.length) disposers.pop()!();
    };
  }, [paired, role, localStream, remote]);

  return useMemo(() => {
    if (!paired) return base;
    if (!overlay) return null;
    const localIdx: 0 | 1 = role === "host" ? 0 : 1;
    const remoteIdx: 0 | 1 = role === "host" ? 1 : 0;
    const arr: [FeedSlot, FeedSlot] = [null as unknown as FeedSlot, null as unknown as FeedSlot];
    arr[localIdx] = (overlay.local ?? overlay.localDemo)!;
    arr[remoteIdx] = (overlay.remote ?? overlay.remoteDemo)!;
    return arr;
  }, [paired, base, overlay, role]);
}

/**
 * Scene 2 — inside the booth. Invite plaque with the booth code (and a field to join a partner's
 * booth), the two live camera screens side by side, and the big red button that starts four photos
 * with a 5-second countdown each. When two devices are paired with the code, each screen shows one
 * person's camera and both booths shoot at the same moments.
 */
export function Booth({
  onComplete,
  notify,
}: {
  onComplete: (base: HTMLCanvasElement) => void;
  notify: (message: string) => void;
}) {
  const cams = useCameraFeeds(true);
  const { loading, notice, retry, localStream } = cams;
  const alive = useRef(true);
  const slotsRef = useRef<[FeedSlot, FeedSlot] | null>(null);

  const startRef = useRef<(at?: number) => void>(() => {});
  const link = useBoothLink(localStream, (at) => startRef.current(at));
  const slots = useBoothSlots(cams, link);

  const [copied, setCopied] = useState<CopyState>("idle");
  const [phase, setPhase] = useState<Phase>("idle");
  const [round, setRound] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [shots, setShots] = useState<HTMLCanvasElement[]>([]);
  const [flashAt, setFlashAt] = useState(0);
  const [joinText, setJoinText] = useState("");
  const [joinError, setJoinError] = useState("");
  const copyTimer = useRef(0);
  const runningRef = useRef(false);
  const reduced = useReducedMotion() ?? false;
  const joinId = useId();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(copyTimer.current);
    };
  }, []);

  useEffect(() => {
    slotsRef.current = slots;
  }, [slots]);

  const copyCode = async () => {
    sfx.unlock();
    sfx.click();
    const ok = await copyText(link.code);
    window.clearTimeout(copyTimer.current);
    if (ok) {
      setCopied("copied");
      notify(`Booth code ${link.code} copied!`);
      copyTimer.current = window.setTimeout(() => setCopied("idle"), 2200);
    } else {
      setCopied("failed");
      notify("Couldn't copy automatically — select the code and copy it.");
      copyTimer.current = window.setTimeout(() => setCopied("idle"), 2600);
    }
  };

  const submitJoin = (e: FormEvent) => {
    e.preventDefault();
    if (link.status === "joining") return;
    sfx.unlock();
    sfx.click();
    const err = link.join(joinText);
    setJoinError(err ?? "");
  };

  const leavePartner = () => {
    sfx.click();
    setJoinError("");
    setJoinText("");
    link.leave();
  };

  /** Runs the whole photo session on an absolute timeline anchored at `startAt` (epoch ms). */
  const runSession = async (startAt: number) => {
    setPhase("shooting");
    setRound(0);
    setCountdown(null);
    setShots([]);
    const taken: HTMLCanvasElement[] = [];
    const waitUntil = async (at: number) => {
      const d = at - Date.now();
      if (d > 0) await sleep(d);
    };

    for (let i = 0; i < PHOTO_COUNT; i++) {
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
      if (current) taken.push(captureComposite(current));
      setShots([...taken]);

      await waitUntil(roundStart + ROUND_MS);
      if (!alive.current) return;
    }

    setPhase("finishing");
    sfx.chime();
    await waitUntil(startAt + PHOTO_COUNT * ROUND_MS + OUTRO_MS);
    if (!alive.current) return;
    try {
      await document.fonts.ready;
    } catch {
      /* fonts unavailable: fall back to system serif */
    }
    if (!alive.current) return;

    if (taken.length === PHOTO_COUNT) {
      onComplete(renderBaseStrip(taken));
      return;
    }
    // the feeds weren't ready on every shot (e.g. a partner joined mid-session): let them retry
    runningRef.current = false;
    setPhase("idle");
    setCountdown(null);
    setShots([]);
  };

  /**
   * Start the session. With no argument this device pressed the red button: if a partner is
   * connected, both booths are told the same start timestamp. With `at`, the partner pressed it.
   */
  const start = (at?: number) => {
    if (runningRef.current || !slotsRef.current) return;
    sfx.unlock();
    const external = typeof at === "number" && Number.isFinite(at);
    const startAt = external
      ? Math.max(at, Date.now() + 60)
      : Date.now() + (link.connected ? 450 : 60);
    if (!external) {
      sfx.click();
      if (link.connected) link.sendStart(startAt);
    }
    runningRef.current = true;
    void runSession(startAt);
  };
  startRef.current = start;

  const roundText = `PHOTO ${Math.min(round + 1, PHOTO_COUNT)} OF ${PHOTO_COUNT}`;
  const counterLabel =
    phase === "idle"
      ? "PRESS THE RED BUTTON WHEN YOU ARE BOTH READY"
      : phase === "shooting"
        ? `HOLD STILL — ${roundText}`
        : "ALL FOUR PHOTOS TAKEN — PRINTING…";

  const feedNote = loading ? (
    <span>Waking up the cameras…</span>
  ) : notice ? (
    <>
      <span>{notice}</span>
      <button type="button" className="pb-retry" onClick={() => { sfx.click(); retry(); }}>
        <RefreshCw size={12} strokeWidth={2.8} aria-hidden="true" style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />
        Try cameras again
      </button>
    </>
  ) : slots ? (
    link.connected ? (
      <span>
        {link.role === "host"
          ? "Partner connected — you fill camera 1 (left), your partner fills camera 2 (right)."
          : "Partner connected — you fill camera 2 (right), your partner fills camera 1 (left)."}
      </span>
    ) : slots[0].kind === "shared" ? (
      <span>Only one camera was found, so both screens show it — the left half of each photo comes from camera 1 and the right half from camera 2.</span>
    ) : (
      <span>Both cameras are live: camera 1 fills the left half of every photo, camera 2 the right half.</span>
    )
  ) : null;

  /* ---- invite plaque: what it says depends on whether a partner is connected ---- */
  const isGuest = link.role === "guest";
  const joining = isGuest && link.status === "joining";
  const inviteTitle = link.connected
    ? "PARTNER CONNECTED"
    : joining
      ? "JOINING BOOTH…"
      : "INVITE YOUR PARTNER";
  const inviteSub = link.connected
    ? isGuest
      ? "YOU JOINED THIS BOOTH"
      : "YOUR PARTNER JOINED"
    : "SHARE BOOTH CODE";
  const inviteNote = link.connected
    ? isGuest
      ? "You're in your partner's booth — say hi to each other!"
      : "You're both in the same booth now — say hi!"
    : joining
      ? "Looking for your partner's booth…"
      : isGuest
        ? "Enter your partner's code below to join their booth"
        : copied === "failed"
          ? "Copy didn't work automatically — select the code and copy it."
          : "Send this code to join the same booth";

  return (
    <div className="pb-scene pb-room">
      <div className="pb-room-inner">
        <div className="pb-room-curtain" aria-hidden="true">
          <div className="pb-curtain-rod" />
          <div className="pb-curtain" />
        </div>

        {/* top: invite plaque, swapped for the shooting plaque once the session begins */}
        <div className="pb-room-top">
          <AnimatePresence mode="wait" initial={false}>
            {phase === "idle" ? (
              <motion.div
                key="invite"
                className="pb-invite-plaque"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.22 }}
              >
                <div className="pb-brass">
                  <div className="pb-enamel">
                    <h1 className="pb-plaque-title">{inviteTitle}</h1>
                    <div className="pb-plaque-sub">{inviteSub}</div>

                    <div className="pb-code-row">
                      <div className="pb-code-plate" aria-label={`Booth code ${link.code}`}>
                        {link.code}
                      </div>
                      {!link.connected && !isGuest && (
                        <button type="button" className="pb-btn-gold pb-code-copy" onClick={() => void copyCode()}>
                          {copied === "copied" ? (
                            <Check size={16} strokeWidth={3} aria-hidden="true" />
                          ) : (
                            <Copy size={15} strokeWidth={2.8} aria-hidden="true" />
                          )}
                          {copied === "copied" ? "COPIED!" : "COPY CODE"}
                        </button>
                      )}
                    </div>

                    <p className="pb-invite-note">{inviteNote}</p>

                    {link.message ? (
                      <p className="pb-invite-warn" role="status">{link.message}</p>
                    ) : link.status === "waiting" ? (
                      <p className="pb-invite-wait" role="status">
                        <i aria-hidden="true" />
                        Waiting for your partner to join…
                      </p>
                    ) : null}

                    {link.connected ? (
                      <button type="button" className="pb-link-leave" onClick={leavePartner}>
                        LEAVE BOOTH
                      </button>
                    ) : (
                      <form className="pb-join" onSubmit={submitJoin}>
                        <label className="pb-join-label" htmlFor={joinId}>
                          GOT YOUR PARTNER&apos;S CODE?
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
                            placeholder="BOOTH-0000"
                            autoComplete="off"
                            autoCapitalize="characters"
                            autoCorrect="off"
                            spellCheck={false}
                            maxLength={14}
                            enterKeyHint="go"
                          />
                          <button type="submit" className="pb-btn-gold pb-join-btn" disabled={joining}>
                            {joining ? "JOINING…" : "JOIN"}
                          </button>
                        </div>
                        {joinError ? (
                          <p className="pb-join-error" role="alert">{joinError}</p>
                        ) : null}
                      </form>
                    )}
                  </div>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="shoot"
                className="pb-shoot-plaque"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.22 }}
              >
                <div className="pb-brass">
                  <div className="pb-enamel">
                    <span className="pb-shoot-round">{roundText}</span>
                    <span className="pb-shoot-title">
                      {phase === "finishing" ? "PRINTING YOUR STRIP…" : "SMILE! HERE COMES THE FLASH"}
                    </span>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* the two live screens */}
        <div className="pb-booth-mid">
          <div className="pb-lamps" aria-hidden="true">
            <div className="pb-lamp" />
            <div className="pb-lamp" />
          </div>

          <div className="pb-screens">
            {[0, 1].map((i) => {
              const slot = slots?.[i];
              return (
                <div className="pb-screen-frame" key={i}>
                  <div className="pb-screen">
                    {slot ? <FeedView slot={slot} /> : null}
                    <span className={`pb-screen-chip${chipClass(slot?.kind)}`}>
                      <i aria-hidden="true" />
                      {slot ? slot.status : "Starting"}
                    </span>
                    <span className="pb-screen-tag">CAMERA {i + 1}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <p className="pb-feed-note" role="status">
            {feedNote}
          </p>
        </div>

        {/* counter with the big red button */}
        <div className="pb-counter">
          <div className="pb-counter-ledge">
            <button
              type="button"
              className={`pb-redbutton${slots && phase === "idle" ? " ready" : ""}`}
              disabled={!slots || phase !== "idle"}
              onClick={() => start()}
              aria-label={
                slots && phase === "idle"
                  ? "Start the photo session"
                  : phase === "idle"
                    ? "Waiting for the camera"
                    : "Photo session in progress"
              }
            >
              <span className="well" aria-hidden="true" />
              <span className="dome" aria-hidden="true">
                {phase === "idle" ? "GO" : "…"}
              </span>
            </button>
            <div className="pb-counter-label">{counterLabel}</div>
          </div>
          <span className="pb-tag">{PHOTO_COUNT} PHOTOS · 5-SECOND COUNTDOWN</span>
        </div>

        {/* film strip of photos taken so far */}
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
              {Array.from({ length: PHOTO_COUNT }, (_, i) =>
                shots[i] ? <MiniShot key={i} photo={shots[i]} /> : <span key={i} className="slot-empty" />,
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* white flash */}
        {flashAt > 0 && <div key={flashAt} className="pb-flash" aria-hidden="true" />}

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
      </div>
    </div>
  );
}
