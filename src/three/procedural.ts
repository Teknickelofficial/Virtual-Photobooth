/**
 * Procedural material pipeline.
 *
 * Every surface in the 3D sets is described by generated height / roughness / cavity fields.
 * Nothing is downloaded: seeded tileable value noise is turned into albedo, normal and
 * roughness/AO maps, then wrapped in physically based MeshPhysicalMaterials.
 */
import * as THREE from "three";

export type FieldOptions = {
  size: number;
  fx: number;
  fy: number;
  octaves: number;
  seed: number;
  gain?: number;
};

export type SurfaceRecipe = {
  size?: number;
  seed: number;
  colorA: string;
  colorB: string;
  wearColor?: string;
  fx: number;
  fy: number;
  octaves?: number;
  gain?: number;
  normalStrength: number;
  roughLo: number;
  roughHi: number;
  metalness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  repeat?: [number, number];
  aoLift?: number;
  envMapIntensity?: number;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Deterministic integer hash → [0,1). */
function hash2(ix: number, iy: number, seed: number) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function tileValueNoise(x: number, y: number, px: number, py: number, seed: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const tx = smooth(x - ix);
  const ty = smooth(y - iy);
  const x0 = ((ix % px) + px) % px;
  const y0 = ((iy % py) + py) % py;
  const x1 = (x0 + 1) % px;
  const y1 = (y0 + 1) % py;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return mix(mix(a, b, tx), mix(c, d, tx), ty);
}

/** Seamlessly tiling fractal noise over the unit square, values roughly in [0,1]. */
export function fbmField({ size, fx, fy, octaves, seed, gain = 0.5 }: FieldOptions) {
  const out = new Float32Array(size * size);
  let min = Infinity;
  let max = -Infinity;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let amp = 1;
      let sum = 0;
      let norm = 0;
      for (let o = 0; o < octaves; o++) {
        const f = 1 << o;
        sum += tileValueNoise(u * fx * f, v * fy * f, fx * f, fy * f, seed + o * 7919) * amp;
        norm += amp;
        amp *= gain;
      }
      const n = sum / norm;
      out[y * size + x] = n;
      if (n < min) min = n;
      if (n > max) max = n;
    }
  }
  const span = max - min || 1;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - min) / span;
  return out;
}

function hexToRgb(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
}

