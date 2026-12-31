/**
 * Camera feeds for the booth (up to four seats).
 *
 * - Every device contributes its own camera as one seat.
 * - When a seat has no live video (camera blocked, or a guest hasn't joined yet) an animated demo
 *   sitter stands in for it so the booth can always be tried.
 *
 * Every slot exposes `draw(ctx, dx, dy, dw, dh)` which cover-crops the current frame into any
 * target rectangle (mirrored, like a selfie preview). Previews and photo capture use the exact
 * same draw call, so the screens show exactly what ends up on the strip.
 */
import { useCallback, useEffect, useState } from "react";

export type SeatIndex = 0 | 1 | 2 | 3;
export type FeedKind = "camera" | "demo" | "partner";

export type FeedSlot = {
  index: SeatIndex;
  kind: FeedKind;
  /** short source name, e.g. "Camera 1" or "Guest 2" */
  label: string;
  /** state shown under the screen: "Live", "Demo feed"… */
  status: string;
  draw: (
    ctx: CanvasRenderingContext2D,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
    mirror?: boolean,
  ) => void;
};

type Source = HTMLVideoElement | HTMLCanvasElement;

export function drawCover(
  ctx: CanvasRenderingContext2D,
  src: Source,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  mirror = true,
) {
  const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.width;
  const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.height;
  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  if (!sw || !sh) {
    const g = ctx.createLinearGradient(dx, dy, dx + dw, dy + dh);
    g.addColorStop(0, "#1b2a2a");
    g.addColorStop(1, "#0d1515");
    ctx.fillStyle = g;
    ctx.fillRect(dx, dy, dw, dh);
    ctx.restore();
    return;
  }
  const scale = Math.max(dw / sw, dh / sh);
  const cw = dw / scale;
  const ch = dh / scale;
  const sx = (sw - cw) / 2;
  const sy = (sh - ch) / 2;
  ctx.translate(dx + (mirror ? dw : 0), dy);
  ctx.scale(mirror ? -1 : 1, 1);
  ctx.drawImage(src, sx, sy, cw, ch, 0, 0, dw, dh);
  ctx.restore();
}

/* ------------------------------------------------------------------------------------------------
 * Demo feeds: four friendly illustrated sitters, each in their own little studio, animated live.
 * ---------------------------------------------------------------------------------------------- */

const DEMO_W = 640;
const DEMO_H = 480;

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

type DemoPalette = {
  wall: [string, string, string];
  glow: string;
  skinLight: string;
  skinShade: string;
  hair: string;
  brow: string;
  shirtA: string;
  shirtB: string;
  longHair: boolean;
  bun: boolean;
  earrings: boolean;
  openSmile: boolean;
  glasses: boolean;
  cap: boolean;
};

const DEMO_PALETTES: DemoPalette[] = [
  {
    wall: ["#173f3d", "#2e7972", "#57a99c"],
    glow: "rgba(255,240,200,0.34)",
    skinLight: "#f7cda8",
    skinShade: "#d79b76",
    hair: "#2a1c15",
    brow: "#2a1c15",
    shirtA: "#e45a4d",
    shirtB: "#a8302a",
    longHair: false,
    bun: false,
    earrings: false,
    openSmile: false,
    glasses: false,
    cap: false,
  },
  {
    wall: ["#5d2f1c", "#a85f31", "#d99a5c"],
    glow: "rgba(255,236,196,0.4)",
    skinLight: "#f4d6bd",
    skinShade: "#d5a381",
    hair: "#7a4b26",
    brow: "#5e3a1d",
    shirtA: "#3d82ad",
    shirtB: "#235a7c",
    longHair: true,
    bun: true,
    earrings: true,
    openSmile: true,
    glasses: false,
    cap: false,
  },
  {
    wall: ["#243a5e", "#3f6ea8", "#7faad6"],
    glow: "rgba(220,236,255,0.36)",
    skinLight: "#e9b892",
    skinShade: "#c48a62",
    hair: "#b5792f",
    brow: "#7a4a18",
    shirtA: "#e0a33a",
    shirtB: "#a36a12",
    longHair: false,
    bun: true,
    earrings: false,
    openSmile: true,
    glasses: true,
    cap: false,
  },
  {
    wall: ["#3d2347", "#7a3f78", "#b975a8"],
    glow: "rgba(255,226,244,0.34)",
    skinLight: "#a9714c",
    skinShade: "#7d4e31",
    hair: "#1d1714",
    brow: "#1d1714",
    shirtA: "#4f9a66",
    shirtB: "#2c6242",
    longHair: true,
    bun: false,
    earrings: true,
    openSmile: false,
    glasses: false,
    cap: true,
  },
];

