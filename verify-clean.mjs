// Temporary verification harness for the clean pass / haze removal (dev stage: engine internals).
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const base = process.env.STAGE_URL || "http://127.0.0.1:5199/dev-stage.html";
const outDir = "C:/Users/betha/AppData/Local/Temp/opencode/clean-shots";
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--ignore-gpu-blocklist", "--enable-webgl", "--use-gl=angle", "--enable-unsafe-swiftshader"],
});
const VW = Number(process.env.VW) || 1440;
const VH = Number(process.env.VH) || 900;
console.log(`### viewport ${VW}x${VH}`);
const context = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 1 });

const FEED = [0, 160, 255]; // #00a0ff
const BANDS = [
  [224, 48, 48], // #e03030
  [240, 240, 240], // #f0f0f0
  [32, 64, 192], // #2040c0
];

async function analyzePng(page, png, spec) {
  const dataUrl = "data:image/png;base64," + png.toString("base64");
  return await page.evaluate(
    async ({ dataUrl, spec }) => {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const W = c.width;
      const H = c.height;
      const px = (x, y) => {
        const i = (Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4;
        return [d[i], d[i + 1], d[i + 2]];
      };
      const out = { size: [W, H] };
      if (spec.kind === "feed") {
        // centre 50% of the screen anchor: must be the exact feed colour (no glass, no bloom, no ACES)
        const x0 = Math.floor(W * 0.25), x1 = Math.ceil(W * 0.75);
        const y0 = Math.floor(H * 0.25), y1 = Math.ceil(H * 0.75);
        let n = 0, sr = 0, sg = 0, sb = 0, maxDev = 0, white = 0, mins = [255, 255, 255], maxs = [0, 0, 0];
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
          const [r, g, b] = px(x, y);
          n++; sr += r; sg += g; sb += b;
          const dev = Math.max(Math.abs(r - spec.feed[0]), Math.abs(g - spec.feed[1]), Math.abs(b - spec.feed[2]));
          if (dev > maxDev) maxDev = dev;
          if (r > 205 && g > 205 && b > 205) white++;
          mins = [Math.min(mins[0], r), Math.min(mins[1], g), Math.min(mins[2], b)];
          maxs = [Math.max(maxs[0], r), Math.max(maxs[1], g), Math.max(maxs[2], b)];
        }
        out.feed = { mean: [+(sr / n).toFixed(2), +(sg / n).toFixed(2), +(sb / n).toFixed(2)], min: mins, max: maxs, maxDev, whitePx: white, samples: n };
        // whole-crop coverage of feed-like pixels (display area inside the anchor box)
        let near = 0, tot = 0;
        for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
          const [r, g, b] = px(x, y);
          tot++;
          if (Math.max(Math.abs(r - spec.feed[0]), Math.abs(g - spec.feed[1]), Math.abs(b - spec.feed[2])) < 14) near++;
        }
        out.coverage = +(near / tot).toFixed(3);
        out.samples = [px(Math.floor(W / 2), Math.floor(H / 2)), px(Math.floor(W * 0.3), Math.floor(H * 0.5)), px(Math.floor(W * 0.7), Math.floor(H * 0.5))];
      } else {
        // strip crop: classify pixels by nearest band colour and report medians
        const targets = spec.bands;
        const buckets = targets.map(() => []);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const [r, g, b] = px(x, y);
          let best = -1, bd = 1e9;
          for (let k = 0; k < targets.length; k++) {
            const t = targets[k];
            const dist = Math.hypot(r - t[0], g - t[1], b - t[2]);
            if (dist < bd) { bd = dist; best = k; }
          }
          if (bd < 26) buckets[best].push([r, g, b]);
        }
        const med = (arr, ch) => {
          const s = arr.map((v) => v[ch]).sort((a, b) => a - b);
          return s[Math.floor(s.length / 2)];
        };
        out.bands = buckets.map((arr, k) => {
          if (!arr.length) return { target: targets[k], count: 0 };
          const m = [med(arr, 0), med(arr, 1), med(arr, 2)];
          return {
            target: targets[k],
            count: arr.length,
            median: m,
            maxDelta: Math.max(...m.map((v, i) => Math.abs(v - targets[k][i]))),
          };
        });
      }
      return out;
    },
    { dataUrl, spec },
  );
}

let fails = 0;
const check = (label, cond, detail) => {
  console.log(`  ${cond ? "PASS" : "FAIL"} ${label}${detail ? " — " + detail : ""}`);
  if (!cond) fails++;
};

