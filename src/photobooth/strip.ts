/**
 * The photo strip: layout, compositing of the two camera feeds into one photo, paper rendering,
 * brush strokes / stickers drawn on the white paper, and export helpers.
 *
 * Everything is expressed in "strip units": the strip is STRIP_W × STRIP_H (1200 × 2542).
 * Annotations (strokes, stickers) are stored in those units, so the same data renders the live
 * preview, the downloaded PNG and the shared link.
 */
import type { FeedSlot } from "./cameras";

export const PHOTO_COUNT = 4;
export const PHOTO_W = 1080;
export const PHOTO_H = 540;

export const STRIP_W = 1200;
export const STRIP_MARGIN = 56;
export const CELL_W = STRIP_W - STRIP_MARGIN * 2; // 1088
export const CELL_H = 544;
export const CELL_GAP = 26;
export const HEADER_H = 92;
export const FOOTER_H = 196;
export const STRIP_H =
  HEADER_H + PHOTO_COUNT * CELL_H + (PHOTO_COUNT - 1) * CELL_GAP + FOOTER_H; // 2542

export type Rect = { x: number; y: number; w: number; h: number };

/** The photo cell at index i (0 = top). */
export const cellRect = (i: number): Rect => ({
  x: STRIP_MARGIN,
  y: HEADER_H + i * (CELL_H + CELL_GAP),
  w: CELL_W,
  h: CELL_H,
});

/* ------------------------------------------------------------------------------------------------
 * Annotations
 * ---------------------------------------------------------------------------------------------- */

export type Pt = [number, number];
export type Stroke = { color: string; size: number; pts: Pt[] };

export type StickerKind = "star" | "heart" | "camera" | "smile" | "crown" | "sparkle";
export type Sticker = { kind: StickerKind; x: number; y: number; size: number; rot: number };
export type Annotations = { strokes: Stroke[]; stickers: Sticker[] };

export const emptyAnnotations = (): Annotations => ({ strokes: [], stickers: [] });

export const PALETTE = [
  { name: "Sage", value: "#7c9a68" },
  { name: "Cherry", value: "#b5222a" },
  { name: "Ivory", value: "#f1e7d2" },
  { name: "Gold", value: "#d6a233" },
  { name: "Navy", value: "#28416c" },
  { name: "Rose", value: "#b25f68" },
] as const;

export const STICKERS: { kind: StickerKind; name: string }[] = [
  { kind: "star", name: "Star" },
  { kind: "heart", name: "Heart" },
  { kind: "camera", name: "Camera" },
  { kind: "smile", name: "Smiley" },
  { kind: "crown", name: "Crown" },
  { kind: "sparkle", name: "Sparkle" },
];

export const BRUSH_SIZE = 26;
export const STICKER_SIZE = 150;

/** True when the point is on the strip's white paper (not on a photo, not off the strip). */
export function isOnPaper(x: number, y: number): boolean {
  if (x < 6 || y < 6 || x > STRIP_W - 6 || y > STRIP_H - 6) return false;
  for (let i = 0; i < PHOTO_COUNT; i++) {
    const r = cellRect(i);
    if (x >= r.x - 3 && x <= r.x + r.w + 3 && y >= r.y - 3 && y <= r.y + r.h + 3) return false;
  }
  return true;
}

/* ------------------------------------------------------------------------------------------------
 * Drawing helpers
 * ---------------------------------------------------------------------------------------------- */

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

/** Centre-aligned text with manual letter spacing (works in every browser). */
function spacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  baseline: number,
  spacing: number,
) {
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
  let x = cx - total / 2;
  ctx.textAlign = "left";
  chars.forEach((ch, i) => {
    ctx.fillText(ch, x, baseline);
    x += widths[i] + spacing;
  });
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fill();
}

/** Two thin rules with a little diamond in the middle, like a printed ornament. */
function ornamentRule(ctx: CanvasRenderingContext2D, y: number, color: string) {
  const cx = STRIP_W / 2;
  const gap = 160;
  ctx.fillStyle = color;
  ctx.fillRect(STRIP_MARGIN + 20, y, cx - gap - (STRIP_MARGIN + 20), 2.2);
  ctx.fillRect(cx + gap, y, STRIP_W - STRIP_MARGIN - 20 - (cx + gap), 2.2);
  diamond(ctx, cx - gap + 26, y + 1, 7);
  diamond(ctx, cx + gap - 26, y + 1, 7);
  diamond(ctx, cx, y + 1, 11);
  ctx.fillRect(cx - 44, y, 22, 2.2);
  ctx.fillRect(cx + 22, y, 22, 2.2);
}

