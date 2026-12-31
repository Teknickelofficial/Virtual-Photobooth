/**
 * Single-select live photobooth filters.
 *
 * A filter wraps a FeedSlot's `draw` method, so the exact same pixels are produced wherever the
 * feed is painted: the HTML live preview, the mini strip, the 3D booth screens and the final
 * capture composite saved into the photostrip.
 */
import type { FeedSlot } from "./cameras";

export const FILTER_IDS = [
  "original",
  "color-leak",
  "slumber",
  "fade",
  "lofi",
  "inkwell",
  "willow",
  "graphite",
  "fisheye",
] as const;

export type FilterId = (typeof FILTER_IDS)[number];

export type FilterDef = {
  id: FilterId;
  name: string;
  blurb: string;
  css: string;
  fisheye?: boolean;
  overlay?: "leak" | "slumber" | "fade" | "lofi" | "inkwell" | "willow" | "graphite" | "fisheye";
  /** small swatch colours for the picker chip */
  swatch: [string, string];
};

export const FILTERS: FilterDef[] = [
  {
    id: "original",
    name: "Original",
    blurb: "Clean booth camera — no grade.",
    css: "none",
    swatch: ["#8fd3e8", "#f5d36a"],
  },
  {
    id: "color-leak",
    name: "Color Leak",
    blurb: "Warm red-orange light leaks across the corners.",
    css: "contrast(1.05) saturate(1.18) brightness(1.02)",
    overlay: "leak",
    swatch: ["#ff7a3d", "#ffd36b"],
  },
  {
    id: "slumber",
    name: "Slumber",
    blurb: "Soft-light glow with creamy, sleepy warmth.",
    css: "brightness(1.08) contrast(0.88) saturate(0.82) sepia(0.14)",
    overlay: "slumber",
    swatch: ["#f6d7c4", "#b78c7c"],
  },
  {
    id: "fade",
    name: "Fade",
    blurb: "Lifted blacks and a washed-out matte finish.",
    css: "contrast(0.8) brightness(1.09) saturate(0.76)",
    overlay: "fade",
    swatch: ["#d9d4cd", "#b9c4c0"],
  },
  {
    id: "lofi",
    name: "Lo-Fi",
    blurb: "Punchy contrast, saturated colour and a heavy vignette.",
    css: "contrast(1.22) saturate(1.4) brightness(0.97)",
    overlay: "lofi",
    swatch: ["#e2476d", "#2bb7b0"],
  },
  {
    id: "inkwell",
    name: "Inkwell",
    blurb: "Deep black-and-white print with crisp contrast.",
    css: "grayscale(1) contrast(1.3) brightness(1.02)",
    overlay: "inkwell",
    swatch: ["#202020", "#d8d8d8"],
  },
  {
    id: "willow",
    name: "Willow",
    blurb: "Faded sepia with a soft green-gold cast.",
    css: "sepia(0.42) grayscale(0.2) saturate(0.78) brightness(1.03) contrast(0.95)",
    overlay: "willow",
    swatch: ["#c8c79a", "#7f8f6a"],
  },
  {
    id: "graphite",
    name: "Graphite",
    blurb: "Pale pencil-sketch monochrome with silver grain.",
    css: "grayscale(1) contrast(0.92) brightness(1.08)",
    overlay: "graphite",
    swatch: ["#e7e7e7", "#7b7b7b"],
  },
  {
    id: "fisheye",
    name: "Fisheye",
    blurb: "A bulging peephole lens with dark rounded corners.",
    css: "saturate(1.1) contrast(1.06) brightness(1.02)",
    fisheye: true,
    overlay: "fisheye",
    swatch: ["#5cc6e8", "#1b2c53"],
  },
];

export const DEFAULT_FILTER_ID: FilterId = "original";

export function getFilter(id: string | undefined | null): FilterDef {
  return FILTERS.find((f) => f.id === id) ?? FILTERS[0];
}

/* ------------------------------------------------------------------------------------------------
 * Shared offscreen canvases (one per wrapper, resized lazily)
 * ---------------------------------------------------------------------------------------------- */

let grainPattern: HTMLCanvasElement | null = null;
function getGrainPattern(): HTMLCanvasElement | null {
  if (grainPattern) return grainPattern;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d");
  if (!g) return null;
  const img = g.createImageData(128, 128);
  let seed = 0x51f15e;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const v = seed >>> 24;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  grainPattern = c;
  return c;
}

function scratchCanvas(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } | null {
  const c = document.createElement("canvas");
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  const g = c.getContext("2d");
  return g ? { c, g } : null;
}

function clipToRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
}

/** Barrel-distort the raw frame. Runs at a low working resolution and upscales smoothly. */
function drawFisheye(
  target: CanvasRenderingContext2D,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  raw: HTMLCanvasElement,
) {
  const w = 256;
  const h = Math.max(64, Math.round((256 * dh) / Math.max(1, dw)));
  const src = scratchCanvas(w, h);
  if (!src) return;
  src.g.drawImage(raw, 0, 0, w, h);
  let data: ImageData;
  try {
    data = src.g.getImageData(0, 0, w, h);
  } catch {
    target.drawImage(raw, dx, dy, dw, dh);
    return;
  }
  const out = scratchCanvas(w, h);
  if (!out) return;
  const dst = out.g.createImageData(w, h);
  const k = 0.42;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (x - cx) / cx;
      const ny = (y - cy) / cy;
      const r2 = nx * nx + ny * ny;
      // barrels bulge: samples near the middle are stretched outward, edges pull in
      const f = 1 + k * r2;
      const sx = cx + nx * f * cx;
      const sy = cy + ny * f * cy;
      const di = (y * w + x) * 4;
      if (sx < 0 || sx > w - 1 || sy < 0 || sy > h - 1) {
        dst.data[di] = 12;
        dst.data[di + 1] = 10;
        dst.data[di + 2] = 10;
        dst.data[di + 3] = 255;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(w - 1, x0 + 1);
      const y1 = Math.min(h - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = (y0 * w + x0) * 4;
      const i10 = (y0 * w + x1) * 4;
      const i01 = (y1 * w + x0) * 4;
      const i11 = (y1 * w + x1) * 4;
      for (let c = 0; c < 3; c++) {
        const top = data.data[i00 + c] * (1 - fx) + data.data[i10 + c] * fx;
        const bot = data.data[i01 + c] * (1 - fx) + data.data[i11 + c] * fx;
        dst.data[di + c] = top * (1 - fy) + bot * fy;
      }
      dst.data[di + 3] = 255;
    }
  }
  out.g.putImageData(dst, 0, 0);
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = "high";
  target.drawImage(out.c, dx, dy, dw, dh);
}

