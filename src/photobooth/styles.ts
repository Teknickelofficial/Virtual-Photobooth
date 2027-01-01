/**
 * Photostrip catalogue: Classic (the original paper strip, rebuilt at the long 1200 × 3600 shape)
 * plus the seven supplied photostrip designs. All template coordinates are authored in the
 * supplied artwork's 591 × 1772 space and scaled to the shared 1200 × 3600 print canvas.
 */
import plate1 from "../assets/photostrips/plate-1.png";
import fg1 from "../assets/photostrips/fg-1.png";
import plate3 from "../assets/photostrips/plate-3.png";
import fg3 from "../assets/photostrips/fg-3.png";
import plate5 from "../assets/photostrips/plate-5.png";
import fg5 from "../assets/photostrips/fg-5.png";
import plate7 from "../assets/photostrips/plate-7.png";
import fg7 from "../assets/photostrips/fg-7.png";
import plate9 from "../assets/photostrips/plate-9.png";
import fg9 from "../assets/photostrips/fg-9.png";
import plate10 from "../assets/photostrips/plate-10.png";
import fg10 from "../assets/photostrips/fg-10.png";
import plate11 from "../assets/photostrips/plate-11.png";
import fg11 from "../assets/photostrips/fg-11.png";
import plate13 from "../assets/photostrips/plate-13.png";
import fg13 from "../assets/photostrips/fg-13.png";
import plate14 from "../assets/photostrips/plate-14.png";
import fg14 from "../assets/photostrips/fg-14.png";

export const STRIP_W = 1200;
export const STRIP_H = 3600;
export const TEMPLATE_W = 591;
export const TEMPLATE_H = 1772;

/**
 * A photo window in the 591 × 1772 template coordinate space. Template slots are plain rectangles
 * (r = 0) derived from the foreground overlay's transparent windows; see `deriveWindows` below.
 */
export type SlotDef = { x: number; y: number; w: number; h: number; r: number };
export type CanvasRect = { x: number; y: number; w: number; h: number };

/** Extra template pixels a photo rectangle extends past its window so the opaque overlay masks the edge. */
export const WINDOW_PAD = 4;

/** Smallest transparent component that counts as a photo window (px² in template space). */
const WINDOW_MIN_AREA = 5000;

const win = (x: number, y: number, w: number, h: number): SlotDef => ({ x, y, w, h, r: 0 });

export type DateStyleDef = {
  /** bounds in template coordinates */
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  size: number;
  weight: number;
  family: string;
  letterSpacing?: number;
};

export type StripStyle = {
  id: string;
  name: string;
  blurb: string;
  photoCount: number;
  /** clean dated plate (placeholder date removed) and undated plate */
  datedPlate: string;
  undatedPlate: string;
  datedForeground: string;
  undatedForeground: string;
  slots: SlotDef[];
  date?: DateStyleDef;
  classic?: boolean;
  /** whether the paper can be recoloured with the bucket tool (Classic only) */
  bucketFill: boolean;
};

const SANS = "'Arial Rounded MT Bold', 'Trebuchet MS', Arial, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";
const DISPLAY = "'Arial Black', 'Arial Rounded MT Bold', Impact, sans-serif";

