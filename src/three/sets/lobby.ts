import * as THREE from "three";
import {
  buildPlaque,
  box,
  fitCamera,
  labelPlane,
  lerpCamera,
  makeLabelTexture,
  mirrorResolution,
  tiledMaterial,
  addStandardLights,
  type CameraAnim,
  type CameraSpec,
  type SetContext,
  type StageSet,
} from "./common";
import { curtainGeometry, easeInOut, mirrorPlane, rod, roundedBox, smoothstep } from "../geometry";

/**
 * Scene 1 — the booth on the street. A teal enamel kiosk with brass inlay, a hanging sign, a
 * recessed doorway with pleated velvet curtains and a softly glowing interior, standing on a
 * polished cream floor that carries a real planar reflection.
 */
export function buildLobby(ctx: SetContext): StageSet {
  const { mats, quality } = ctx;
  const group = new THREE.Group();
  const shadowSize = quality === "high" ? 2048 : 1024;

  addStandardLights(group, { shadowSize, key: 2.35, ambient: 0.62 });

  // ---- seamless wall + reflective floor ------------------------------------------------------
  const wallMat = tiledMaterial(mats.cream, 7, 5);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(26, 15), wallMat);
  wall.position.set(0, 5.6, -2.6);
  wall.receiveShadow = true;
  group.add(wall);

  const mirrorRes = mirrorResolution(quality);
  const floorMat = tiledMaterial(mats.floor, 6, 5);
  floorMat.transparent = mirrorRes > 0;
  floorMat.opacity = mirrorRes > 0 ? 0.8 : 1;
  floorMat.depthWrite = true;
  if (mirrorRes > 0) {
    group.add(mirrorPlane(24, 16, 0.002, 1.5, "#d8d2c4", mirrorRes));
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 16), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0.012, 1.5);
  floor.receiveShadow = true;
  group.add(floor);

  // warm pool of light on the wall behind the kiosk
  const wallGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 8.2),
    new THREE.MeshBasicMaterial({ color: "#fff2d4", transparent: true, opacity: 0.24, depthWrite: false }),
  );
  wallGlow.position.set(0, 3.5, -2.55);
  group.add(wallGlow);

  // ---- kiosk body ----------------------------------------------------------------------------
  const kiosk = new THREE.Group();
  kiosk.position.set(0, 0, 0);
  group.add(kiosk);

  // outer rounded shell visible at the edges and back
  const backShell = new THREE.Mesh(roundedBox(3.5, 4.8, 1.55, 0.1, 4), mats.teal);
  backShell.position.set(0, 2.4, -0.22);
  backShell.castShadow = true;
  backShell.receiveShadow = true;
  kiosk.add(backShell);

  // side rails behind the facade (also frame the doorway cavity)
  for (const [x0, x1] of [
    [-1.75, -0.48],
    [0.82, 1.75],
  ]) {
    const rail = new THREE.Mesh(roundedBox(x1 - x0, 4.55, 0.86, 0.06, 3), mats.teal);
    rail.position.set((x0 + x1) / 2, 2.4, 0.36);
    rail.castShadow = true;
    rail.receiveShadow = true;
    kiosk.add(rail);
  }
  const header = new THREE.Mesh(roundedBox(1.3, 0.62, 0.86, 0.07, 3), mats.teal);
  header.position.set(0.17, 4.52, 0.36);
  header.castShadow = true;
  kiosk.add(header);
  const threshold = new THREE.Mesh(roundedBox(1.3, 0.3, 0.86, 0.04, 3), mats.teal);
  threshold.position.set(0.17, 0.15, 0.36);
  threshold.castShadow = true;
  kiosk.add(threshold);

  // facade plate with a real punched doorway
  const outer = roundedShape(3.5, 4.8, 0.13);
  const door = doorwayHole(1.3, 0.07);
  outer.holes.push(door);
  const facadeGeo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.28,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelSize: 0.025,
    bevelThickness: 0.025,
    curveSegments: 14,
  });
  const facade = new THREE.Mesh(facadeGeo, mats.teal);
  facade.position.set(0, 2.4, 0.67);
  facade.castShadow = true;
  facade.receiveShadow = true;
  kiosk.add(facade);

  // extend facade pieces around the hole (extrude shape is centred at y=0, hole already offset)
  // brass inlay: outer edges, door casing, kick plate and roof lip
  const inlay = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(roundedBox(w, h, d, 0.018, 2), mats.brass);
    m.position.set(x, y, z);
    m.castShadow = true;
    kiosk.add(m);
  };
  inlay(0.055, 4.62, 0.055, -1.71, 2.4, 0.965);
  inlay(0.055, 4.62, 0.055, 1.71, 2.4, 0.965);
  inlay(3.44, 0.055, 0.055, 0, 4.7, 0.965);
  // door casing
  inlay(0.042, 3.96, 0.055, -0.5, 2.26, 0.99);
  inlay(0.042, 3.96, 0.055, 0.84, 2.26, 0.99);
  inlay(1.42, 0.045, 0.055, 0.17, 4.245, 0.99);
  inlay(3.38, 0.14, 0.06, 0, 0.075, 0.975); // kick plate
  // roof cornice
  const cornice = new THREE.Mesh(roundedBox(3.68, 0.12, 1.26, 0.035, 3), mats.brass);
  cornice.position.set(0, 4.82, 0.16);
  cornice.castShadow = true;
  kiosk.add(cornice);

  // left panel: dark lettered plaque, blank brass plate, little keyhole
  const poster = buildPlaque(ctx, 0.62, 0.84, {
    frameBorder: 0.045,
    frameRadius: 0.05,
    frameDepth: 0.055,
    enamelMat: mats.enamel,
    enamelInset: 0.04,
    enamelDepth: 0.04,
    screws: false,
    overlays: [],
  });
  poster.group.position.set(-1.11, 3.82, 0.985);
  kiosk.add(poster.group);
  const posterTex = makeLabelTexture(
    0.62 / 0.7,
    [
      { text: "Have an", font: "Plaque", size: 0.115, y: 0.31, color: "#f1dfb4", tracking: 0.006 },
      { text: "awesome", font: "Plaque", size: 0.115, y: 0.49, color: "#f1dfb4", tracking: 0.006 },
      { text: "time!", font: "Plaque", size: 0.115, y: 0.67, color: "#f1dfb4", tracking: 0.006 },
    ],
    { w: 512 },
  );
  const posterLabel = labelPlane(0.53, 0.75, posterTex, { transparent: true });
  posterLabel.position.set(-1.11, 3.82, 0.985 + 0.058);
  kiosk.add(posterLabel);

  const brassPlate = new THREE.Mesh(roundedBox(0.56, 0.24, 0.045, 0.028, 3), mats.brass);
  brassPlate.position.set(-1.11, 2.28, 0.99);
  brassPlate.castShadow = true;
  kiosk.add(brassPlate);
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.035, 0.02), mats.brassDark);
  slot.position.set(-1.11, 2.28, 1.018);
  kiosk.add(slot);

  // doorway interior: lit cream room glimpsed through the opening
  const interiorGroup = new THREE.Group();
  kiosk.add(interiorGroup);
  const innerBack = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 3.92), new THREE.MeshStandardMaterial({
    color: "#fff1cf",
    roughness: 0.9,
    emissive: new THREE.Color("#ffd590"),
    emissiveIntensity: 0.5,
  }));
  innerBack.position.set(0.17, 2.26, -0.86);
  interiorGroup.add(innerBack);
  const innerFloorMat = tiledMaterial(mats.floor, 2, 2);
  innerFloorMat.color = new THREE.Color("#f6e5bd");
  const innerFloor = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.06, 1.9), innerFloorMat);
  innerFloor.position.set(0.17, 0.3, -0.05);
  innerFloor.receiveShadow = true;
  interiorGroup.add(innerFloor);
  for (const x of [-0.46, 0.8]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.035, 3.9, 1.5), mats.cream);
    jamb.position.set(x, 2.26, 0.12);
    interiorGroup.add(jamb);
  }
  // brass wall rail and a soft hanging glow inside
  const innerRail = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.26, 14), mats.brass);
  innerRail.rotation.z = Math.PI / 2;
  innerRail.position.set(0.17, 1.75, -0.72);
  interiorGroup.add(innerRail);

  const doorwayGlowMat = new THREE.MeshBasicMaterial({ color: "#ffe2a8", transparent: true, opacity: 0.42, depthWrite: false });
  const doorwayGlow = new THREE.Mesh(new THREE.PlaneGeometry(1.24, 3.8), doorwayGlowMat);
  doorwayGlow.position.set(0.17, 2.26, 0.56);
  interiorGroup.add(doorwayGlow);

  const interiorLight = new THREE.PointLight("#ffd18c", 7.5, 6.5, 2);
  interiorLight.position.set(0.17, 3.35, 0.0);
  kiosk.add(interiorLight);
  const innerLamp = new THREE.Mesh(new THREE.SphereGeometry(0.075, 20, 14), mats.lamp);
  innerLamp.position.set(0.17, 4.02, -0.28);
  kiosk.add(innerLamp);

  // glowing floor reflection plane inside the door just above the veneer
  const innerCarpet = new THREE.Mesh(
    new THREE.PlaneGeometry(1.16, 1.28),
    new THREE.MeshStandardMaterial({ color: "#b3312c", roughness: 0.86 }),
  );
  innerCarpet.rotation.x = -Math.PI / 2;
  innerCarpet.position.set(0.17, 0.335, 0.14);
  interiorGroup.add(innerCarpet);

  // ---- curtains ------------------------------------------------------------------------------
  rod(kiosk, 1.62, 0.032, mats.brass, 0.17, 4.255, 1.05);
  const curtainGeo = curtainGeometry(0.7, 3.9, 5.2, 0.075, 0.3, { segX: 100, segY: 22, gather: 0.1 });
  const leftPivot = new THREE.Group();
  const rightPivot = new THREE.Group();
  leftPivot.position.set(-0.16, 2.265, 1.04);
  rightPivot.position.set(0.5, 2.265, 1.04);
  const leftCurtain = new THREE.Mesh(curtainGeo, mats.velvet);
  const rightCurtain = new THREE.Mesh(curtainGeo, mats.velvet);
  rightCurtain.scale.x = -1;
  for (const m of [leftCurtain, rightCurtain]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  leftPivot.add(leftCurtain);
  rightPivot.add(rightCurtain);
  kiosk.add(leftPivot, rightPivot);

  // curtain rings / rail brackets give the top edge some mechanical detail
  for (let i = 0; i < 9; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.008, 8, 20), mats.brass);
    ring.position.set(-0.52 + i * 0.172, 4.25, 1.045);
    kiosk.add(ring);
  }

  // ---- hanging sign --------------------------------------------------------------------------
  const sign = buildPlaque(ctx, 2.12, 0.66, {
    frameBorder: 0.06,
    frameRadius: 0.06,
    frameDepth: 0.085,
    enamelMat: mats.enamel,
    enamelInset: 0.052,
    enamelDepth: 0.055,
    screws: false,
    overlays: [],
  });
  sign.group.position.set(0.02, 5.37, 0.96);
  sign.group.rotation.x = -0.03;
  kiosk.add(sign.group);
  const signTex = makeLabelTexture(
    2.0 / 0.52,
    [
      { text: "VIRTUAL", font: "Plaque", size: 0.088, y: 0.33, color: "#f3ddb0", tracking: 0.024, weight: 700 },
      { text: "PHOTOBOOTH", font: "Plaque", size: 0.078, y: 0.66, color: "#f3ddb0", tracking: 0.014, weight: 700 },
    ],
    { w: 1024 },
  );
  const signLabel = labelPlane(1.96, 0.5, signTex, { transparent: true });
  signLabel.position.set(0.02, 5.37, 0.96 + 0.088);
  signLabel.rotation.x = -0.03;
  kiosk.add(signLabel);
  for (const x of [-0.72, 0.72]) {
    const arm = new THREE.Mesh(roundedBox(0.05, 0.36, 0.05, 0.015, 2), mats.brass);
    arm.position.set(x, 4.93, 0.93);
    arm.castShadow = true;
    kiosk.add(arm);
  }
  // braces from arms to kiosk roof
  for (const x of [-0.72, 0.72]) {
    const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.48, 12), mats.brassDark);
    brace.position.set(x * 1.12, 4.87, 0.82);
    brace.rotation.z = x < 0 ? -0.86 : 0.86;
    kiosk.add(brace);
  }

  // soft contact shadow on the floor under the kiosk front edge
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 1.4),
    new THREE.MeshBasicMaterial({
      map: makeSoftShadowTexture(),
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.set(0, 0.02, 1.05);
  group.add(contact);

  // ---- animation state -----------------------------------------------------------------------
  let enter = 0;

  const camera = (aspect: number, anim: CameraAnim): CameraSpec => {
    enter = anim.lobbyEnter;
    const p = smoothstep(0.06, 0.88, enter);
    const base = fitCamera(aspect, {
      width: 4.15,
      height: 6.35,
      center: [0, 2.86, 0.4],
      target: [0, 2.78, 0.2],
      fov: 32,
      pad: 0.07,
    });
    // the packed camera walks right up to the doorway and peeks inside
    const close: CameraSpec = {
      fov: 42,
      position: [0.26, 2.42, 2.32],
      target: [0.17, 2.5, -0.3],
    };
    return lerpCamera(base, close, easeInOut(p));
  };

  const update = (time: number, _dt: number) => {
    const open = easeInOut(smoothstep(0.05, 0.72, enter));
    leftPivot.position.x = -0.16 - 0.2 * open;
    rightPivot.position.x = 0.5 + 0.2 * open;
    leftPivot.scale.x = 1 - 0.62 * open;
    rightPivot.scale.x = 1 - 0.62 * open;
    // gentle breathing of the velvet while closed
    leftCurtain.rotation.y = Math.sin(time * 0.7) * 0.012 * (1 - open);
    rightCurtain.rotation.y = -Math.sin(time * 0.7 + 0.4) * 0.012 * (1 - open);
    interiorLight.intensity = 7.5 + open * 8.5;
    doorwayGlowMat.opacity = 0.36 + open * 0.5;
    innerLamp.scale.setScalar(1 + Math.sin(time * 2.1) * 0.025 + open * 0.15);
  };

  return {
    group,
    anchors: {
      kiosk: box(-1.84, 1.84, 0, 5.78, 0.2, 1.12),
    },
    camera,
    update,
  };
}

function roundedShape(w: number, h: number, r: number) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  s.closePath();
  return s;
}

/** Door hole in facade-local coordinates (shape centred at 0,0 before the mesh is lifted). */
function doorwayHole(width: number, r: number) {
  const x0 = -0.48;
  const x1 = x0 + width; // 0.82
  const yBottom = 0.3 - 2.4; // -2.10
  const yTop = 4.22 - 2.4; // 1.82
  const p = new THREE.Path();
  p.moveTo(x0, yBottom);
  p.lineTo(x1, yBottom);
  p.lineTo(x1, yTop - r);
  p.quadraticCurveTo(x1, yTop, x1 - r, yTop);
  p.lineTo(x0 + r, yTop);
  p.quadraticCurveTo(x0, yTop, x0, yTop - r);
  p.closePath();
  return p;
}

/** Soft radial blob used as a baked contact shadow under furniture. */
export function makeSoftShadowTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 64, 8, 128, 64, 124);
    grad.addColorStop(0, "rgba(0,0,0,0.85)");
    grad.addColorStop(0.55, "rgba(0,0,0,0.35)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save();
    ctx.translate(128, 64);
    ctx.scale(1, 0.5);
    ctx.translate(-128, -64);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
