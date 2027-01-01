/**
 * The photo strip: layout, compositing of participant feeds into one photo, the supplied
 * photostrip templates, brush strokes / stickers drawn on the paper, and export helpers.
 *
 * Everything is expressed in strip units on a shared 1200 × 3600 canvas. Template slot rectangles,
 * masks and date regions live in styles.ts and are converted into those units here.
 */
import type { FeedSlot } from "./cameras";
import {
  CLASSIC_LAYOUT,
  STRIP_H,
  STRIP_W,
  classicCellRect,
  getStyle,
  loadedImage,
  slotRect,
  type CanvasRect,
  type StripStyle,
} from "./styles";

export { STRIP_W, STRIP_H, preloadStyleAssets, getStyle, slotRect } from "./styles";
export type { StripStyle } from "./styles";

/** Classic paper takes four photos; template styles drive their own counts via styles.ts. */
export const PHOTO_COUNT = 4;
export const PHOTO_W = 1000;
export const PHOTO_H = 1000;

export type Rect = CanvasRect;
export const cellRect = classicCellRect;
export const STRIP_MARGIN = CLASSIC_LAYOUT.margin;
export const CELL_W = CLASSIC_LAYOUT.cellW;
export const CELL_H = CLASSIC_LAYOUT.cellH;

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

export const BRUSH_SIZE = 28;
export const STICKER_SIZE = 150;

/** True when the point is on paper (not on a photo, not off the strip). */
export function isOnPaper(x: number, y: number, styleId = "classic"): boolean {
  if (x < 6 || y < 6 || x > STRIP_W - 6 || y > STRIP_H - 6) return false;
  const style = getStyle(styleId);
  if (style.classic) {
    for (let i = 0; i < PHOTO_COUNT; i++) {
      const r = cellRect(i);
      if (x >= r.x - 3 && x <= r.x + r.w + 3 && y >= r.y - 3 && y <= r.y + r.h + 3) return false;
    }
    return true;
  }
  for (let i = 0; i < style.photoCount; i++) {
    const r = slotRect(style, i);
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
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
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
  ctx.font = "700 52px Plaque, Georgia, 'Times New Roman', serif";
  spacedText(ctx, "VIRTUAL PHOTOBOOTH", STRIP_W / 2, 74, 8);
  ctx.save();
  ctx.globalAlpha = 0.72;
  ornamentRule(ctx, 102, ink);
  ctx.restore();
}

function drawStripFooter(ctx: CanvasRenderingContext2D, ink: string, dateText?: string) {
  const fy = STRIP_H - CLASSIC_LAYOUT.footer;
  ctx.save();
  ctx.globalAlpha = 0.72;
  ornamentRule(ctx, fy + (dateText ? 30 : 32), ink);
  ctx.restore();
  ctx.fillStyle = ink;
  ctx.textBaseline = "alphabetic";
  if (dateText) {
    // dated Classic: the session date sits between the ornament rule and the wordmark
    ctx.font = "700 32px Label, 'Arial Narrow', Arial, sans-serif";
    spacedText(ctx, dateText, STRIP_W / 2, fy + 86, 4);
  }
  const shift = dateText ? 26 : 0;
  ctx.font = "700 50px Plaque, Georgia, 'Times New Roman', serif";
  spacedText(ctx, "VIRTUAL", STRIP_W / 2, fy + 104 + shift, 13);
  spacedText(ctx, "PHOTOBOOTH", STRIP_W / 2, fy + 158 + shift - (dateText ? 4 : 0), 10);
  ctx.font = "600 19px Label, 'Arial Narrow', Arial, sans-serif";
  ctx.globalAlpha = 0.6;
  spacedText(ctx, "KEEP THIS STRIP FOREVER", STRIP_W / 2, fy + 204 + (dateText ? 12 : 0), 6);
  ctx.globalAlpha = 1;
}

/** Cover-crop a canvas into a target rectangle. */
function drawPhotoCover(ctx: CanvasRenderingContext2D, photo: HTMLCanvasElement, r: CanvasRect) {
  const sw = photo.width;
  const sh = photo.height;
  if (!sw || !sh) return;
  const scale = Math.max(r.w / sw, r.h / sh);
  const cw = r.w / scale;
  const ch = r.h / scale;
  const sx = (sw - cw) / 2;
  const sy = (sh - ch) / 2;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo, sx, sy, cw, ch, r.x, r.y, r.w, r.h);
}

/* ------------------------------------------------------------------------------------------------
 * Photo capture — 1 full, 2 or 3 side by side, 4 in a 2 × 2 grid
 * ---------------------------------------------------------------------------------------------- */

