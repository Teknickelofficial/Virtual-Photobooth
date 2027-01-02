import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion, type Variants } from "motion/react";
import { Booth } from "./Booth";
import { Customize } from "./Customize";
import { Dispense } from "./Dispense";
import { Lobby } from "./Lobby";
import { Ready, type LocalStrip } from "./Ready";
import { sfx } from "./sound";
import { DEFAULT_SETTINGS, type SessionSettings } from "./protocol";
import { preloadStyleAssets } from "./styles";
import {
  loadGallery,
  payloadToDataUrl,
  saveToGallery,
  urlToB64,
} from "./strip";
import { SoundToggle } from "./ui";
import {
  StageProvider,
  useStageEngine,
  type StageContextValue,
} from "../three/Stage";
import type { Anchors, BoothMode, StageScene } from "../three/engine";

const SCENES = ["lobby", "booth", "dispense", "customize", "ready"] as const;
type SceneName = (typeof SCENES)[number];
type Route = { scene: SceneName; sharedImg: string | null };

const ORDER: Record<SceneName, number> = { lobby: 0, booth: 1, dispense: 2, customize: 3, ready: 4 };
const TITLES: Record<SceneName, string> = {
  lobby: "Virtual Photobooth",
  booth: "Your booth · Virtual Photobooth",
  dispense: "Printing your strip · Virtual Photobooth",
  customize: "Customize your strip · Virtual Photobooth",
  ready: "Your photo strip is ready · Virtual Photobooth",
};

const CUSTOMIZE_ANCHORS = [
  "strip",
  "mat",
  "plaque",
  "actions",
  "palette",
  "stickers",
  "pan0",
  "pan1",
  "pan2",
  "pan3",
  "pan4",
  "pan5",
  "sticker0",
  "sticker1",
  "sticker2",
  "sticker3",
  "sticker4",
  "sticker5",
];

/**
 * Pick only the anchors that belong to the scene (and booth mode) currently on screen.
 *
 * The 3D engine publishes a fresh anchor set each time its set changes; keeping only the ones we
 * expect means an overlay never momentarily anchors itself to last scene's rectangles. The set is
 * empty until the engine has actually switched (and `pending` tells overlays to wait, not to fall
 * back to HTML).
 */
function anchorsFor(scene: SceneName, boothMode: BoothMode, raw: Anchors): Anchors {
  let names: string[];
  let need: string;
  switch (scene) {
    case "lobby":
      names = ["kiosk"];
      need = "kiosk";
      break;
    case "booth":
      if (boothMode === "interior") {
        names = ["screen0", "screen1", "screen2", "screen3", "smallPlaque", "button", "feedNote"];
        need = "button";
      } else {
        names = ["plaque"];
        need = "plaque";
      }
      break;
    case "dispense":
      names = ["slot", "stripHit"];
      need = "stripHit";
      break;
    case "customize":
      names = CUSTOMIZE_ANCHORS;
      need = "actions";
      break;
    case "ready":
      names = ["plaque", "strip", "stripTL", "stripTR", "stripBR", "stripBL", "heading", "share", "download", "note"];
      need = "heading";
      break;
  }
  if (!raw[need]) return {};
  const out: Anchors = {};
  for (const name of names) {
    const a = raw[name];
    if (a) out[name] = a;
  }
  return out;
}

