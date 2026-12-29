import * as THREE from "three";
import {
  addStandardLights,
  box,
  buildPlaque,
  fitCamera,
  labelPlane,
  tiledMaterial,
  type CameraSpec,
  type SetContext,
  type StageSet,
} from "./common";
import { curtainGeometry, rod, roundedBox } from "../geometry";

const PLAQUE_W = 3.62;
const PLAQUE_H = 2.86;
const BORDER = 0.2;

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
    enamelInset: 0.165,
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

  /* ---- strip on the left of the plaque ------------------------------------------------------- */
  const STRIP_W = 0.84;
  const STRIP_H = STRIP_W * (2542 / 1200);
  const stripCx = innerX0 + 0.68;
  const stripCy = 0.02;

  const backing = new THREE.Mesh(roundedBox(STRIP_W + 0.07, STRIP_H + 0.07, 0.03, 0.025, 3), mats.enamel);
  backing.position.set(stripCx, stripCy, EZ + 0.012);
  backing.castShadow = true;
  group.add(backing);

  const stripMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#ffffff"),
    roughness: 0.58,
    clearcoat: 0.35,
    clearcoatRoughness: 0.3,
    envMapIntensity: 0.65,
  });
  const stripMesh = new THREE.Mesh(new THREE.PlaneGeometry(STRIP_W, STRIP_H), stripMat);
  stripMesh.position.set(stripCx, stripCy, EZ + 0.032);
  stripMesh.castShadow = true;
  group.add(stripMesh);

  /* ---- right-hand column ornaments ----------------------------------------------------------- */
  const COL_CX = 0.6;
  const divider = labelPlane(1.05, 0.13, makeDividerTexture(), { transparent: true });
  divider.position.set(COL_CX, 0.5, EZ + 0.012);
  group.add(divider);

  // small footer caption under the buttons
  const footOrn = labelPlane(0.9, 0.11, makeDividerTexture(), { transparent: true });
  footOrn.position.set(COL_CX, -0.93, EZ + 0.012);
  footOrn.scale.y = 0.6;
  group.add(footOrn);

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
  }

  /* ---- camera -------------------------------------------------------------------------------- */
  const camera = (aspect: number): CameraSpec =>
    fitCamera(aspect, {
      width: 4.62,
      height: 3.72,
      center: [0, 0.02, 0.1],
      target: [0, 0.02, 0.1],
      fov: 32,
      pad: 0.035,
    });

  // anchors are expressed in inner-enamel coordinates (origin at the enamel's lower-left corner)
  const abox = (x0: number, x1: number, y0: number, y1: number, z0 = EZ, z1 = EZ + 0.08) =>
    box(innerX0 + x0, innerX0 + x1, innerY0 + y0, innerY0 + y1, z0, z1);
  const cx = INNER_W / 2;
  const cy = INNER_H / 2;
  const stripCxAbs = stripCx + cx;
  const stripCyAbs = stripCy + cy;
  const col = COL_CX + cx;
  void col;

  return {
    group,
    anchors: {
      plaque: abox(0, INNER_W, 0, INNER_H, -0.1, EZ + 0.06),
      strip: abox(stripCxAbs - STRIP_W / 2 - 0.05, stripCxAbs + STRIP_W / 2 + 0.05, stripCyAbs - STRIP_H / 2 - 0.05, stripCyAbs + STRIP_H / 2 + 0.05),
      heading: abox(cx + 0.0, cx + 1.2, cy + 0.56, cy + 1.02),
      share: abox(cx + 0.08, cx + 1.12, cy + 0.06, cy + 0.42),
      download: abox(cx + 0.08, cx + 1.12, cy - 0.43, cy - 0.07),
      note: abox(cx + 0.0, cx + 1.2, cy - 0.86, cy - 0.56),
    },
    camera,
    setStripTexture: (tex: THREE.Texture) => {
      stripMat.map = tex;
      stripMat.color.set("#ffffff");
      stripMat.needsUpdate = true;
    },
  };
}
