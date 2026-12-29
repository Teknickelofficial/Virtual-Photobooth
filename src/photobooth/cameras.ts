/**
 * The two camera feeds for the booth.
 *
 * - Two physical cameras: one on each screen.
 * - One physical camera: shown on both screens ("Same camera").
 * - No camera / permission refused: two animated demo feeds so the booth can still be tried.
 *
 * Every slot exposes `draw(ctx, dx, dy, dw, dh)` which cover-crops the current frame into any
 * target rectangle (mirrored, like a selfie preview). Previews and photo capture use the exact
 * same draw call, so the screens show exactly what ends up on the strip.
 */
import { useCallback, useEffect, useState } from "react";

export type FeedKind = "camera" | "shared" | "demo" | "partner";

export type FeedSlot = {
  index: 0 | 1;
  kind: FeedKind;
  /** short source name, e.g. "Camera 1" */
  label: string;
  /** state shown under the screen: "Live", "Same camera" or "Demo feed" */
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
 * Demo feeds: a friendly illustrated sitter in a little studio, animated in real time.
 * ---------------------------------------------------------------------------------------------- */

const DEMO_W = 640;
const DEMO_H = 480;

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

function drawDemoSitter(ctx: CanvasRenderingContext2D, which: 0 | 1, t: number) {
  const W = DEMO_W;
  const H = DEMO_H;
  const cx = W / 2;

  // studio wall
  const wall = ctx.createLinearGradient(0, 0, 0, H);
  if (which === 0) {
    wall.addColorStop(0, "#173f3d");
    wall.addColorStop(0.55, "#2e7972");
    wall.addColorStop(1, "#57a99c");
  } else {
    wall.addColorStop(0, "#5d2f1c");
    wall.addColorStop(0.55, "#a85f31");
    wall.addColorStop(1, "#d99a5c");
  }
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, W, H);

  // soft back window light
  const lamp = ctx.createRadialGradient(cx, 170, 20, cx, 170, 330);
  lamp.addColorStop(0, which === 0 ? "rgba(255,240,200,0.34)" : "rgba(255,236,196,0.4)");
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
  const bob = Math.sin(t * 1.5 + which * 2.1) * 5 + Math.sin(t * 3.1 + which) * 1.3;
  const tilt = Math.sin(t * 0.8 + which * 1.7) * 0.05;
  const blink = t % 3.9 < 0.14 || (t + 1.1) % 11.3 < 0.09;

  const skinLight = which === 0 ? "#f7cda8" : "#f4d6bd";
  const skinShade = which === 0 ? "#d79b76" : "#d5a381";
  const hair = which === 0 ? "#2a1c15" : "#7a4b26";
  const shirtA = which === 0 ? "#e45a4d" : "#3d82ad";
  const shirtB = which === 0 ? "#a8302a" : "#235a7c";

  // shoulders
  const body = ctx.createLinearGradient(cx - 170, 360, cx + 170, H + 30);
  body.addColorStop(0, shirtA);
  body.addColorStop(1, shirtB);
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
  ctx.fillStyle = skinShade;
  ctx.beginPath();
  ctx.roundRect(cx - 31, 286 + bob, 62, 88, 22);
  ctx.fill();

  // head group
  ctx.save();
  ctx.translate(cx, 228 + bob);
  ctx.rotate(tilt);

  if (which === 1) {
    // long hair behind the shoulders + top bun
    ctx.fillStyle = hair;
    ellipse(ctx, 0, 12, 116, 124);
    ctx.fill();
    ellipse(ctx, 4, -128, 46, 44);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.1)";
    ellipse(ctx, -8, -138, 22, 16);
    ctx.fill();
  }

  // ears
  ctx.fillStyle = skinShade;
  ellipse(ctx, -88, 12, 17, 22);
  ctx.fill();
  ellipse(ctx, 88, 12, 17, 22);
  ctx.fill();
  if (which === 1) {
    // gold hoop earrings
    ctx.strokeStyle = "#f2c14e";
    ctx.lineWidth = 5;
    ellipse(ctx, -92, 44, 11, 13);
    ctx.stroke();
    ellipse(ctx, 92, 44, 11, 13);
    ctx.stroke();
  }

  // face
  const face = ctx.createRadialGradient(-28, -34, 12, 0, 0, 130);
  face.addColorStop(0, skinLight);
  face.addColorStop(1, skinShade);
  ctx.fillStyle = face;
  ellipse(ctx, 0, 0, 86, 102);
  ctx.fill();

  // fringe
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.moveTo(-88, -6);
  ctx.bezierCurveTo(-102, -82, -58, -118, 0, -118);
  ctx.bezierCurveTo(58, -118, 102, -82, 88, -6);
  if (which === 0) {
    ctx.bezierCurveTo(74, -48, 34, -70, 4, -66);
    ctx.bezierCurveTo(-32, -62, -66, -42, -88, -6);
  } else {
    ctx.bezierCurveTo(76, -40, 40, -52, 6, -70);
    ctx.bezierCurveTo(-20, -86, -52, -72, -88, -6);
  }
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.beginPath();
  ctx.ellipse(-20, -96, 34, 11, -0.25, 0, Math.PI * 2);
  ctx.fill();

  // brows
  ctx.strokeStyle = which === 0 ? "#2a1c15" : "#5e3a1d";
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

  // nose
  ctx.strokeStyle = "rgba(120,70,45,0.55)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-2, 20);
  ctx.quadraticCurveTo(6, 34, -6, 36);
  ctx.stroke();

  // blush
  ctx.fillStyle = "rgba(236,112,96,0.28)";
  ellipse(ctx, -56, 36, 15, 10);
  ctx.fill();
  ellipse(ctx, 56, 36, 15, 10);
  ctx.fill();

  // smile — open and happy for the second sitter
  if (which === 0) {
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
  index: 0 | 1,
  onDispose: (fn: () => void) => void,
  status = "Demo feed",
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
    label: `Camera ${index + 1}`,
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
 * A slot that draws a MediaStream — our own camera or the partner's camera arriving over
 * WebRTC. The hidden <video> is removed when `dispose()` runs (the stream itself is owned by
 * whoever created it).
 */
export function createStreamSlot(
  stream: MediaStream,
  index: 0 | 1,
  kind: FeedKind,
  status: string,
): { slot: FeedSlot; dispose: () => void } {
  const video = makeVideo(stream);
  void video.play().catch((err: unknown) => {
    console.error("Unable to start camera feed playback.", err);
  });
  const slot: FeedSlot = {
    index,
    kind,
    label: `Camera ${index + 1}`,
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

async function openRealSlots(
  onDispose: (fn: () => void) => void,
): Promise<{ slots: [FeedSlot, FeedSlot]; stream: MediaStream }> {
  const md = navigator.mediaDevices;
  if (!md?.getUserMedia) throw new Error("unsupported");

  const first = await md.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  const firstVideo = makeVideo(first);
  onDispose(() => {
    first.getTracks().forEach((t) => t.stop());
    firstVideo.srcObject = null;
    firstVideo.remove();
  });
  await firstVideo.play();
  await waitForVideo(firstVideo);

  const firstTrack = first.getVideoTracks()[0];
  const firstId = firstTrack?.getSettings().deviceId ?? "";

  let secondStream: MediaStream | null = null;
  let secondVideo: HTMLVideoElement | null = null;
  try {
    const devices = (await md.enumerateDevices()).filter(
      (d) => d.kind === "videoinput" && d.deviceId,
    );
    const other = devices.find((d) => d.deviceId !== firstId);
    if (other) {
      const s = await md.getUserMedia({
        video: { deviceId: { exact: other.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const v = makeVideo(s);
      onDispose(() => {
        s.getTracks().forEach((t) => t.stop());
        v.srcObject = null;
        v.remove();
      });
      await v.play();
      await waitForVideo(v);
      secondStream = s;
      secondVideo = v;
    }
  } catch {
    // only one usable camera
    secondStream = null;
    secondVideo = null;
  }

  const slot = (
    index: 0 | 1,
    video: HTMLVideoElement,
    kind: FeedKind,
    label: string,
    status: string,
  ): FeedSlot => ({
    index,
    kind,
    label,
    status,
    draw: (c, dx, dy, dw, dh, mirror = true) => drawCover(c, video, dx, dy, dw, dh, mirror),
  });

  const firstLabel = firstTrack?.label?.trim() || "Camera 1";
  const firstSlot = slot(0, firstVideo, "camera", firstLabel.slice(0, 28), "Live");
  if (secondStream && secondVideo) {
    const secondLabel = secondStream.getVideoTracks()[0]?.label?.trim() || "Camera 2";
    return { slots: [firstSlot, slot(1, secondVideo, "camera", secondLabel.slice(0, 28), "Live")], stream: first };
  }
  return { slots: [firstSlot, slot(1, firstVideo, "shared", "Camera 2", "Same camera")], stream: first };
}

function explainCameraError(err: unknown) {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera permission was blocked, so the booth is showing demo feeds.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No camera was found, so the booth is showing demo feeds.";
  }
  if (name === "NotReadableError" || name === "AbortError") {
    return "The camera is busy in another app, so the booth is showing demo feeds.";
  }
  return "Cameras aren't available here, so the booth is showing demo feeds.";
}

export type CameraFeeds = {
  loading: boolean;
  slots: [FeedSlot, FeedSlot] | null;
  /** the first real camera stream (null while the feeds are demos) — sent to a paired partner */
  localStream: MediaStream | null;
  /** set when the feeds are demos (or a camera couldn't be used) */
  notice: string;
  retry: () => void;
};

export function useCameraFeeds(enabled: boolean): CameraFeeds {
  const [state, setState] = useState<{
    loading: boolean;
    slots: [FeedSlot, FeedSlot] | null;
    localStream: MediaStream | null;
    notice: string;
  }>({ loading: false, slots: null, localStream: null, notice: "" });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) {
      setState({ loading: false, slots: null, localStream: null, notice: "" });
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

    setState({ loading: true, slots: null, localStream: null, notice: "" });

    void (async () => {
      let slots: [FeedSlot, FeedSlot];
      let localStream: MediaStream | null = null;
      let notice = "";
      try {
        const opened = await openRealSlots(onDispose);
        slots = opened.slots;
        localStream = opened.stream;
      } catch (err) {
        if (cancelled) return;
        notice = explainCameraError(err);
        slots = [createDemoSlot(0, onDispose), createDemoSlot(1, onDispose)];
      }
      if (cancelled) return;
      setState({ loading: false, slots, localStream, notice });
    })();

    return dispose;
  }, [enabled, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, retry };
}
