import * as THREE from "three";
import {
  addStandardLights,
  box,
  buildPlaque,
  fitCamera,
  lerpCamera,
  mirrorResolution,
  tiledMaterial,
  type CameraAnim,
  type CameraSpec,
  type SetContext,
  type StageSet,
} from "./common";
import {
  curtainGeometry,
  easeInOut,
  frameGeometry,
  latheProfile,
  mirrorPlane,
  rod,
  roundedBox,
  smoothstep,
} from "../geometry";

/** Wall-mounted camera wall: 1 full, 2–3 side by side, 4 in a 2×2 grid (16:9 panels). */
const SCREEN_ASPECT = 16 / 9;
/** Frame padding around each 16:9 display. */
const FRAME_PAD = 0.09;
const DEFAULT_SCREEN_COUNT = 2;

type ScreenLayout = { w: number; h: number; x: number; y: number };

function screenLayouts(count: number): ScreenLayout[] {
  const n = Math.max(1, Math.min(4, count));
  const at = (w: number, x: number, y: number): ScreenLayout => ({ w, h: w / SCREEN_ASPECT, x, y });
  if (n === 1) return [at(2.46, 0, 2.58)];
  if (n === 2) return [at(1.72, -0.985, 2.58), at(1.72, 0.985, 2.58)];
  if (n === 3) return [at(1.1, -1.3, 2.58), at(1.1, 0, 2.58), at(1.1, 1.3, 2.58)];
  // 2×2 grid: top row feeds 0–1, bottom row feeds 2–3
  return [
    at(1.13, -0.68, 2.87),
    at(1.13, 0.68, 2.87),
    at(1.13, -0.68, 2.005),
    at(1.13, 0.68, 2.005),
  ];
}

const SCREEN_Z = -2.39;
const SCREEN_ANCHOR_DEPTH = { min: -2.44, max: -2.31 } as const;

