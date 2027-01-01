import * as THREE from "three";
import {
  addStandardLights,
  box,
  fitCamera,
  markClean,
  tiledMaterial,
  type CameraSpec,
  type SetContext,
  type StageSet,
} from "./common";
import { addScrew, frameGeometry, roundedBox, smoothstep } from "../geometry";

const OUTER_W = 2.42;
const OUTER_H = 1.5;
const BORDER = 0.37;
const CENTER_Y = 0.12;
const STRIP_W = 0.74;
// shared strip canvas is 1200×3600 → the paper is much longer than the old 2.1:1 layout
const STRIP_LEN = STRIP_W * 3;
const ROWS = 110;
const COLS = 6;
const FRONT_CLEAR = 0.3;

/** Arc-length parameterised "paper coming out of a slot" curve. */
function paperPoint(s: number) {
  const y0 = 0.38;
  const z0 = -0.34;
  const fwd = FRONT_CLEAR + 0.04; // travel forward from inside the cavity
  const r = 0.11;
  const bend = 1.45;
  const arcLen = r * bend;
  if (s <= fwd) {
    return { y: y0, z: z0 + s, ty: 0, tz: 1 };
  }
  const zFwd = z0 + fwd;
  if (s <= fwd + arcLen) {
    const a = (s - fwd) / r;
    return {
      y: y0 - r * (1 - Math.cos(a)),
      z: zFwd + r * Math.sin(a),
      ty: -Math.sin(a),
      tz: Math.cos(a),
    };
  }
  const d = s - fwd - arcLen;
  const aEnd = bend;
  const yArc = y0 - r * (1 - Math.cos(aEnd));
  const zArc = zFwd + r * Math.sin(aEnd);
  const ty = -Math.sin(aEnd);
  const tz = Math.cos(aEnd);
  return { y: yArc + ty * d, z: zArc + tz * d, ty, tz };
}

/**
 * Scene 3 — the dispenser. A heavy bevelled brass surround is screwed to a teal plaster wall,
 * lined with warm brass inside, and a real curved paper strip slides out of its dark slot.
 */