function drawDemoSitter(ctx: CanvasRenderingContext2D, which: number, t: number) {
  const W = DEMO_W;
  const H = DEMO_H;
  const cx = W / 2;
  const pal = DEMO_PALETTES[Math.max(0, Math.min(3, which))];
  const seed = which * 2.1;

  // studio wall
  const wall = ctx.createLinearGradient(0, 0, 0, H);
  wall.addColorStop(0, pal.wall[0]);
  wall.addColorStop(0.55, pal.wall[1]);
  wall.addColorStop(1, pal.wall[2]);
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, W, H);

  // soft back window light
  const lamp = ctx.createRadialGradient(cx, 170, 20, cx, 170, 330);
  lamp.addColorStop(0, pal.glow);
  lamp.addColorStop(1, "rgba(255,240,200,0)");
  ctx.fillStyle = lamp;
  ctx.fillRect(0, 0, W, H);

  // drifting bokeh
  for (let i = 0; i < 6; i++) {
    const bx = 70 + i * 102 + Math.sin(t * 0.35 + i * 1.3 + which) * 18;
    const by = 80 + ((i * 53 + which * 37) % 190) + Math.cos(t * 0.3 + i) * 12;
    ctx.fillStyle = `rgba(255, 226, 170, ${0.05 + 0.03 * Math.sin(t * 0.7 + i)})`;
    ellipse(ctx, bx, by, 46 - i * 3, 46 - i * 3);
    ctx.fill();
  }

  // sway + breathing
  const bob = Math.sin(t * 1.5 + seed) * 5 + Math.sin(t * 3.1 + which) * 1.3;
  const tilt = Math.sin(t * 0.8 + seed * 0.8) * 0.05;
  const blink = t % 3.9 < 0.14 || (t + 1.1) % 11.3 < 0.09;

  // shoulders
  const body = ctx.createLinearGradient(cx - 170, 360, cx + 170, H + 30);
  body.addColorStop(0, pal.shirtA);
  body.addColorStop(1, pal.shirtB);
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(cx, 512, 196, 152, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(cx + 196, H + 10);
  ctx.lineTo(cx - 196, H + 10);
  ctx.closePath();
  ctx.fill();
  // collar
  ctx.strokeStyle = "rgba(255,255,255,0.3)";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 44, 366);
  ctx.quadraticCurveTo(cx, 408, cx + 44, 366);
  ctx.stroke();

  // neck
  ctx.fillStyle = pal.skinShade;
  ctx.beginPath();
  ctx.roundRect(cx - 31, 286 + bob, 62, 88, 22);
  ctx.fill();

  // head group
  ctx.save();
  ctx.translate(cx, 228 + bob);
  ctx.rotate(tilt);

  if (pal.longHair) {
    // long hair behind the shoulders + top bun
    ctx.fillStyle = pal.hair;
    ellipse(ctx, 0, 12, 116, 124);
    ctx.fill();
    if (pal.bun) {
      ellipse(ctx, 4, -128, 46, 44);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.1)";
      ellipse(ctx, -8, -138, 22, 16);
      ctx.fill();
    }
  }

  // ears
  ctx.fillStyle = pal.skinShade;
  ellipse(ctx, -88, 12, 17, 22);
  ctx.fill();
  ellipse(ctx, 88, 12, 17, 22);
  ctx.fill();
  if (pal.earrings) {
    // gold hoop earrings
    ctx.strokeStyle = pal.cap ? "#f2e6cf" : "#f2c14e";
    ctx.lineWidth = 5;
    ellipse(ctx, -92, 44, 11, 13);
    ctx.stroke();
    ellipse(ctx, 92, 44, 11, 13);
    ctx.stroke();
  }

  // face
  const face = ctx.createRadialGradient(-28, -34, 12, 0, 0, 130);
  face.addColorStop(0, pal.skinLight);
  face.addColorStop(1, pal.skinShade);
  ctx.fillStyle = face;
  ellipse(ctx, 0, 0, 86, 102);
  ctx.fill();

  // fringe
  if (!pal.cap) {
    ctx.fillStyle = pal.hair;
    ctx.beginPath();
    ctx.moveTo(-88, -6);
    ctx.bezierCurveTo(-102, -82, -58, -118, 0, -118);
    ctx.bezierCurveTo(58, -118, 102, -82, 88, -6);
    if (which === 1) {
      ctx.bezierCurveTo(76, -40, 40, -52, 6, -70);
      ctx.bezierCurveTo(-20, -86, -52, -72, -88, -6);
    } else {
      ctx.bezierCurveTo(74, -48, 34, -70, 4, -66);
      ctx.bezierCurveTo(-32, -62, -66, -42, -88, -6);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.beginPath();
    ctx.ellipse(-20, -96, 34, 11, -0.25, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // a jaunty cap
    ctx.fillStyle = pal.shirtA;
    ctx.beginPath();
    ctx.ellipse(0, -76, 96, 62, 0, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = pal.shirtB;
    ctx.beginPath();
    ctx.ellipse(62, -74, 64, 16, 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.2)";
    ellipse(ctx, -4, -100, 12, 12);
    ctx.fill();
    // grey curls peeking out
    ctx.fillStyle = pal.hair;
    ellipse(ctx, -82, -8, 18, 34);
    ctx.fill();
    ellipse(ctx, 82, -8, 18, 34);
    ctx.fill();
  }

  // brows
  ctx.strokeStyle = pal.brow;
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-48, -26);
  ctx.quadraticCurveTo(-33, -35, -18, -28);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(18, -28);
  ctx.quadraticCurveTo(33, -35, 48, -26);
  ctx.stroke();

  // eyes
  ctx.fillStyle = "#24150f";
  if (blink) {
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#24150f";
    ctx.beginPath();
    ctx.moveTo(-42, 6);
    ctx.quadraticCurveTo(-33, 11, -24, 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(24, 6);
    ctx.quadraticCurveTo(33, 11, 42, 6);
    ctx.stroke();
  } else {
    ellipse(ctx, -33, 5, 8, 10);
    ctx.fill();
    ellipse(ctx, 33, 5, 8, 10);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ellipse(ctx, -30, 1, 2.6, 2.6);
    ctx.fill();
    ellipse(ctx, 36, 1, 2.6, 2.6);
    ctx.fill();
  }

  if (pal.glasses) {
    ctx.strokeStyle = "#1f2a3a";
    ctx.lineWidth = 6;
    ellipse(ctx, -34, 5, 30, 26);
    ctx.stroke();
    ellipse(ctx, 34, 5, 30, 26);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-5, 3);
    ctx.lineTo(5, 3);
    ctx.stroke();
  }

  // nose
  ctx.strokeStyle = "rgba(120,70,45,0.55)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-2, 20);
  ctx.quadraticCurveTo(6, 34, -6, 36);
  ctx.stroke();

  // blush
  ctx.save();
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = "#ec7060";
  ellipse(ctx, -56, 36, 15, 10);
  ctx.fill();
  ellipse(ctx, 56, 36, 15, 10);
  ctx.fill();
  ctx.restore();

  // smile
  if (!pal.openSmile) {
    ctx.strokeStyle = "#8a3b32";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(-24, 52);
    ctx.quadraticCurveTo(0, 74, 24, 52);
    ctx.stroke();
  } else {
    ctx.fillStyle = "#7c2c29";
    ctx.beginPath();
    ctx.moveTo(-26, 50);
    ctx.quadraticCurveTo(0, 62, 26, 50);
    ctx.quadraticCurveTo(22, 80, 0, 80);
    ctx.quadraticCurveTo(-22, 80, -26, 50);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#fff6ef";
    ctx.beginPath();
    ctx.moveTo(-20, 53);
    ctx.quadraticCurveTo(0, 62, 20, 53);
    ctx.quadraticCurveTo(0, 61, -20, 53);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();

  // vignette + a slow window reflection, so it reads as a camera feed
  const vig = ctx.createRadialGradient(cx, 210, 120, cx, 230, 420);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.38)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  const sheenX = ((t * 46 + which * 170) % (W + 300)) - 150;
  const sheen = ctx.createLinearGradient(sheenX - 90, 0, sheenX + 90, H);
  sheen.addColorStop(0, "rgba(255,255,255,0)");
  sheen.addColorStop(0.5, "rgba(255,255,255,0.045)");
  sheen.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H);
}

