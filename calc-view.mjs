import * as THREE from "three";

function fitCamera(aspect, o) {
  const fov = o.fov ?? 34;
  const t = Math.tan((fov * Math.PI) / 360);
  const fill = 1 - (o.pad ?? 0.12);
  const distH = o.height / 2 / t / fill;
  const distW = o.width / 2 / (t * aspect) / fill;
  const dist = Math.max(distH, distW) + (o.extra ?? 0);
  const target = o.target ?? o.center;
  const dir = o.direction ?? [0, 0, 1];
  const len = Math.hypot(...dir) || 1;
  return { fov, target, position: [target[0] + dir[0] / len * dist, target[1] + dir[1] / len * dist, target[2] + dir[2] / len * dist] };
}
function fitPointsCamera(aspect, points, o = {}) {
  const fov = o.fov ?? 34, pad = o.pad ?? 0.06;
  const dir = new THREE.Vector3(...(o.direction ?? [0, 0, 1])).normalize();
  let target = o.target;
  if (!target) { const b = new THREE.Box3(); for (const p of points) b.expandByPoint(new THREE.Vector3(...p)); target = b.getCenter(new THREE.Vector3()).toArray(); }
  const tmp = new THREE.PerspectiveCamera(fov, aspect, 0.1, 120);
  const tgt = new THREE.Vector3(...target);
  const limit = 1 - pad;
  const extent = (d) => { tmp.position.copy(tgt).addScaledVector(dir, d); tmp.lookAt(tgt); tmp.updateMatrixWorld(); tmp.updateProjectionMatrix(); let m = 0; for (const p of points) { const v = new THREE.Vector3(...p).project(tmp); m = Math.max(m, Math.abs(v.x), Math.abs(v.y)); } return m; };
  let lo = 0.4, hi = 80;
  for (let i = 0; i < 36; i++) { const mid = (lo + hi) / 2; if (extent(mid) > limit) lo = mid; else hi = mid; }
  return { fov, target, position: [target[0] + dir.x * hi, target[1] + dir.y * hi, target[2] + dir.z * hi] };
}

const sets = {
  boothInvite: (a) => fitCamera(a, { width: 4.72, height: 3.12, center: [0, 0.01, 0.05], target: [0, 0.01, 0.1], fov: 32, pad: 0.035 }),
  boothInterior: (a) => fitCamera(a, { width: 6.05, height: 4.45, center: [0, 2.18, -1.45], target: [0, 2.16, -2.0], fov: 34, pad: 0.055 }),
  dispense: (a) => fitCamera(a, { width: 2.95, height: 2.42, center: [0, -0.12, 0.2], target: [0, -0.13, 0.2], fov: 32, pad: 0.035 }),
  customize: (a) => fitPointsCamera(a, [[-1.5, 3.05, -1.26], [1.5, 3.05, -1.26], [-2.5, 1, 1.56], [2.5, 1, 1.56]], { fov: 34, pad: 0.035, direction: [0, 0.72, 1], target: [0, 1.35, 0.1] }),
  ready: (a) => fitCamera(a, { width: 4.62, height: 3.72, center: [0, 0.02, 0.1], target: [0, 0.02, 0.1], fov: 32, pad: 0.035 }),
};
const walls = { boothInvite: -0.2, boothInterior: -2.67, dispense: -0.16, customize: -1.55, ready: -0.34 };

for (const aspect of [390 / 844, 320 / 568, 768 / 1024, 1.6]) {
  console.log(`\n=== aspect ${aspect.toFixed(3)} (${Math.round(aspect * 1000) / 10}) ===`);
  for (const [name, fn] of Object.entries(sets)) {
    const cam = fn(aspect);
    const c = new THREE.PerspectiveCamera(cam.fov, aspect, 0.05, 200);
    c.position.set(...cam.position); c.lookAt(new THREE.Vector3(...cam.target)); c.updateMatrixWorld(); c.updateProjectionMatrix();
    const ray = (nx, ny) => new THREE.Raycaster(c.position.clone(), new THREE.Vector3(nx, ny, 0.5).unproject(c).sub(c.position).normalize()).ray;
    const wz = walls[name];
    const top = ray(0, 1); const bot = ray(0, -1);
    const yAt = (r, z) => r.origin.y + r.direction.y * ((z - r.origin.z) / r.direction.z);
    const xAt = (x, r, z) => r.origin.x + r.direction.x * ((z - r.origin.z) / r.direction.z);
    const rTop = top, rBot = bot;
    const yTopWall = yAt(rTop, wz), yBotWall = yAt(rBot, wz);
    const floorY = name === "customize" ? 0 : 0.06;
    const zFloor = rBot.origin.z + rBot.direction.z * ((floorY - rBot.origin.y) / rBot.direction.y);
    const rTopL = ray(-1, 1), rTopR = ray(1, 1);
    console.log(`${name}: camPos=(${cam.position.map((v) => v.toFixed(2))})  wall z=${wz}: y=[${yBotWall.toFixed(2)}, ${yTopWall.toFixed(2)}]  need wall centerY=${((yTopWall + yBotWall) / 2).toFixed(2)} height=${(yTopWall - yBotWall).toFixed(2)}  floor hit z=${zFloor.toFixed(2)}  topWall x=[${xAt(0, rTopL, wz).toFixed(2)}, ${xAt(0, rTopR, wz).toFixed(2)}]`);
    const rT = ray(1, 1), rB = ray(1, -1);
    const zc = (cam.position[2] + wz) / 2;
    console.log(`    mid z=${zc.toFixed(2)}: x=[${xAt(0, ray(-1, 0), wz).toFixed(2)}, ${xAt(0, ray(1, 0), wz).toFixed(2)}] y=[${yAt(ray(0, -1), wz).toFixed(2)}, ${yAt(ray(0, 1), wz).toFixed(2)}]`);
  }
}