function normalFromHeight(height: Float32Array, size: number, strength: number) {
  const out = new Uint8ClampedArray(size * size * 4);
  const at = (x: number, y: number) => height[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx;
      let ny = dy;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const i = (y * size + x) * 4;
      out[i] = Math.round((nx * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

function albedoFromHeight(height: Float32Array, size: number, a: string, b: string, wear?: string) {
  const out = new Uint8ClampedArray(size * size * 4);
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const cw = wear ? hexToRgb(wear) : null;
  for (let i = 0; i < height.length; i++) {
    const t = clamp((height[i] - 0.18) / 0.64, 0, 1);
    let r = mix(ca[0], cb[0], t);
    let g = mix(ca[1], cb[1], t);
    let bl = mix(ca[2], cb[2], t);
    if (cw) {
      const w = clamp((height[i] - 0.72) / 0.24, 0, 1) * 0.55;
      r = mix(r, cw[0], w);
      g = mix(g, cw[1], w);
      bl = mix(bl, cw[2], w);
    }
    const o = i * 4;
    out[o] = r;
    out[o + 1] = g;
    out[o + 2] = bl;
    out[o + 3] = 255;
  }
  return out;
}

function roughFromHeight(height: Float32Array, size: number, lo: number, hi: number, seed: number) {
  const grain = fbmField({ size, fx: 24, fy: 24, octaves: 2, seed: seed + 404 });
  const out = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < height.length; i++) {
    const t = clamp(height[i] * 0.65 + grain[i] * 0.35, 0, 1);
    const v = Math.round(clamp(mix(lo, hi, t), 0, 1) * 255);
    const o = i * 4;
    out[o] = v;
    out[o + 1] = v;
    out[o + 2] = v;
    out[o + 3] = 255;
  }
  return out;
}

/** Cavity AO derived from how far a texel sits below its local neighbourhood. */
function aoFromHeight(height: Float32Array, size: number, lift: number, strength: number) {
  const out = new Uint8ClampedArray(size * size * 4);
  const at = (x: number, y: number) => height[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let avg = 0;
      for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) avg += at(x + ox, y + oy);
      avg /= 25;
      const h = at(x, y);
      const ao = clamp(lift - Math.max(0, avg - h) * strength, 0.2, 1);
      const v = Math.round(ao * 255);
      const i = (y * size + x) * 4;
      out[i] = v;
      out[i + 1] = v;
      out[i + 2] = v;
      out[i + 3] = 255;
    }
  }
  return out;
}

function textureFromRgba(rgba: Uint8ClampedArray, size: number, srgb: boolean, repeat: [number, number]) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = new ImageData(new Uint8ClampedArray(rgba.buffer.slice(0)), size, size);
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export type GeneratedMaps = {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap: THREE.Texture;
};

/** Generate albedo + normal + roughness + AO maps from one recipe. */
export function generateMaps(recipe: SurfaceRecipe): GeneratedMaps {
  const size = recipe.size ?? 256;
  const height = fbmField({
    size,
    fx: recipe.fx,
    fy: recipe.fy,
    octaves: recipe.octaves ?? 4,
    gain: recipe.gain ?? 0.5,
    seed: recipe.seed,
  });
  const repeat = recipe.repeat ?? [1, 1];
  const map = textureFromRgba(
    albedoFromHeight(height, size, recipe.colorA, recipe.colorB, recipe.wearColor),
    size,
    true,
    repeat,
  );
  const normalMap = textureFromRgba(normalFromHeight(height, size, recipe.normalStrength), size, false, repeat);
  const roughnessMap = textureFromRgba(
    roughFromHeight(height, size, recipe.roughLo, recipe.roughHi, recipe.seed),
    size,
    false,
    repeat,
  );
  const aoMap = textureFromRgba(
    aoFromHeight(height, size, recipe.aoLift ?? 0.92, 2.6),
    size,
    false,
    repeat,
  );
  aoMap.channel = 0;
  return { map, normalMap, roughnessMap, aoMap };
}

export function physicalFromMaps(
  maps: GeneratedMaps,
  opts: THREE.MeshPhysicalMaterialParameters,
): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    map: maps.map,
    normalMap: maps.normalMap,
    normalScale: new THREE.Vector2(1, 1),
    roughnessMap: maps.roughnessMap,
    roughness: 1,
    aoMap: maps.aoMap,
    aoMapIntensity: 0.9,
    metalness: 0,
    ...opts,
  });
}

export type TextLine = {
  text: string;
  font?: "Plaque" | "Label";
  weight?: number;
  size: number;
  y: number;
  color?: string;
  tracking?: number;
  smallCaps?: boolean;
  opacity?: number;
};

/** Draw centred tracked lines on a transparent canvas (sizes / y are fractions of width/height). */
export function makeTextTexture(
  lines: TextLine[],
  opts: { w?: number; h?: number; background?: string; border?: string; borderInset?: number; padding?: number } = {},
) {
  const W = opts.w ?? 1024;
  const H = opts.h ?? 512;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    if (opts.background) {
      ctx.fillStyle = opts.background;
      ctx.fillRect(0, 0, W, H);
    }
    if (opts.border) {
      const inset = opts.borderInset ?? 10;
      ctx.strokeStyle = opts.border;
      ctx.lineWidth = Math.max(2, W * 0.006);
      ctx.strokeRect(inset, inset, W - inset * 2, H - inset * 2);
      ctx.lineWidth = Math.max(1, W * 0.0025);
      ctx.globalAlpha = 0.7;
      ctx.strokeRect(inset * 1.7, inset * 1.7, W - inset * 3.4, H - inset * 3.4);
      ctx.globalAlpha = 1;
    }
    for (const line of lines) {
      const family = line.font === "Label" ? "Label, 'Arial Narrow', Arial, sans-serif" : "Plaque, Georgia, serif";
      ctx.font = `${line.weight ?? 700} ${Math.round(line.size * W)}px ${family}`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillStyle = line.color ?? "#f4dfad";
      ctx.globalAlpha = line.opacity ?? 1;
      const chars = Array.from(line.smallCaps ? line.text.toUpperCase() : line.text);
      const tracking = (line.tracking ?? 0) * W;
      const widths = chars.map((ch) => ctx.measureText(ch).width);
      const total = widths.reduce((a, b) => a + b, 0) + Math.max(0, chars.length - 1) * tracking;
      let x = (W - total) / 2;
      const y = line.y * H;
      chars.forEach((ch, i) => {
        ctx.fillText(ch, x, y);
        x += widths[i] + tracking;
      });
    }
    ctx.globalAlpha = 1;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
