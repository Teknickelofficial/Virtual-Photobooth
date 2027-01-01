// Temporary verification harness for strip edge masking + date ink (not part of the app).
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const base = process.env.APP_URL || "http://127.0.0.1:5199/";
const outDir = "C:/Users/betha/AppData/Local/Temp/opencode/strip-shots";
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--ignore-gpu-blocklist", "--enable-webgl", "--use-gl=angle", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
page.on("console", (m) => {
  if (m.type() === "error") console.log("[console.error]", m.text().slice(0, 300));
});
await page.goto(base, { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForSelector(".pb-kiosk-hit", { timeout: 60000 });

const result = await page.evaluate(async () => {
  const strip = await import("/src/photobooth/strip.ts");
  const sm = await import("/src/photobooth/styles.ts");
  await strip.preloadStyleAssets();
  const W = sm.STRIP_W;
  const H = sm.STRIP_H;
  const TW = sm.TEMPLATE_W;
  const TH = sm.TEMPLATE_H;
  const sx = W / TW;
  const sy = H / TH;
  const alphaMin = 16;
  const minArea = 5000;

  const makeCanvas = (w, h) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  };
  const flat = (w, h, style) => {
    const c = makeCanvas(w, h);
    const ctx = c.getContext("2d");
    ctx.fillStyle = style;
    ctx.fillRect(0, 0, w, h);
    return c;
  };
  // patterned "photo" with mid tones
  const patternPhoto = (seed = 0) => {
    const c = makeCanvas(600, 600);
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 600, 600);
    g.addColorStop(0, ["#6a8fb0", "#b08a6a", "#7fa07a", "#9a7fb0"][seed % 4]);
    g.addColorStop(1, ["#22303c", "#3c2a22", "#26382a", "#2c2238"][seed % 4]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 600, 600);
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.beginPath();
    ctx.arc(180 + seed * 30, 210, 90, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fillRect(0, 420, 600, 180);
    return c;
  };

  function windowMask(img) {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const c = makeCanvas(w, h);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    const n = w * h;
    const trans = new Uint8Array(n);
    for (let i = 0; i < n; i++) trans[i] = d[i * 4 + 3] < alphaMin ? 1 : 0;
    const label = new Int32Array(n).fill(-1);
    const comps = [];
    const stack = new Int32Array(n);
    for (let s = 0; s < n; s++) {
      if (!trans[s] || label[s] !== -1) continue;
      let top = 0;
      stack[top++] = s;
      label[s] = comps.length;
      let area = 0;
      while (top > 0) {
        const p = stack[--top];
        area++;
        const x = p % w;
        const y = (p - x) / w;
        if (x > 0 && trans[p - 1] && label[p - 1] === -1) { label[p - 1] = comps.length; stack[top++] = p - 1; }
        if (x < w - 1 && trans[p + 1] && label[p + 1] === -1) { label[p + 1] = comps.length; stack[top++] = p + 1; }
        if (y > 0 && trans[p - w] && label[p - w] === -1) { label[p - w] = comps.length; stack[top++] = p - w; }
        if (y < h - 1 && trans[p + w] && label[p + w] === -1) { label[p + w] = comps.length; stack[top++] = p + w; }
      }
      comps.push({ label: comps.length, area, y0: 0 });
    }
    // keep only big comps as windows
    const big = [];
    for (const c0 of comps) if (c0.area >= minArea) big.push(c0.label);
    return { w, h, trans, label, comps, big };
  }

  /* ---------------- A. runtime slots == derived windows ---------------- */
  const slotChecks = [];
  for (const style of sm.STYLES) {
    if (style.classic) continue;
    const a = sm.deriveTemplateWindows(sm.loadedImage(style.datedForeground));
    const b = sm.deriveTemplateWindows(sm.loadedImage(style.undatedForeground));
    const merged = [];
    for (let i = 0; i < Math.min(style.photoCount, a.length, b.length); i++) {
      const x0 = Math.min(a[i].x, b[i].x);
      const y0 = Math.min(a[i].y, b[i].y);
      const x1 = Math.max(a[i].x + a[i].w, b[i].x + b[i].w);
      const y1 = Math.max(a[i].y + a[i].h, b[i].y + b[i].h);
      merged.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, r: 0 });
    }
    const ok =
      merged.length === style.photoCount &&
      style.slots.every((s, i) => s.x === merged[i].x && s.y === merged[i].y && s.w === merged[i].w && s.h === merged[i].h && s.r === 0);
    slotChecks.push({ id: style.id, ok, dated: a.length, undated: b.length, slots: style.slots.map((s) => [s.x, s.y, s.w, s.h, s.r]) });
  }

  /* ---------------- B. magenta edge test ---------------- */
  const magenta = flat(800, 800, "#ff00ff");
  const edge = [];
  const previews = {};
  for (const style of sm.STYLES) {
    if (style.classic) continue;
    for (const dateStamp of [false, true]) {
      const fgUrl = dateStamp ? style.datedForeground : style.undatedForeground;
      const fg = sm.loadedImage(fgUrl);
      const mask = windowMask(fg);
      const photos = Array.from({ length: style.photoCount }, () => magenta);
      const out = strip.renderBaseStrip(photos, { styleId: style.id, dateStamp, date: new Date(2026, 11, 24) });
      const octx = out.getContext("2d", { willReadFrequently: true });
      const o = octx.getImageData(0, 0, W, H).data;
      let expected = 0;
      let okCount = 0;
      let badPlate = 0;
      const badSamples = [];
      // test every pixel of every big transparent window (eroded by 1 template px) at 5 output points
      const { w, h, trans, label, big } = mask;
      for (let ty = 1; ty < h - 1; ty++) {
        for (let tx = 1; tx < w - 1; tx++) {
          const p = ty * w + tx;
          if (!trans[p]) continue;
          const lbl = label[p];
          if (!big.includes(lbl)) continue;
          // the printed date may sit on top of a photo window (drive-in): that is ink, not plate
          if (dateStamp && style.date) {
            const d = style.date;
            if (tx >= d.x - 8 && tx <= d.x + d.w + 8 && ty >= d.y - 8 && ty <= d.y + d.h + 8) continue;
          }
          // erode: all 8 neighbours transparent & in the same component
          let interior = true;
          for (let dy = -1; dy <= 1 && interior; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const q = (ty + dy) * w + (tx + dx);
              if (!trans[q] || label[q] !== lbl) { interior = false; break; }
            }
          if (!interior) continue;
          // centre of the fg region drawn by the fg component inside its big window
          for (const [fx, fy] of [
            [0.5, 0.5],
            [0.25, 0.25],
            [0.75, 0.25],
            [0.25, 0.75],
            [0.75, 0.75],
          ]) {
            const ox = Math.min(W - 1, Math.floor((tx + fx) * sx));
            const oy = Math.min(H - 1, Math.floor((ty + fy) * sy));
            const i = (oy * W + ox) * 4;
            expected++;
            const r = o[i], g = o[i + 1], b = o[i + 2];
            if (r > 246 && g < 10 && b > 246) okCount++;
            else {
              badPlate++;
              if (badSamples.length < 6) badSamples.push({ tx, ty, ox, oy, rgb: [r, g, b] });
            }
          }
        }
      }
      edge.push({ id: style.id, dateStamp, windows: mask.big.length, expected, okCount, badPlate, badSamples, slots: style.slots.length });
      if (dateStamp) {
        const small = makeCanvas(300, 900);
        const sctx = small.getContext("2d");
        sctx.imageSmoothingQuality = "high";
        sctx.drawImage(out, 0, 0, 300, 900);
        previews[style.id] = small.toDataURL("image/png");
      }
    }
  }
  // classic edge sanity: magenta must fill every cell of classic too (no plate leak)
  {
    const out = strip.renderBaseStrip([magenta, magenta, magenta, magenta], { styleId: "classic", dateStamp: true, date: new Date(2026, 11, 24) });
    const o = out.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    let expected = 0, ok = 0;
    for (let i = 0; i < 4; i++) {
      const r = sm.classicCellRect(i);
      for (let yy = Math.floor(r.y) + 10; yy < r.y + r.h - 10; yy += 17)
        for (let xx = Math.floor(r.x) + 10; xx < r.x + r.w - 10; xx += 17) {
          const k = (yy * W + xx) * 4;
          expected++;
          if (o[k] > 246 && o[k + 1] < 10 && o[k + 2] > 246) ok++;
        }
    }
    edge.push({ id: "classic", dateStamp: true, windows: 4, expected, okCount: ok, badPlate: expected - ok, badSamples: [] });
  }

  /* ---------------- C. date ink ---------------- */
  const srgbToLin = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lumOf = (r, g, b) => 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const hexRgb = (hex) => {
    const v = parseInt(hex.slice(1), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  };
  const unit = [];
  const bd = (luminance, spread) => ({ luminance, spread });
  const cases = [
    ["designed dark on light", bd(0.8, 0.02), "#141210", "#141210", false],
    ["designed light on dark", bd(0.03, 0.02), "#fbf4e6", "#fbf4e6", false],
    ["designed dark on dark -> light", bd(0.03, 0.02), "#111008", "#fffaf0", false],
    ["designed light on light -> dark", bd(0.85, 0.02), "#fff7ea", "#14110d", false],
    ["designed brown mid -> dark", bd(0.25, 0.03), "#7a3b25", "#14110d", false],
    ["busy dark -> light + outline", bd(0.05, 0.25), "#111008", "#fffaf0", true],
    ["busy light -> dark + outline", bd(0.8, 0.25), "#fff7ea", "#14110d", true],
    ["null backdrop keeps designed", null, "#7a3b25", "#7a3b25", false],
  ];
  for (const [name, backdrop, designed, expectFill, expectOutline] of cases) {
    const ink = strip.chooseDateInk(backdrop, designed);
    const pass = ink.fill === expectFill && (!!ink.outline === expectOutline);
    unit.push({ name, pass, fill: ink.fill, outline: ink.outline });
  }

  const dateChecks = [];
  for (const style of sm.STYLES) {
    if (style.classic) continue;
    const photos = Array.from({ length: style.photoCount }, (_, i) => patternPhoto(i));
    const after = strip.renderBaseStrip(photos, { styleId: style.id, dateStamp: true, date: new Date(2026, 11, 24) });
    const b = after.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    let before;
    if (style.datedPlate === style.undatedPlate) {
      before = strip.renderBaseStrip(photos, { styleId: style.id, dateStamp: false });
    } else {
      // distinct dated plate (cinema, holiday): the date box sits on the artwork, so rebuild the
      // dated plate + foreground without the stamp to see exactly what the stamp samples
      before = makeCanvas(W, H);
      const bc = before.getContext("2d", { willReadFrequently: true });
      bc.drawImage(sm.loadedImage(style.datedPlate), 0, 0, W, H);
      bc.drawImage(sm.loadedImage(style.datedForeground), 0, 0, W, H);
    }
    const a = before.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const d = style.date;
    const x0 = Math.max(0, Math.floor(d.x * sx));
    const y0 = Math.max(0, Math.floor(d.y * sy));
    const x1 = Math.min(W, Math.ceil((d.x + d.w) * sx));
    const y1 = Math.min(H, Math.ceil((d.y + d.h) * sy));
    // backdrop stats over the date design box on the undated render (what the stamp sees)
    let linSum = 0, lSum = 0, lSq = 0, count = 0;
    const diffs = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 4;
        const l = (0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]) / 255;
        linSum += lumOf(a[i], a[i + 1], a[i + 2]);
        lSum += l;
        lSq += l * l;
        count++;
        const dd = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
        if (dd > 150) diffs.push([b[i], b[i + 1], b[i + 2], dd]);
      }
    }
    const mean = lSum / count;
    const spread = Math.sqrt(Math.max(0, lSq / count - mean * mean));
    const luminance = linSum / count;
    const expected = strip.chooseDateInk({ luminance, spread }, d.color);
    const expRgb = hexRgb(expected.fill);
    const desRgb = hexRgb(d.color);
    // median rgb of the strong text pixels
    const med = (arr) => {
      const s = [...arr].sort((p, q) => p - q);
      return s[Math.floor(s.length / 2)];
    };
    const mr = med(diffs.map((v) => v[0]));
    const mg = med(diffs.map((v) => v[1]));
    const mb = med(diffs.map((v) => v[2]));
    const dist = (r1, g1, b1, r2, g2, b2) => Math.hypot(r1 - r2, g1 - g2, b1 - b2);
    const dExp = dist(mr, mg, mb, expRgb[0], expRgb[1], expRgb[2]);
    const dDes = dist(mr, mg, mb, desRgb[0], desRgb[1], desRgb[2]);
    const textContrast = contrast(lumOf(mr, mg, mb), luminance);
    const switched = expected.fill !== d.color;
    dateChecks.push({
      id: style.id,
      designed: d.color,
      backdropLum: +luminance.toFixed(4),
      spread: +spread.toFixed(4),
      expectedFill: expected.fill,
      outline: expected.outline,
      switched,
      textPixels: diffs.length,
      medianRgb: [mr, mg, mb],
      dExp: +dExp.toFixed(1),
      dDes: +dDes.toFixed(1),
      textContrast: +textContrast.toFixed(2),
      pass: diffs.length > 200 && dExp < 45 && (switched ? dExp < dDes : true) && textContrast >= 2.9,
    });
  }
  // classic dated footer
  const clsPhotos = Array.from({ length: 4 }, (_, i) => patternPhoto(i));
  const c0 = strip.renderBaseStrip(clsPhotos, { styleId: "classic", dateStamp: false });
  const c1 = strip.renderBaseStrip(clsPhotos, { styleId: "classic", dateStamp: true, date: new Date(2026, 11, 24) });
  const p0 = c0.getContext("2d").getImageData(0, 0, W, H).data;
  const p1 = c1.getContext("2d").getImageData(0, 0, W, H).data;
  let classicDiff = 0;
  for (let i = 0; i < p0.length; i += 4) {
    if (Math.abs(p0[i] - p1[i]) + Math.abs(p0[i + 1] - p1[i + 1]) + Math.abs(p0[i + 2] - p1[i + 2]) > 30) classicDiff++;
  }
  // format string check
  const dateText = strip.formatSessionDate(new Date(2026, 11, 24));

  return { slotChecks, edge, unit, dateChecks, classicDiff, dateText, previews };
});