function brandInkFor(fill: string) {
  const match = /^#([0-9a-f]{6})$/i.exec(fill);
  if (!match) return "#2a2520";
  const value = Number.parseInt(match[1], 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 < 145 ? "#fcfaf5" : "#2a2520";
}

function drawStripHeader(ctx: CanvasRenderingContext2D, ink: string) {
  ctx.fillStyle = ink;
  ctx.textBaseline = "alphabetic";
  ctx.font = "700 48px Plaque, Georgia, 'Times New Roman', serif";
  spacedText(ctx, "VIRTUAL PHOTOBOOTH", STRIP_W / 2, 62, 7);
  ctx.save();
  ctx.globalAlpha = 0.72;
  ornamentRule(ctx, 80, ink);
  ctx.restore();
}

function drawStripFooter(ctx: CanvasRenderingContext2D, ink: string) {
  const fy = STRIP_H - FOOTER_H;
  ctx.save();
  ctx.globalAlpha = 0.72;
  ornamentRule(ctx, fy + 30, ink);
  ctx.restore();
  ctx.fillStyle = ink;
  ctx.font = "700 46px Plaque, Georgia, 'Times New Roman', serif";
  spacedText(ctx, "VIRTUAL", STRIP_W / 2, fy + 92, 12);
  spacedText(ctx, "PHOTOBOOTH", STRIP_W / 2, fy + 142, 9);
  ctx.font = "600 17px Label, 'Arial Narrow', Arial, sans-serif";
  ctx.globalAlpha = 0.6;
  spacedText(ctx, "KEEP THIS STRIP FOREVER", STRIP_W / 2, fy + 174, 5);
  ctx.globalAlpha = 1;
}

/* ------------------------------------------------------------------------------------------------
 * Photo capture
 * ---------------------------------------------------------------------------------------------- */

/**
 * One photo from the two feeds: left camera fills the left half, right camera the right half,
 * edge to edge with no seam, gap or border between them.
 */
export function captureComposite(slots: [FeedSlot, FeedSlot]): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = PHOTO_W;
  c.height = PHOTO_H;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  ctx.fillStyle = "#0c1111";
  ctx.fillRect(0, 0, PHOTO_W, PHOTO_H);
  const half = PHOTO_W / 2;
  slots[0].draw(ctx, 0, 0, half, PHOTO_H, true);
  slots[1].draw(ctx, half, 0, half, PHOTO_H, true);
  // one shared light wash over the whole frame so it reads as a single photograph
  const g = ctx.createLinearGradient(0, 0, 0, PHOTO_H);
  g.addColorStop(0, "rgba(255,244,220,0.10)");
  g.addColorStop(0.35, "rgba(255,255,255,0)");
  g.addColorStop(1, "rgba(0,0,0,0.14)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, PHOTO_W, PHOTO_H);
  return c;
}

/** The plain paper that every strip starts from: photos, printed title and footer. */
export function renderBaseStrip(photos: HTMLCanvasElement[]): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = STRIP_W;
  c.height = STRIP_H;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  const ink = "#2a2520";

  // paper
  const paper = ctx.createLinearGradient(0, 0, STRIP_W, STRIP_H);
  paper.addColorStop(0, "#fcfaf5");
  paper.addColorStop(0.5, "#f6f2e9");
  paper.addColorStop(1, "#efeade");
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, STRIP_W, STRIP_H);

  // paper grain (deterministic, so every render of the same photos matches)
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * STRIP_W;
    const y = rnd() * STRIP_H;
    const r = 0.6 + rnd() * 1.7;
    ctx.fillStyle =
      rnd() > 0.5
        ? `rgba(96,78,52,${0.02 + rnd() * 0.035})`
        : `rgba(255,255,255,${0.05 + rnd() * 0.08})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // header
  drawStripHeader(ctx, ink);

  // photos
  for (let i = 0; i < PHOTO_COUNT; i++) {
    const r = cellRect(i);
    const photo = photos[i];
    ctx.save();
    roundRectPath(ctx, r.x, r.y, r.w, r.h, 10);
    ctx.clip();
    ctx.fillStyle = "#20282a";
    ctx.fillRect(r.x, r.y, r.w, r.h);
    if (photo) {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(photo, r.x, r.y, r.w, r.h);
    } else {
      // not shot yet: a quiet grey placeholder
      const g = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
      g.addColorStop(0, "#5d6366");
      g.addColorStop(1, "#3e4447");
      ctx.fillStyle = g;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.font = "700 40px Plaque, Georgia, serif";
      ctx.textAlign = "center";
      ctx.fillText(String(i + 1), r.x + r.w / 2, r.y + r.h / 2 + 14);
    }
    // soft print sheen along the top edge
    const sheen = ctx.createLinearGradient(0, r.y, 0, r.y + 70);
    sheen.addColorStop(0, "rgba(255,255,255,0.14)");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    ctx.fillRect(r.x, r.y, r.w, 70);
    ctx.restore();
    // hairline print border
    ctx.save();
    roundRectPath(ctx, r.x, r.y, r.w, r.h, 10);
    ctx.strokeStyle = "rgba(30,24,16,0.22)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  // footer wordmark
  drawStripFooter(ctx, ink);

  return c;
}

/** Recolor the strip paper while keeping the photos and printed Virtual Photobooth branding. */
export function renderFrameFill(base: HTMLCanvasElement, fill: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = STRIP_W;
  c.height = STRIP_H;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, STRIP_W, STRIP_H);

  for (let i = 0; i < PHOTO_COUNT; i++) {
    const r = cellRect(i);
    ctx.save();
    roundRectPath(ctx, r.x, r.y, r.w, r.h, 10);
    ctx.clip();
    ctx.drawImage(base, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  const ink = brandInkFor(fill);
  drawStripHeader(ctx, ink);
  drawStripFooter(ctx, ink);
  return c;
}

/* ------------------------------------------------------------------------------------------------
 * Stickers
 * ---------------------------------------------------------------------------------------------- */

function stickerShadow(ctx: CanvasRenderingContext2D) {
  ctx.shadowColor = "rgba(25, 15, 5, 0.45)";
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 5;
}

function noShadow(ctx: CanvasRenderingContext2D) {
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, outer: number, inner: number) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** Draws one sticker centred on (0,0), fitting in a 100 × 100 box. Assumes translate/rotate/scale. */
function drawStickerShape(ctx: CanvasRenderingContext2D, kind: StickerKind) {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  if (kind === "star") {
    stickerShadow(ctx);
    const g = ctx.createLinearGradient(0, -48, 0, 46);
    g.addColorStop(0, "#ffe993");
    g.addColorStop(0.5, "#f3c04a");
    g.addColorStop(1, "#cb8d1d");
    ctx.fillStyle = g;
    starPath(ctx, 0, 3, 48, 21);
    ctx.fill();
    noShadow(ctx);
    ctx.strokeStyle = "rgba(122,78,10,0.85)";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ellipse(ctx, -11, -17, 10, 5);
    ctx.fill();
    return;
  }

  if (kind === "heart") {
    stickerShadow(ctx);
    const g = ctx.createLinearGradient(0, -38, 0, 42);
    g.addColorStop(0, "#ff8a83");
    g.addColorStop(0.5, "#e03a40");
    g.addColorStop(1, "#a8161f");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 42);
    ctx.bezierCurveTo(-60, 4, -48, -46, -15, -37);
    ctx.bezierCurveTo(-5, -34, 0, -26, 0, -21);
    ctx.bezierCurveTo(0, -26, 5, -34, 15, -37);
    ctx.bezierCurveTo(48, -46, 60, 4, 0, 42);
    ctx.closePath();
    ctx.fill();
    noShadow(ctx);
    ctx.strokeStyle = "rgba(110,12,18,0.8)";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.beginPath();
    ctx.ellipse(-19, -17, 10, 6, -0.5, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  if (kind === "camera") {
    stickerShadow(ctx);
    // viewfinder hump
    ctx.fillStyle = "#4b5057";
    roundRectPath(ctx, -20, -44, 40, 22, 7);
    ctx.fill();
    // body
    const g = ctx.createLinearGradient(0, -34, 0, 36);
    g.addColorStop(0, "#a3a9b1");
    g.addColorStop(0.5, "#666c75");
    g.addColorStop(1, "#33373d");
    ctx.fillStyle = g;
    roundRectPath(ctx, -48, -32, 96, 66, 13);
    ctx.fill();
    noShadow(ctx);
    ctx.strokeStyle = "rgba(20,22,26,0.85)";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    // flash + lamp
    ctx.fillStyle = "#ffe08a";
    roundRectPath(ctx, -39, -24, 20, 11, 3);
    ctx.fill();
    ctx.fillStyle = "#ff5a4d";
    ellipse(ctx, 34, -19, 4, 4);
    ctx.fill();
    // lens
    ctx.fillStyle = "#e3e7ec";
    ellipse(ctx, 0, 4, 25, 25);
    ctx.fill();
    ctx.strokeStyle = "rgba(25,28,33,0.85)";
    ctx.lineWidth = 3;
    ctx.stroke();
    const glass = ctx.createRadialGradient(-6, -3, 2, 0, 4, 19);
    glass.addColorStop(0, "#9fd4ff");
    glass.addColorStop(0.5, "#2e6ca6");
    glass.addColorStop(1, "#10233d");
    ctx.fillStyle = glass;
    ellipse(ctx, 0, 4, 17, 17);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ellipse(ctx, -6, -2, 4.5, 3.2);
    ctx.fill();
    return;
  }

  if (kind === "smile") {
    stickerShadow(ctx);
    const g = ctx.createRadialGradient(-14, -16, 4, 0, 0, 52);
    g.addColorStop(0, "#fff0a0");
    g.addColorStop(0.55, "#f8cc42");
    g.addColorStop(1, "#d99a16");
    ctx.fillStyle = g;
    ellipse(ctx, 0, 0, 47, 47);
    ctx.fill();
    noShadow(ctx);
    ctx.strokeStyle = "rgba(122,78,10,0.85)";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    // eyes
    ctx.fillStyle = "#3a2508";
    ellipse(ctx, -16, -9, 6, 8.5);
    ctx.fill();
    ellipse(ctx, 16, -9, 6, 8.5);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ellipse(ctx, -14, -12, 2, 2);
    ctx.fill();
    ellipse(ctx, 18, -12, 2, 2);
    ctx.fill();
    // cheeks
    ctx.fillStyle = "rgba(240,110,90,0.4)";
    ellipse(ctx, -30, 10, 8, 5.5);
    ctx.fill();
    ellipse(ctx, 30, 10, 8, 5.5);
    ctx.fill();
    // smile
    ctx.strokeStyle = "#3a2508";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(-21, 11);
    ctx.quadraticCurveTo(0, 34, 21, 11);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.4)";
    ctx.beginPath();
    ctx.ellipse(-20, -28, 12, 6, -0.5, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  if (kind === "crown") {
    stickerShadow(ctx);
    const g = ctx.createLinearGradient(0, -46, 0, 38);
    g.addColorStop(0, "#ffe993");
    g.addColorStop(0.5, "#f1bd45");
    g.addColorStop(1, "#c4861a");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-44, 30);
    ctx.lineTo(-50, -28);
    ctx.lineTo(-24, -8);
    ctx.lineTo(0, -44);
    ctx.lineTo(24, -8);
    ctx.lineTo(50, -28);
    ctx.lineTo(44, 30);
    ctx.closePath();
    ctx.fill();
    roundRectPath(ctx, -44, 24, 88, 22, 7);
    ctx.fill();
    noShadow(ctx);
    ctx.strokeStyle = "rgba(122,78,10,0.85)";
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(-44, 30);
    ctx.lineTo(-50, -28);
    ctx.lineTo(-24, -8);
    ctx.lineTo(0, -44);
    ctx.lineTo(24, -8);
    ctx.lineTo(50, -28);
    ctx.lineTo(44, 30);
    ctx.stroke();
    roundRectPath(ctx, -44, 24, 88, 22, 7);
    ctx.stroke();
    // jewels
    const jewel = (x: number, y: number, r: number, color: string) => {
      ctx.fillStyle = color;
      ellipse(ctx, x, y, r, r);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.6)";
      ellipse(ctx, x - r * 0.3, y - r * 0.35, r * 0.32, r * 0.32);
      ctx.fill();
    };
    jewel(-50, -32, 7, "#e0484e");
    jewel(0, -48, 8, "#4aa3d8");
    jewel(50, -32, 7, "#e0484e");
    jewel(-17, 35, 6, "#4aa3d8");
    jewel(17, 35, 6, "#e0484e");
    return;
  }

  // sparkle
  stickerShadow(ctx);
  const g = ctx.createLinearGradient(0, -48, 0, 48);
  g.addColorStop(0, "#fffbe8");
  g.addColorStop(0.55, "#ffe9a6");
  g.addColorStop(1, "#f0bf52");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -48);
  ctx.bezierCurveTo(6, -18, 18, -6, 48, 0);
  ctx.bezierCurveTo(18, 6, 6, 18, 0, 48);
  ctx.bezierCurveTo(-6, 18, -18, 6, -48, 0);
  ctx.bezierCurveTo(-18, -6, -6, -18, 0, -48);
  ctx.closePath();
  ctx.fill();
  noShadow(ctx);
  ctx.strokeStyle = "rgba(176,124,26,0.75)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ellipse(ctx, 0, 0, 7, 7);
  ctx.fill();
}

export function drawSticker(ctx: CanvasRenderingContext2D, s: Sticker) {
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(s.rot);
  ctx.scale(s.size / 100, s.size / 100);
  drawStickerShape(ctx, s.kind);
  ctx.restore();
}

export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[]) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    if (!s.pts.length) continue;
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.beginPath();
    const first = s.pts[0];
    if (s.pts.length === 1) {
      ctx.arc(first[0], first[1], s.size / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.moveTo(first[0], first[1]);
    if (s.pts.length === 2) {
      ctx.lineTo(s.pts[1][0], s.pts[1][1]);
    } else {
      for (let i = 1; i < s.pts.length - 1; i++) {
        const p = s.pts[i];
        const n = s.pts[i + 1];
        ctx.quadraticCurveTo(p[0], p[1], (p[0] + n[0]) / 2, (p[1] + n[1]) / 2);
      }
      const last = s.pts[s.pts.length - 1];
      ctx.lineTo(last[0], last[1]);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function drawAnnotations(ctx: CanvasRenderingContext2D, a: Annotations) {
  ctx.save();
  drawStrokes(ctx, a.strokes);
  for (const s of a.stickers) drawSticker(ctx, s);
  ctx.restore();
}

/* ------------------------------------------------------------------------------------------------
 * Export
 * ---------------------------------------------------------------------------------------------- */

/** The full-resolution finished strip: base paper + every stroke and sticker. */
export function renderFinishedStrip(
  base: HTMLCanvasElement,
  annotations: Annotations,
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = STRIP_W;
  c.height = STRIP_H;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  ctx.drawImage(base, 0, 0);
  drawAnnotations(ctx, annotations);
  return c;
}

/**
 * Decode a strip image (JPEG data URL: a partner's result, a shared link or a saved gallery
 * thumbnail) back into a full-size 1200 × 2542 canvas.
 */
export function loadStripImage(dataUrl: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = STRIP_W;
      c.height = STRIP_H;
      const ctx = c.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas 2D is unavailable"));
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#f6f2e9";
      ctx.fillRect(0, 0, STRIP_W, STRIP_H);
      ctx.drawImage(img, 0, 0, STRIP_W, STRIP_H);
      resolve(c);
    };
    img.onerror = () => reject(new Error("Could not decode the strip image"));
    img.src = dataUrl;
  });
}

/** A JPEG data URL of the strip, scaled down to `maxW` so it is small enough to share or keep. */
export function stripToJpegDataUrl(canvas: HTMLCanvasElement, maxW = 720, quality = 0.82): string {
  const scale = Math.min(1, maxW / canvas.width);
  const c = document.createElement("canvas");
  c.width = Math.round(canvas.width * scale);
  c.height = Math.round(canvas.height * scale);
  const ctx = c.getContext("2d");
  if (!ctx) return canvas.toDataURL("image/jpeg", quality);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", quality);
}

export const dataUrlPayload = (url: string) => url.slice(url.indexOf(",") + 1);
export const payloadToDataUrl = (payload: string) => `data:image/jpeg;base64,${payload}`;

/** base64 ↔ base64url for ASCII payloads (a JPEG data URL's base64). */
export function b64ToUrl(b64: string) {
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function urlToB64(s: string) {
  const clean = s.replace(/-/g, "+").replace(/_/g, "/");
  return clean + "=".repeat((4 - (clean.length % 4)) % 4);
}

/* ------------------------------------------------------------------------------------------------
 * Small helpers shared by the scenes
 * ---------------------------------------------------------------------------------------------- */

export { randomBoothCode, formatBoothCode, normalizeBoothCode } from "./protocol";

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the textarea trick */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

const GALLERY_KEY = "vpb.gallery.v1";

/** Strips saved on this device, newest first. */
export function loadGallery(): string[] {
  try {
    const raw = localStorage.getItem(GALLERY_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr)
      ? arr.filter((x): x is string => typeof x === "string").slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

/** Keep a strip in the on-device "virtual gallery". Returns false if storage is unavailable. */
export function saveToGallery(dataUrl: string): boolean {
  try {
    const next = [dataUrl, ...loadGallery()].slice(0, 6);
    localStorage.setItem(GALLERY_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}
