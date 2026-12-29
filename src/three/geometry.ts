/**
 * Reusable high-detail geometry helpers: bevelled frames, pleated cloth, lathe-turned trim
 * and screws. Everything here is real geometry (no billboard sprites) so it catches highlights,
 * casts shadows and shows up in planar reflections.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";

export type Vec3 = [number, number, number];

export function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  const rr = Math.min(r, w / 2, h / 2);
  shape.moveTo(x + rr, y);
  shape.lineTo(x + w - rr, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + rr);
  shape.lineTo(x + w, y + h - rr);
  shape.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  shape.lineTo(x + rr, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - rr);
  shape.lineTo(x, y + rr);
  shape.quadraticCurveTo(x, y, x + rr, y);
  shape.closePath();
  return shape;
}

export function roundedRectHole(w: number, h: number, r: number): THREE.Path {
  const shape = roundedRectShape(w, h, r);
  const path = new THREE.Path(shape.getPoints(16));
  return path;
}

/** A bevelled rectangular frame centred on the origin, extruded along Z. */
export function frameGeometry(
  w: number,
  h: number,
  border: number,
  radius: number,
  depth: number,
  bevel = 0.03,
): THREE.ExtrudeGeometry {
  const shape = roundedRectShape(w, h, radius);
  shape.holes.push(roundedRectHole(w - border * 2, h - border * 2, Math.max(0.015, radius - border)));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 18,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

/** A solid bevelled plate with rounded corners, centred on the origin. */
export function plateGeometry(
  w: number,
  h: number,
  radius: number,
  depth: number,
  bevel = 0.02,
): THREE.ExtrudeGeometry {
  const shape = roundedRectShape(w, h, radius);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 18,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Rounded box with real fillets (multi-segment bevel). */
export function roundedBox(w: number, h: number, d: number, radius = 0.04, segments = 4) {
  return new RoundedBoxGeometry(w, h, d, segments, Math.min(radius, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
}

/** Add a little turned brass screw with a dark slot. */
export function addScrew(parent: THREE.Object3D, x: number, y: number, z: number, radius: number, mat: THREE.Material) {
  const cap = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    mat,
  );
  cap.rotation.x = Math.PI / 2;
  cap.scale.z = 0.55;
  cap.position.set(x, y, z);
  cap.castShadow = true;
  parent.add(cap);
  const slot = new THREE.Mesh(
    new THREE.BoxGeometry(radius * 1.15, radius * 0.18, radius * 0.18),
    new THREE.MeshStandardMaterial({ color: "#2c2112", roughness: 0.7 }),
  );
  slot.position.set(x, y, z + radius * 0.5);
  slot.rotation.z = 0.55;
  parent.add(slot);
}

/** Pleated curtain plane: dense high-poly grid displaced into sinusoidal folds. */
export function curtainGeometry(
  width: number,
  height: number,
  pleats: number,
  amp: number,
  seed = 0,
  opts: { segX?: number; segY?: number; gather?: number } = {},
) {
  const segX = opts.segX ?? 110;
  const segY = opts.segY ?? 18;
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position;
  const gather = opts.gather ?? 0.12;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const u = x / width + 0.5;
    const v = y / height + 0.5;
    const taper = 1 - gather * 0.35 * (1 - v);
    const wave =
      Math.sin(u * Math.PI * 2 * pleats + seed) * amp +
      Math.sin(u * Math.PI * 4.07 * pleats + 1.7 + seed) * amp * 0.3 +
      Math.sin(u * Math.PI * 2.3 * pleats + y * 0.7 + seed * 0.4) * amp * 0.16;
    // folds deepen toward the hem
    pos.setZ(i, wave * (0.55 + 0.45 * (1 - v)) * taper);
    // edges curl back a little so the cloth wraps around its rail
    const edge = Math.abs(u - 0.5) * 2;
    pos.setX(i, x * (1 - 0.015 * edge));
  }
  geo.computeVertexNormals();
  return geo;
}

export function rod(parent: THREE.Object3D, length: number, radius: number, mat: THREE.Material, x: number, y: number, z: number) {
  const g = new THREE.CylinderGeometry(radius, radius, length, 24, 1);
  g.rotateZ(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  const finial = new THREE.SphereGeometry(radius * 2.5, 20, 14);
  for (const side of [-1, 1]) {
    const f = new THREE.Mesh(finial, mat);
    f.position.set(x + side * (length / 2 + radius * 1.2), y, z);
    f.castShadow = true;
    parent.add(f);
  }
  return m;
}

export function latheProfile(points: [number, number][], segments = 40) {
  return new THREE.LatheGeometry(
    points.map(([x, y]) => new THREE.Vector2(x, y)),
    segments,
  );
}

/**
 * A real planar reflector (mirror camera render target) underneath a translucent physical surface.
 * `resolution` lets the quality tiers trade reflection sharpness for speed.
 */
export function mirrorPlane(
  w: number,
  d: number,
  y: number,
  z: number,
  color: THREE.ColorRepresentation,
  resolution: number,
): Reflector {
  const mirror = new Reflector(new THREE.PlaneGeometry(w, d), {
    clipBias: 0.003,
    textureWidth: resolution,
    textureHeight: resolution,
    color,
  });
  mirror.rotation.x = -Math.PI / 2;
  mirror.position.set(0, y, z);
  mirror.name = "planar-reflection";
  return mirror;
}

/** Rotate a local vector around a pivot by an eased amount. */
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Build a star / heart / sparkle silhouette from points for extruded tokens. */
export function starShape(points: number, outer: number, inner: number): THREE.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = Math.PI / 2 + (i * Math.PI) / points;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  return s;
}

export function heartShape(size: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0, -size * 0.48);
  s.bezierCurveTo(-size * 0.65, -size * 0.04, -size * 0.52, size * 0.5, -size * 0.18, size * 0.38);
  s.bezierCurveTo(-size * 0.07, size * 0.34, 0, size * 0.26, 0, size * 0.18);
  s.bezierCurveTo(0, size * 0.26, size * 0.07, size * 0.34, size * 0.18, size * 0.38);
  s.bezierCurveTo(size * 0.52, size * 0.5, size * 0.65, -size * 0.04, 0, -size * 0.48);
  s.closePath();
  return s;
}

export function crownShape(size: number): THREE.Shape {
  const p = (x: number, y: number) => new THREE.Vector2(x * size, y * size);
  return new THREE.Shape([
    p(-0.5, 0.28),
    p(-0.56, -0.32),
    p(-0.27, -0.08),
    p(0, -0.48),
    p(0.27, -0.08),
    p(0.56, -0.32),
    p(0.5, 0.28),
  ]);
}

export function extrude(shape: THREE.Shape, depth: number, bevel = 0.03) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 12,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

export function disposeObject(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      // shared library materials are disposed separately; per-object maps/textures are collected here
      m.dispose();
    }
    (obj as THREE.Mesh).material = undefined as unknown as THREE.Material;
  });
}
