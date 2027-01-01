import * as THREE from "three";
import {
  addStandardLights,
  box,
  buildPlaque,
  fitCamera,
  labelPlane,
  makeLabelTexture,
  markClean,
  mirrorResolution,
  tiledMaterial,
  type CameraSpec,
  type SetContext,
  type StageSet,
} from "./common";
import {
  crownShape,
  curtainGeometry,
  extrude,
  heartShape,
  mirrorPlane,
  rod,
  roundedBox,
  starShape,
} from "../geometry";
import { PALETTE } from "../../photobooth/strip";

const TABLE_Y = 1.0;

/** A tiny flat token: shape drawn in the XY plane, thickness along Z, lying face-up on the tray. */
function flat(shape: THREE.Shape, depth: number, bevel: number, mat: THREE.Material, x: number, y: number, z: number, rotY = 0) {
  const mesh = new THREE.Mesh(extrude(shape, depth, bevel), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.rotation.z = rotY;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Scene 4 — the customizing table: a clearcoated cream tabletop with a real planar reflection,
 * an upright burlap display board holding the live 1:3 photo strip, six paint pans on the left,
 * a brass sticker tray on the right, and the action bar across the front of the table.
 */
export function buildCustomize(ctx: SetContext): StageSet {
  const { mats, quality } = ctx;
  const group = new THREE.Group();
  addStandardLights(group, { shadowSize: quality === "high" ? 2048 : 1024, key: 2.3, ambient: 0.6 });

  /* ---- back wall, teal panel, curtain, pillars ---------------------------------------------- */
  // tall wall: portrait cameras pull back far enough to see well above the plaque
  const wall = new THREE.Mesh(roundedBox(10, 16, 0.3, 0.05, 3), tiledMaterial(mats.teal, 3.4, 5.5));
  wall.position.set(0, 2.2, -1.55);
  wall.receiveShadow = true;
  group.add(wall);

  // brass frame strips + cream side columns framing the teal panel (like the reference cabinet)
  for (const side of [-1, 1]) {
    const x = side * 3.25;
    const column = new THREE.Mesh(roundedBox(0.36, 5.2, 0.42, 0.05, 3), tiledMaterial(mats.cream, 1, 3));
    column.position.set(x, 2.1, -1.25);
    column.castShadow = true;
    column.receiveShadow = true;
    group.add(column);
    const strip = new THREE.Mesh(roundedBox(0.06, 5.0, 0.07, 0.025, 2), mats.brass);
    strip.position.set(x - side * 0.2, 2.1, -1.14);
    strip.castShadow = true;
    group.add(strip);
  }
  const topRail = new THREE.Mesh(roundedBox(6.9, 0.12, 0.2, 0.04, 2), mats.brass);
  topRail.position.set(0, 4.55, -1.2);
  topRail.castShadow = true;
  group.add(topRail);

  // red velvet curtain hanging at the far left
  rod(group, 1.9, 0.045, mats.brass, -3.85, 4.5, -0.95);
  const curtain = new THREE.Mesh(
    curtainGeometry(1.7, 5.3, 5.4, 0.1, 0.6, { segX: 110, segY: 24, gather: 0.16 }),
    mats.velvet,
  );
  curtain.position.set(-3.95, 2.15, -0.9);
  curtain.castShadow = true;
  curtain.receiveShadow = true;
  group.add(curtain);

  /* ---- title plaque ------------------------------------------------------------------------- */
  // the title plaque sits near the top of the cabinet, directly above the upright strip board
  const plaque = buildPlaque(ctx, 3.15, 0.98, {
    frameBorder: 0.1,
    frameRadius: 0.1,
    frameDepth: 0.12,
    enamelMat: mats.enamel,
    enamelInset: 0.085,
    enamelDepth: 0.06,
    screws: false,
    overlays: [{ aspect: 2.9 / 0.75, color: "#d9b76b" }],
  });
  plaque.group.position.set(0, 3.98, -1.12);
  group.add(plaque.group);
  const titleTex = makeLabelTexture(
    2.86 / 0.7,
    [{ text: "CUSTOMIZE YOUR PHOTO STRIP", font: "Plaque", size: 0.043, y: 0.52, color: "#f6e2b3", tracking: 0.0035, weight: 700 }],
    { w: 1400 },
  );
  const titleLabel = labelPlane(2.78, 0.68, titleTex, { transparent: true });
  titleLabel.position.set(0, 3.98, -1.12 + 0.092);
  group.add(titleLabel);

  /* ---- table -------------------------------------------------------------------------------- */
  const mirrorRes = mirrorResolution(quality);
  const topMat = tiledMaterial(mats.table, 2, 1);
  topMat.transparent = mirrorRes > 0;
  topMat.opacity = mirrorRes > 0 ? 0.9 : 1;
  topMat.clearcoat = 0.92;
  topMat.clearcoatRoughness = 0.08;
  const tabletop = new THREE.Mesh(roundedBox(5.0, 0.16, 2.2, 0.07, 5), topMat);
  tabletop.position.set(0, TABLE_Y - 0.08, 0.46);
  tabletop.castShadow = true;
  tabletop.receiveShadow = true;
  group.add(tabletop);
  if (mirrorRes > 0) {
    const mirror = mirrorPlane(4.7, 1.92, TABLE_Y - 0.004, 0.46, "#e7dcc5", mirrorRes);
    group.add(mirror);
  }
  // brass edge lip around the tabletop
  const lipFront = new THREE.Mesh(roundedBox(5.02, 0.055, 0.07, 0.025, 2), mats.brass);
  lipFront.position.set(0, TABLE_Y - 0.085, 1.56);
  lipFront.castShadow = true;
  group.add(lipFront);
  for (const side of [-1, 1]) {
    const lipSide = new THREE.Mesh(roundedBox(0.07, 0.055, 2.2, 0.025, 2), mats.brass);
    lipSide.position.set(side * 2.5, TABLE_Y - 0.085, 0.46);
    group.add(lipSide);
  }
  // apron / body beneath
  const apron = new THREE.Mesh(roundedBox(4.86, 0.62, 2.06, 0.1, 5), mats.wood);
  apron.position.set(0, 0.5, 0.42);
  apron.castShadow = true;
  apron.receiveShadow = true;
  group.add(apron);
  const apronBand = new THREE.Mesh(roundedBox(4.9, 0.07, 2.1, 0.03, 3), mats.brassDark);
  apronBand.position.set(0, 0.8, 0.42);
  group.add(apronBand);

  /* ---- burlap display board + upright live strip (faces the camera — no tilt) ----------------- */
  const matMesh = new THREE.Mesh(roundedBox(1.06, 2.6, 0.07, 0.045, 4), tiledMaterial(mats.mat, 1.0, 2.4));
  matMesh.position.set(0, 2.16, -1.03);
  matMesh.receiveShadow = true;
  matMesh.castShadow = true;
  group.add(matMesh);

  // Shared 1200×3600 canvas → a tall 1:3 strip standing on the table, flush with the wall board.
  const STRIP_WORLD_W = 0.72;
  const STRIP_WORLD_H = STRIP_WORLD_W * 3;
  const STRIP_CX = 0;
  const STRIP_CY = 2.16;
  const STRIP_CZ = -0.985;
  // Unlit paper: the interactive strip the visitor paints on is the HTML canvas overlay in
  // Customize.tsx; this mesh only backs it with the same untouched pixels on the clean layer.
  const stripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color("#ffffff"),
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(STRIP_WORLD_W, STRIP_WORLD_H), stripMat);
  strip.position.set(STRIP_CX, STRIP_CY, STRIP_CZ);
  strip.castShadow = false;
  strip.receiveShadow = false;
  markClean(strip);
  group.add(strip);

  // little brass clips holding the strip to the burlap board
  for (const [dx, dy] of [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ] as const) {
    const clip = new THREE.Mesh(roundedBox(0.1, 0.1, 0.035, 0.022, 3), mats.brass);
    clip.position.set(STRIP_CX + dx * (STRIP_WORLD_W / 2 - 0.006), STRIP_CY + dy * (STRIP_WORLD_H / 2 - 0.006), STRIP_CZ + 0.014);
    clip.castShadow = true;
    group.add(clip);
  }

  /* ---- paint palette (left) ------------------------------------------------------------------ */
  const PAL_X = -1.55;
  const PAL_Z = 0.32;
  const dish = new THREE.Mesh(roundedBox(1.0, 0.08, 1.3, 0.065, 5), mats.ceramic);
  dish.position.set(PAL_X, TABLE_Y + 0.04, PAL_Z);
  dish.castShadow = true;
  dish.receiveShadow = true;
  group.add(dish);
  const dishWell = new THREE.Mesh(roundedBox(0.9, 0.02, 1.2, 0.05, 4), new THREE.MeshStandardMaterial({ color: "#e9e0cf", roughness: 0.55 }));
  dishWell.position.set(PAL_X, TABLE_Y + 0.083, PAL_Z);
  dishWell.receiveShadow = true;
  group.add(dishWell);

  const panAnchors: Record<string, THREE.Box3> = {};
  const panCenters: [number, number][] = [
    [-0.22, -0.385],
    [0.22, -0.385],
    [-0.22, 0],
    [0.22, 0],
    [-0.22, 0.385],
    [0.22, 0.385],
  ];
  PALETTE.forEach((p, i) => {
    const px = PAL_X + panCenters[i][0];
    const pz = PAL_Z + panCenters[i][1];
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.145, 0.045, 36), mats.ceramic);
    cup.position.set(px, TABLE_Y + 0.112, pz);
    cup.castShadow = true;
    group.add(cup);
    const paint = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(p.value),
      roughness: p.name === "Ivory" ? 0.35 : 0.16,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      envMapIntensity: 0.9,
    });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.113, 0.113, 0.022, 36), paint);
    disc.position.set(px, TABLE_Y + 0.136, pz);
    disc.scale.y = 0.75;
    // slight meniscus dome in the middle
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), paint);
    dome.position.set(px, TABLE_Y + 0.142, pz);
    dome.scale.set(1, 0.14, 1);
    group.add(disc, dome);
    panAnchors[`pan${i}`] = box(px - 0.14, px + 0.14, TABLE_Y + 0.12, TABLE_Y + 0.18, pz - 0.14, pz + 0.14);
  });

  /* ---- brass sticker tray (right) ------------------------------------------------------------ */
  // (the floating 3D paintbrush was removed: marks are painted directly onto the upright strip)
  const TR_X = 1.55;
  const TR_Z = 0.3;
  const tray = new THREE.Mesh(roundedBox(1.08, 0.085, 1.38, 0.065, 5), mats.stickerTray);
  tray.position.set(TR_X, TABLE_Y + 0.043, TR_Z);
  tray.castShadow = true;
  tray.receiveShadow = true;
  group.add(tray);
  const trayInset = new THREE.Mesh(
    roundedBox(0.94, 0.025, 1.24, 0.055, 4),
    new THREE.MeshPhysicalMaterial({ color: new THREE.Color("#8c6a2d"), metalness: 0.9, roughness: 0.46, clearcoat: 0.3, envMapIntensity: 0.9 }),
  );
  trayInset.position.set(TR_X, TABLE_Y + 0.09, TR_Z);
  trayInset.receiveShadow = true;
  group.add(trayInset);

  const gold = new THREE.MeshPhysicalMaterial({ color: new THREE.Color("#f2be3e"), metalness: 0.72, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.3 });
  const goldPale = new THREE.MeshPhysicalMaterial({ color: new THREE.Color("#ffe6a3"), metalness: 0.45, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.2 });
  const red = new THREE.MeshPhysicalMaterial({ color: new THREE.Color("#d3262f"), roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.07, envMapIntensity: 1.1 });
  const smileYellow = new THREE.MeshPhysicalMaterial({ color: new THREE.Color("#f7c53c"), roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1 });
  const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color("#2a1b0b"), roughness: 0.4 });
  const steel = new THREE.MeshPhysicalMaterial({ color: new THREE.Color("#8f969f"), metalness: 0.85, roughness: 0.24, clearcoat: 0.7, envMapIntensity: 1.2 });
  const lens = new THREE.MeshPhysicalMaterial({ color: new THREE.Color("#1c426a"), metalness: 0.5, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.4 });

  const stickerPos: [number, number][] = [
    [-0.215, -0.4],
    [0.215, -0.4],
    [-0.215, 0],
    [0.215, 0],
    [-0.215, 0.4],
    [0.215, 0.4],
  ];
  const tokenY = TABLE_Y + 0.128;
  const stickerAnchors: Record<string, THREE.Box3> = {};

  stickerPos.forEach(([dx, dz], i) => {
    const x = TR_X + dx;
    const z = TR_Z + dz;
    // shallow round bed under each token
    const bed = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.145, 0.02, 32), mats.brassDark);
    bed.position.set(x, TABLE_Y + 0.108, z);
    bed.receiveShadow = true;
    group.add(bed);

    if (i === 0) {
      // star
      group.add(flat(starShape(5, 0.112, 0.05), 0.034, 0.012, gold, x, tokenY, z, 0.12));
    } else if (i === 1) {
      // heart
      group.add(flat(heartShape(0.185), 0.034, 0.012, red, x, tokenY, z, 0));
    } else if (i === 2) {
      // camera: body + prism hump + lens + flash, all in the flat group frame
      const cam = new THREE.Group();
      const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.15, 0.036), steel);
      bodyMesh.position.z = 0.018;
      cam.add(bodyMesh);
      const hump = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.04), steel);
      hump.position.set(-0.015, 0.1, 0.018);
      cam.add(hump);
      const flash = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.028, 0.012), goldPale);
      flash.position.set(0.07, 0.07, 0.04);
      cam.add(flash);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.03, 28), mats.cream);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0.0, -0.005, 0.042);
      cam.add(barrel);
      const glassMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.014, 28), lens);
      glassMesh.rotation.x = Math.PI / 2;
      glassMesh.position.set(0.0, -0.005, 0.058);
      cam.add(glassMesh);
      const redDot = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.012, 16), red);
      redDot.rotation.x = Math.PI / 2;
      redDot.position.set(0.083, -0.05, 0.038);
      cam.add(redDot);
      cam.traverse((o) => {
        o.castShadow = true;
      });
      cam.rotation.x = -Math.PI / 2;
      cam.rotation.z = -0.08;
      cam.position.set(x, tokenY, z);
      group.add(cam);
    } else if (i === 3) {
      // smiley
      const smile = new THREE.Group();
      const face = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.112, 0.034, 40), smileYellow);
      face.rotation.x = Math.PI / 2;
      face.position.z = 0.017;
      smile.add(face);
      for (const ex of [-0.036, 0.036]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.013, 14, 10), dark);
        eye.scale.set(1, 1.35, 0.5);
        eye.position.set(ex, 0.026, 0.037);
        smile.add(eye);
      }
      const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.0095, 10, 24, Math.PI), dark);
      mouth.rotation.z = Math.PI;
      mouth.position.set(0, 0.005, 0.037);
      smile.add(mouth);
      for (const cx of [-0.064, 0.064]) {
        const cheek = new THREE.Mesh(new THREE.CircleGeometry(0.017, 16), new THREE.MeshStandardMaterial({ color: "#f08b70", roughness: 0.5 }));
        cheek.position.set(cx, -0.012, 0.0355);
        smile.add(cheek);
      }
      smile.traverse((o) => {
        o.castShadow = true;
      });
      smile.rotation.x = -Math.PI / 2;
      smile.position.set(x, tokenY, z);
      group.add(smile);
    } else if (i === 4) {
      // crown + jewels
      const crown = flat(crownShape(0.21), 0.036, 0.012, gold, x, tokenY, z, 0);
      group.add(crown);
      for (const [jx, jy, mat] of [
        [-0.105, 0.13, red],
        [0.0, 0.2, lens],
        [0.105, 0.13, red],
      ] as const) {
        const jewel = new THREE.Mesh(new THREE.SphereGeometry(0.019, 16, 12), mat);
        jewel.position.set(x + jx, tokenY + 0.02, z - jy);
        jewel.castShadow = true;
        group.add(jewel);
      }
    } else {
      // sparkle (4-point)
      group.add(flat(starShape(4, 0.12, 0.038), 0.034, 0.012, goldPale, x, tokenY, z, 0.3));
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.022, 16, 12), gold);
      dot.position.set(x, tokenY + 0.01, z);
      group.add(dot);
    }
    stickerAnchors[`sticker${i}`] = box(x - 0.14, x + 0.14, tokenY - 0.02, tokenY + 0.16, z - 0.14, z + 0.14);
  });

  /* ---- engraved brass tags on the tabletop --------------------------------------------------- */
  // Sit just in front of each tray and outside the action-bar lane so both stay readable: at every
  // aspect ratio the action bar is narrower than the gap between the two tags.
  const tag = (text: string, x: number, z: number, w = 0.72, h = 0.16) => {
    const tex = makeLabelTexture(
      w / h,
      [{ text, font: "Label", size: 0.062, y: 0.52, color: "#2c1f0c", tracking: 0.01, weight: 700 }],
      { w: 768, bg: "#c9a55a", border: "#7b5a22" },
    );
    const plane = labelPlane(w, h, tex);
    plane.rotation.x = -Math.PI / 2;
    plane.rotation.z = 0.0;
    // readable from the camera (bottom of the texture toward the viewer)
    plane.position.set(x, TABLE_Y + 0.012, z);
    group.add(plane);
  };
  tag("COLOR PALETTE", PAL_X - 0.08, 1.18);
  tag("STICKERS", TR_X + 0.12, 1.18);

  // subtle bounce light so the front of the table and apron read
  const frontFill = new THREE.PointLight("#ffe6c2", 3.4, 8, 2);
  frontFill.position.set(0.4, 2.6, 3.6);
  group.add(frontFill);

  /* ---- animation + camera -------------------------------------------------------------------- */
  let now = 0;

  // Frontal, slightly raised view: the strip faces the camera so its HTML paint surface aligns
  // with the 3D paper (no skewed/tilted trapezoid), while the tabletop still reads as a surface.
  const camera = (aspect: number): CameraSpec =>
    fitCamera(aspect, {
      width: 5.2,
      height: 4.72,
      center: [0, 2.43, 0.08],
      target: [0, 2.43, 0.04],
      direction: [0, 0.4, 1],
      fov: 32,
      pad: 0.03,
    });

  const update = (time: number, _dt: number) => {
    now = time;
    // the strip itself is unlit and colour-exact, so only the tabletop animation uses the clock
    void now;
  };

  return {
    group,
    anchors: {
      ...panAnchors,
      ...stickerAnchors,
      strip: box(
        STRIP_CX - STRIP_WORLD_W / 2,
        STRIP_CX + STRIP_WORLD_W / 2,
        STRIP_CY - STRIP_WORLD_H / 2,
        STRIP_CY + STRIP_WORLD_H / 2,
        STRIP_CZ - 0.02,
        STRIP_CZ + 0.04,
      ),
      mat: box(-0.53, 0.53, STRIP_CY - 1.3, STRIP_CY + 1.3, -1.08, -0.92),
      plaque: box(-1.53, 1.53, 3.49, 4.47, -1.14, -0.95),
      // wide enough that the HTML action buttons (centred inside it) never overflow their anchor
      actions: box(-1.62, 1.62, TABLE_Y, TABLE_Y + 0.04, 1.04, 1.48),
      palette: box(PAL_X - 0.5, PAL_X + 0.5, TABLE_Y, TABLE_Y + 0.16, PAL_Z - 0.65, PAL_Z + 0.65),
      stickers: box(TR_X - 0.54, TR_X + 0.54, TABLE_Y, TABLE_Y + 0.2, TR_Z - 0.7, TR_Z + 0.7),
    },
    camera,
    update,
    setStripTexture: (tex: THREE.Texture) => {
      stripMat.map = tex;
      stripMat.color.set("#ffffff");
      stripMat.needsUpdate = true;
    },
    setActiveTool: () => {
      // the HTML strip is the painting surface; there is no floating 3D brush to pose
    },
  };
}