export function compositeCells(people: number): CanvasRect[] {
  const n = Math.max(1, Math.min(4, Math.round(people)));
  if (n === 1) return [{ x: 0, y: 0, w: PHOTO_W, h: PHOTO_H }];
  if (n === 2) {
    const w = PHOTO_W / 2;
    return [
      { x: 0, y: 0, w, h: PHOTO_H },
      { x: w, y: 0, w, h: PHOTO_H },
    ];
  }
  if (n === 3) {
    const w = PHOTO_W / 3;
    return [
      { x: 0, y: 0, w, h: PHOTO_H },
      { x: w, y: 0, w, h: PHOTO_H },
      { x: w * 2, y: 0, w, h: PHOTO_H },
    ];
  }
  const w = PHOTO_W / 2;
  const h = PHOTO_H / 2;
  return [
    { x: 0, y: 0, w, h },
    { x: w, y: 0, w, h },
    { x: 0, y: h, w, h },
    { x: w, y: h, w, h },
  ];
}

/**
 * One photo from the active participant feeds: 1 fills the frame, 2–3 sit side by side, 4 form
 * a 2 × 2 grid. There is no gap between cells — each feed is cover-cropped to its cell.
 */
export function captureComposite(slots: FeedSlot[], people = slots.length): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = PHOTO_W;
  c.height = PHOTO_H;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  ctx.fillStyle = "#0c1111";
  ctx.fillRect(0, 0, PHOTO_W, PHOTO_H);
  const active = slots.slice(0, Math.max(1, Math.min(4, people || slots.length)));
  const cells = compositeCells(active.length || 1);
  active.forEach((slot, i) => {
    const r = cells[i];
    if (!r) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    slot.draw(ctx, r.x, r.y, r.w, r.h, true);
    ctx.restore();
  });
  return c;
}

/* ------------------------------------------------------------------------------------------------
 * Strip renderers
 * ---------------------------------------------------------------------------------------------- */

/** Date metadata for rendered Classic canvases, so bucket-fill re-renders keep the date stamp. */
const classicMeta = new WeakMap<HTMLCanvasElement, { dateStamp: boolean; date: Date }>();

