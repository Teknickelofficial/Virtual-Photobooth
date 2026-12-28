import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { sfx } from "./sound";

/**
 * Scene 1 — the photobooth on the street. Click it: the red curtain slides open on its brass rail,
 * a couple of footsteps sound, and the camera walks through the doorway into the booth.
 */
export function Lobby({ onEnter }: { onEnter: () => void }) {
  const [opening, setOpening] = useState(false);
  const reduced = useReducedMotion() ?? false;
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const enter = () => {
    if (opening) return;
    sfx.unlock();
    sfx.click();
    sfx.curtain();
    setOpening(true);
    const enterAt = reduced ? 180 : 1280;
    if (!reduced) {
      [340, 740].forEach((t) => timers.current.push(window.setTimeout(() => sfx.step(), t)));
    }
    timers.current.push(window.setTimeout(onEnter, enterAt));
  };

  return (
    <div className="pb-scene pb-street">
      <motion.div
        className="flex w-full flex-1 flex-col items-center justify-center px-4 pb-10 pt-4"
        animate={{ opacity: opening ? 0 : 1 }}
        transition={opening ? { delay: reduced ? 0.06 : 0.92, duration: 0.32 } : { duration: 0.3 }}
      >
        <div className="relative flex w-full max-w-[1020px] flex-col items-center justify-center md:block md:h-[min(80dvh,700px)]">
          <div className="pb-enter-callout">
            Click the photobooth to enter
            <svg className="pb-enter-arrow" viewBox="0 0 150 60" fill="none" aria-hidden="true">
              <path
                d="M146 20 C 114 6, 76 12, 34 32"
                stroke="currentColor"
                strokeWidth="6"
                strokeLinecap="round"
              />
              <path
                d="M54 12 L30 33 L58 42"
                stroke="currentColor"
                strokeWidth="6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <motion.button
            type="button"
            className="pb-kiosk-btn md:mx-auto"
            onClick={enter}
            aria-label="Click the photobooth to enter"
            whileHover={opening ? undefined : { scale: 1.028 }}
            whileTap={opening ? undefined : { scale: 0.985 }}
            transition={{ type: "spring", stiffness: 320, damping: 22 }}
          >
            <motion.div
              className="pb-kiosk"
              style={{ transformOrigin: "64% 54%" }}
              animate={
                opening
                  ? reduced
                    ? { scale: 1.06 }
                    : { scale: 2.15, y: "-7%" }
                  : { scale: 1, y: "0%" }
              }
              transition={{ duration: reduced ? 0.14 : 1.12, ease: [0.5, 0, 0.2, 1] }}
            >
              {/* hanging sign */}
              <div className="pb-sign">
                <div className="pb-sign-arms" aria-hidden="true" />
                <div className="pb-brass" style={{ padding: "1.5cqw", borderRadius: "2.2cqw" }}>
                  <div
                    className="pb-enamel pb-sign-text"
                    style={{ padding: "1.9cqw 2cqw 1.5cqw", borderRadius: "1cqw" }}
                  >
                    <span className="font-plaque block">VIRTUAL</span>
                    <span className="font-plaque block">PHOTOBOOTH</span>
                  </div>
                </div>
              </div>

              {/* kiosk body */}
              <div className="pb-kiosk-body">
                <div className="pb-door-sign">Have an awesome time!</div>
                <div className="pb-door-plate" aria-hidden="true" />

                {/* the doorway with the curtain */}
                <div className="pb-kiosk-door pb-door">
                  <div className="pb-door-backwall" aria-hidden="true" />
                  <div className="pb-door-lamp" aria-hidden="true" />
                  <motion.div
                    className="pb-door-glow"
                    animate={{ opacity: opening ? 0.95 : 0.3 }}
                    transition={{ duration: 0.8 }}
                    aria-hidden="true"
                  />
                  <motion.div
                    className="pb-curtain left"
                    initial={false}
                    animate={opening ? { x: "-14%", scaleX: 0.36 } : { x: "0%", scaleX: 1 }}
                    transition={{ duration: reduced ? 0.15 : 0.95, ease: [0.3, 0.08, 0.2, 1] }}
                  />
                  <motion.div
                    className="pb-curtain right"
                    initial={false}
                    animate={opening ? { x: "14%", scaleX: 0.36 } : { x: "0%", scaleX: 1 }}
                    transition={{ duration: reduced ? 0.15 : 0.95, ease: [0.3, 0.08, 0.2, 1] }}
                  />
                </div>
              </div>

              <div className="pb-kiosk-plaque font-plaque" aria-hidden="true">
                {opening ? "WELCOME IN" : "STEP RIGHT IN"}
              </div>
              <div className="pb-kiosk-base" aria-hidden="true" />
            </motion.div>
          </motion.button>
        </div>

        <div className="pb-floor-fade mt-2 w-full max-w-[1020px]" aria-hidden="true" />
      </motion.div>
    </div>
  );
}