export const STYLES: StripStyle[] = [
  {
    id: "classic",
    name: "Classic",
    blurb: "The original cream paper strip — 4 photos, brush, stickers and bucket fill.",
    photoCount: 4,
    datedPlate: "",
    undatedPlate: "",
    datedForeground: "",
    undatedForeground: "",
    slots: [],
    classic: true,
    bucketFill: true,
  },
  {
    id: "drive-in",
    name: "Drive-In Film",
    blurb: "Black film border, open-air screens and a clapperboard — 3 photos.",
    photoCount: 3,
    datedPlate: plate1,
    undatedPlate: plate1,
    datedForeground: fg1,
    undatedForeground: fg1,
    // fallback values for `deriveTemplateWindows(fg1)` — kept identical to the runtime result
    slots: [win(56, 0, 479, 556), win(56, 581, 479, 608), win(56, 1205, 479, 567)],
    date: { x: 260, y: 1666, w: 222, h: 74, color: "#111008", size: 54, weight: 800, family: SANS },
    bucketFill: false,
  },
  {
    id: "editorial",
    name: "Editorial",
    blurb: "Cream magazine cover with a vertical masthead — 3 photos.",
    photoCount: 3,
    datedPlate: plate3,
    undatedPlate: plate3,
    datedForeground: fg3,
    undatedForeground: fg3,
    slots: [win(174, 60, 357, 535), win(174, 618, 357, 535), win(174, 1177, 357, 536)],
    date: { x: 350, y: 1706, w: 228, h: 68, color: "#141210", size: 48, weight: 400, family: SERIF },
    bucketFill: false,
  },
  {
    id: "duckling",
    name: "Duckling",
    blurb: "Sunny gingham, ducklings and rainbows — 4 photos.",
    photoCount: 4,
    datedPlate: plate5,
    undatedPlate: plate5,
    datedForeground: fg5,
    undatedForeground: fg5,
    slots: [win(59, 239, 480, 289), win(59, 565, 480, 286), win(59, 875, 480, 298), win(59, 1197, 480, 298)],
    date: { x: 200, y: 1588, w: 280, h: 94, color: "#7a3b25", size: 66, weight: 800, family: SANS },
    bucketFill: false,
  },
  {
    id: "receipt",
    name: "Keepsake Receipt",
    blurb: "A rounded receipt with barcode and date line — 3 photos.",
    photoCount: 3,
    datedPlate: plate7,
    undatedPlate: plate7,
    datedForeground: fg7,
    undatedForeground: fg7,
    slots: [win(66, 99, 463, 379), win(66, 532, 463, 378), win(66, 965, 463, 378)],
    date: { x: 106, y: 1406, w: 384, h: 74, color: "#141312", size: 58, weight: 600, family: SERIF, letterSpacing: 2 },
    bucketFill: false,
  },
  {
    id: "cinema",
    name: "Cinema Night",
    blurb: "Red velvet curtain, clapperboard and movie lights — 3 photos.",
    photoCount: 3,
    datedPlate: plate9,
    undatedPlate: plate10,
    datedForeground: fg9,
    undatedForeground: fg10,
    slots: [win(57, 56, 476, 465), win(57, 538, 476, 465), win(57, 1019, 476, 466)],
    date: { x: 60, y: 1576, w: 475, h: 96, color: "#fbf4e6", size: 78, weight: 900, family: DISPLAY, letterSpacing: 1 },
    bucketFill: false,
  },
  {
    id: "darkroom",
    name: "Darkroom",
    blurb: "A tilted darkroom proof sheet with orange frame numbers — 3 photos.",
    photoCount: 3,
    datedPlate: plate11,
    undatedPlate: plate11,
    datedForeground: fg11,
    undatedForeground: fg11,
    // tilted proof-sheet windows: the rectangle is the window bbox, the overlay masks the slanted edges
    slots: [win(87, 71, 422, 470), win(79, 546, 436, 475), win(63, 1027, 446, 532)],
    date: { x: 150, y: 1660, w: 292, h: 82, color: "#f4eee2", size: 60, weight: 400, family: SERIF },
    bucketFill: false,
  },
  {
    id: "holiday",
    name: "Holiday",
    blurb: "Bows, baubles, stockings and pine — 3 photos. Undated says “Happy Holidays!”.",
    photoCount: 3,
    datedPlate: plate13,
    undatedPlate: plate14,
    datedForeground: fg13,
    undatedForeground: fg14,
    slots: [win(70, 117, 419, 357), win(70, 599, 419, 357), win(70, 1081, 419, 357)],
    date: { x: 80, y: 1584, w: 430, h: 78, color: "#fff7ea", size: 66, weight: 700, family: SERIF },
    bucketFill: false,
  },
];

export const DEFAULT_STYLE_ID = "classic";

export function getStyle(id: string | undefined | null): StripStyle {
  return STYLES.find((s) => s.id === id) ?? STYLES[0];
}

export function stylePhotoCount(id: string | undefined | null): number {
  return getStyle(id).photoCount;
}

/** A template slot converted to 1200 × 3600 canvas coordinates. */
export function slotRect(style: StripStyle, index: number): CanvasRect {
  const s = style.slots[index];
  if (!s) return { x: 0, y: 0, w: 1, h: 1 };
  const sx = STRIP_W / TEMPLATE_W;
  const sy = STRIP_H / TEMPLATE_H;
  return {
    x: (s.x * sx),
    y: (s.y * sy),
    w: (s.w * sx),
    h: (s.h * sy),
  };
}

/** Classic paper layout (also used for painting rules). */
export const CLASSIC_LAYOUT = (() => {
  const margin = 74;
  const header = 142;
  const footer = 252;
  const gap = 30;
  const count = 4;
  const cellW = STRIP_W - margin * 2;
  const cellH = Math.floor((STRIP_H - header - footer - gap * (count - 1)) / count);
  return { margin, header, footer, gap, cellW, cellH, count };
})();

export function classicCellRect(index: number): CanvasRect {
  const { margin, header, gap, cellW, cellH } = CLASSIC_LAYOUT;
  return { x: margin, y: header + index * (cellH + gap), w: cellW, h: cellH };
}

/* ------------------------------------------------------------------------------------------------
 * Loaded image cache (all plates and foreground overlays are imported data URLs, so decoding is
 * local and fast). Canvas rendering can then stay synchronous.
 * ---------------------------------------------------------------------------------------------- */

const imageCache = new Map<string, HTMLImageElement>();
let loadingPromise: Promise<void> | null = null;

/* ------------------------------------------------------------------------------------------------
 * Photo windows derived from the foreground alpha
 *
 * Every template's foreground overlay is an opaque frame with `photoCount` fully transparent
 * openings (decorations sitting in front of the photos are separate opaque islands inside those
 * openings). The slot rectangles are the bounding boxes of those transparent components, expanded
 * by WINDOW_PAD pixels: the photo is drawn there with a plain rectangular clip and the opaque
 * overlay performs the final (and, for tilted windows, slanted) masking. Nothing of the plate
 * can show through inside an opening, because the photo always extends past every window pixel.
 * ---------------------------------------------------------------------------------------------- */