/** Dark standby card drawn into the live screen textures until video arrives. */
function makeStandbyTexture(label: string) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 306;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 512, 306);
    g.addColorStop(0, "#162625");
    g.addColorStop(1, "#071010");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 306);
    const glow = ctx.createRadialGradient(256, 150, 10, 256, 150, 230);
    glow.addColorStop(0, "rgba(255,220,160,0.12)");
    glow.addColorStop(1, "rgba(255,220,160,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 512, 306);
    ctx.strokeStyle = "rgba(230,198,123,0.22)";
    ctx.lineWidth = 2;
    ctx.strokeRect(22, 22, 468, 262);
    ctx.fillStyle = "rgba(240,225,190,0.5)";
    ctx.font = "600 22px Label, 'Arial Narrow', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(label, 256, 160);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ================================================================================================
 * Scene 2a — the pair plaque, seen close up on the teal wall beside the red curtain.
 * ============================================================================================== */
export function buildBoothInvite(ctx: SetContext): StageSet {
  const { mats, quality } = ctx;
  const group = new THREE.Group();
  addStandardLights(group, { shadowSize: quality === "high" ? 2048 : 1024, key: 2.25, ambient: 0.58 });

  // teal wall with large-scale trowel texture. It runs extra tall so portrait phones see wall,
  // never a letterbox band above or below the plaque.
  const wallMat = tiledMaterial(mats.teal, 3.5, 4.1);
  const wall = new THREE.Mesh(roundedBox(10, 13, 0.24, 0.04, 3), wallMat);
  wall.position.set(0, 0.15, -0.2);
  wall.receiveShadow = true;
  wall.castShadow = false;
  group.add(wall);

  // warm plaster return at the right edge + brass corner strip
  const pilaster = new THREE.Mesh(roundedBox(0.34, 13, 0.42, 0.04, 3), tiledMaterial(mats.cream, 1, 5.6));
  pilaster.position.set(2.68, 0.15, -0.08);
  group.add(pilaster);
  const trim = new THREE.Mesh(roundedBox(0.055, 12.5, 0.06, 0.02, 2), mats.brass);
  trim.position.set(2.49, 0.1, 0.06);
  trim.castShadow = true;
  group.add(trim);

  // gathered curtain along the left edge (hangs from the rod down past the portrait frame)
  rod(group, 1.75, 0.038, mats.brass, -2.62, 2.55, 0.24);
  const curtainMat = mats.velvet;
  const cloth = new THREE.Mesh(curtainGeometry(1.55, 13, 5.8, 0.095, 0.7, { segX: 120, segY: 44 }), curtainMat);
  cloth.position.set(-2.68, -2.8, 0.3);
  cloth.castShadow = true;
  cloth.receiveShadow = true;
  group.add(cloth);
  const overfold = new THREE.Mesh(curtainGeometry(0.45, 13, 2.2, 0.065, 2.1, { segX: 48, segY: 36 }), curtainMat);
  overfold.position.set(-2.08, -2.8, 0.42);
  overfold.castShadow = true;
  group.add(overfold);

  // the plaque itself
  const plaque = buildPlaque(ctx, 3.6, 2.12, {
    frameBorder: 0.16,
    frameRadius: 0.17,
    frameDepth: 0.17,
    enamelMat: mats.enamel,
    enamelInset: 0.135,
    enamelDepth: 0.085,
    screws: true,
    overlays: [{ aspect: 3.33 / 1.85, footer: "VIRTUAL PHOTOBOOTH", color: "#e5c782" }],
  });
  plaque.group.position.set(0, 0.02, 0.1);
  plaque.group.castShadow = true;
  group.add(plaque.group);

  // soft warm wall wash from an off-camera lamp
  const wash = new THREE.PointLight("#ffd9a1", 4.5, 9, 2);
  wash.position.set(2.8, 2.2, 3.2);
  group.add(wash);

  const INNER_W = 3.33;
  const INNER_H = 1.85;
  const FRONT = 0.1 + 0.085 + 0.03 + 0.012;

  const camera = (aspect: number, _anim: CameraAnim): CameraSpec =>
    fitCamera(aspect, {
      width: 4.72,
      height: 3.12,
      center: [0, 0.01, 0.05],
      target: [0, 0.01, 0.1],
      fov: 32,
      pad: 0.035,
    });

  return {
    group,
    anchors: {
      plaque: box(-INNER_W / 2, INNER_W / 2, -INNER_H / 2 + 0.02, INNER_H / 2 + 0.02, 0.05, FRONT + 0.03),
    },
    camera,
  };
}

/* ================================================================================================
 * Scene 2b — inside the booth: two frosted lamps, two brass-framed live screens, a vintage
 * control counter with the red launch dome, and the heavy red curtain on the left.
 * ============================================================================================== */
export function buildBoothInterior(ctx: SetContext): StageSet {
  const { mats, quality } = ctx;
  const group = new THREE.Group();
  const shadowSize = quality === "high" ? 2048 : 1024;
  addStandardLights(group, { shadowSize, key: 1.85, ambient: 0.54 });

  // ---- room shell ----------------------------------------------------------------------------
  // The shell is deliberately much taller and deeper than the landscape framing needs: a portrait
  // phone sees far more ceiling, wall and floor, and none of it may end in a black band.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 40), tiledMaterial(mats.floor, 6.6, 22));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0.06, 10.3);
  floor.receiveShadow = true;
  group.add(floor);

  const backWall = new THREE.Mesh(roundedBox(8.2, 15.2, 0.22, 0.04, 3), tiledMaterial(mats.cream, 3.4, 6.2));
  backWall.position.set(0, 2.16, -2.67);
  backWall.receiveShadow = true;
  group.add(backWall);

  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(12, 34), new THREE.MeshStandardMaterial({
    color: "#e9dcc2",
    roughness: 0.9,
  }));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(0, 4.68, 9);
  group.add(ceiling);

  // teal side returns peeking in at the edges of frame
  for (const side of [-1, 1]) {
    const sideWall = new THREE.Mesh(roundedBox(0.3, 15.2, 36, 0.04, 3), tiledMaterial(mats.teal, 14, 5.8));
    sideWall.position.set(side * 3.68, 2.16, 9.5);
    sideWall.receiveShadow = true;
    group.add(sideWall);
  }

  // crown moulding: teal band with brass lip
  const crown = new THREE.Mesh(roundedBox(8.1, 0.34, 0.3, 0.03, 2), mats.teal);
  crown.position.set(0, 4.48, -2.5);
  group.add(crown);
  const crownLip = new THREE.Mesh(roundedBox(8.1, 0.055, 0.07, 0.02, 2), mats.brass);
  crownLip.position.set(0, 4.3, -2.36);
  group.add(crownLip);

  // ---- inlaid teal screen panel + brass moulding ----------------------------------------------
  const panelMat = tiledMaterial(mats.teal, 1.8, 1.2);
  const panel = new THREE.Mesh(roundedBox(3.86, 2.42, 0.14, 0.03, 3), panelMat);
  panel.position.set(0, 2.24, -2.5);
  panel.receiveShadow = true;
  group.add(panel);
  const moulding = (w: number, h: number, x: number, y: number) => {
    const m = new THREE.Mesh(roundedBox(w, h, 0.075, 0.02, 2), mats.brass);
    m.position.set(x, y, -2.39);
    m.castShadow = true;
    group.add(m);
  };
  moulding(0.055, 2.55, -1.985, 2.24);
  moulding(0.055, 2.55, 1.985, 2.24);
  moulding(4.02, 0.055, 0, 3.49);
  moulding(4.02, 0.055, 0, 0.99);

  // vertical brass pilasters on the outer wall
  for (const x of [-2.42, 2.42]) {
    const strip = new THREE.Mesh(roundedBox(0.05, 4.2, 0.06, 0.018, 2), mats.brass);
    strip.position.set(x, 2.2, -2.54);
    group.add(strip);
  }

  // ---- lamps ---------------------------------------------------------------------------------
  const lampLights: THREE.PointLight[] = [];
  const lampGlowMeshes: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const x = i === 0 ? -0.87 : 0.87;
    const fixture = new THREE.Group();
    fixture.position.set(x, 3.92, -2.24);
    group.add(fixture);

    const shell = new THREE.Mesh(roundedBox(1.12, 0.46, 0.34, 0.05, 4), mats.brassDark);
    shell.castShadow = true;
    fixture.add(shell);

    const glow = new THREE.Mesh(roundedBox(0.92, 0.28, 0.05, 0.04, 4), mats.lamp.clone());
    glow.position.set(0, 0, 0.18);
    fixture.add(glow);
    lampGlowMeshes.push(glow);

    // thin brass trim around the frosted pane
    for (const [w, h, px, py] of [
      [1.04, 0.04, 0, 0.18],
      [1.04, 0.04, 0, -0.18],
      [0.04, 0.36, -0.5, 0],
      [0.04, 0.36, 0.5, 0],
    ] as const) {
      const bar = new THREE.Mesh(roundedBox(w, h, 0.045, 0.014, 2), mats.brass);
      bar.position.set(px, py, 0.21);
      fixture.add(bar);
    }
    // ceiling stem
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.7, 12), mats.brassDark);
    stem.position.set(0, 0.42, 0);
    fixture.add(stem);

    const light = new THREE.PointLight("#ffd89c", 6.2, 7.5, 2);
    light.position.set(x, 3.55, -1.72);
    group.add(light);
    lampLights.push(light);
  }
  // a broad warm fill from the ceiling keeps the room inviting
  const roomFill = new THREE.PointLight("#ffe3b5", 5.5, 11, 2);
  roomFill.position.set(0, 3.15, 0.8);
  group.add(roomFill);

  // ---- the camera wall: four screens that rearrange for 1–4 live feeds -------------------------
  const screenGroup = new THREE.Group();
  group.add(screenGroup);
  type ScreenRig = {
    group: THREE.Group;
    frame: THREE.Mesh;
    bezel: THREE.Mesh;
    display: THREE.Mesh;
    glass: THREE.Mesh;
  };
  const screens: ScreenRig[] = [];
  for (let i = 0; i < 4; i++) {
    const screen = new THREE.Group();
    screen.position.set(0, 2.58, SCREEN_Z);
    screenGroup.add(screen);

    const frame = new THREE.Mesh(new THREE.BufferGeometry(), mats.brass);
    frame.castShadow = true;
    frame.receiveShadow = true;
    screen.add(frame);

    const bezel = new THREE.Mesh(new THREE.BufferGeometry(), mats.enamel);
    bezel.position.z = -0.005;
    screen.add(bezel);

    const standby = makeStandbyTexture(`CAMERA ${i + 1} · STANDBY`);
    const displayMat = new THREE.MeshBasicMaterial({ map: standby, toneMapped: true });
    const display = new THREE.Mesh(new THREE.PlaneGeometry(1, 9 / 16), displayMat);
    display.position.z = 0.046;
    display.userData.feedIndex = i;
    display.userData.standby = standby;
    screen.add(display);

    // glossy glass sheet over the LCD: picks up the room environment and lamps
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(1, 9 / 16), mats.glass.clone());
    glass.position.z = 0.058;
    glass.renderOrder = 3;
    screen.add(glass);

    screens.push({ group: screen, frame, bezel, display, glass });
  }

  // ---- engraved plaque above the counter (clear of the screen wall) ---------------------------
  const smallPlaque = buildPlaque(ctx, 1.46, 0.3, {
    frameBorder: 0.045,
    frameRadius: 0.045,
    frameDepth: 0.05,
    enamelMat: mats.enamel,
    enamelInset: 0.038,
    enamelDepth: 0.035,
    screws: false,
    overlays: [{ aspect: 1.35 / 0.2, color: "#c8aa68" }],
  });
  smallPlaque.group.position.set(0, 1.36, SCREEN_Z);
  group.add(smallPlaque.group);

  // Anchors are rebuilt whenever the feed count changes, so HTML overlays always sit exactly on
  // the visible glass regardless of the 1 / 2–3 / 4-person layout.
  const screenAnchorBoxes = screens.map((_, i) => {
    const l = screenLayouts(DEFAULT_SCREEN_COUNT)[Math.min(i, 1)];
    return box(l.x - l.w / 2, l.x + l.w / 2, l.y - l.h / 2, l.y + l.h / 2, SCREEN_ANCHOR_DEPTH.min, SCREEN_ANCHOR_DEPTH.max);
  });

  function applyScreenLayout(count: number) {
    const visibleCount = Math.max(1, Math.min(4, count || DEFAULT_SCREEN_COUNT));
    const layouts = screenLayouts(visibleCount);
    for (let i = 0; i < screens.length; i++) {
      const rig = screens[i];
      const shown = i < visibleCount;
      rig.group.visible = shown;
      const l = layouts[Math.min(i, visibleCount - 1)];
      if (!shown) {
        // keep hidden anchors parked on a real visible screen rectangle (never off-screen)
        const fallback = layouts[0];
        screenAnchorBoxes[i].copy(
          box(fallback.x - fallback.w / 2, fallback.x + fallback.w / 2, fallback.y - fallback.h / 2, fallback.y + fallback.h / 2, SCREEN_ANCHOR_DEPTH.min, SCREEN_ANCHOR_DEPTH.max),
        );
        continue;
      }
      const { w, h } = l;
      rig.group.position.set(l.x, l.y, SCREEN_Z);
      rig.frame.geometry.dispose();
      rig.frame.geometry = frameGeometry(w + FRAME_PAD * 2 + 0.06, h + FRAME_PAD * 2 + 0.06, 0.075, 0.06, 0.1, 0.026);
      rig.bezel.geometry.dispose();
      rig.bezel.geometry = roundedBox(w + FRAME_PAD * 2 - 0.02, h + FRAME_PAD * 2 - 0.02, 0.07, 0.045, 4);
      rig.display.geometry.dispose();
      rig.display.geometry = new THREE.PlaneGeometry(w, h);
      rig.glass.geometry.dispose();
      rig.glass.geometry = new THREE.PlaneGeometry(w - 0.02, h - 0.02);
      screenAnchorBoxes[i].copy(box(l.x - w / 2, l.x + w / 2, l.y - h / 2, l.y + h / 2, SCREEN_ANCHOR_DEPTH.min, SCREEN_ANCHOR_DEPTH.max));
    }
  }
  let currentLayout = -1;
  const setFeedLayout = (count: number) => {
    const next = Math.max(1, Math.min(4, count || DEFAULT_SCREEN_COUNT));
    if (next === currentLayout) return;
    currentLayout = next;
    applyScreenLayout(next);
  };
  setFeedLayout(DEFAULT_SCREEN_COUNT);

  // ---- vintage control counter ---------------------------------------------------------------
  const counter = new THREE.Group();
  counter.position.set(0, 0, -1.72);
  group.add(counter);

  const body = new THREE.Mesh(roundedBox(3.28, 0.5, 0.82, 0.055, 4), mats.cream);
  body.position.set(0, 0.72, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  counter.add(body);

  // teal front inset + brass framing
  for (const x of [-0.78, 0.78]) {
    const inset = new THREE.Mesh(roundedBox(1.12, 0.3, 0.035, 0.025, 3), mats.teal);
    inset.position.set(x, 0.72, 0.415);
    counter.add(inset);
    const insetFrame = new THREE.Mesh(frameGeometry(1.2, 0.38, 0.032, 0.035, 0.035, 0.01), mats.brass);
    insetFrame.position.set(x, 0.72, 0.43);
    counter.add(insetFrame);
  }
  // small brass badge in the middle of the front
  const badge = new THREE.Mesh(roundedBox(0.42, 0.16, 0.04, 0.025, 3), mats.brass);
  badge.position.set(0, 0.72, 0.43);
  counter.add(badge);

  // top slab: translucent cream enamel over a real planar mirror
  const mirrorRes = mirrorResolution(quality);
  const topMat = mats.cream.clone();
  topMat.transparent = mirrorRes > 0;
  topMat.opacity = mirrorRes > 0 ? 0.83 : 1;
  topMat.clearcoat = 0.9;
  topMat.clearcoatRoughness = 0.10;
  const top = new THREE.Mesh(roundedBox(3.42, 0.085, 0.96, 0.035, 5), topMat);
  top.position.set(0, 0.985, 0.02);
  top.castShadow = true;
  top.receiveShadow = true;
  counter.add(top);
  if (mirrorRes > 0) {
    const mirror = mirrorPlane(3.22, 0.8, 1.006, 0.02, "#d8d2c4", mirrorRes);
    counter.add(mirror);
  }

  // brass lip around the counter top
  const frontLip = new THREE.Mesh(roundedBox(3.4, 0.045, 0.055, 0.02, 2), mats.brass);
  frontLip.position.set(0, 0.955, 0.52);
  counter.add(frontLip);
  for (const side of [-1, 1]) {
    const sideLip = new THREE.Mesh(roundedBox(0.05, 0.05, 0.9, 0.018, 2), mats.brass);
    sideLip.position.set(side * 1.7, 0.955, 0.02);
    counter.add(sideLip);
  }

  // two small brass control plates lying on the counter
  for (const side of [-0.95, 0.95]) {
    const plate = new THREE.Mesh(roundedBox(0.36, 0.018, 0.14, 0.03, 3), mats.brass);
    plate.position.set(side, 1.035, -1.42);
    counter.add(plate);
    for (let k = -1; k <= 1; k++) {
      const groove = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.006, 0.012), mats.brassDark);
      groove.position.set(side, 1.047, -1.42 + k * 0.035);
      counter.add(groove);
    }
  }

  // indicator jewels on the counter (bloom picks these up)
  const jewelMat = new THREE.MeshStandardMaterial({
    color: "#a6231c",
    emissive: new THREE.Color("#ff5a3c"),
    emissiveIntensity: 1.6,
    roughness: 0.25,
  });
  for (const side of [-1.34, 1.34]) {
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.025, 24), mats.brass);
    bezel.position.set(side, 1.035, -1.35);
    counter.add(bezel);
    const jewel = new THREE.Mesh(new THREE.SphereGeometry(0.032, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), jewelMat);
    jewel.position.set(side, 1.045, -1.35);
    jewel.scale.y = 0.75;
    counter.add(jewel);
  }

  // the big red dome button
  const buttonGroup = new THREE.Group();
  buttonGroup.position.set(0, 1.032, -1.44);
  counter.add(buttonGroup);
  const bezelProfile: [number, number][] = [
    [0.0, 0.0],
    [0.235, 0.0],
    [0.25, 0.018],
    [0.245, 0.048],
    [0.21, 0.068],
    [0.175, 0.062],
    [0.16, 0.03],
    [0.0, 0.02],
  ];
  const bezel = new THREE.Mesh(latheProfile(bezelProfile, 48), mats.brass);
  bezel.castShadow = true;
  bezel.receiveShadow = true;
  buttonGroup.add(bezel);
  const wellMat = new THREE.MeshStandardMaterial({ color: "#160b08", roughness: 0.7 });
  const well = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.016, 36), wellMat);
  well.position.y = 0.064;
  buttonGroup.add(well);
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.15, 48, 28, 0, Math.PI * 2, 0, Math.PI / 2),
    mats.redButton,
  );
  dome.position.y = 0.066;
  dome.scale.y = 0.72;
  dome.castShadow = true;
  buttonGroup.add(dome);

  // ---- heavy red curtain on the left ----------------------------------------------------------
  rod(group, 1.95, 0.042, mats.brass, -2.62, 4.12, -1.12);
  const curtain = new THREE.Mesh(
    curtainGeometry(1.5, 3.98, 5.6, 0.085, 0.3, { segX: 120, segY: 28, gather: 0.14 }),
    mats.velvet,
  );
  curtain.position.set(-2.72, 2.08, -1.13);
  curtain.castShadow = true;
  curtain.receiveShadow = true;
  group.add(curtain);
  const curtainFold = new THREE.Mesh(
    curtainGeometry(0.42, 3.96, 2.0, 0.06, 1.1, { segX: 44, segY: 24 }),
    mats.velvet,
  );
  curtainFold.position.set(-2.04, 2.08, -1.02);
  curtainFold.castShadow = true;
  group.add(curtainFold);

  // ---- interaction / animation ----------------------------------------------------------------
  let press = 0;
  let buttonWobble = 0;

  const camera = (aspect: number, anim: CameraAnim): CameraSpec => {
    const base = fitCamera(aspect, {
      width: 6.05,
      height: 4.45,
      center: [0, 2.18, -1.45],
      target: [0, 2.16, -2.0],
      fov: 34,
      pad: 0.055,
    });
    const close = fitCamera(aspect, {
      width: 3.55,
      height: 2.55,
      center: [0, 2.1, -2.25],
      target: [0, 2.16, -2.5],
      fov: 34,
      pad: 0.06,
    });
    // settle from the close screen view to the full booth
    return lerpCamera(close, base, easeInOut(1 - smoothstep(0, 0.92, anim.boothIntro)));
  };

  const update = (time: number, dt: number) => {
    if (press > 0) press = Math.max(0, press - dt);
    // button travel: quick push down, slightly slower spring back
    const target = press > 0.3 ? -0.032 : 0;
    buttonWobble += (target - buttonWobble) * Math.min(1, dt * 22);
    buttonGroup.position.y = 1.032 + buttonWobble;
    const pulse = 0.5 + 0.5 * Math.sin(time * 2.6);
    jewelMat.emissiveIntensity = 1.2 + pulse * 0.9;
    lampLights.forEach((l, i) => {
      l.intensity = 6.0 + Math.sin(time * 1.7 + i * 2.1) * 0.25 + (press > 0.25 ? 0.8 : 0);
    });
    lampGlowMeshes.forEach((m, i) => {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = 2.6 + Math.sin(time * 1.7 + i * 2.1) * 0.12;
    });
    curtainFold.rotation.y = Math.sin(time * 0.55) * 0.008;
  };

  return {
    group,
    anchors: {
      screen0: screenAnchorBoxes[0],
      screen1: screenAnchorBoxes[1],
      screen2: screenAnchorBoxes[2],
      screen3: screenAnchorBoxes[3],
      smallPlaque: box(-0.73, 0.73, 1.21, 1.51, -2.42, -2.3),
      button: box(-0.27, 0.27, 1.0, 1.23, -1.72, -1.18),
      feedNote: box(-1.35, 1.35, 0.45, 0.64, -1.55, -1.25),
    },
    camera,
    update,
    setFeedLayout,
    pressButton: () => {
      press = 0.46;
    },
  };
}