async function openStage(scene, mode) {
  const page = await context.newPage();
  const logs = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") logs.push(`[${m.type()}] ${m.text().slice(0, 200)}`); });
  page.on("pageerror", (e) => logs.push("[pageerror] " + e.message.slice(0, 200)));
  await page.goto(`${base}?scene=${scene}&mode=${mode}`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForFunction(() => window.__stage?.engine && window.__stage && Object.keys(window.__stage.anchors || {}).length > 0, null, { timeout: 90000 });
  await page.waitForTimeout(1800);
  return { page, logs };
}

/* ============================== 1. BOOTH INTERIOR ============================== */
console.log("== Booth camera wall: bare unlit LCD, feed pixels exact ==");
{
  const { page, logs } = await openStage("booth", "interior");
  await page.evaluate((feed) => {
    const e = window.__stage.engine;
    const slot = { draw(ctx, dx, dy, dw, dh) { ctx.fillStyle = `rgb(${feed[0]},${feed[1]},${feed[2]})`; ctx.fillRect(dx, dy, dw, dh); } };
    e.setFeeds([slot, slot, slot, slot]);
  }, FEED);
  await page.waitForTimeout(1400);
  const meta = await page.evaluate(() => {
    const e = window.__stage.engine;
    const booth = e.sets.boothInterior.group;
    const clean = [];
    let glassMeshes = 0;
    booth.traverse((o) => {
      if (!o.isMesh) return;
      const mat = o.material;
      if (o.layers.mask === 2) clean.push({ mat: mat.type, toneMapped: mat.toneMapped, hasMap: !!mat.map, transparent: mat.transparent, depthWrite: mat.depthWrite });
      if (mat && (mat.name === "glass" || (mat.transmission !== undefined && mat.transmission > 0) || (mat.roughness !== undefined && mat.roughness < 0.12 && mat.metalness === 0 && mat.transparent))) glassMeshes++;
    });
    return {
      anchors: e.sets.boothInterior.anchors ? Object.keys(window.__stage.anchors).filter((k) => k.startsWith("screen")) : [],
      screen0: window.__stage.anchors.screen0,
      clean,
      displays: e.feedDisplays.map((d) => ({ toneMapped: d.mat.toneMapped, mapIsFeed: d.mat.map === e.feedTextures[e.feedDisplays.indexOf(d)] })),
      bloom: { threshold: e.bloom.threshold, strength: e.bloom.strength, radius: e.bloom.radius },
      toneMapping: e.renderer.toneMapping,
      glassMeshes,
      displayCount: e.feedDisplays.length,
    };
  });
  console.log("  internals:", JSON.stringify(meta));
  check("4 displays on clean layer", meta.clean.length === 4 && meta.displays.length === 4);
  check("display materials unlit + toneMapped=false", meta.clean.every((c) => c.mat === "MeshBasicMaterial" && c.toneMapped === false && c.hasMap));
  check("no glossy glass sheet on the screens", meta.glassMeshes === 0);
  check("bloom threshold = 1.0 (HDR props only)", Math.abs(meta.bloom.threshold - 1.0) < 1e-6, `strength=${meta.bloom.strength} radius=${meta.bloom.radius}`);
  const a = meta.screen0;
  const clip = { x: Math.max(0, Math.round(a.x)), y: Math.max(0, Math.round(a.y)), width: Math.round(a.w), height: Math.round(a.h) };
  const png = await page.screenshot({ clip, path: path.join(outDir, "booth-screen0.png") });
  const res = await analyzePng(page, png, { kind: "feed", feed: FEED });
  console.log("  screen0 crop:", JSON.stringify(res));
  check("feed pixels are the exact feed colour (no bloom/haze/tone map)", res.feed.maxDev <= 2 && res.feed.whitePx === 0, `maxDev=${res.feed.maxDev} whitePx=${res.feed.whitePx}`);
  await page.screenshot({ path: path.join(outDir, "booth-interior.png") });
  if (logs.length) console.log("  logs:", [...new Set(logs)].slice(0, 5).join(" | "));
  await page.close();
}

/* ============================== 2. DISPENSE / CUSTOMIZE / READY ============================== */
const stripSpec = {
  init: () => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 3600;
    const x = c.getContext("2d");
    x.fillStyle = "rgb(224,48,48)";
    x.fillRect(0, 0, 400, 3600);
    x.fillStyle = "rgb(240,240,240)";
    x.fillRect(400, 0, 400, 3600);
    x.fillStyle = "rgb(32,64,192)";
    x.fillRect(800, 0, 400, 3600);
    window.__testStrip = c;
  },
};

