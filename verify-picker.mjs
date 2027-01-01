// Temporary verification harness for the style picker (E) across viewports.
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const base = process.env.APP_URL || "http://127.0.0.1:5199/";
const outDir = "C:/Users/betha/AppData/Local/Temp/opencode/picker-shots";
fs.mkdirSync(outDir, { recursive: true });

const viewports = {
  desktop: { width: 1440, height: 900 },
  laptop: { width: 1366, height: 768 },
  small: { width: 1280, height: 720 },
  tablet: { width: 820, height: 1180 },
  tabletLand: { width: 1024, height: 768 },
  phone: { width: 390, height: 844 },
  zoom: { width: 720, height: 450 },
};
const want = (process.argv[2] || "desktop,laptop,small,tablet,tabletLand,phone,zoom").split(",");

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
  const context = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const logs = [];
  page.on("pageerror", (e) => logs.push(e.message));
  await page.goto(base, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForSelector(".pb-kiosk-hit", { timeout: 60000 });
  await page.waitForTimeout(1200);
  await page.locator(".pb-kiosk-hit").click();
  await page.waitForSelector(".pb-style-row", { timeout: 30000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(outDir, `picker-${vpName}.png`) });
  const info = await page.evaluate(() => {
    const row = document.querySelector(".pb-style-row");
    const rr = row.getBoundingClientRect();
    const cs = getComputedStyle(row);
    const btns = [...row.querySelectorAll(".pb-style-btn")];
    const sheet = row.closest(".pb-invite-wide, .pb-booth-sheet, .pb-booth-fallback, .pb-invite-cols");
    const isWide = !!row.closest(".pb-invite-wide");
    const items = btns.map((b) => {
      const t = b.querySelector(".pb-style-thumb");
      const img = t.querySelector("img");
      const tr = t.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      const tcs = getComputedStyle(t);
      const ics = img ? getComputedStyle(img) : null;
      return {
        name: b.querySelector(".pb-style-name")?.textContent?.trim(),
        btn: { x: +br.x.toFixed(1), y: +br.y.toFixed(1), w: +br.width.toFixed(1), h: +br.height.toFixed(1) },
        thumb: { w: +tr.width.toFixed(1), h: +tr.height.toFixed(1), ratio: +(tr.width / tr.height).toFixed(3) },
        thumbAspect: tcs.aspectRatio,
        objectFit: ics?.objectFit ?? null,
        objectPosition: ics?.objectPosition ?? null,
        imgLoaded: img ? img.complete && img.naturalWidth > 0 : null,
        nat: img ? [img.naturalWidth, img.naturalHeight] : null,
        inViewportX: tr.left >= -0.5 && tr.right <= window.innerWidth + 0.5,
        inViewportY: tr.top >= -0.5 && tr.bottom <= window.innerHeight + 0.5,
        insideRowX: tr.left >= rr.left - 0.5 && tr.right <= rr.right + 0.5,
        belowRowX: null,
      };
    });
    // row may exceed viewport vertically inside a scrollable sheet: that's fine; horizontal never
    const scrolls = [];
    let el = row.parentElement;
    while (el && el !== document.body) {
      const s = getComputedStyle(el);
      if (/(auto|scroll)/.test(s.overflowY) || /(auto|scroll)/.test(s.overflowX)) {
        scrolls.push({
          cls: el.className.split(" ").slice(0, 2).join("."),
          clientW: el.clientWidth,
          scrollW: el.scrollWidth,
          clientH: el.clientHeight,
          scrollH: el.scrollHeight,
        });
      }
      el = el.parentElement;
    }
    // column count of the grid
    const cols = cs.gridTemplateColumns.split(" ").filter(Boolean).length;
    // is the row's whole area inside its nearest clipping ancestor horizontally?
    return {
      viewport: [window.innerWidth, window.innerHeight],
      isWide,
      sheetClass: sheet?.className ?? null,
      row: { x: +rr.x.toFixed(1), y: +rr.y.toFixed(1), w: +rr.width.toFixed(1), h: +rr.height.toFixed(1), cols, scrollW: row.scrollWidth, clientW: row.clientWidth },
      items,
      scrolls,
      classic: (() => {
        const t = row.querySelector(".pb-style-thumb.classic");
        if (!t) return null;
        const i = t.querySelector("i");
        const before = getComputedStyle(t, "::before");
        const after = getComputedStyle(t, "::after");
        return { hasI: !!i, beforeBg: before.backgroundImage !== "none", afterBg: after.backgroundImage !== "none" };
      })(),
    };
  });
  // judge
  const problems = [];
  if (info.items.length !== 8) problems.push(`expected 8 styles, got ${info.items.length}`);
  if (info.row.cols !== 8) problems.push(`grid columns ${info.row.cols} != 8`);
  if (info.row.scrollW > info.row.clientW + 1) problems.push(`row overflows horizontally ${info.row.scrollW}>${info.row.clientW}`);
  for (const it of info.items) {
    if (Math.abs(it.thumb.ratio - 1 / 3) > 0.035) problems.push(`${it.name} thumb ratio ${it.thumb.ratio}`);
    if (it.objectFit && it.objectFit !== "contain") problems.push(`${it.name} object-fit ${it.objectFit}`);
    if (it.objectPosition && it.objectPosition !== "50% 50%") problems.push(`${it.name} object-position ${it.objectPosition}`);
    if (it.imgLoaded === false) problems.push(`${it.name} image not loaded`);
    if (!it.inViewportX) problems.push(`${it.name} clipped horizontally`);
    if (!it.insideRowX) problems.push(`${it.name} outside row`);
    if (it.thumb.h < 70) problems.push(`${it.name} too small h=${it.thumb.h}`);
  }
  if (info.scrolls.some((s) => s.scrollW > s.clientW + 1)) problems.push("ancestor scrolls horizontally");
  if (!info.classic || !info.classic.hasI || !info.classic.beforeBg || !info.classic.afterBg) problems.push("classic css thumb incomplete");
  if (problems.length) fails++;
  console.log(
    `--- ${vpName} ${vp.width}x${vp.height} ${problems.length ? "FAIL: " + problems.join("; ") : "PASS"} | ${info.isWide ? "wide" : info.sheetClass} | row x=${info.row.x} w=${info.row.w} cols=${info.row.cols} | thumb ${info.items[0]?.thumb.w}x${info.items[0]?.thumb.h} (${info.items[0]?.thumb.ratio}) | all inViewportX=${info.items.every((i) => i.inViewportX)} inViewportY=${info.items.filter((i) => i.inViewportY).length}/8 | imgLoaded=${info.items.filter((i) => i.imgLoaded).length}/7 | scroll: ${info.scrolls.map((s) => `${s.cls} ${s.scrollW}/${s.clientW} x ${s.scrollH}/${s.clientH}`).join(" ; ") || "none"}`,
  );
  if (logs.length) console.log("  logs:", [...new Set(logs)].slice(0, 5).join(" | "));
  await context.close();
}
await browser.close();
console.log(fails === 0 ? "ALL PICKER CHECKS PASSED" : `${fails} VIEWPORT(S) FAILED`);
process.exit(fails === 0 ? 0 : 1);
