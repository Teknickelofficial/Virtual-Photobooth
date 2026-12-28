import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Copy, RefreshCw } from "lucide-react";
import type { FeedSlot } from "./cameras";
import { useCameraFeeds } from "./cameras";
import { sfx } from "./sound";
import {
  PHOTO_COUNT,
  captureComposite,
  copyText,
  randomBoothCode,
  renderBaseStrip,
} from "./strip";
import { FeedView } from "./ui";

type Phase = "idle" | "shooting" | "finishing";
type CopyState = "idle" | "copied" | "failed";

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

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
  if (kind === "camera") return " real";
  if (kind === "shared") return " shared";
  return "";
}

/**
 * Scene 2 — inside the booth. Invite plaque with the booth code, the two live camera screens
 * side by side, and the big red button that starts four photos with a 5-second countdown each.
 */
export function Booth({
  onComplete,
  notify,
}: {
  onComplete: (base: HTMLCanvasElement) => void;
  notify: (message: string) => void;
}) {
  const { loading, slots, notice, retry } = useCameraFeeds(true);
  const [code] = useState(randomBoothCode);
  const [copied, setCopied] = useState<CopyState>("idle");
  const [phase, setPhase] = useState<Phase>("idle");
  const [round, setRound] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [shots, setShots] = useState<HTMLCanvasElement[]>([]);
  const [flashAt, setFlashAt] = useState(0);
  const copyTimer = useRef(0);
  const alive = useRef(true);
  const reduced = useReducedMotion() ?? false;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(copyTimer.current);
    };
  }, []);

  const copyCode = async () => {
    sfx.unlock();
    sfx.click();
    const ok = await copyText(code);
    window.clearTimeout(copyTimer.current);
    if (ok) {
      setCopied("copied");
      notify(`Booth code ${code} copied!`);
      copyTimer.current = window.setTimeout(() => setCopied("idle"), 2200);
    } else {
      setCopied("failed");
      notify("Couldn't copy automatically — select the code and copy it.");
      copyTimer.current = window.setTimeout(() => setCopied("idle"), 2600);
    }
  };

  const start = async () => {
    if (!slots || phase !== "idle") return;
    sfx.unlock();
    sfx.click();
    setPhase("shooting");
    setShots([]);
    const taken: HTMLCanvasElement[] = [];

    for (let i = 0; i < PHOTO_COUNT; i++) {
      setRound(i);
      setCountdown(null);
      await sleep(700);
      if (!alive.current) return;

      // 5-second countdown, one tick per second, the last tick a little higher
      for (let n = 5; n >= 1; n--) {
        setCountdown(n);
        sfx.tick(n === 1);
        await sleep(1000);
        if (!alive.current) return;
      }
      setCountdown(null);
      sfx.shutter();
      setFlashAt(performance.now());
      taken.push(captureComposite(slots));
      setShots([...taken]);
      await sleep(520);
      if (!alive.current) return;
    }

    setPhase("finishing");
    sfx.chime();
    await sleep(1250);
    if (!alive.current) return;
    try {
      await document.fonts.ready;
    } catch {
      /* fonts unavailable: fall back to system serif */
    }
    if (!alive.current) return;
    onComplete(renderBaseStrip(taken));
  };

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
    slots[0].kind === "shared" ? (
      <span>Only one camera was found, so both screens show it — the left half of each photo comes from camera 1 and the right half from camera 2.</span>
    ) : (
      <span>Both cameras are live: camera 1 fills the left half of every photo, camera 2 the right half.</span>
    )
  ) : null;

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
                    <h1 className="pb-plaque-title">INVITE YOUR PARTNER</h1>
                    <div className="pb-plaque-sub">SHARE BOOTH CODE</div>
                    <div className="pb-code-plate" aria-label={`Booth code ${code}`}>
                      {code}
                    </div>
                    <button type="button" className="pb-btn-gold" onClick={() => void copyCode()}>
                      {copied === "copied" ? (
                        <Check size={16} strokeWidth={3} aria-hidden="true" />
                      ) : (
                        <Copy size={15} strokeWidth={2.8} aria-hidden="true" />
                      )}
                      {copied === "copied" ? "COPIED!" : "COPY CODE"}
                    </button>
                    <p className="pb-invite-note">
                      {copied === "failed"
                        ? "Copy didn't work automatically — select the code and copy it."
                        : "Send this code to join the same booth"}
                    </p>
                    <p className="pb-invite-foot">VIRTUAL PHOTOBOOTH</p>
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
              onClick={() => void start()}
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
