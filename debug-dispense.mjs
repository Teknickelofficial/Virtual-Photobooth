import { chromium } from "playwright-core";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--ignore-gpu-blocklist", "--enable-webgl", "--use-gl=angle", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (m) => console.log("[c]", m.text().slice(0, 300)));
await page.goto("http://127.0.0.1:5199/dev-stage.html?scene=dispense&mode=invite", { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__stage?.engine && Object.keys(window.__stage.anchors || {}).length > 0, null, { timeout: 90000 });
await page.waitForTimeout(1500);
await page.evaluate(() => {
  const c = document.createElement("canvas");
  c.width = 1200; c.height = 3600;
  const x = c.getContext("2d");
  x.fillStyle = "#e03030"; x.fillRect(0, 0, 1200, 3600);
  window.__stage.engine.setStripCanvas(c);
  window.__stage.engine.setPrintProgress(1);
});
await page.waitForTimeout(1000);
const info = await page.evaluate(() => {
  const e = window.__stage.engine;
  const g = e.sets.dispense.group;
  const out = [];
  g.traverse((o) => {
    if (!o.isMesh) return;
    const mat = o.material;
    const geo = o.geometry;
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const V = o.position.constructor;
    let minZ = 1e9, maxZ = -1e9, minY = 1e9, maxY = -1e9;
    const corners = [
      [bb.min.x, bb.min.y, bb.min.z], [bb.max.x, bb.min.y, bb.min.z], [bb.min.x, bb.max.y, bb.min.z], [bb.max.x, bb.max.y, bb.min.z],
      [bb.min.x, bb.min.y, bb.max.z], [bb.max.x, bb.min.y, bb.max.z], [bb.min.x, bb.max.y, bb.max.z], [bb.max.x, bb.max.y, bb.max.z],
    ];
    for (const c of corners) {
      const v = new V(c[0], c[1], c[2]).applyMatrix4(o.matrixWorld);
      minZ = Math.min(minZ, v.z); maxZ = Math.max(maxZ, v.z);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    const clean = o.layers.mask === 2;
    if (clean || (maxY > -0.7 && minY < 0.6 && maxZ > -0.3)) {
      out.push({ clean, mat: mat.type, layer: o.layers.mask, y: [+minY.toFixed(2), +maxY.toFixed(2)], z: [+minZ.toFixed(2), +maxZ.toFixed(2)] });
    }
  });
  // strip vertices around y=-0.45
  let stripZ = [];
  g.traverse((o) => {
    if (o.isMesh && o.layers.mask === 2) {
      const p = o.geometry.attributes.position;
      const V = o.position.constructor;
      for (let i = 0; i < p.count; i++) {
        const v = new V(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(o.matrixWorld);
        if (v.y < -0.47 && v.y > -0.43) stripZ.push(+v.z.toFixed(3));
      }
    }
  });
  return { meshes: out, stripZ: [...new Set(stripZ)].slice(0, 20), stripPow: typeof e.renderCleanPass, stripLayer: e.sets.dispense.group.children.filter((c) => c.layers.mask === 2).length };
});
console.log(JSON.stringify(info, null, 1));
await browser.close();
