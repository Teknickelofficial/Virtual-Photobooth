// Temporary verification harness: Ready HTML strip overlay vs exported PNG (pixel comparison).
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const base = process.env.APP_URL || "http://127.0.0.1:5199/";
const outDir = "C:/Users/betha/AppData/Local/Temp/opencode/ready-compare";
fs.mkdirSync(outDir, { recursive: true });
const viewports = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
};
const want = (process.argv[2] || "desktop,phone,tablet").split(",");

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: [
    "--ignore-gpu-blocklist",
    "--enable-webgl",
    "--use-gl=angle",
    "--enable-unsafe-swiftshader",
    "--autoplay-policy=no-user-gesture-required",
  ],
});
let fails = 0;

for (const vpName of want) {
  const vp = viewports[vpName];
  const context = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await context.newPage();
  const logs = [];
  page.on("pageerror", (e) => logs.push("[pageerror] " + e.message.slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error") logs.push("[error] " + m.text().slice(0, 200)); });
  console.log(`=== ${vpName} ${vp.width}x${vp.height} ===`);
  let step = "init";
  try {
    step = "goto";
    await page.goto(base, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForSelector(".pb-kiosk-hit", { timeout: 60000 });
    await page.waitForTimeout(1500);
    await page.locator(".pb-kiosk-hit").click();
    await page.waitForSelector(".pb-enter-booth", { timeout: 20000 });
    await page.waitForTimeout(800);
    // pick a 3-photo template (Editorial) so the shoot is shorter, and turn the date stamp on
    step = "invite";
    await page.locator(".pb-style-btn").nth(2).click();
    await page.locator('.pb-seg[aria-label="Print the session date on the strip"] .pb-seg-btn').nth(0).click();
    await page.locator(".pb-enter-booth").first().click();
    await page.waitForSelector(".pb-redbutton-hit.ready, .pb-redbutton.ready", { timeout: 30000 });
    await page.waitForTimeout(600);
    step = "press GO";
    for (let attempt = 0; attempt < 4; attempt++) {
      await page.locator(".pb-redbutton-hit.ready, .pb-redbutton.ready").first().click({ timeout: 8000 }).catch(() => {});
      if (await page.waitForSelector(".pb-dispense", { timeout: 12000 }).catch(() => null)) break;
    }
    if (!(await page.locator(".pb-dispense").count())) throw new Error("dispense never appeared after pressing GO");
    step = "dispense";
    await page.waitForSelector(".pb-strip-hit.ready, .pb-fallback-strip.ready", { timeout: 30000 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(outDir, `dispense-${vpName}.png`) });
    await page.locator(".pb-strip-hit.ready, .pb-fallback-strip.ready").first().click();
    step = "customize";
    await page.waitForSelector(".pb-customize", { timeout: 20000 });
    await page.waitForSelector(".pb-strip-wrap", { timeout: 30000 });
    await page.waitForTimeout(1200);
    step = "done & share";
    await page.locator(".pb-customize .pb-btn-red").click();
    await page.waitForSelector(".pb-ready-wide, .pb-ready-compact, .pb-ready-fallback", { timeout: 20000 });
    step = "ready overlay";
    await page.waitForSelector(".pb-ready-strip-3d canvas", { timeout: 15000 });
    await page.waitForTimeout(1600);
    await page.screenshot({ path: path.join(outDir, `ready-${vpName}.png`) });

    const meta = await page.evaluate(() => {
      const el = document.querySelector(".pb-ready-strip-3d");
      const cv = el?.querySelector("canvas");
      const cs = el ? getComputedStyle(el) : null;
      const r = el?.getBoundingClientRect();
      return {
        layout: document.querySelector(".pb-ready")?.className,
        overlay: !!el,
        style: cs ? { filter: cs.filter, boxShadow: cs.boxShadow, background: cs.backgroundColor, border: cs.borderTopWidth, transform: cs.transform, zIndex: cs.zIndex } : null,
        rect: r ? { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), ratio: +(r.width / r.height).toFixed(3) } : null,
        canvas: cv ? { w: cv.width, h: cv.height } : null,
        dockStrip: !!document.querySelector(".pb-ready-dock-strip"),
        overlayPng: cv ? cv.toDataURL("image/png") : null,
        title: document.querySelector(".pb-ready-title")?.textContent,
      };
    });
    console.log("  overlay:", JSON.stringify({ layout: meta.layout, style: meta.style, rect: meta.rect, canvas: meta.canvas, dockStrip: meta.dockStrip }));
    let ok = true;
    if (!meta.overlay || !meta.canvas) { console.log("  FAIL no HTML strip overlay canvas"); ok = false; }
    if (meta.style && (meta.style.filter !== "none" || meta.style.boxShadow !== "none" || meta.style.border !== "0px")) {
      console.log("  FAIL overlay has filter/shadow/border haze"); ok = false;
    }
    if (meta.canvas && (meta.canvas.w !== 1200 || meta.canvas.h !== 3600)) { console.log("  FAIL overlay canvas size", meta.canvas); ok = false; }

    // download the exported PNG (same canvas the strip lives on)
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 15000 }),
      page.locator(".pb-ready .pb-btn-gold").first().click(),
    ]);
    const dlPath = path.join(outDir, `export-${vpName}.png`);
    await download.saveAs(dlPath);
    const dlB64 = fs.readFileSync(dlPath).toString("base64");
    const overlayB64 = meta.overlayPng ? meta.overlayPng.split(",")[1] : "";

    // screenshot of the on-screen HTML strip only
    const el = page.locator(".pb-ready-strip-3d").first();
    const onscreenPath = path.join(outDir, `onscreen-${vpName}.png`);
    const shot = await el.screenshot({ path: onscreenPath });
    const shotB64 = shot.toString("base64");

    // compare: overlay canvas vs exported PNG (pixel exact), and on-screen screenshot vs exported (resampled)
    const cmp = await page.evaluate(async ({ overlayB64, dlB64, shotB64 }) => {
      const load = async (b64) => {
        const img = new Image();
        img.src = "data:image/png;base64," + b64;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const x = c.getContext("2d", { willReadFrequently: true });
        x.drawImage(img, 0, 0);
        return c;
      };
      const a = await load(overlayB64);
      const b = await load(dlB64);
      let exact = a.width === b.width && a.height === b.height;
      let diffPx = 0, maxDiff = 0;
      if (exact) {
        const da = a.getContext("2d").getImageData(0, 0, a.width, a.height).data;
        const db = b.getContext("2d").getImageData(0, 0, b.width, b.height).data;
        for (let i = 0; i < da.length; i += 4) {
          const dd = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]), Math.abs(da[i + 3] - db[i + 3]));
          if (dd > 0) { diffPx++; if (dd > maxDiff) maxDiff = dd; }
        }
      }
      // resample exported to the on-screen strip's inner size and compare. Element screenshots of a
      // fractionally positioned box include ~1px of the surroundings on each side, so crop 1px.
      const s = await load(shotB64);
      const W = Math.max(4, s.width - 2), H = Math.max(4, s.height - 2);
      const sc = document.createElement("canvas");
      sc.width = W; sc.height = H;
      const sx = sc.getContext("2d", { willReadFrequently: true });
      sx.drawImage(s, 1, 1, W, H, 0, 0, W, H);
      const rc = document.createElement("canvas");
      rc.width = W; rc.height = H;
      const rx = rc.getContext("2d", { willReadFrequently: true });
      rx.imageSmoothingEnabled = true; rx.imageSmoothingQuality = "high";
      rx.drawImage(b, 0, 0, W, H);
      const ds = sx.getImageData(0, 0, W, H).data;
      const dr = rx.getImageData(0, 0, W, H).data;
      let n = 0, sumAbs = 0, sumS = 0, sumR = 0, brightS = 0, brightR = 0, brightN = 0, maxAbs = 0;
      for (let i = 0; i < ds.length; i += 4) {
        for (let k = 0; k < 3; k++) {
          const sv = ds[i + k], rv = dr[i + k];
          const ad = Math.abs(sv - rv);
          sumAbs += ad; sumS += sv; sumR += rv; n++;
          if (ad > maxAbs) maxAbs = ad;
        }
        if (ds[i] > 200 && ds[i + 1] > 200 && ds[i + 2] > 200) {
          brightS += (ds[i] + ds[i + 1] + ds[i + 2]) / 3;
          brightR += (dr[i] + dr[i + 1] + dr[i + 2]) / 3;
          brightN++;
        }
      }
      // flat paper patch (top-left of the strip, away from photos/text): must match the export
      // exactly up to rounding — the direct "no wash / no tint" check
      const paper = { s: [0, 0, 0], r: [0, 0, 0], n: 0 };
      {
        const x0 = Math.floor(W * 0.06), x1 = Math.max(x0 + 1, Math.floor(W * 0.18));
        const y0 = Math.floor(H * 0.005), y1 = Math.max(y0 + 1, Math.floor(H * 0.018));
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
          const i = (y * W + x) * 4;
          for (let c = 0; c < 3; c++) { paper.s[c] += ds[i + c]; paper.r[c] += dr[i + c]; }
          paper.n++;
        }
        paper.s = paper.s.map((v) => +(v / paper.n).toFixed(1));
        paper.r = paper.r.map((v) => +(v / paper.n).toFixed(1));
        paper.maxDelta = +Math.max(...paper.s.map((v, c) => Math.abs(v - paper.r[c]))).toFixed(2);
      }
      // band means (16 vertical bands, each channel): robust to downscale filter differences
      const bands = 16;
      let bandMaxDelta = 0;
      const bandRows = [];
      for (let k = 0; k < bands; k++) {
        const y0 = Math.floor((k * H) / bands);
        const y1 = Math.max(y0 + 1, Math.floor(((k + 1) * H) / bands));
        const accS = [0, 0, 0], accR = [0, 0, 0];
        let cnt = 0;
        for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          for (let c = 0; c < 3; c++) { accS[c] += ds[i + c]; accR[c] += dr[i + c]; }
          cnt++;
        }
        let bd = 0;
        for (let c = 0; c < 3; c++) bd = Math.max(bd, Math.abs(accS[c] - accR[c]) / cnt);
        if (bd > bandMaxDelta) bandMaxDelta = bd;
        if (k === 0 || k === 8 || k === 15) bandRows.push([+(accS[0] / cnt).toFixed(1), +(accS[1] / cnt).toFixed(1), +(accS[2] / cnt).toFixed(1), "vs", +(accR[0] / cnt).toFixed(1), +(accR[1] / cnt).toFixed(1), +(accR[2] / cnt).toFixed(1)]);
      }
      return {
        exported: [b.width, b.height],
        overlay: [a.width, a.height],
        exactSameSize: exact,
        overlayVsExportDiffPx: diffPx,
        overlayVsExportMaxDiff: maxDiff,
        onscreen: [s.width, s.height],
        onscreenVsExport: {
          mad: +(sumAbs / n).toFixed(2),
          maxAbs,
          meanRatio: +(sumS / sumR).toFixed(4),
          bandMaxDelta: +bandMaxDelta.toFixed(2),
          bandRows,
          paper,
          brightMeanScreen: brightN ? +(brightS / brightN).toFixed(1) : null,
          brightMeanExport: brightN ? +(brightR / brightN).toFixed(1) : null,
        },
      };
    }, { overlayB64, dlB64, shotB64 });
    console.log("  compare:", JSON.stringify(cmp));
    // save the exported resized alongside for visual check
    const passOverlay = cmp.exactSameSize && cmp.overlayVsExportDiffPx === 0;
    // The screenshot is the browser's own downscale of the canvas at 72–157 px wide (bilinear), while
    // the reference is a high-quality area resample, so per-pixel / thin-line values differ; flat
    // paper areas and the overall colour balance are the meaningful invariants.
    const p = cmp.onscreenVsExport.paper;
    const passScreen = Math.abs(cmp.onscreenVsExport.meanRatio - 1) <= 0.03 && p.maxDelta <= 4;
    const passBright = cmp.onscreenVsExport.brightMeanScreen === null || cmp.onscreenVsExport.brightMeanScreen / cmp.onscreenVsExport.brightMeanExport <= 1.02;
    console.log(`  ${passOverlay ? "PASS" : "FAIL"} HTML overlay canvas == exported PNG (pixel exact): diffPx=${cmp.overlayVsExportDiffPx} max=${cmp.overlayVsExportMaxDiff}`);
    console.log(`  ${passScreen ? "PASS" : "FAIL"} on-screen render matches exported strip: meanRatio=${cmp.onscreenVsExport.meanRatio} paper on-screen ${JSON.stringify(p.s)} vs export ${JSON.stringify(p.r)} (maxΔ=${p.maxDelta})`);
    console.log(`  ${passBright ? "PASS" : "FAIL"} on-screen whites not washed out: ${cmp.onscreenVsExport.brightMeanScreen} vs ${cmp.onscreenVsExport.brightMeanExport}`);
    if (!ok || !passOverlay || !passScreen || !passBright) fails++;
  } catch (e) {
    console.log(`  FAIL at step [${step}]:`, String(e.message || e).split("\n")[0]);
    await page.screenshot({ path: path.join(outDir, `FAIL-${vpName}.png`) }).catch(() => {});
    fails++;
  }
  if (logs.length) console.log("  logs:", [...new Set(logs)].slice(0, 5).join(" | "));
  await context.close();
}
await browser.close();
console.log(fails === 0 ? "ALL READY OVERLAY CHECKS PASSED" : `${fails} VIEWPORT(S) FAILED`);
process.exit(fails === 0 ? 0 : 1);
