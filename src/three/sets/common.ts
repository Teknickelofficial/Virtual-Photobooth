import * as THREE from "three";
import { frameGeometry, roundedBox } from "../geometry";
import { makeTextTexture, type TextLine } from "../procedural";

export type Quality = "high" | "medium" | "low";

/**
 * Layer for surfaces that must show their exact pixels: camera feeds and photo strips. They are
 * skipped by the post-processed main pass (bloom / GTAO / motion blur / ACES) and drawn straight
 * to the canvas afterwards in the engine's clean pass, unlit and without tone mapping.
 */
export const CLEAN_LAYER = 1;

/** Put an unlit screen / paper surface on the clean pass. */
export function markClean<T extends THREE.Object3D>(obj: T): T {
  obj.layers.set(CLEAN_LAYER);
  return obj;
}

export type CameraSpec = {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  near?: number;
  far?: number;
};

export type CameraAnim = {
  /** 0 → settled lobby, 1 → walked through the curtain */
  lobbyEnter: number;
  /** 0 → settled booth interior, 1 → just stepped in (camera still close) */
  boothIntro: number;
};

export type StageSet = {
  group: THREE.Group;
  anchors: Record<string, THREE.Box3>;
  camera: (aspect: number, anim: CameraAnim) => CameraSpec;
  update?: (time: number, dt: number) => void;
  setStripTexture?: (tex: THREE.Texture) => void;
  setPrintProgress?: (progress: number, time: number) => void;
  pressButton?: () => void;
  setActiveTool?: (tool: "brush" | "sticker") => void;
  /** booth interior: rearrange the live screens for 1-4 feeds */
  setFeedLayout?: (count: number) => void;
  /** ready plaque: in compact mode (controls in a dock below) centre the strip and hide the empty right column */
  setCompact?: (compact: boolean) => void;
  reset?: () => void;
};

export type SetContext = {
  mats: ReturnType<typeof import("../materials").createMaterialLibrary>;
  quality: Quality;
};

export function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  return new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
}

/**
 * Fit a camera so a subject of `width` × `height` at world `center` fills the viewport, while
 * keeping at least the requested margins and preserving a chosen camera angle (offset).
 */
export function fitCamera(
  aspect: number,
  opts: {
    width: number;
    height: number;
    center: [number, number, number];
    fov?: number;
    pad?: number;
    /** point the camera at this instead of center (world coords) */
    target?: [number, number, number];
    /** viewport direction of the camera from the target: x, y, z; normalised, z must be positive */
    direction?: [number, number, number];
    /** extra breathing room in world units */
    extra?: number;
  },
): CameraSpec {
  const fov = opts.fov ?? 34;
  const t = Math.tan((fov * Math.PI) / 360);
  const fill = 1 - (opts.pad ?? 0.12);
  const distH = (opts.height / 2 / t) / fill;
  const distW = (opts.width / 2 / (t * aspect)) / fill;
  const dist = Math.max(distH, distW) + (opts.extra ?? 0);
  const target = opts.target ?? opts.center;
  const dir = opts.direction ?? [0, 0, 1];
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  return {
    fov,
    target,
    position: [
      target[0] + (dir[0] / len) * dist,
      target[1] + (dir[1] / len) * dist,
      target[2] + (dir[2] / len) * dist,
    ],
  };
}

/** Clone a mapped material and retile its maps for larger surfaces (walls, floors, tables). */
export function tiledMaterial(mat: THREE.MeshPhysicalMaterial, rx: number, ry: number) {
  const clone = mat.clone();
  for (const key of ["map", "normalMap", "roughnessMap", "aoMap"] as const) {
    const tex = mat[key];
    if (tex) {
      const copy = tex.clone();
      copy.repeat.set(rx, ry);
      copy.needsUpdate = true;
      clone[key] = copy;
    }
  }
  clone.needsUpdate = true;
  return clone;
}

export function lerpCamera(a: CameraSpec, b: CameraSpec, t: number): CameraSpec {
  const l = (x: number, y: number) => x + (y - x) * t;
  return {
    fov: l(a.fov, b.fov),
    near: a.near,
    far: a.far,
    position: [l(a.position[0], b.position[0]), l(a.position[1], b.position[1]), l(a.position[2], b.position[2])],
    target: [l(a.target[0], b.target[0]), l(a.target[1], b.target[1]), l(a.target[2], b.target[2])],
  };
}

/**
 * Fit a camera by binary-searching the smallest distance along `direction` for which every world
 * point projects inside the NDC frame (minus padding). Useful for off-axis tabletop compositions.
 */
