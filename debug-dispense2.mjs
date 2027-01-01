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
const mode = process.argv[2] || "main";
await page.evaluate((mode) => {
  const c = document.createElement("canvas");
  c.width = 1200; c.height = 3600;
  const x = c.getContext("2d");
  x.fillStyle = "#e03030"; x.fillRect(0, 0, 600, 3600);
  x.fillStyle = "#f0f0f0"; x.fillRect(600, 0, 600, 3600);
  const e = window.__stage.engine;
  e.setStripCanvas(c);
  e.setPrintProgress(1);
  if (mode === "main") {
    // put clean objects back on layer 0 and disable the clean pass -> regular depth-tested main pass
    e.scene.traverse((o) => { if (o.isMesh && o.layers.mask === 2) o.layers.set(0); });
    e.renderCleanPass = () => {};
  }
  if (mode === "prepass-no-depthwrite") {
    // does the prepass make a difference at all? log masked count
    window.__masked = 0;
  }
  const orig = e.renderer.render.bind(e.renderer);
  window.__calls = [];
  e.renderer.render = function (scene, camera) {
    const gl = this.getContext();
    window.__calls.push({ mask: camera.layers.mask, rt: !!this.getRenderTarget(), ac: this.autoClear, ov: !!scene.overrideMaterial, g: gl.getParameter(gl.DEPTH_FUNC), dw: gl.getParameter(gl.DEPTH_WRITEMASK) });
    return orig(scene, camera);
  };
}, mode);
await page.waitForTimeout(900);
const clip = await page.evaluate(() => {
  const a = window.__stage.anchors.stripHit;
  const calls = window.__calls;
  const summary = {
    n: calls.length,
    masks: calls.reduce((m, c) => ((m[c.mask] = (m[c.mask] || 0) + 1), m), {}),
    rtFalse: calls.filter((c) => !c.rt).length,
    lastT: calls[calls.length - 1].t,
    firstT: calls[0].t,
  };
  const tail = calls.slice(-40).map((c) => `${Math.round(c.t)}:m${c.mask}:${c.rt ? "rt" : "FB"}:${c.ac ? "ac" : "--"}`);
  const fn = window.__stage.engine.renderCleanPass.toString().slice(0, 500);
  return { x: Math.round(a.x), y: Math.round(a.y), width: Math.round(a.w), height: Math.round(a.h), summary, tail: tail.slice(-6), fn };
});
console.log(clip);
await page.screenshot({ path: `C:/Users/betha/AppData/Local/Temp/opencode/clean-shots/debug-dispense-${mode}.png`, clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height } });
await browser.close();
