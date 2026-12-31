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

/** A photo window in the 591 × 1772 template coordinate space. */
export type SlotDef = { x: number; y: number; w: number; h: number; r: number };
export type CanvasRect = { x: number; y: number; w: number; h: number };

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
    slots: [
      { x: 59, y: 3, w: 473, h: 550, r: 2 },
      { x: 59, y: 584, w: 473, h: 602, r: 2 },
      { x: 59, y: 1208, w: 473, h: 561, r: 2 },
    ],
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
    slots: [
      { x: 177, y: 63, w: 351, h: 529, r: 0 },
      { x: 177, y: 621, w: 351, h: 529, r: 0 },
      { x: 177, y: 1180, w: 351, h: 530, r: 0 },
    ],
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
    slots: [
      { x: 62, y: 242, w: 474, h: 283, r: 24 },
      { x: 62, y: 568, w: 474, h: 280, r: 24 },
      { x: 62, y: 878, w: 474, h: 292, r: 24 },
      { x: 62, y: 1200, w: 474, h: 292, r: 24 },
    ],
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
    slots: [
      { x: 69, y: 102, w: 457, h: 373, r: 22 },
      { x: 69, y: 535, w: 457, h: 372, r: 22 },
      { x: 69, y: 968, w: 457, h: 372, r: 22 },
    ],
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
    slots: [
      { x: 60, y: 59, w: 470, h: 459, r: 0 },
      { x: 60, y: 541, w: 470, h: 459, r: 0 },
      { x: 60, y: 1022, w: 470, h: 460, r: 0 },
    ],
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
    slots: [
      { x: 66, y: 74, w: 446, h: 464, r: 0 },
      { x: 66, y: 549, w: 446, h: 469, r: 0 },
      { x: 66, y: 1030, w: 446, h: 526, r: 0 },
    ],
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
    slots: [
      { x: 73, y: 120, w: 413, h: 351, r: 0 },
      { x: 73, y: 602, w: 413, h: 351, r: 0 },
      { x: 73, y: 1084, w: 413, h: 351, r: 0 },
    ],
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
            resolve();
          };
          img.onerror = () => resolve();
          img.src = url;
          imageCache.set(url, img);
        }),
    ),
  ).then(() => undefined);
  return loadingPromise;
}

export function loadedImage(url: string): HTMLImageElement | null {
  const img = imageCache.get(url);
  return img && img.complete && img.naturalWidth > 0 ? img : null;
}

// Warm the cache as soon as the module is imported; Booth also awaits preloadStyleAssets().
void preloadStyleAssets();