export function createDemoSlot(
  index: SeatIndex,
  onDispose: (fn: () => void) => void,
  status = "Demo feed",
  label = `Seat ${index + 1}`,
): FeedSlot {
  const canvas = document.createElement("canvas");
  canvas.width = DEMO_W;
  canvas.height = DEMO_H;
  const ctx = canvas.getContext("2d");
  let raf = 0;
  if (ctx) {
    const start = performance.now();
    const loop = (now: number) => {
      const t = (now - start) / 1000 + index * 3.3;
      drawDemoSitter(ctx, index, t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }
  onDispose(() => cancelAnimationFrame(raf));
  return {
    index,
    kind: "demo",
    label,
    status,
    draw: (c, dx, dy, dw, dh, mirror = true) => drawCover(c, canvas, dx, dy, dw, dh, mirror),
  };
}

/* ------------------------------------------------------------------------------------------------
 * Real cameras
 * ---------------------------------------------------------------------------------------------- */

function makeVideo(stream: MediaStream) {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.autoplay = true;
  v.srcObject = stream;
  v.style.cssText =
    "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1";
  document.body.appendChild(v);
  return v;
}

/**
 * A slot that draws a MediaStream — our own camera or another participant's camera arriving over
 * WebRTC. The hidden <video> is removed when `dispose()` runs (the stream itself is owned by
 * whoever created it).
 */
export function createStreamSlot(
  stream: MediaStream,
  index: SeatIndex,
  kind: FeedKind,
  status: string,
  label = `Seat ${index + 1}`,
): { slot: FeedSlot; dispose: () => void } {
  const video = makeVideo(stream);
  void video.play().catch((err: unknown) => {
    console.error("Unable to start camera feed playback.", err);
  });
  const slot: FeedSlot = {
    index,
    kind,
    label,
    status,
    draw: (c, dx, dy, dw, dh, mirror = true) => drawCover(c, video, dx, dy, dw, dh, mirror),
  };
  return {
    slot,
    dispose: () => {
      video.pause();
      video.srcObject = null;
      video.remove();
    },
  };
}

function waitForVideo(v: HTMLVideoElement): Promise<void> {
  if (v.readyState >= 2 && v.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = () => {
      if (done) return;
      if (v.readyState < 2 || v.videoWidth === 0) return;
      done = true;
      window.clearTimeout(timeout);
      v.removeEventListener("loadeddata", finish);
      resolve();
    };
    const timeout = window.setTimeout(() => {
      if (done) return;
      done = true;
      v.removeEventListener("loadeddata", finish);
      reject(new Error("Camera playback started but no video frames arrived."));
    }, 2500);
    v.addEventListener("loadeddata", finish);
    finish();
  });
}

async function openLocalSlot(
  onDispose: (fn: () => void) => void,
): Promise<{ slot: FeedSlot; stream: MediaStream }> {
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) throw new Error("unsupported");

  const stream = await md.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  const video = makeVideo(stream);
  onDispose(() => {
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    video.remove();
  });
  await video.play();
  await waitForVideo(video);

  const track = stream.getVideoTracks()[0];
  const label = track?.label?.trim() || "Camera 1";
  return {
    stream,
    slot: {
      index: 0,
      kind: "camera",
      label: label.slice(0, 28),
      status: "Live · you",
      draw: (c, dx, dy, dw, dh, mirror = true) => drawCover(c, video, dx, dy, dw, dh, mirror),
    },
  };
}

