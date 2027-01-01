import * as THREE from "three";
import {
  addStandardLights,
  box,
  buildPlaque,
  fitCamera,
  labelPlane,
  markClean,
  tiledMaterial,
  type CameraSpec,
  type SetContext,
  type StageSet,
} from "./common";
import { curtainGeometry, rod, roundedBox } from "../geometry";

const PLAQUE_W = 3.62;
const PLAQUE_H = 2.86;
const BORDER = 0.2;
const ENAMEL_INSET = 0.165;
const ENAMEL_W = PLAQUE_W - ENAMEL_INSET * 2;
const ENAMEL_H = PLAQUE_H - ENAMEL_INSET * 2;
const CAM_W = 4.62;
const CAM_H = 3.72;
const FOV = 32;
const CAM_PAD = 0.035;
/** heading anchor height (world units) used to size the HTML title on the plaque */
const HEADING_H = 1.02 - 0.56;

/**
 * Projected sizes of the ready plaque's anchors for the regular (wide) framing at a viewport.
 * The Ready UI uses these — not the live anchors — to choose between the wide layout and the
 * compact dock, so switching the camera for compact mode can never feed back into the choice.
 */
export function readyWideMetrics(vw: number, vh: number) {
  const aspect = vw / Math.max(1, vh);
  const t = Math.tan((FOV * Math.PI) / 360);
  const fill = 1 - CAM_PAD;
  const dist = Math.max(CAM_H / 2 / t / fill, CAM_W / 2 / (t * aspect) / fill);
  const visW = 2 * dist * t * aspect;
  const near = dist / Math.max(0.5, dist - 0.14); // anchors are projected on the plaque's front
  const px = (world: number) => (world / visW) * vw * near;
  const plaqueW = px(ENAMEL_W);
  const plaqueH = px(ENAMEL_H);
  return {
    plaqueW,
    headingH: px(HEADING_H),
    rightSpace: vw / 2 - plaqueW / 2 - 20,
    shelfRoom: vh - (vh / 2 + plaqueH / 2 + 12) - 62,
  };
}