/** The plain Classic paper: photos, printed title and footer (plus the session date when asked). */
function renderClassicPaper(
  photos: HTMLCanvasElement[],
  ink = "#2a2520",
  dateStamp = false,
  date?: Date,
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = STRIP_W;
  c.height = STRIP_H;
  classicMeta.set(c, { dateStamp, date: date ?? new Date() });
  const ctx = c.getContext("2d");
  if (!ctx) return c;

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
  for (let i = 0; i < 4200; i++) {
    const x = rnd() * STRIP_W;
    const y = rnd() * STRIP_H;
    const r = 0.6 + rnd() * 1.9;
    ctx.fillStyle =
      rnd() > 0.5
        ? `rgba(96,78,52,${0.02 + rnd() * 0.035})`
        : `rgba(255,255,255,${0.05 + rnd() * 0.08})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  drawStripHeader(ctx, ink);

  for (let i = 0; i < PHOTO_COUNT; i++) {
    const r = cellRect(i);
    const photo = photos[i];
    ctx.save();
    roundRectPath(ctx, r.x, r.y, r.w, r.h, 14);
    ctx.clip();
    if (photo) {
      drawPhotoCover(ctx, photo, r);
    } else {
      const g = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
      g.addColorStop(0, "#5d6366");
      g.addColorStop(1, "#3e4447");
      ctx.fillStyle = g;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.font = "700 64px Plaque, Georgia, serif";
      ctx.textAlign = "center";
      ctx.fillText(String(i + 1), r.x + r.w / 2, r.y + r.h / 2 + 22);
    }
    ctx.restore();
    // hairline print border
    ctx.save();
    roundRectPath(ctx, r.x, r.y, r.w, r.h, 14);
    ctx.strokeStyle = "rgba(30,24,16,0.22)";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
  }

  drawStripFooter(ctx, ink, dateStamp ? formatSessionDate(date ?? new Date()) : undefined);
  return c;
}

export function formatSessionDate(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const yy = String(date.getFullYear()).slice(-2);
  return `${mm}/${dd}/${yy}`;
}

/* ---- adaptive date ink ------------------------------------------------------------------------ */

function parseHexColor(color: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  let hex = m[1];
  if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  const v = Number.parseInt(hex, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function srgbToLinear(v: number) {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(r: number, g: number, b: number) {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(a: number, b: number) {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const DATE_INK_LIGHT = "#fffaf0";
const DATE_INK_DARK = "#14110d";
/** Enough contrast for bold display text on a photo (WCAG large-text threshold). */
const DATE_MIN_CONTRAST = 3.0;
/** Luminance spread under the date box above which the backdrop counts as busy. */
const DATE_BUSY_SPREAD = 0.1;

type DateInk = { fill: string; outline: string | null };
type DateBackdrop = { luminance: number; spread: number };

function measureBackdrop(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): DateBackdrop | null {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(cw, Math.ceil(x + w));
  const y1 = Math.min(ch, Math.ceil(y + h));
  if (x1 <= x0 || y1 <= y0) return null;
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  } catch {
    return null;
  }
  const count = (x1 - x0) * (y1 - y0);
  let linSum = 0;
  let srgbSum = 0;
  let srgbSqSum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    linSum += relativeLuminance(r, g, b);
    const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    srgbSum += l;
    srgbSqSum += l * l;
  }
  const mean = srgbSum / count;
  const variance = Math.max(0, srgbSqSum / count - mean * mean);
  return { luminance: linSum / count, spread: Math.sqrt(variance) };
}

/**
 * Pure decision behind the date ink: the designed ink stays when it has enough contrast against
 * the backdrop's mean luminance; otherwise the nearer of near-white / near-black wins, with a
 * subtle opposing outline when the backdrop is busy (large luminance spread).
 */
export function chooseDateInk(
  backdrop: { luminance: number; spread: number } | null,
  designed: string,
): { fill: string; outline: string | null } {
  if (!backdrop) return { fill: designed, outline: null };
  const designedRgb = parseHexColor(designed);
  if (designedRgb) {
    const designedLum = relativeLuminance(designedRgb[0], designedRgb[1], designedRgb[2]);
    if (contrastRatio(designedLum, backdrop.luminance) >= DATE_MIN_CONTRAST) {
      return { fill: designed, outline: null };
    }
  }
  const lightLum = relativeLuminance(255, 250, 240);
  const darkLum = relativeLuminance(20, 17, 13);
  const useLight = contrastRatio(lightLum, backdrop.luminance) >= contrastRatio(darkLum, backdrop.luminance);
  if (backdrop.spread < DATE_BUSY_SPREAD) {
    return { fill: useLight ? DATE_INK_LIGHT : DATE_INK_DARK, outline: null };
  }
  // busy backdrop: a soft opposing outline keeps the strokes readable over mixed pixels
  return {
    fill: useLight ? DATE_INK_LIGHT : DATE_INK_DARK,
    outline: useLight ? "rgba(16, 13, 10, 0.5)" : "rgba(255, 250, 240, 0.62)",
  };
}

/**
 * Pick the date ink against what is actually under the date box (photo pixels after filtering,
 * plus any artwork).
 */
function pickDateInk(
  ctx: CanvasRenderingContext2D,
  designed: string,
  cx: number,
  cy: number,
  textW: number,
  textSize: number,
): DateInk {
  const backdrop = measureBackdrop(ctx, cx - textW / 2 - textSize * 0.2, cy - textSize * 0.62, textW + textSize * 0.4, textSize * 1.24);
  return chooseDateInk(backdrop, designed);
}

function drawDateStamp(ctx: CanvasRenderingContext2D, style: StripStyle, date: Date) {
  const d = style.date;
  if (!d) return;
  const sx = STRIP_W / 591;
  const sy = STRIP_H / 1772;
  const cx = (d.x + d.w / 2) * sx;
  const cy = (d.y + d.h / 2) * sy;
  const maxW = d.w * sx;
  const baseSize = d.size * sx;
  const text = formatSessionDate(date);
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  // shrink to fit the designed date area (never spill over the artwork)
  let size = baseSize;
  const font = (px: number) => `${d.weight} ${px}px ${d.family}`;
  ctx.font = font(size);
  const spacing = (d.letterSpacing ?? 0) * sx;
  const widthOf = () => ctx.measureText(text).width + spacing * Math.max(0, text.length - 1);
  let w = widthOf();
  if (w > maxW) {
    size = Math.max(12, size * (maxW / w));
    ctx.font = font(size);
    w = widthOf();
  }
  // drawn after photos + foreground, so the ink adapts to the filtered photo underneath
  const ink = pickDateInk(ctx, d.color, cx, cy, w, size);
  ctx.font = font(size);
  const paint = (mode: "fill" | "stroke") => {
    if (spacing > 0) {
      const chars = Array.from(text);
      const total = chars.reduce((a, ch) => a + ctx.measureText(ch).width, 0) + spacing * (chars.length - 1);
      let x = cx - total / 2;
      ctx.textAlign = "left";
      for (const ch of chars) {
        if (mode === "fill") ctx.fillText(ch, x, cy);
        else ctx.strokeText(ch, x, cy);
        x += ctx.measureText(ch).width + spacing;
      }
    } else {
      ctx.textAlign = "center";
      if (mode === "fill") ctx.fillText(text, cx, cy);
      else ctx.strokeText(text, cx, cy);
    }
  };
  if (ink.outline) {
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1.5, size * 0.07);
    ctx.strokeStyle = ink.outline;
    ctx.shadowColor = ink.outline;
    ctx.shadowBlur = Math.max(2, size * 0.09);
    paint("stroke");
    ctx.restore();
  }
  ctx.fillStyle = ink.fill;
  paint("fill");
  ctx.restore();
}

function renderTemplateStrip(
  photos: HTMLCanvasElement[],
  style: StripStyle,
  dateStamp: boolean,
  date: Date,
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = STRIP_W;
  c.height = STRIP_H;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  ctx.fillStyle = "#141416";
  ctx.fillRect(0, 0, STRIP_W, STRIP_H);

  const plateUrl = dateStamp ? style.datedPlate : style.undatedPlate;
  const fgUrl = dateStamp ? style.datedForeground : style.undatedForeground;
  const plate = loadedImage(plateUrl);
  if (plate) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(plate, 0, 0, STRIP_W, STRIP_H);
  }

  for (let i = 0; i < style.photoCount; i++) {
    // slotRect is the foreground's transparent window bbox expanded by a few pixels: the photo is
    // drawn oversized with a plain rectangular clip and the opaque foreground masks the real edge.
    const r = slotRect(style, i);
    const photo = photos[i];
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    if (photo) {
      drawPhotoCover(ctx, photo, r);
    } else {
      const g = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
      g.addColorStop(0, "#4f5f63");
      g.addColorStop(1, "#2f393c");
      ctx.fillStyle = g;
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
    ctx.restore();
  }

  // Transparent artwork overlay: everything outside the photo masks plus any decorative objects
  // that sit in front of the windows (clappers, stickers, bows, ornaments…).
  const fg = loadedImage(fgUrl);
  if (fg) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(fg, 0, 0, STRIP_W, STRIP_H);
  }

  if (dateStamp && style.date) drawDateStamp(ctx, style, date);
  return c;
}

export type BaseStripOptions = {
  styleId?: string;
  dateStamp?: boolean;
  date?: Date;
};

/** The plain strip that every creation starts from: photos, artwork/paper, printed title and date. */
export function renderBaseStrip(photos: HTMLCanvasElement[], options: BaseStripOptions = {}): HTMLCanvasElement {
  const style = getStyle(options.styleId);
  const date = options.date ?? new Date();
  if (style.classic) return renderClassicPaper(photos, undefined, options.dateStamp === true, date);
  return renderTemplateStrip(photos, style, options.dateStamp === true, date);
}

/** Recolor Classic paper while keeping the photos and Virtual Photobooth branding. Classic only. */
export function renderFrameFill(base: HTMLCanvasElement, fill: string, styleId = "classic"): HTMLCanvasElement {
  const style = getStyle(styleId);
  if (!style.classic) return base;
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
    roundRectPath(ctx, r.x, r.y, r.w, r.h, 14);
    ctx.clip();
    ctx.drawImage(base, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
    ctx.restore();
  }
  const ink = brandInkFor(fill);
  const meta = classicMeta.get(base);
  drawStripHeader(ctx, ink);
  drawStripFooter(ctx, ink, meta?.dateStamp ? formatSessionDate(meta.date) : undefined);
  classicMeta.set(c, meta ?? { dateStamp: false, date: new Date() });
  return c;
}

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
export function renderFinishedStrip(base: HTMLCanvasElement, annotations: Annotations): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = STRIP_W;
  c.height = STRIP_H;
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  ctx.drawImage(base, 0, 0, STRIP_W, STRIP_H);
  drawAnnotations(ctx, annotations);
  return c;
}

/** Decode a strip image (partner result, shared link or saved gallery copy) into a 1200 × 3600 canvas. */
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
      ctx.fillStyle = "#141416";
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
  ctx.fillStyle = "#141416";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", quality);
}

export const dataUrlPayload = (url: string) => url.slice(url.indexOf(",") + 1);
export const payloadToDataUrl = (payload: string) => `data:image/jpeg;base64,${payload}`;
export const payloadToImageDataUrl = (payload: string) => (payload.startsWith("data:") ? payload : `data:image/jpeg;base64,${payload}`);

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

const GALLERY_KEY = "vpb.gallery.v2";
const LEGACY_GALLERY_KEY = "vpb.gallery.v1";

/** Strips saved on this device, newest first. */
export function loadGallery(): string[] {
  try {
    const raw = localStorage.getItem(GALLERY_KEY) ?? localStorage.getItem(LEGACY_GALLERY_KEY);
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
    // A 720 × 2160 JPEG can be large; retry with a smaller copy before giving up.
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 360;
      canvas.height = 1080;
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      const img = new Image();
      img.src = dataUrl;
      if (!img.complete) return false;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const tiny = canvas.toDataURL("image/jpeg", 0.7);
      const next = [tiny, ...loadGallery()].slice(0, 6);
      localStorage.setItem(GALLERY_KEY, JSON.stringify(next));
      return true;
    } catch {
      return false;
    }
  }
}