/** Read the scene (and optional shared image) from the URL hash. */
function parseHash(): Route {
  const raw = window.location.hash.replace(/^#\/?/, "");
  const qAt = raw.indexOf("?");
  const path = (qAt >= 0 ? raw.slice(0, qAt) : raw).replace(/\/+$/, "").toLowerCase();
  const query = qAt >= 0 ? raw.slice(qAt + 1) : "";
  const scene: SceneName = (SCENES as readonly string[]).includes(path) ? (path as SceneName) : "lobby";
  let sharedImg: string | null = null;
  if (scene === "ready") {
    const payload = new URLSearchParams(query).get("img") ?? "";
    // only accept a plausible base64url JPEG payload
    if (/^[A-Za-z0-9_-]{64,}$/.test(payload)) sharedImg = payloadToDataUrl(urlToB64(payload));
  }
  return { scene, sharedImg };
}

/**
 * The Virtual Photobooth: five scenes (lobby → booth → dispenser → customize → ready) played on
 * one persistent Three.js stage. The 3D engine draws every set (street kiosk, booth interior,
 * dispenser, customising table, finished-strip plaque); these components add the accessible HTML
 * controls, positioned over their 3D counterparts through projected anchors. When WebGL is
 * unavailable every scene falls back to a plain HTML layout.
 *
 * Which scene is open lives in the URL hash so back/forward work, and a finished strip can be
 * shared as a #/ready?img=… link.
 */
export function Photobooth() {
  const [route, setRoute] = useState<Route>(() => parseHash());
  const [dir, setDir] = useState(1);
  const [base, setBase] = useState<HTMLCanvasElement | null>(null);
  const [local, setLocal] = useState<LocalStrip | null>(null);
  const [saved, setSaved] = useState(false);
  const [gallery, setGallery] = useState<string[]>(() => loadGallery());
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const [muted, setMutedState] = useState(() => sfx.isMuted());
  const [boothMode, setBoothMode] = useState<BoothMode>("invite");
  /** The settings snapshot the current strip was shot with (host-authoritative, synced to guests). */
  const [settings, setSettings] = useState<SessionSettings>(DEFAULT_SETTINGS);
  const routeRef = useRef(route);
  const stageRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion() ?? false;

  const notify = useCallback((message: string) => {
    setToast({ id: Date.now() + Math.random(), message });
  }, []);

  /* toast auto-dismiss */
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => {
      setToast((cur) => (cur && cur.id === toast.id ? null : cur));
    }, 3400);
    return () => window.clearTimeout(t);
  }, [toast]);

  /* warm the photostrip template images before the first photo is taken */
  useEffect(() => {
    void preloadStyleAssets();
  }, []);

  /* audio can only start after the first gesture */
  useEffect(() => {
    const unlock = () => sfx.unlock();
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  /* browser back / forward and hand-edited hashes */
  useEffect(() => {
    const sync = () => {
      const next = parseHash();
      const prev = routeRef.current;
      if (prev.scene === next.scene && prev.sharedImg === next.sharedImg) return;
      setDir(ORDER[next.scene] >= ORDER[prev.scene] ? 1 : -1);
      routeRef.current = next;
      setRoute(next);
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const go = useCallback(
    (next: SceneName, opts?: { replace?: boolean; silent?: boolean }) => {
      const hash = next === "lobby" ? "#/" : `#/${next}`;
      const prev = routeRef.current;
      if (prev.scene === next && prev.sharedImg === null) return;
      if (!opts?.silent) sfx.whoosh();
      setDir(ORDER[next] >= ORDER[prev.scene] ? 1 : -1);
      try {
        if (opts?.replace) window.history.replaceState(null, "", hash);
        else window.history.pushState(null, "", hash);
      } catch {
        window.location.hash = hash;
      }
      const nextRoute = parseHash();
      routeRef.current = nextRoute;
      setRoute(nextRoute);
    },
    [],
  );

  /* which scene can actually be shown right now (prerequisites: strip made, strip finished…) */
  const visible: SceneName | null = useMemo(() => {
    switch (route.scene) {
      case "lobby":
      case "booth":
        return route.scene;
      case "dispense":
      case "customize":
        return base ? route.scene : null;
      case "ready":
        return local || route.sharedImg ? "ready" : null;
    }
  }, [route, base, local]);

  /* someone landed on a hash whose prerequisites are missing: send them to the nearest valid scene */
  useEffect(() => {
    if (visible) return;
    const fallback: SceneName = route.scene === "ready" && base ? "customize" : "booth";
    go(fallback, { replace: true, silent: true });
  }, [visible, route.scene, base, go]);

  useEffect(() => {
    if (visible) document.title = TITLES[visible];
  }, [visible]);

  /* the booth always re-enters through its invite plaque */
  useEffect(() => {
    if (visible !== "booth") setBoothMode("invite");
  }, [visible]);

  /* ---- the persistent 3D stage ---- */
  const engineScene: StageScene = visible ?? "lobby";
  const stage = useStageEngine({
    containerRef: stageRef,
    scene: engineScene,
    boothMode,
    reducedMotion: reduced,
  });

  const sceneAnchors = useMemo(
    () => (stage.failed ? {} : anchorsFor(visible ?? "lobby", boothMode, stage.anchors)),
    [visible, boothMode, stage.anchors, stage.failed],
  );
  // alive 3D stage whose set for this scene hasn't published its anchors yet
  const pending = !stage.failed && Object.keys(sceneAnchors).length === 0;
  const stageValue: StageContextValue = useMemo(
    () => ({ ...stage, anchors: sceneAnchors, pending }),
    [stage, sceneAnchors, pending],
  );

  /* only mention the loading state when the 3D stage takes noticeably long (cold start) */
  const [slowStart, setSlowStart] = useState(false);
  useEffect(() => {
    if (!pending) {
      setSlowStart(false);
      return;
    }
    const t = window.setTimeout(() => setSlowStart(true), 900);
    return () => window.clearTimeout(t);
  }, [pending]);

  /* ---- flow callbacks ---- */
  const handleStrip = useCallback(
    (strip: HTMLCanvasElement, shotSettings: SessionSettings) => {
      setSettings({ ...shotSettings });
      setBase(strip);
      setLocal(null);
      setSaved(false);
      go("dispense");
    },
    [go],
  );

  const handleTake = useCallback(() => go("customize"), [go]);

  const handleDone = useCallback(
    (finished: HTMLCanvasElement, jpeg: string) => {
      const ok = saveToGallery(jpeg);
      setLocal({ canvas: finished, jpeg });
      setSaved(ok);
      setGallery(loadGallery());
      go("ready");
    },
    [go],
  );

  const handleStartOver = useCallback(() => {
    setBase(null);
    setLocal(null);
    setSaved(false);
    go("lobby", { replace: true });
  }, [go]);

  const handleRetake = useCallback(() => {
    setBase(null);
    setLocal(null);
    setSaved(false);
    go("booth");
  }, [go]);

  const toggleMute = () => {
    const next = !muted;
    sfx.unlock();
    if (next) sfx.click();
    sfx.setMuted(next);
    setMutedState(next);
    if (!next) sfx.click();
  };

  const variants: Variants = useMemo(
    () =>
      reduced
        ? {
            enter: { opacity: 0 },
            center: { opacity: 1, transition: { duration: 0.2 } },
            exit: { opacity: 0, transition: { duration: 0.14 } },
          }
        : {
            enter: (d: number) => ({
              opacity: 0,
              scale: d >= 0 ? 1.035 : 0.965,
            }),
            center: {
              opacity: 1,
              scale: 1,
              transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1] },
            },
            exit: (d: number) => ({
              opacity: 0,
              scale: d >= 0 ? 0.97 : 1.03,
              transition: { duration: 0.24, ease: [0.4, 0, 0.7, 0.2] },
            }),
          },
    [reduced],
  );

  return (
    <div className="pb-root relative h-dvh w-full overflow-hidden">
      {/* persistent WebGL stage: every 3D set is rendered here, behind the HTML overlays */}
      <div
        ref={stageRef}
        className={`pb-stage${stage.failed ? " failed" : ""}`}
        data-scene={engineScene}
        data-booth-mode={boothMode}
        data-quality={stage.quality ?? ""}
        aria-hidden="true"
      />
      <div className="pb-stage-shade" aria-hidden="true" />

      <StageProvider value={stageValue}>
        <AnimatePresence custom={dir} initial={false}>
          {visible && (
            <motion.div
              key={visible}
              className="pb-overlay"
              custom={dir}
              variants={variants}
              initial="enter"
              animate="center"
              exit="exit"
            >
              {visible === "lobby" && <Lobby onEnter={() => go("booth")} />}
              {visible === "booth" && (
                <Booth
                  onComplete={handleStrip}
                  notify={notify}
                  boothMode={boothMode}
                  setBoothMode={setBoothMode}
                />
              )}
              {visible === "dispense" && base && <Dispense base={base} settings={settings} onTake={handleTake} />}
              {visible === "customize" && base && (
                <Customize base={base} styleId={settings.styleId} onDone={handleDone} />
              )}
              {visible === "ready" && (
                <Ready
                  local={local}
                  sharedDataUrl={route.sharedImg}
                  gallery={gallery}
                  saved={saved}
                  notify={notify}
                  onStartOver={handleStartOver}
                  onRetake={handleRetake}
                />
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </StageProvider>

      {pending && slowStart && !stage.failed && (
        <div className="pb-stage-loading" role="status">
          Setting up the booth…
        </div>
      )}

      {stage.failed && (
        <div className="pb-stage-note" role="status">
          {stage.failureMessage}
        </div>
      )}

      <SoundToggle muted={muted} onToggle={toggleMute} />

      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            className="pb-toast"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 14, x: "-50%" }}
            animate={{ opacity: 1, y: 0, x: "-50%" }}
            exit={{ opacity: 0, y: 10, x: "-50%" }}
            transition={{ duration: 0.22 }}
          >
            {toast.message}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
