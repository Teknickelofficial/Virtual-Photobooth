import { chromium } from "playwright-core";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--ignore-gpu-blocklist", "--enable-webgl", "--use-gl=angle", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log("[c]", m.text().slice(0, 200)); });
await page.goto("http://127.0.0.1:5199/", { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForSelector(".pb-kiosk-hit", { timeout: 60000 });
await page.waitForTimeout(1500);
await page.locator(".pb-kiosk-hit").click();
await page.waitForSelector(".pb-enter-booth", { timeout: 20000 });
await page.waitForTimeout(800);
await page.locator(".pb-style-btn").nth(2).click();
await page.locator('.pb-seg[aria-label="Print the session date on the strip"] .pb-seg-btn').nth(0).click();
await page.locator(".pb-enter-booth").first().click();
await page.waitForSelector(".pb-redbutton-hit.ready, .pb-redbutton.ready", { timeout: 30000 });
await page.waitForTimeout(600);
await page.locator(".pb-redbutton-hit.ready, .pb-redbutton.ready").first().click();
await page.waitForSelector(".pb-dispense", { timeout: 60000 });
await page.waitForSelector(".pb-strip-hit.ready, .pb-fallback-strip.ready", { timeout: 25000 });
await page.waitForTimeout(700);
await page.locator(".pb-strip-hit.ready, .pb-fallback-strip.ready").first().click();
await page.waitForSelector(".pb-customize", { timeout: 20000 });
await page.waitForSelector(".pb-strip-wrap", { timeout: 30000 });
await page.waitForTimeout(1200);
await page.locator(".pb-customize .pb-btn-red").click();
await page.waitForSelector(".pb-ready-wide, .pb-ready-compact, .pb-ready-fallback", { timeout: 20000 });
await page.waitForTimeout(1600);
for (const sample of [100]) {
  await page.waitForTimeout(sample);
  const info = await page.evaluate(() => {
    const root = document.querySelector(".pb-ready");
    const ov = document.querySelector(".pb-ready-strip-3d");
    const cv = ov?.querySelector("canvas");
    const r = ov?.getBoundingClientRect();
    const cr = cv?.getBoundingClientRect();
    const cs = ov ? getComputedStyle(ov) : null;
    return {
      rootClass: root?.className,
      overlay: !!ov,
      overlayAttrs: ov ? [...ov.attributes].map((a) => `${a.name}=${a.value.slice(0, 160)}`) : null,
      rect: r ? [r.x, r.y, r.width, r.height].map((v) => +v.toFixed(1)) : null,
      canvasRect: cr ? [cr.x, cr.y, cr.width, cr.height].map((v) => +v.toFixed(1)) : null,
      cs: cs ? { display: cs.display, visibility: cs.visibility, opacity: cs.opacity, transform: cs.transform.slice(0, 200), zIndex: cs.zIndex } : null,
      kids: root ? [...root.children].map((c) => c.className) : [],
      dbgReady: window.__dbgReady,
      anchors: Object.keys(window.__dbgAnchors || {}),
      canvasCount: document.querySelectorAll("canvas").length,
      stripCanvases: [...document.querySelectorAll("canvas")].map((c) => ({ cls: c.parentElement?.className, w: c.width, h: c.height, r: (() => { const b = c.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map((v) => +v.toFixed(1)); })() })),
    };
  });
  console.log(JSON.stringify(info, null, 1));
}
await browser.close();
