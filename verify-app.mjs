// Temporary full-app screenshot harness (not part of the app; delete before commit).
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const outDir = "C:/Users/betha/AppData/Local/Temp/opencode/app-shots";
fs.mkdirSync(outDir, { recursive: true });
const base = process.env.APP_URL || "http://127.0.0.1:5199/";
const extra = process.env.EXTRA || "";
const vpArg = process.argv[2] || "desktop,phone";
const tag = process.env.TAG || "";

const viewports = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  small: { width: 1280, height: 720 },
  laptop: { width: 1366, height: 768 },
  zoom: { width: 720, height: 450 },
};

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

const shoot = async (page, name) => {
  const file = path.join(outDir, `${name}${tag}.png`);
  await page.screenshot({ path: file });
  console.log(`shot ${name}${tag}`);
};

for (const vpName of vpArg.split(",")) {
  const context = await browser.newContext({ viewport: viewports[vpName], deviceScaleFactor: 1 });
  const page = await context.newPage();
  const logs = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`);
  });
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const step = async (label, fn) => {
    const t0 = Date.now();
    try {
      await fn();
      console.log(`  ok ${label} (${Date.now() - t0}ms)`);
    } catch (e) {
      console.log(`  FAIL ${label}: ${String(e.message || e).split("\n")[0]}`);
      await shoot(page, `${vpName}-FAIL-${label}`);
      throw e;
    }
  };

  try {
    await step("lobby", async () => {
      await page.goto(base + extra, { waitUntil: "domcontentloaded", timeout: 120000 });
      await page.waitForSelector(".pb-kiosk-hit", { timeout: 60000 });
      await page.waitForTimeout(3200);
      await shoot(page, `lobby-${vpName}`);
      console.log("    scene:", await page.locator(".pb-stage").getAttribute("data-scene"));
    });

    await step("invite", async () => {
      await page.locator(".pb-kiosk-hit").click();
      await page.waitForSelector(".pb-invite-wide, .pb-booth-sheet, .pb-booth-fallback", { timeout: 20000 });
      await page.waitForTimeout(2000);
      await shoot(page, `booth-invite-${vpName}`);
      console.log("    scene/mode:", await page.locator(".pb-stage").getAttribute("data-scene"), await page.locator(".pb-stage").getAttribute("data-booth-mode"));
    });

    await step("enter-booth", async () => {
      await page.locator(".pb-enter-booth").first().click();
      await page.waitForSelector(".pb-interior-dock, .pb-redbutton-hit", { timeout: 20000 });
      await page.waitForSelector(".pb-redbutton-hit.ready, .pb-redbutton.ready", { timeout: 30000 });
      await page.waitForTimeout(1400);
      await shoot(page, `booth-interior-${vpName}`);
    });

    await step("shoot", async () => {
      await page.locator(".pb-redbutton-hit.ready, .pb-redbutton.ready").first().click();
      await page.waitForSelector(".pb-countdown-num", { timeout: 10000 });
      await page.waitForTimeout(2400);
      await shoot(page, `booth-shooting-${vpName}`);
      await page.waitForSelector(".pb-dispense", { timeout: 60000 });
    });

    await step("dispense", async () => {
      await page.waitForSelector(".pb-strip-hit.ready, .pb-fallback-strip.ready", { timeout: 25000 });
      await page.waitForTimeout(900);
      await shoot(page, `dispense-${vpName}`);
    });

    await step("customize", async () => {
      await page.locator(".pb-strip-hit.ready, .pb-fallback-strip.ready").first().click();
      await page.waitForSelector(".pb-customize", { timeout: 20000 });
      await page.waitForSelector(".pb-strip-wrap", { timeout: 30000 });
      await page.waitForTimeout(2200);
      await shoot(page, `customize-${vpName}`);
      const wrap = page.locator(".pb-customize .pb-strip-wrap").first();
      const box = await wrap.boundingBox();
      if (!box) throw new Error("no strip bbox");
      console.log("    strip box:", JSON.stringify(box));
      // draw a little smile arc with the default brush
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.52);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) {
        const t = i / 12;
        await page.mouse.move(
          box.x + box.width * (0.3 + 0.4 * t),
          box.y + box.height * (0.52 + Math.sin(t * Math.PI) * 0.08),
        );
      }
      await page.mouse.up();
      // pick a sticker and place it, switch colour, draw a small heart
      const sticker = page.locator(".pb-customize .pb-sticker-hit, .pb-customize .pb-sticker-btn").nth(1);
      await sticker.click();
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.2);
      const pan = page.locator(".pb-customize .pb-pan-hit, .pb-customize .pb-pan").nth(4);
      await pan.click();
      await page.waitForTimeout(700);
      await shoot(page, `customize-drawn-${vpName}`);
    });

    await step("ready", async () => {
      await page.locator(".pb-customize .pb-btn-red").click();
      await page.waitForSelector(".pb-ready-wide, .pb-ready-compact, .pb-ready-fallback", { timeout: 20000 });
      await page.waitForTimeout(2600);
      await shoot(page, `ready-${vpName}`);
      const info = await page.evaluate(() => ({
        title: document.querySelector(".pb-ready-title")?.textContent,
        note: document.querySelector(".pb-ready-note")?.textContent,
        shareDisabled: (document.querySelector(".pb-ready .pb-btn-red"))?.disabled,
        downloadDisabled: (document.querySelector(".pb-ready .pb-btn-gold"))?.disabled,
        thumbs: document.querySelectorAll(".pb-gallery-thumb").length,
      }));
      console.log("    ready:", JSON.stringify(info));
      console.log("    scene:", await page.locator(".pb-stage").getAttribute("data-scene"));
    });
  } catch {
    /* already logged */
  }

  if (logs.length) {
    console.log(`  console (${logs.length}):\n` + [...new Set(logs)].slice(0, 14).map((l) => "    " + l).join("\n"));
  } else {
    console.log("  console: clean");
  }
  await context.close();
}
await browser.close();
