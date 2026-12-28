import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { sfx } from "./sound";

/**
 * Scene 3 — the strip slides out of the brass dispenser slot with a stepper-motor whir,
 * then flutters to a stop. Clicking it carries it over to the customizing table.
 */
export function Dispense({ base, onTake }: { base: HTMLCanvasElement; onTake: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion() ?? false;
  const dur = reduced ? 0.45 : 2.9;
  const [out, setOut] = useState(false);
  const outRef = useRef(false);

  // paint the strip onto the canvas that sits in the slot
  useEffect(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    c.width = base.width;
    c.height = base.height;
    ctx.drawImage(base, 0, 0);
  }, [base]);

  // printer whir + the soft "flop" when the strip finishes
  useEffect(() => {
    let stop: (() => void) | undefined;
    if (!reduced) stop = sfx.printer(dur);
    else sfx.click();
    const t = window.setTimeout(
      () => {
        outRef.current = true;
        setOut(true);
        sfx.flutter();
      },
      dur * 1000 + 60,
    );
    return () => {
      window.clearTimeout(t);
      stop?.();
    };
  }, [dur, reduced]);

  const take = () => {
    if (!outRef.current) return;
    sfx.click();
    onTake();
  };

  return (
    <div className="pb-scene pb-dispenser-scene">
      <div className="pb-dispenser-title">
        <h2>FRESH FROM THE DARKROOM</h2>
        <p>{out ? "All four photos are printed — your strip is ready to decorate." : "Hold tight, your strip is printing…"}</p>
      </div>

      <div className="pb-dispenser">
        <div className="pb-slot-frame" aria-hidden="true">
          <div className="pb-slot-well">
            <div className="pb-slot-mouth" />
          </div>
        </div>

        <motion.button
          type="button"
          className="pb-slot-strip clickable"
          disabled={!out}
          onClick={take}
          aria-label={out ? "Decorate your photo strip" : "Your photo strip is printing"}
          initial={{
            clipPath: reduced ? "inset(-48px -48px -48px -48px)" : "inset(-48px -48px 100% -48px)",
          }}
          animate={{ clipPath: "inset(-48px -48px -48px -48px)" }}
          transition={{ duration: dur, ease: [0.32, 0.06, 0.3, 1] }}
        >
          <canvas ref={canvasRef} aria-hidden="true" />
        </motion.button>

        <p className="pb-dispense-hint" role="status">
          {out ? "CLICK YOUR STRIP TO DECORATE IT" : "PRINTING…"}
        </p>
      </div>
    </div>
  );
}