/** Expanded window rectangles (template coordinates, sorted top-to-bottom) found in one fg image. */
export function deriveTemplateWindows(image: CanvasImageSource & { width: number; height: number }): SlotDef[] {
  const w = image.width | 0;
  const h = image.height | 0;
  if (w < 2 || h < 2 || typeof document === "undefined") return [];
  try {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(image, 0, 0);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const n = w * h;
    const transparent = new Uint8Array(n);
    for (let i = 0; i < n; i++) transparent[i] = rgba[i * 4 + 3] < 16 ? 1 : 0;
    const seen = new Uint8Array(n);
    const queue = new Int32Array(n);
    const out: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (let start = 0; start < n; start++) {
      if (!transparent[start] || seen[start]) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      seen[start] = 1;
      let x0 = w;
      let y0 = h;
      let x1 = -1;
      let y1 = -1;
      let area = 0;
      // 4-connected flood fill (same connectivity as the offline verification script)
      while (head < tail) {
        const p = queue[head++];
        area++;
        const x = p % w;
        const y = (p - x) / w;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (x > 0 && transparent[p - 1] && !seen[p - 1]) {
          seen[p - 1] = 1;
          queue[tail++] = p - 1;
        }
        if (x < w - 1 && transparent[p + 1] && !seen[p + 1]) {
          seen[p + 1] = 1;
          queue[tail++] = p + 1;
        }
        if (y > 0 && transparent[p - w] && !seen[p - w]) {
          seen[p - w] = 1;
          queue[tail++] = p - w;
        }
        if (y < h - 1 && transparent[p + w] && !seen[p + w]) {
          seen[p + w] = 1;
          queue[tail++] = p + w;
        }
      }
      if (area >= WINDOW_MIN_AREA) out.push({ x0, y0, x1, y1 });
    }
    out.sort((a, b) => a.y0 - b.y0);
    return out.map((b) => {
      const ex0 = Math.max(0, b.x0 - WINDOW_PAD);
      const ey0 = Math.max(0, b.y0 - WINDOW_PAD);
      const ex1 = Math.min(w - 1, b.x1 + WINDOW_PAD);
      const ey1 = Math.min(h - 1, b.y1 + WINDOW_PAD);
      return win(ex0, ey0, ex1 - ex0 + 1, ey1 - ey0 + 1);
    });
  } catch {
    return [];
  }
}

const fgWindows = new Map<string, SlotDef[]>();

function windowsForUrl(url: string): SlotDef[] {
  const img = loadedImage(url);
  if (!img) return [];
  let w = fgWindows.get(url);
  if (!w) {
    w = deriveTemplateWindows(img);
    if (w.length) fgWindows.set(url, w);
  }
  return w;
}

/** Merge the dated and undated foreground windows of every style into its slot rectangles. */
function syncDerivedSlots() {
  for (const style of STYLES) {
    if (style.classic) continue;
    const a = windowsForUrl(style.datedForeground);
    const b = windowsForUrl(style.undatedForeground);
    if (!a.length || !b.length) continue;
    const merged: SlotDef[] = [];
    for (let i = 0; i < Math.min(style.photoCount, a.length, b.length); i++) {
      const x0 = Math.min(a[i].x, b[i].x);
      const y0 = Math.min(a[i].y, b[i].y);
      const x1 = Math.max(a[i].x + a[i].w, b[i].x + b[i].w);
      const y1 = Math.max(a[i].y + a[i].h, b[i].y + b[i].h);
      merged.push(win(x0, y0, x1 - x0, y1 - y0));
    }
    if (merged.length === style.photoCount) style.slots = merged;
  }
}

function imageUrls(): string[] {
  const urls = new Set<string>();
  for (const s of STYLES) {
    if (s.classic) continue;
    urls.add(s.datedPlate);
    urls.add(s.undatedPlate);
    urls.add(s.datedForeground);
    urls.add(s.undatedForeground);
  }
  return [...urls];
}

export function preloadStyleAssets(): Promise<void> {
  if (typeof Image === "undefined") return Promise.resolve();
  if (loadingPromise) return loadingPromise;
  loadingPromise = Promise.all(
    imageUrls().map(
      (url) =>
        new Promise<void>((resolve) => {
          const existing = imageCache.get(url);
          if (existing?.complete && existing.naturalWidth > 0) {
            resolve();
            return;
          }
          const img = new Image();
          img.decoding = "async";
          img.onload = () => {
            imageCache.set(url, img);
            syncDerivedSlots();
            resolve();
          };
          img.onerror = () => resolve();
          img.src = url;
          imageCache.set(url, img);
        }),
    ),
  ).then(() => {
    // images already complete before their handler was attached still sync here
    syncDerivedSlots();
  });
  return loadingPromise;
}

export function loadedImage(url: string): HTMLImageElement | null {
  const img = imageCache.get(url);
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}

// Warm the cache as soon as the module is imported; Booth also awaits preloadStyleAssets().
void preloadStyleAssets();