function drawOverlay(
  ctx: CanvasRenderingContext2D,
  def: FilterDef,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  if (!def.overlay) return;
  ctx.save();
  clipToRect(ctx, x, y, w, h);
  const blend = (mode: GlobalCompositeOperation, draw: () => void) => {
    ctx.save();
    ctx.globalCompositeOperation = mode;
    draw();
    ctx.restore();
  };

  if (def.overlay === "leak") {
    blend("screen", () => {
      let g = ctx.createRadialGradient(x + w * 0.96, y + h * 0.08, 0, x + w * 0.96, y + h * 0.08, w * 0.62);
      g.addColorStop(0, "rgba(255,82,36,0.62)");
      g.addColorStop(0.45, "rgba(255,120,46,0.28)");
      g.addColorStop(1, "rgba(255,120,46,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      g = ctx.createRadialGradient(x + w * 0.04, y + h * 0.96, 0, x + w * 0.04, y + h * 0.96, w * 0.55);
      g.addColorStop(0, "rgba(255,196,76,0.55)");
      g.addColorStop(0.5, "rgba(255,96,72,0.2)");
      g.addColorStop(1, "rgba(255,96,72,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    });
  }

  if (def.overlay === "slumber") {
    blend("screen", () => {
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, "rgba(255,225,197,0.3)");
      g.addColorStop(0.55, "rgba(255,236,214,0.1)");
      g.addColorStop(1, "rgba(238,197,184,0.26)");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    });
    blend("soft-light", () => {
      const g = ctx.createRadialGradient(x + w * 0.5, y + h * 0.42, 0, x + w * 0.5, y + h * 0.42, w * 0.62);
      g.addColorStop(0, "rgba(255,248,236,0.42)");
      g.addColorStop(1, "rgba(255,248,236,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    });
  }

  if (def.overlay === "fade") {
    blend("screen", () => {
      ctx.fillStyle = "rgba(232,225,214,0.22)";
      ctx.fillRect(x, y, w, h);
    });
    blend("source-over", () => {
      const g = ctx.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, "rgba(255,255,255,0.12)");
      g.addColorStop(0.55, "rgba(255,255,255,0)");
      g.addColorStop(1, "rgba(190,186,178,0.12)");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    });
  }

  if (def.overlay === "lofi") {
    blend("screen", () => {
      let g = ctx.createRadialGradient(x + w * 0.08, y + h * 0.12, 0, x + w * 0.08, y + h * 0.12, w * 0.52);
      g.addColorStop(0, "rgba(255,60,140,0.35)");
      g.addColorStop(1, "rgba(255,60,140,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      g = ctx.createRadialGradient(x + w * 0.94, y + h * 0.9, 0, x + w * 0.94, y + h * 0.9, w * 0.55);
      g.addColorStop(0, "rgba(30,220,215,0.34)");
      g.addColorStop(1, "rgba(30,220,215,0)");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    });
  }

  if (def.overlay === "willow") {
    blend("soft-light", () => {
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, "rgba(204,214,160,0.42)");
      g.addColorStop(1, "rgba(104,122,94,0.34)");
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    });
  }

  if (def.overlay === "graphite") {
    blend("screen", () => {
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      ctx.fillRect(x, y, w, h);
    });
    blend("overlay", () => {
      const grain = getGrainPattern();
      if (grain) {
        const pat = ctx.createPattern(grain, "repeat");
        if (pat) {
          ctx.globalAlpha = 0.16;
          ctx.fillStyle = pat;
          ctx.fillRect(x, y, w, h);
        }
      }
    });
  }

  if (def.overlay === "inkwell") {
    blend("overlay", () => {
      const grain = getGrainPattern();
      if (grain) {
        const pat = ctx.createPattern(grain, "repeat");
        if (pat) {
          ctx.globalAlpha = 0.2;
          ctx.fillStyle = pat;
          ctx.fillRect(x, y, w, h);
        }
      }
    });
  }

  // Shared vignette for the heavier looks
  if (
    def.overlay === "lofi" ||
    def.overlay === "inkwell" ||
    def.overlay === "fisheye" ||
    def.overlay === "graphite"
  ) {
    const strength = def.overlay === "lofi" ? 0.58 : def.overlay === "inkwell" ? 0.42 : def.overlay === "fisheye" ? 0.72 : 0.26;
    const g = ctx.createRadialGradient(x + w * 0.5, y + h * 0.5, Math.min(w, h) * 0.24, x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.72);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.62, `rgba(0,0,0,${strength * 0.25})`);
    g.addColorStop(1, `rgba(0,0,0,${strength})`);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

/** Draw a raw frame-producing callback into the target rectangle with `filter` applied. */
export function drawFilteredFrame(
  ctx: CanvasRenderingContext2D,
  def: FilterDef,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  rawDraw: (raw: CanvasRenderingContext2D) => void,
) {
  const w = Math.max(1, Math.round(Math.abs(dw)));
  const h = Math.max(1, Math.round(Math.abs(dh)));
  const scratch = scratchCanvas(w, h);
  if (!scratch) return;
  rawDraw(scratch.g);
  if (def.fisheye) {
    drawFisheye(ctx, dx, dy, dw, dh, scratch.c);
  } else {
    ctx.save();
    ctx.filter = def.css;
    ctx.drawImage(scratch.c, dx, dy, dw, dh);
    ctx.restore();
  }
  drawOverlay(ctx, def, dx, dy, dw, dh);
}

/** Wrap a slot so every draw call receives this filter. Original returns the same slot. */
export function withFilter(slot: FeedSlot, filterId: string | undefined | null): FeedSlot {
  const def = getFilter(filterId);
  if (def.id === "original") return slot;
  // One reusable scratch canvas per wrapped slot: live previews call draw every frame, so
  // allocating per frame would churn the canvas pool.
  let scratch: HTMLCanvasElement | null = null;
  return {
    ...slot,
    draw: (ctx, dx, dy, dw, dh, mirror = true) => {
      const w = Math.max(1, Math.round(Math.abs(dw)));
      const h = Math.max(1, Math.round(Math.abs(dh)));
      if (!scratch) scratch = document.createElement("canvas");
      if (scratch.width !== w || scratch.height !== h) {
        scratch.width = w;
        scratch.height = h;
      }
      const g = scratch.getContext("2d");
      if (!g) return;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, w, h);
      slot.draw(g, 0, 0, w, h, mirror);
      if (def.fisheye) {
        drawFisheye(ctx, dx, dy, dw, dh, scratch);
      } else {
        ctx.save();
        ctx.filter = def.css;
        ctx.drawImage(scratch, dx, dy, dw, dh);
        ctx.restore();
      }
      drawOverlay(ctx, def, dx, dy, dw, dh);
    },
  };
}