export function fitPointsCamera(
  aspect: number,
  points: [number, number, number][],
  opts: {
    fov?: number;
    pad?: number;
    direction?: [number, number, number];
    target?: [number, number, number];
  } = {},
): CameraSpec {
  const fov = opts.fov ?? 34;
  const pad = opts.pad ?? 0.06;
  const dir = new THREE.Vector3(...(opts.direction ?? [0, 0, 1])).normalize();
  let target: [number, number, number];
  if (opts.target) {
    target = opts.target;
  } else {
    const b = new THREE.Box3();
    for (const p of points) b.expandByPoint(new THREE.Vector3(...p));
    const c = b.getCenter(new THREE.Vector3());
    target = [c.x, c.y, c.z];
  }
  const tmp = new THREE.PerspectiveCamera(fov, aspect, 0.1, 120);
  const tgt = new THREE.Vector3(...target);
  const limit = 1 - pad;
  const extent = (d: number) => {
    tmp.position.copy(tgt).addScaledVector(dir, d);
    tmp.lookAt(tgt);
    tmp.updateMatrixWorld();
    tmp.updateProjectionMatrix();
    let max = 0;
    for (const p of points) {
      const v = new THREE.Vector3(...p).project(tmp);
      max = Math.max(max, Math.abs(v.x), Math.abs(v.y));
    }
    return max;
  };
  let lo = 0.4;
  let hi = 80;
  for (let i = 0; i < 36; i++) {
    const mid = (lo + hi) / 2;
    if (extent(mid) > limit) lo = mid;
    else hi = mid;
  }
  const position: [number, number, number] = [
    target[0] + dir.x * hi,
    target[1] + dir.y * hi,
    target[2] + dir.z * hi,
  ];
  return { fov, target, position };
}

export function mirrorResolution(quality: Quality): number {
  if (quality === "high") return 1024;
  if (quality === "medium") return 512;
  return 0;
}