export function buildDispense(ctx: SetContext): StageSet {
  const { mats, quality } = ctx;
  const group = new THREE.Group();
  addStandardLights(group, { shadowSize: quality === "high" ? 2048 : 1024, key: 2.2, ambient: 0.52 });

  // teal plaster wall
  const wallMat = tiledMaterial(mats.teal, 3.3, 3.2);
  const wall = new THREE.Mesh(roundedBox(11, 9.5, 0.26, 0.04, 3), wallMat);
  wall.position.set(0, 0.1, -0.16);
  wall.receiveShadow = true;
  group.add(wall);

  // warm bounce from the wall to make the brass read
  const wash = new THREE.PointLight("#ffe0ac", 3.2, 8, 2);
  wash.position.set(-2.2, 2.4, 3.2);
  group.add(wash);

  // ---- brass surround -----------------------------------------------------------------------
  const frame = new THREE.Mesh(frameGeometry(OUTER_W, OUTER_H, BORDER, 0.11, 0.36, 0.06), mats.brass);
  frame.position.set(0, CENTER_Y, 0.13);
  frame.castShadow = true;
  frame.receiveShadow = true;
  group.add(frame);

  // the front lip catches a second, smaller bevel
  const lipFrame = new THREE.Mesh(frameGeometry(OUTER_W - 0.035, OUTER_H - 0.035, BORDER - 0.06, 0.09, 0.035, 0.015), mats.brass);
  lipFrame.position.set(0, CENTER_Y, 0.345);
  lipFrame.castShadow = true;
  group.add(lipFrame);

  // dark mounting gap behind the brass, then the brass-lined inner cavity
  const cavityMat = mats.brass.clone();
  cavityMat.color = new THREE.Color("#8a7148");
  cavityMat.roughness = 0.48;
  cavityMat.metalness = 0.92;
  cavityMat.envMapIntensity = 0.8;

  const innerW = OUTER_W - BORDER * 2;
  const innerH = OUTER_H - BORDER * 2;
  const cav = new THREE.Group();
  group.add(cav);

  const back = new THREE.Mesh(roundedBox(innerW + 0.08, innerH + 0.08, 0.03, 0.02, 2), cavityMat);
  back.position.set(0, CENTER_Y, -0.42);
  back.receiveShadow = true;
  cav.add(back);

  // interior side, top and bottom walls (brass sheets)
  const sideGeo = new THREE.BoxGeometry(0.035, innerH, 0.5);
  for (const side of [-1, 1]) {
    const m = new THREE.Mesh(sideGeo, cavityMat);
    m.position.set(side * (innerW / 2 + 0.015), CENTER_Y, -0.17);
    m.receiveShadow = true;
    cav.add(m);
  }
  const topBottomGeo = new THREE.BoxGeometry(innerW + 0.07, 0.035, 0.5);
  for (const [y, z] of [
    [CENTER_Y + innerH / 2 + 0.014, -0.17],
    [CENTER_Y - innerH / 2 - 0.014, -0.17],
  ] as const) {
    const m = new THREE.Mesh(topBottomGeo, cavityMat);
    m.position.set(0, y, z);
    m.receiveShadow = true;
    cav.add(m);
  }
  // deeper shadow at the back around the slot
  const darkRecess = new THREE.Mesh(
    new THREE.BoxGeometry(innerW - 0.02, 0.1, 0.03),
    new THREE.MeshStandardMaterial({ color: "#070503", roughness: 0.95 }),
  );
  darkRecess.position.set(0, 0.39, -0.395);
  cav.add(darkRecess);

  // screws at the corners and top/bottom centre
  const screwZ = 0.13 + 0.36 / 2 + 0.06;
  for (const [x, y] of [
    [-OUTER_W / 2 + BORDER * 0.52, CENTER_Y + OUTER_H / 2 - BORDER * 0.52],
    [OUTER_W / 2 - BORDER * 0.52, CENTER_Y + OUTER_H / 2 - BORDER * 0.52],
    [-OUTER_W / 2 + BORDER * 0.52, CENTER_Y - OUTER_H / 2 + BORDER * 0.52],
    [OUTER_W / 2 - BORDER * 0.52, CENTER_Y - OUTER_H / 2 + BORDER * 0.52],
    [0, CENTER_Y + OUTER_H / 2 - BORDER * 0.5],
    [0, CENTER_Y - OUTER_H / 2 + BORDER * 0.5],
  ] as const) {
    addScrew(group, x, y, screwZ - 0.004, 0.044, mats.brassDark);
  }

  // warm practical light inside the cavity for the brass walls (the paper strip is unlit)
  const cavityLight = new THREE.PointLight("#ffd9a0", 2.3, 3.2, 2);
  cavityLight.position.set(-0.35, 0.52, 0.26);
  group.add(cavityLight);

  // ---- the emerging photo strip -------------------------------------------------------------
  const vertexCount = (ROWS + 1) * (COLS + 1);
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];
  for (let r = 0; r <= ROWS; r++) {
    for (let c = 0; c <= COLS; c++) {
      const idx = r * (COLS + 1) + c;
      uvs[idx * 2] = c / COLS;
      uvs[idx * 2 + 1] = 1 - r / ROWS;
    }
  }
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const a = r * (COLS + 1) + c;
      const b = a + 1;
      const d = (r + 1) * (COLS + 1) + c;
      const e = d + 1;
      // winding chosen so the printed side faces the camera (normal +Z when hanging, +Y when flat)
      indices.push(a, d, b, b, d, e);
    }
  }
  const stripGeo = new THREE.BufferGeometry();
  stripGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  stripGeo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  stripGeo.setIndex(indices);

  // Unlit paper: no lights, ambient, clearcoat or env reflections touch it. The mesh lives on the
  // clean layer, so the engine draws the strip texture straight to the canvas after post-processing.
  const stripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color("#f4efe4"),
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const strip = new THREE.Mesh(stripGeo, stripMat);
  strip.castShadow = false;
  strip.receiveShadow = false;
  strip.frustumCulled = false;
  markClean(strip);
  group.add(strip);

  let progress = 0;
  let now = 0;
  let lastBuilt = -1;

  const rebuild = () => {
    const eased = smoothstep(0, 1, progress);
    const visible = eased * STRIP_LEN;
    const settle = smoothstep(0.5, 1, eased);
    const pos = stripGeo.attributes.position as THREE.BufferAttribute;
    // tangent for the ribbon width direction (always +X; the path lies in the YZ plane)
    for (let r = 0; r <= ROWS; r++) {
      const sFull = (r / ROWS) * STRIP_LEN;
      const s = Math.min(sFull, visible);
      const p = paperPoint(s);
      const flutter = Math.sin(s * 6.5 - now * 2.1) * 0.014 * settle + Math.sin(s * 11 + now * 1.3) * 0.006 * settle;
      const twist = Math.sin(s * 4.2 - now * 1.6) * 0.016 * settle;
      for (let c = 0; c <= COLS; c++) {
        const u = c / COLS;
        const nx = u * 2 - 1;
        const x = nx * (STRIP_W / 2);
        const idx = r * (COLS + 1) + c;
        if (sFull > visible + 1e-5) {
          // collapse the unprinted tail so it costs no fragments
          positions[idx * 3] = 0;
          positions[idx * 3 + 1] = p.y + 0.002;
          positions[idx * 3 + 2] = p.z + 0.001;
        } else {
          // slight cross-curl: edges drift back toward the wall
          const bow = -0.028 * nx * nx * settle;
          const verticalCurve = Math.sin(s * 5.4 - now * 1.8) * 0.01 * settle;
          positions[idx * 3] = x + twist * nx * 0.6;
          positions[idx * 3 + 1] = p.y + flutter * (0.4 + 0.6 * nx * nx) + verticalCurve * (1 - Math.abs(nx));
          positions[idx * 3 + 2] = p.z + bow + flutter * 0.4 * nx;
        }
      }
    }
    pos.needsUpdate = true;
    stripGeo.computeVertexNormals();
    stripGeo.computeBoundingSphere();
  };

  // taller framing so the full 1:3 strip hanging out of the slot stays in view on every aspect
  const camera = (aspect: number): CameraSpec =>
    fitCamera(aspect, {
      width: 2.98,
      height: 3.02,
      center: [0, -0.26, 0.2],
      target: [0, -0.26, 0.2],
      fov: 32,
      pad: 0.035,
    });

  return {
    group,
    anchors: {
      slot: box(-OUTER_W / 2, OUTER_W / 2, CENTER_Y - OUTER_H / 2, CENTER_Y + OUTER_H / 2, -0.1, 0.45),
      stripHit: box(-STRIP_W / 2 - 0.08, STRIP_W / 2 + 0.08, -1.46, 0.14, 0.2, 0.74),
    },
    camera,
    setStripTexture: (tex: THREE.Texture) => {
      stripMat.map = tex;
      stripMat.color.set("#ffffff");
      stripMat.needsUpdate = true;
    },
    setPrintProgress: (p: number) => {
      progress = Math.max(0, Math.min(1, p));
      rebuild();
    },
    update: (time: number) => {
      now = time;
      if (progress > 0.02) {
        const stamp = Math.round((progress * 1000 + time * 0.001) * 10) / 10;
        if (stamp !== lastBuilt) {
          lastBuilt = stamp;
          rebuild();
        }
      }
      cavityLight.intensity = 2.15 + Math.sin(time * 2.4) * 0.12 + progress * 0.4;
    },
  };
}