function explainCameraError(err: unknown) {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera permission was blocked, so the booth is showing a demo feed for you.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No camera was found, so the booth is showing a demo feed for you.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "The camera is busy in another app, so the booth is showing a demo feed for you.";
  }
  return "Cameras aren't available here, so the booth is showing a demo feed for you.";
}

export type CameraFeeds = {
  loading: boolean;
  /** this device's feed (real camera, or an animated demo sitter when no camera is available) */
  local: FeedSlot | null;
  /** the real camera stream (null while the local feed is a demo) — sent to the other seats */
  localStream: MediaStream | null;
  /** set when the local feed is a demo (or a camera couldn't be used) */
  notice: string;
  retry: () => void;
};

export function useCameraFeeds(enabled: boolean): CameraFeeds {
  const [state, setState] = useState<{
    loading: boolean;
    local: FeedSlot | null;
    localStream: MediaStream | null;
    notice: string;
  }>({ loading: false, local: null, localStream: null, notice: "" });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setState({ loading: false, local: null, localStream: null, notice: "" });
      return;
    }
    let cancelled = false;
    const disposers: (() => void)[] = [];
    const onDispose = (fn: () => void) => {
      if (cancelled) fn();
      else disposers.push(fn);
    };
    const dispose = () => {
      cancelled = true;
      while (disposers.length) disposers.pop()!();
    };

    setState({ loading: true, local: null, localStream: null, notice: "" });

    void (async () => {
      let local: FeedSlot;
      let localStream: MediaStream | null = null;
      let notice = "";
      try {
        const opened = await openLocalSlot(onDispose);
        local = opened.slot;
        localStream = opened.stream;
      } catch (err) {
        if (cancelled) return;
        notice = explainCameraError(err);
        local = createDemoSlot(0, onDispose, "Demo feed · you", "You");
      }
      if (cancelled) return;
      setState({ loading: false, local, localStream, notice });
    })();

    return dispose;
  }, [enabled, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, retry };
}
