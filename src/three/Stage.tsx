/**
 * React glue for the persistent Three.js stage.
 *
 * `useStageEngine` owns the engine lifecycle (create once, switch sets, dispose on unmount) and
 * publishes the projected anchor rectangles. `StageProvider` / `useStage` hand the engine and the
 * anchors to the HTML overlays. When WebGL is missing the engine reports a failure and every
 * overlay falls back to its plain CSS layout instead of anchoring to 3D.
 */
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  PhotoboothEngine,
  type Anchors,
  type BoothMode,
  type StageQuality,
  type StageScene,
} from "./engine";

export type StageContextValue = {
  engine: PhotoboothEngine | null;
  /** anchors for the scene that is currently on screen (empty until the 3D set has settled) */
  anchors: Anchors;
  quality: StageQuality | null;
  /** the 3D stage could not start (or lost its context): overlays must use their HTML fallback */
  failed: boolean;
  failureMessage: string;
  /**
   * The 3D stage is alive but the anchors for the current scene have not arrived yet (engine is
   * starting up, or the scene just changed). Overlays should hold off on rendering their HTML
   * fallback for this brief moment instead of flashing it over the incoming 3D set.
   */
  pending: boolean;
};

const EMPTY: StageContextValue = {
  engine: null,
  anchors: {},
  quality: null,
  failed: false,
  failureMessage: "",
  pending: false,
};

const StageContext = createContext<StageContextValue>(EMPTY);

export function StageProvider({ value, children }: { value: StageContextValue; children: ReactNode }) {
  return <StageContext.Provider value={value}>{children}</StageContext.Provider>;
}

export function useStage(): StageContextValue {
  return useContext(StageContext);
}

export const WEBGL_FALLBACK_MESSAGE =
  "This browser couldn't start the 3D view (WebGL is unavailable or turned off), so the booth is running in a simplified mode. Everything still works.";

/**
 * Decides whether a scene should draw its plain HTML fallback.
 *
 * - `true`: WebGL is dead, or the stage never came up with anchors for this scene → use fallback.
 * - `false`: the stage is live. While it is still switching to this scene (`pending`), or after a
 *   scene's anchors have already been seen (e.g. the old overlay fading out), the caller should
 *   simply render nothing over the 3D set instead of flashing the fallback.
 */
export function useStageFallback(available: boolean): boolean {
  const { failed, pending } = useStage();
  const seen = useRef(false);
  if (available) seen.current = true;
  if (failed) return true;
  if (pending) return false;
  return !seen.current;
}

export function useStageEngine(opts: {
  containerRef: RefObject<HTMLDivElement | null>;
  scene: StageScene;
  boothMode: BoothMode;
  reducedMotion: boolean;
}): StageContextValue {
  const { containerRef, scene, boothMode, reducedMotion } = opts;
  const [engine, setEngine] = useState<PhotoboothEngine | null>(null);
  const [anchors, setAnchors] = useState<Anchors>({});
  const [quality, setQuality] = useState<StageQuality | null>(null);
  const [failureMessage, setFailureMessage] = useState("");

  const initial = useRef({ scene, boothMode, reducedMotion });
  initial.current = { scene, boothMode, reducedMotion };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let made: PhotoboothEngine | null = null;
    try {
      made = new PhotoboothEngine({
        container,
        scene: initial.current.scene,
        boothMode: initial.current.boothMode,
        reducedMotion: initial.current.reducedMotion,
        onAnchors: (next) => { (window as unknown as { __dbgAnchors?: unknown }).__dbgAnchors = next; setAnchors(next); },
        onQuality: (q) => setQuality(q),
        onFailure: (msg) => setFailureMessage(msg),
      });
      setEngine(made);
      setFailureMessage("");
    } catch (err) {
      console.warn("3D stage unavailable", err);
      setFailureMessage(WEBGL_FALLBACK_MESSAGE);
      setAnchors({});
    }
    return () => {
      setEngine(null);
      setAnchors({});
      if (made) {
        try {
          made.dispose();
        } catch {
          /* context already gone */
        }
      }
    };
    // The engine is created once per mounted stage host; scene/mode changes go through setScene.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (engine) engine.setScene(scene, boothMode);
  }, [engine, scene, boothMode]);

  return {
    engine,
    anchors,
    quality,
    failed: !!failureMessage,
    failureMessage,
    pending: false,
  };
}

/**
 * Position an HTML element exactly over its 3D counterpart. Returns undefined while anchors are
 * not available (engine still warming up or WebGL fallback), so the CSS class layout is used.
 */
export function anchorStyle(
  anchors: Anchors,
  name: string,
  opts: { pad?: number; maxWidth?: number; minW?: number; minH?: number } = {},
): CSSProperties | undefined {
  const a = anchors[name];
  if (!a || a.w <= 0 || a.h <= 0) return undefined;
  const pad = opts.pad ?? 0;
  let w = a.w + pad * 2;
  let h = a.h + pad * 2;
  let x = a.x - pad;
  let y = a.y - pad;
  if (opts.maxWidth && w > opts.maxWidth) {
    const extra = w - opts.maxWidth;
    x += extra / 2;
    w = opts.maxWidth;
  }
  // Grow around the centre for comfortable touch targets without shifting off the 3D object.
  if (opts.minW && w < opts.minW) {
    x -= (opts.minW - w) / 2;
    w = opts.minW;
  }
  if (opts.minH && h < opts.minH) {
    y -= (opts.minH - h) / 2;
    h = opts.minH;
  }
  const vw = typeof window !== "undefined" ? window.innerWidth : Infinity;
  const vh = typeof window !== "undefined" ? window.innerHeight : Infinity;
  if (Number.isFinite(vw) && (x < 2 || x + w > vw - 2)) {
    x = Math.min(Math.max(2, x), Math.max(2, vw - w - 2));
  }
  if (Number.isFinite(vh) && (y < 2 || y + h > vh - 2)) {
    y = Math.min(Math.max(2, y), Math.max(2, vh - h - 2));
  }
  return {
    left: `${Math.round(x)}px`,
    top: `${Math.round(y)}px`,
    width: `${Math.round(w)}px`,
    height: `${Math.round(h)}px`,
  };
}

/** Merge an anchor style with optional inline overrides. */
export function useAnchor(
  anchors: Anchors,
  name: string,
  opts?: { pad?: number; maxWidth?: number; minW?: number; minH?: number },
): CSSProperties | undefined {
  return anchorStyle(anchors, name, opts);
}