/** Gold ornamental border + corner flourishes + tiny footer, drawn on a transparent canvas. */
export function makeOrnamentTexture(aspect: number, opts: { footer?: string; color?: string; maxW?: number } = {}) {
  const W = opts.maxW ?? 1600;
  const H = Math.round(W / aspect);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gold = opts.color ?? "#e6c67b";
    const unit = W / 100;
    ctx.strokeStyle = gold;
    ctx.fillStyle = gold;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const inset = unit * 2.4;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = Math.max(2, unit * 0.22);
    ctx.beginPath();
    ctx.roundRect(inset, inset, W - inset * 2, H - inset * 2, unit * 2.4);
    ctx.stroke();
    ctx.globalAlpha = 0.42;
    ctx.lineWidth = Math.max(1, unit * 0.11);
    ctx.beginPath();
    ctx.roundRect(inset + unit * 1.1, inset + unit * 1.1, W - (inset + unit * 1.1) * 2, H - (inset + unit * 1.1) * 2, unit * 1.7);
    ctx.stroke();

    // corner curls
    const curl = (sx: number, sy: number) => {
      ctx.save();
      ctx.translate(sx > 0 ? W - inset * 2.3 : inset * 2.3, sy > 0 ? H - inset * 2.3 : inset * 2.3);
      ctx.scale(sx, sy);
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = Math.max(2, unit * 0.2);
      ctx.beginPath();
      ctx.moveTo(0, unit * 2.4);
      ctx.bezierCurveTo(unit * 0.2, unit * 0.9, unit * 0.9, unit * 0.2, unit * 2.4, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(unit * 0.75, unit * 1.95);
      ctx.bezierCurveTo(unit * 1.0, unit * 1.1, unit * 1.1, unit * 1.0, unit * 1.95, unit * 0.75);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(unit * 1.3, unit * 1.3, unit * 0.22, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    if (H / W > 0.4) {
      curl(1, 1);
      curl(-1, 1);
      curl(1, -1);
      curl(-1, -1);
    }

    // tiny centered top & bottom ornaments
    const diamond = (x: number, y: number, r: number) => {
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.closePath();
      ctx.fill();
    };
    ctx.globalAlpha = 0.7;
    diamond(W / 2, inset + unit * 0.1, unit * 0.65);
    diamond(W / 2, H - inset - unit * 0.1, unit * 0.55);
    ctx.fillRect(W / 2 - unit * 9, inset + unit * 0.05, unit * 4.2, Math.max(1.5, unit * 0.12));
    ctx.fillRect(W / 2 + unit * 4.8, inset + unit * 0.05, unit * 4.2, Math.max(1.5, unit * 0.12));

    if (opts.footer) {
      ctx.globalAlpha = 0.72;
      ctx.font = `600 ${Math.max(11, Math.round(unit * 1.12))}px Label, "Arial Narrow", Arial, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const chars = Array.from(opts.footer);
      const gap = unit * 0.34;
      const widths = chars.map((ch) => ctx.measureText(ch).width);
      const total = widths.reduce((a, b) => a + b, 0) + gap * (chars.length - 1);
      let x = W / 2 - total / 2;
      const y = H - inset - unit * 2.15;
      chars.forEach((ch, i) => {
        ctx.fillText(ch, x, y);
        x += widths[i] + gap;
      });
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** A full-colour engraved label texture (cream plaque or black enamel) with lines of text. */
export function makeLabelTexture(
  aspect: number,
  lines: TextLine[],
  opts: { bg?: string; border?: string; w?: number } = {},
) {
  const w = opts.w ?? 1024;
  return makeTextTexture(lines, {
    w,
    h: Math.round(w / aspect),
    background: opts.bg,
    border: opts.border,
    borderInset: Math.round(w * 0.018),
  });
}

export function labelPlane(w: number, h: number, tex: THREE.Texture, opts: { transparent?: boolean; roughness?: number } = {}) {
  // unlit label art: never tone mapped, never brighter than its texture (so it cannot bloom)
  const mat = opts.transparent
    ? new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false })
    : new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.renderOrder = 2;
  return mesh;
}

/** Subtle warm / cool light rig shared by the sets. */
export function addStandardLights(group: THREE.Group, opts: { shadowSize: number; key?: number; ambient?: number }) {
  const hemi = new THREE.HemisphereLight("#fff5df", "#6d5a41", opts.ambient ?? 0.55);
  group.add(hemi);

  const key = new THREE.DirectionalLight("#ffe9c8", opts.key ?? 2.1);
  key.position.set(4.2, 7.5, 7.5);
  key.castShadow = true;
  key.shadow.mapSize.set(opts.shadowSize, opts.shadowSize);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 28;
  key.shadow.camera.left = -7;
  key.shadow.camera.right = 7;
  key.shadow.camera.top = 7;
  key.shadow.camera.bottom = -7;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.025;
  key.shadow.radius = 5;
  key.shadow.blurSamples = 16;
  group.add(key);

  const fill = new THREE.DirectionalLight("#bcd9e0", 0.45);
  fill.position.set(-5, 3.5, 4);
  group.add(fill);
  return { hemi, key, fill };
}

/** Build a brass-framed plaque: bevelled frame, enamel panel, inner gold rule and screws. */
export function buildPlaque(
  ctx: SetContext,
  w: number,
  h: number,
  opts: {
    frameBorder?: number;
    frameRadius?: number;
    frameDepth?: number;
    enamelMat?: THREE.Material;
    enamelInset?: number;
    enamelDepth?: number;
    screws?: boolean;
    overlays?: { aspect?: number; footer?: string; color?: string }[];
  } = {},
) {
  const { mats } = ctx;
  const border = opts.frameBorder ?? 0.13;
  const radius = opts.frameRadius ?? Math.min(w, h) * 0.045;
  const depth = opts.frameDepth ?? 0.12;
  const inset = opts.enamelInset ?? border * 0.86;
  const group = new THREE.Group();

  const frame = new THREE.Mesh(
    frameGeometry(w, h, border, radius, depth, Math.min(0.035, depth * 0.24)),
    mats.brass,
  );
  frame.castShadow = true;
  frame.receiveShadow = true;
  group.add(frame);

  const enamelW = w - inset * 2;
  const enamelH = h - inset * 2;
  const enamelDepth = opts.enamelDepth ?? depth * 0.72;
  const enamel = new THREE.Mesh(
    roundedBox(enamelW, enamelH, enamelDepth, Math.min(0.035, enamelDepth * 0.22), 4),
    opts.enamelMat ?? mats.enamel,
  );
  enamel.position.z = -0.004;
  enamel.receiveShadow = true;
  group.add(enamel);

  const frontZ = depth / 2 + Math.min(0.035, depth * 0.24);
  const enamelFront = frontZ + 0.012;

  for (const overlay of opts.overlays ?? [{}]) {
    const aspect = overlay.aspect ?? enamelW / enamelH;
    const tex = makeOrnamentTexture(aspect, {
      footer: overlay.footer,
      color: overlay.color,
      maxW: Math.min(1800, Math.round(enamelW * 430)),
    });
    const plane = labelPlane(enamelW * 0.988, enamelH * 0.988, tex, { transparent: true });
    plane.position.z = enamelFront;
    group.add(plane);
  }

  if (opts.screws !== false) {
    const sx = w / 2 - border * 0.48;
    const sy = h / 2 - border * 0.48;
    const r = Math.max(0.022, Math.min(w, h) * 0.014);
    // local helper to avoid importing the whole geometry barrel where not needed
    const screwGeo = new THREE.SphereGeometry(r, 22, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    screwGeo.rotateX(Math.PI / 2);
    const screwMat = mats.brassDark;
    for (const [x, y] of [
      [-sx, sy],
      [sx, sy],
      [-sx, -sy],
      [sx, -sy],
      [0, sy],
      [0, -sy],
    ] as const) {
      const screw = new THREE.Mesh(screwGeo, screwMat);
      screw.scale.z = 0.6;
      screw.position.set(x, y, frontZ);
      group.add(screw);
    }
  }

  return { group, enamelW, enamelH, enamelFront, frontZ, frameDepth: depth };
}

/** Warm paper-like blank strip used until the real photos are printed. */
export function makeBlankStripCanvas() {
  const c = document.createElement("canvas");
  c.width = 300;
  c.height = 900;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, 900);
    g.addColorStop(0, "#fbf8f0");
    g.addColorStop(1, "#efe8da");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 300, 900);
    ctx.strokeStyle = "rgba(50,40,30,0.28)";
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 14, 272, 872);
    ctx.fillStyle = "rgba(50,40,30,0.45)";
    ctx.font = "700 24px Plaque, Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillText("YOUR STRIP", 150, 440);
    ctx.font = "600 13px Label, Arial, sans-serif";
    ctx.fillText("APPEARS HERE", 150, 470);
  }
  return c;
}
