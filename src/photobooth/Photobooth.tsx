import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion, type Variants } from "motion/react";
import { Booth } from "./Booth";
import { Customize } from "./Customize";
import { Dispense } from "./Dispense";
import { Lobby } from "./Lobby";
import { Ready, type LocalStrip } from "./Ready";
import { sfx } from "./sound";
import {
  loadGallery,
  payloadToDataUrl,
  saveToGallery,
  urlToB64,
} from "./strip";
import { SoundToggle } from "./ui";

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
 * The Virtual Photobooth: five scenes (lobby → booth → dispenser → customize → ready) joined by
 * game-like transitions. Which scene is open lives in the URL hash so back/forward work and a
 * finished strip can be shared as a #/ready?img=… link.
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
  const routeRef = useRef(route);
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

  /* ---- flow callbacks ---- */
  const handleStrip = useCallback(
    (strip: HTMLCanvasElement) => {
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
              scale: d >= 0 ? 1.055 : 0.945,
              filter: "blur(7px)",
            }),
            center: {
              opacity: 1,
              scale: 1,
              filter: "blur(0px)",
              transition: { duration: 0.46, ease: [0.22, 1, 0.36, 1] },
            },
            exit: (d: number) => ({
              opacity: 0,
              scale: d >= 0 ? 0.945 : 1.055,
              filter: "blur(7px)",
              transition: { duration: 0.3, ease: [0.4, 0, 0.7, 0.2] },
            }),
          },
    [reduced],
  );

  return (
    <div className="pb-root relative h-dvh w-full overflow-hidden">
      <AnimatePresence custom={dir} initial={false}>
        {visible && (
          <motion.div
            key={visible}
            className="absolute inset-0"
            custom={dir}
            variants={variants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            {visible === "lobby" && <Lobby onEnter={() => go("booth")} />}
            {visible === "booth" && <Booth onComplete={handleStrip} notify={notify} />}
            {visible === "dispense" && base && <Dispense base={base} onTake={handleTake} />}
            {visible === "customize" && base && <Customize base={base} onDone={handleDone} />}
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