function makeDividerTexture() {
  const c = document.createElement("canvas");
  c.width = 768;
  c.height = 96;
  const ctx = c.getContext("2d");
  if (ctx) {
    const gold = "#c9a55e";
    ctx.strokeStyle = gold;
    ctx.fillStyle = gold;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 3;
    const y = 48;
    ctx.beginPath();
    ctx.moveTo(40, y);
    ctx.lineTo(330, y);
    ctx.moveTo(438, y);
    ctx.lineTo(728, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(384, 26);
    ctx.lineTo(402, 48);
    ctx.lineTo(384, 70);
    ctx.lineTo(366, 48);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(338, y, 4, 0, Math.PI * 2);
    ctx.arc(430, y, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Scene 5 — "Your photo strip is ready". A brass-framed black enamel plaque on the teal wall with
 * the finished strip on the left and the share / download panel on the right, all framed by the
 * red velvet curtain and cream pilasters.
 */
export function buildReady(ctx: SetContext): StageSet {
  const { mats, quality } = ctx;
  const group = new THREE.Group();
  addStandardLights(group, { shadowSize: quality === "high" ? 2048 : 1024, key: 2.2, ambient: 0.58 });

  /* ---- wall + framing ------------------------------------------------------------------------ */
  // extra-tall wall so portrait phones see plaster above and below the plaque, never black bands
  const wall = new THREE.Mesh(roundedBox(11, 12.5, 0.3, 0.05, 3), tiledMaterial(mats.teal, 3.6, 4.0));
  wall.position.set(0, 0.1, -0.34);
  wall.receiveShadow = true;
  group.add(wall);

  for (const side of [-1, 1]) {
    const x = side * 2.95;
    const column = new THREE.Mesh(roundedBox(0.42, 7.4, 0.46, 0.05, 3), tiledMaterial(mats.cream, 1, 3));
    column.position.set(x, 0.1, -0.12);
    column.castShadow = true;
    column.receiveShadow = true;
    group.add(column);
    const trim = new THREE.Mesh(roundedBox(0.06, 7.2, 0.07, 0.02, 2), mats.brass);
    trim.position.set(x - side * 0.23, 0.1, 0.05);
    trim.castShadow = true;
    group.add(trim);
  }

  rod(group, 1.9, 0.045, mats.brass, -3.05, 3.15, 0.22);
  const curtain = new THREE.Mesh(
    curtainGeometry(1.55, 7.4, 5.6, 0.1, 0.4, { segX: 120, segY: 26, gather: 0.14 }),
    mats.velvet,
  );
  curtain.position.set(-3.15, 0.05, 0.26);
  curtain.castShadow = true;
  curtain.receiveShadow = true;
  group.add(curtain);
  const fold = new THREE.Mesh(
    curtainGeometry(0.44, 7.4, 2.1, 0.065, 2.0, { segX: 44, segY: 22 }),
    mats.velvet,
  );
  fold.position.set(-2.55, 0.05, 0.38);
  fold.castShadow = true;
  group.add(fold);

  // soft warm wash from upper right and a cool rim from the left
  const wash = new THREE.PointLight("#ffe0ad", 4.4, 10, 2);
  wash.position.set(2.6, 2.6, 3.4);
  group.add(wash);

  /* ---- the plaque ---------------------------------------------------------------------------- */
  const plaque = buildPlaque(ctx, PLAQUE_W, PLAQUE_H, {
    frameBorder: BORDER,
    frameRadius: 0.22,
    frameDepth: 0.24,
    enamelMat: mats.enamel,
    enamelInset: ENAMEL_INSET,
    enamelDepth: 0.12,
    screws: true,
    overlays: [{ aspect: 3.29 / 2.53, footer: "VIRTUAL PHOTOBOOTH", color: "#d2ad64" }],
  });
  plaque.group.position.set(0, 0.02, 0);
  group.add(plaque.group);

  const EZ = 0.02 + plaque.enamelFront; // front face of the enamel in world Z
  const INNER_W = plaque.enamelW;
  const INNER_H = plaque.enamelH;
  const innerX0 = -INNER_W / 2;
  const innerY0 = -INNER_H / 2;

  /* ---- strip on the left of the plaque (narrower 1:3 shared canvas) --------------------------- */
  const STRIP_W = 0.66;
  const STRIP_H = STRIP_W * 3;
  const stripCx = innerX0 + 0.6;
  const stripCy = 0.02;

  const backing = new THREE.Mesh(roundedBox(STRIP_W + 0.07, STRIP_H + 0.07, 0.03, 0.025, 3), mats.enamel);
  backing.position.set(stripCx, stripCy, EZ + 0.012);
  backing.castShadow = true;
  group.add(backing);

  // Unlit paper backing: the crisp strip the visitor sees is the HTML canvas overlay in Ready.tsx,
  // mapped onto this plane's projected quad; the 3D mesh only backs it (and is itself drawn in the
  // engine's clean pass without bloom / tone mapping, so it can never show a haze either).
  const stripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color("#ffffff"),
    toneMapped: false,
  });
  const STRIP_Z = EZ + 0.032;
  const stripMesh = new THREE.Mesh(new THREE.PlaneGeometry(STRIP_W, STRIP_H), stripMat);
  stripMesh.position.set(stripCx, stripCy, STRIP_Z);
  stripMesh.castShadow = false;
  stripMesh.receiveShadow = false;
  markClean(stripMesh);
  group.add(stripMesh);

  /* ---- right-hand column ornaments ----------------------------------------------------------- */
  const COL_CX = 0.6;
  const rightColumn: THREE.Object3D[] = [];
  const divider = labelPlane(1.05, 0.13, makeDividerTexture(), { transparent: true });
  divider.position.set(COL_CX, 0.5, EZ + 0.012);
  group.add(divider);
  rightColumn.push(divider);

  // small footer caption under the buttons
  const footOrn = labelPlane(0.9, 0.11, makeDividerTexture(), { transparent: true });
  footOrn.position.set(COL_CX, -0.93, EZ + 0.012);
  footOrn.scale.y = 0.6;
  group.add(footOrn);
  rightColumn.push(footOrn);

  // thin gold rule framing the right column (subtle, like an engraved plate)
  const ruleMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#c9a55e"), transparent: true, opacity: 0.5 });
  for (const [w, h, x, y] of [
    [1.72, 0.012, COL_CX, 1.07],
    [1.72, 0.012, COL_CX, -1.07],
    [0.012, 2.15, COL_CX - 0.86, 0],
    [0.012, 2.15, COL_CX + 0.86, 0],
  ] as const) {
    const rule = new THREE.Mesh(new THREE.PlaneGeometry(w, h), ruleMat);
    rule.position.set(x, y, EZ + 0.01);
    group.add(rule);
    rightColumn.push(rule);
  }

  // Compact layout (controls move into a dock below the plaque): the strip is displayed alone in
  // the middle of the enamel so the plaque never shows an empty right-hand column, and the camera
  // frames the plaque in the upper part of the viewport so the HTML dock always has room below.
  const COMPACT_SCALE = 1.12;
  let compactMode = false;

  // the strip anchor follows the mesh (position + compact scale) and also publishes its four
  // projected corners, so the HTML overlay can be mapped onto the exact quad on the plaque
  const stripBoxes = {
    strip: new THREE.Box3(),
    stripTL: new THREE.Box3(),
    stripTR: new THREE.Box3(),
    stripBR: new THREE.Box3(),
    stripBL: new THREE.Box3(),
  };
  const placeStrip = (compact: boolean) => {
    const x = compact ? 0 : stripCx;
    const s = compact ? COMPACT_SCALE : 1;
    backing.position.x = x;
    backing.scale.set(s, s, 1);
    stripMesh.position.x = x;
    stripMesh.scale.set(s, s, 1);
    const x0 = x - (STRIP_W * s) / 2;
    const x1 = x + (STRIP_W * s) / 2;
    const y0 = stripCy - (STRIP_H * s) / 2;
    const y1 = stripCy + (STRIP_H * s) / 2;
    stripBoxes.strip.copy(box(x0, x1, y0, y1, STRIP_Z, STRIP_Z));
    stripBoxes.stripTL.copy(box(x0, x0, y1, y1, STRIP_Z, STRIP_Z));
    stripBoxes.stripTR.copy(box(x1, x1, y1, y1, STRIP_Z, STRIP_Z));
    stripBoxes.stripBR.copy(box(x1, x1, y0, y0, STRIP_Z, STRIP_Z));
    stripBoxes.stripBL.copy(box(x0, x0, y0, y0, STRIP_Z, STRIP_Z));
  };
  const setCompact = (compact: boolean) => {
    compactMode = compact;
    placeStrip(compact);
    for (const obj of rightColumn) obj.visible = !compact;
  };
  placeStrip(false);

  /* ---- camera -------------------------------------------------------------------------------- */
  const camera = (aspect: number): CameraSpec => {
    if (!compactMode) {
      return fitCamera(aspect, {
        width: CAM_W,
        height: CAM_H,
        center: [0, 0.02, 0.1],
        target: [0, 0.02, 0.1],
        fov: FOV,
        pad: CAM_PAD,
      });
    }
    // compact: plaque in the upper part of the frame (room for the dock below); the same fill
    // rules as fitCamera keep it inside the viewport on both portrait phones and short windows
    const t = Math.tan((FOV * Math.PI) / 360);
    const visH = Math.max(PLAQUE_H / 0.5, PLAQUE_W / (0.9 * aspect));
    const dist = visH / 2 / t;
    const topFrac = 0.085;
    const targetY = 0.02 + PLAQUE_H / 2 + (topFrac - 0.5) * visH;
    const target: [number, number, number] = [0, targetY, 0.1];
    return {
      fov: FOV,
      target,
      position: [0, targetY, 0.1 + dist],
    };
  };

  // anchors are expressed in inner-enamel coordinates (origin at the enamel's lower-left corner)
  const abox = (x0: number, x1: number, y0: number, y1: number, z0 = EZ, z1 = EZ + 0.08) =>
    box(innerX0 + x0, innerX0 + x1, innerY0 + y0, innerY0 + y1, z0, z1);
  const cx = INNER_W / 2;
  const cy = INNER_H / 2;

  return {
    group,
    anchors: {
      plaque: abox(0, INNER_W, 0, INNER_H, -0.1, EZ + 0.06),
      ...stripBoxes,
      heading: abox(cx + 0.0, cx + 1.2, cy + 0.56, cy + 1.02),
      share: abox(cx + 0.08, cx + 1.12, cy + 0.06, cy + 0.42),
      download: abox(cx + 0.08, cx + 1.12, cy - 0.43, cy - 0.07),
      note: abox(cx + 0.0, cx + 1.2, cy - 0.86, cy - 0.56),
    },
    camera,
    setCompact,
    setStripTexture: (tex: THREE.Texture) => {
      stripMat.map = tex;
      stripMat.color.set("#ffffff");
      stripMat.needsUpdate = true;
    },
  };
}