let fails = 0;
console.log("== A. runtime slots derived from fg alpha ==");
for (const s of result.slotChecks) {
  console.log(`  ${s.ok ? "PASS" : "FAIL"} ${s.id} dated=${s.dated} undated=${s.undated} slots=${JSON.stringify(s.slots)}`);
  if (!s.ok) fails++;
}
console.log("== B. magenta edge test (zero plate pixels inside every opening) ==");
for (const e of result.edge) {
  const pass = e.badPlate === 0 && e.expected > 0;
  console.log(
    `  ${pass ? "PASS" : "FAIL"} ${e.id}${e.dateStamp ? " dated" : " undated"} windows=${e.windows} samples=${e.expected} magenta=${e.okCount} bad=${e.badPlate}` +
      (pass ? "" : ` ${JSON.stringify(e.badSamples)}`),
  );
  if (!pass) fails++;
}
console.log("== C1. chooseDateInk unit cases ==");
for (const u of result.unit) {
  console.log(`  ${u.pass ? "PASS" : "FAIL"} ${u.name} -> fill=${u.fill} outline=${u.outline ?? "none"}`);
  if (!u.pass) fails++;
}
console.log("== C2. date ink on rendered strips (after photos + fg) ==");
console.log(`  date text: "${result.dateText}"  classic dated/undated diff px: ${result.classicDiff}`);
for (const d of result.dateChecks) {
  console.log(
    `  ${d.pass ? "PASS" : "FAIL"} ${d.id} designed=${d.designed} backdropLum=${d.backdropLum} spread=${d.spread} -> fill=${d.expectedFill}${d.outline ? " +outline" : ""} ` +
      `median=${JSON.stringify(d.medianRgb)} dExp=${d.dExp} dDes=${d.dDes} contrast=${d.textContrast} px=${d.textPixels}`,
  );
  if (!d.pass) fails++;
}
if (result.classicDiff < 100) {
  console.log("  FAIL classic dated footer missing");
  fails++;
}
for (const [id, url] of Object.entries(result.previews)) {
  fs.writeFileSync(path.join(outDir, `${id}.png`), Buffer.from(url.split(",")[1], "base64"));
}
console.log(fails === 0 ? "ALL STRIP CHECKS PASSED" : `${fails} CHECK(S) FAILED`);
await browser.close();
process.exit(fails === 0 ? 0 : 1);