for (const [scene, anchorName, setup] of [
  ["customize", "strip", "plain"],
  ["ready", "strip", "plain"],
  ["ready", "strip", "compact"],
  ["dispense", "stripHit", "progress"],
]) {
  console.log(`== ${scene}${setup !== "plain" ? " (" + setup + ")" : ""}: unlit clean-layer strip, texture pixels exact ==`);
  const { page, logs } = await openStage(scene, "invite");
  await page.evaluate(stripSpec.init);
  await page.evaluate(() => window.__stage.engine.setStripCanvas(window.__testStrip));
  if (setup === "progress") await page.evaluate(() => window.__stage.engine.setPrintProgress(1));
  if (setup === "compact") await page.evaluate(() => window.__stage.engine.setReadyCompact(true));
  await page.waitForTimeout(1300);
  const meta = await page.evaluate(({ scene, anchorName }) => {
    const e = window.__stage.engine;
    const g = e.sets[scene].group;
    const clean = [];
    g.traverse((o) => {
      if (!o.isMesh || o.layers.mask !== 2) return;
      const mat = o.material;
      clean.push({ mat: mat.type, toneMapped: mat.toneMapped, hasMap: !!mat.map, doubleSide: mat.side === 2, clearcoat: mat.clearcoat, envInt: mat.envMapIntensity, castShadow: o.castShadow, receiveShadow: o.receiveShadow });
    });
    return {
      anchors: window.__stage.anchors,
      anchorName,
      clean,
      bloom: e.bloom.threshold,
      stripTextureColorSpace: e.stripTexture.colorSpace,
    };
  }, { scene, anchorName: setup === "progress" ? "stripHit" : "strip" });
  const a = meta.anchors[meta.anchorName];
  console.log("  internals:", JSON.stringify({ clean: meta.clean, bloom: meta.bloom, anchor: a }));
  check("strip is the only clean-layer mesh", meta.clean.length === 1);
  check("strip material unlit MeshBasicMaterial, toneMapped=false, with map", meta.clean[0].mat === "MeshBasicMaterial" && meta.clean[0].toneMapped === false && meta.clean[0].hasMap && meta.clean[0].clearcoat === undefined);
  check("strip casts/receives no light/shadow", meta.clean[0].castShadow === false && meta.clean[0].receiveShadow === false);
  const pad = scene === "dispense" ? 0 : 0;
  const clip = {
    x: Math.max(0, Math.round(a.x - pad)),
    y: Math.max(0, Math.round(a.y - pad)),
    width: Math.round(a.w + pad * 2),
    height: Math.round(a.h + pad * 2),
  };
  const tag = `${scene}${setup !== "plain" ? "-" + setup : ""}`;
  const png = await page.screenshot({ clip, path: path.join(outDir, `${tag}-crop.png`) });
  await page.screenshot({ path: path.join(outDir, `${tag}.png`) });
  const res = await analyzePng(page, png, { kind: "bands", bands: BANDS });
  console.log("  bands:", JSON.stringify(res.bands));
  const bandOK = res.bands.every((b) => b.count > 150 && b.maxDelta <= 6);
  check("red / white / blue record colours survive untouched (no wash, tint or tone map)", bandOK);
  if (setup === "compact") {
    // compact anchors: centred strip and 1.12x larger
    const wide = meta.anchors;
    console.log("  compact strip anchor:", JSON.stringify(a), "plaque:", JSON.stringify(wide.plaque));
  }
  if (logs.length) console.log("  logs:", [...new Set(logs)].slice(0, 5).join(" | "));
  await page.close();
}

/* ============================== 3. compact anchor growth check ============================== */
console.log("== Ready compact anchor moves to the plaque centre and grows 1.12x ==");
{
  const { page } = await openStage("ready", "invite");
  await page.waitForTimeout(700);
  const wide = await page.evaluate(() => ({ s: window.__stage.anchors.strip, p: window.__stage.anchors.plaque, tl: window.__stage.anchors.stripTL, br: window.__stage.anchors.stripBR }));
  await page.evaluate(() => window.__stage.engine.setReadyCompact(true));
  await page.waitForTimeout(1400);
  const compact = await page.evaluate(() => ({ s: window.__stage.anchors.strip, p: window.__stage.anchors.plaque, tl: window.__stage.anchors.stripTL, br: window.__stage.anchors.stripBR }));
  console.log("  wide:", JSON.stringify(wide));
  console.log("  compact:", JSON.stringify(compact));
  const wideCentre = wide.s.x + wide.s.w / 2;
  const plaqueCentre = wide.p.x + wide.p.w / 2;
  const compCentre = compact.s.x + compact.s.w / 2;
  check("wide strip sits left of centre", Math.abs(wideCentre - plaqueCentre) > 20);
  check("compact strip is centred on the plaque", Math.abs(compCentre - plaqueCentre) < 6, `delta=${(compCentre - plaqueCentre).toFixed(1)}px`);
  check("corner anchors match the strip AABB", Math.abs(compact.tl.x - compact.s.x) < 2.5 && Math.abs(compact.br.x - (compact.s.x + compact.s.w)) < 2.5 && Math.abs(compact.tl.y - compact.s.y) < 2.5 && Math.abs(compact.br.y - (compact.s.y + compact.s.h)) < 2.5);
  await page.close();
}

await browser.close();
console.log(fails === 0 ? "ALL CLEAN-PASS CHECKS PASSED" : `${fails} CHECK(S) FAILED`);
process.exit(fails === 0 ? 0 : 1);
