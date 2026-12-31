import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useReducedMotion } from "motion/react";
import { sfx } from "./sound";
import { useStage, useStageFallback } from "../three/Stage";

/**
 * Scene 1 — the photobooth on the street (rendered by the 3D stage). The whole kiosk is one big
 * hotspot: clicking it walks the camera through the curtain and into the booth.
 *
 * When the stage has no anchors (3D unavailable, or still warming up) a plain brass plaque with a
 * "Step inside" button takes its place, so the lobby is always usable.
 */
export function Lobby({ onEnter }: { onEnter: () => void }) {
  const { engine, anchors, failed } = useStage();
  const fallback = useStageFallback(!!anchors.kiosk);
  const reduced = useReducedMotion() ?? false;
  const [opening, setOpening] = useState(false);
  const timers = useRef<number[]>([]);
  const openingRef = useRef(false);

  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
      timers.current = [];
    },
    [],
  );

  const enter = () => {
    if (openingRef.current) return;
    openingRef.current = true;
    sfx.unlock();
    sfx.click();
    sfx.curtain();
    setOpening(true);
    const dur = reduced ? 160 : 1250;
    if (!reduced) {
      [360, 780].forEach((t) => timers.current.push(window.setTimeout(() => sfx.step(), t)));
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      onEnter();
    };
    if (engine && !failed) {
      engine.playLobbyEnter(dur, finish);
      // safety net in case the engine is disposed or loses its context mid-walk
      timers.current.push(window.setTimeout(finish, dur + 900));
    } else {
      timers.current.push(window.setTimeout(finish, reduced ? 120 : 320));
    }
  };

  const kiosk = anchors.kiosk;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const sideCallout = vw >= 960;

  let calloutStyle: CSSProperties | undefined;
  if (kiosk) {
    calloutStyle = sideCallout
      ? {
          left: `${Math.max(16, Math.round(kiosk.x - 268))}px`,
          top: `${Math.round(kiosk.y + kiosk.h * 0.24)}px`,
          width: "236px",
        }
      : {
          left: "12px",
          top: `${Math.max(8, Math.round(kiosk.y - 72))}px`,
          width: "calc(100vw - 24px)",
        };
  }

  return (
    <div className={`pb-lobby${opening ? " leaving" : ""}`}>
      {kiosk && (
        <>
          <button
            type="button"
            className={`pb-kiosk-hit${opening ? " opening" : ""}`}
            style={{
              left: `${Math.round(kiosk.x - 4)}px`,
              top: `${Math.round(kiosk.y - 4)}px`,
              width: `${Math.round(kiosk.w + 8)}px`,
              height: `${Math.round(kiosk.h + 8)}px`,
            }}
            onClick={enter}
            disabled={opening}
            aria-label="Click the photobooth to enter"
          >
            <span className="pb-kiosk-hint">STEP INSIDE</span>
          </button>

          <div
            className={`pb-lobby-callout ${sideCallout ? "side" : "top"}`}
            style={calloutStyle}
            aria-hidden="true"
          >
            <span>Click the photobooth to enter</span>
          </div>

          {sideCallout && kiosk.x + kiosk.w + 170 < vw && (
            <svg
              className="pb-enter-arrow"
              style={{
                left: `${Math.round(kiosk.x + kiosk.w + 26)}px`,
                top: `${Math.round(kiosk.y + kiosk.h * 0.26)}px`,
                width: `${Math.round(Math.max(96, Math.min(170, vw - (kiosk.x + kiosk.w) - 70)))}px`,
              }}
              viewBox="0 0 150 60"
              fill="none"
              aria-hidden="true"
            >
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
          )}
        </>
      )}

      {!kiosk && fallback && (
        <div className="pb-lobby-fallback">
          <div className="pb-brass">
            <div className="pb-enamel pb-lobby-card">
              <div className="pb-lobby-kicker">A PHOTOBOOTH FOR ONE TO FOUR</div>
              <h1 className="pb-plaque-title pb-lobby-title">VIRTUAL PHOTOBOOTH</h1>
              <p className="pb-invite-note">
                Step in, pick a strip design, live filter and date stamp, take three or four photos
                and decorate your strip. Works solo or with up to four people on their own devices.
              </p>
              <button type="button" className="pb-btn-red pb-lobby-go" onClick={enter} disabled={opening}>
                {opening ? "WELCOME IN…" : "STEP INSIDE"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
