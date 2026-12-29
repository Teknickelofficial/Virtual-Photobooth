import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { StageProvider, useStageEngine } from "./three/Stage";
import type { BoothMode, StageScene } from "./three/engine";

function params() {
  const q = new URLSearchParams(window.location.search);
  const scene = (q.get("scene") ?? "lobby") as StageScene;
  const boothMode = (q.get("mode") ?? "invite") as BoothMode;
  const reduced = q.get("reduced") === "1";
  return { scene, boothMode, reduced };
}

function DebugStage() {
  const ref = useRef<HTMLDivElement>(null);
  const { scene, boothMode, reduced } = params();
  const stage = useStageEngine({ containerRef: ref, scene, boothMode, reducedMotion: reduced });
  useEffect(() => {
    (window as unknown as { __stage: unknown }).__stage = stage;
  }, [stage]);
  useEffect(() => {
    if (stage.failed) console.error("STAGE FAILED", stage.failureMessage);
  }, [stage.failed, stage.failureMessage]);
  return (
    <StageProvider value={stage}>
      <div ref={ref} style={{ position: "fixed", inset: 0 }} />
    </StageProvider>
  );
}

createRoot(document.getElementById("root")!).render(<DebugStage />);
