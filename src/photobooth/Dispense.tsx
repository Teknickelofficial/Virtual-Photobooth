import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { sfx } from "./sound";
import { getStyle } from "./styles";
import type { SessionSettings } from "./protocol";
import { anchorStyle, useStage, useStageFallback } from "../three/Stage";

const COUNT_WORD = ["", "one", "two", "three", "four"] as const;

/**
 * Scene 3 — the strip slides out of the brass dispenser slot with a stepper-motor whir.
 * The 3D stage renders the slot and the paper (driven by `engine.setPrintProgress`); the strip's
 * final resting place (`stripHit`) is the hotspot that carries it to the customising table.
 *
 * Without 3D anchors (WebGL off or still warming up) a plain clipped copy of the strip slides
 * out in the DOM instead.
 */
export function Dispense({
  base,
  settings,
  onTake,
}: {
  base: HTMLCanvasElement;
  settings: SessionSettings;
  onTake: () => void;
}) {
  const { engine, anchors } = useStage();
  const style = getStyle(settings.styleId);
  const printedCopy = `All ${COUNT_WORD[Math.max(1, Math.min(4, style.photoCount))]} photos are printed — your ${style.name} strip is ready to decorate.`;
  const reduced = useReducedMotion() ?? false;
  const [out, setOut] = useState(false);
  const outRef = useRef(false);
  const fallbackRef = useRef<HTMLCanvasElement>(null);
  const hasAnchors = !!anchors.stripHit;
  // only draw the plain HTML dispenser when 3D is really unavailable (not while the scene loads)
  const showFallback = useStageFallback(hasAnchors);

  /* the dispenser shows this strip as it prints */
  useEffect(() => {
    engine?.setStripCanvas(base);
  }, [engine, base]);

  /* paint the DOM fallback copy (only rendered when the 3D stage has no anchors) */
  useEffect(() => {
    const c = fallbackRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    c.width = 480;
    c.height = Math.round((480 * base.height) / base.width);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(base, 0, 0, c.width, c.height);
  }, [base, hasAnchors]);

  /* print animation: engine progress + sound + the moment the strip is ready to take */
  const durS = reduced ? 0.5 : 2.9;
  useEffect(() => {
    outRef.current = false;
    setOut(false);
    const dur = durS * 1000;
    let stop: (() => void) | undefined;
    if (!reduced) stop = sfx.printer(durS);
    else sfx.click();
    let raf = 0;
    let cancelled = false;
    const start = performance.now();
    const tick = (now: number) => {
      if (cancelled) return;
      const p = Math.min(1, (now - start) / dur);
      engine?.setPrintProgress(p);
      const c = fallbackRef.current;
      if (c) c.style.clipPath = `inset(0 0 ${Math.round((1 - p) * 1000) / 10}% 0)`;
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        outRef.current = true;
        setOut(true);
        sfx.flutter();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stop?.();
    };
  }, [durS, reduced, engine]);

  const take = () => {
    if (!outRef.current) return;
    sfx.unlock();
    sfx.click();
    onTake();
  };

  const slot = anchors.slot;
  const tightTop = !!slot && slot.y < 170;
  const hint = out ? "CLICK YOUR STRIP TO DECORATE IT" : "PRINTING…";

  return (
    <div className="pb-dispense">
      {hasAnchors ? (
        <>
          <div className={`pb-dispatch-head${tightTop ? " tight" : ""}`}>
            <h2>FRESH FROM THE DARKROOM</h2>
            <p>{out ? printedCopy : `Hold tight, your ${style.name} strip is printing…`}</p>
          </div>

          <button
            type="button"
            className={`pb-strip-hit${out ? " ready" : ""}`}
            style={anchorStyle(anchors, "stripHit", { pad: 2 })}
            disabled={!out}
            onClick={take}
            aria-label={out ? "Decorate your photo strip" : "Your photo strip is printing"}
          >
            <span className="pb-strip-hit-ring" aria-hidden="true" />
          </button>

          <p className="pb-dispense-hint" role="status">
            {out && <span className="pb-hint-pulse" aria-hidden="true" />}
            {hint}
          </p>
        </>
      ) : showFallback ? (
        <div className="pb-fallback-shell pb-dispense-fallback">
          <div className="pb-dispense-title">
            <h2>FRESH FROM THE DARKROOM</h2>
            <p>{out ? printedCopy : `Hold tight, your ${style.name} strip is printing…`}</p>
          </div>
          <button
            type="button"
            className={`pb-fallback-strip${out ? " ready" : ""}`}
            disabled={!out}
            onClick={take}
            aria-label={out ? "Decorate your photo strip" : "Your photo strip is printing"}
          >
            <canvas ref={fallbackRef} aria-hidden="true" />
          </button>
          <p className="pb-dispense-hint" role="status">
            {out && <span className="pb-hint-pulse" aria-hidden="true" />}
            {hint}
          </p>
        </div>
      ) : null}
    </div>
  );
}
