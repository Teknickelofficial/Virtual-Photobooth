// Temporary stage screenshot harness (not part of the app).
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const outDir = "C:/Users/betha/AppData/Local/Temp/opencode/stage-shots";
fs.mkdirSync(outDir, { recursive: true });
const base = process.env.STAGE_URL || "http://127.0.0.1:5199/dev-stage.html";
const only = process.argv[2] ? process.argv[2].split(",") : null;
const vpArg = process.argv[3] || "desktop";

const cases = [
  ["lobby", "lobby", "invite"],
  ["boothInvite", "booth", "invite"],
  ["boothInterior", "booth", "interior"],
  ["dispense", "dispense", "invite"],
  ["customize", "customize", "invite"],
  ["ready", "ready", "invite"],
].filter(([name]) => !only || only.includes(name));

const viewports = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
};

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
  args: ["--ignore-gpu-blocklist", "--enable-webgl", "--use-gl=angle", "--enable-unsafe-swiftshader"],
});
for (const vpName of vpArg.split(",")) {
  const context = await browser.newContext({ viewport: viewports[vpName], deviceScaleFactor: 1 });
  for (const [name, scene, mode] of cases) {
    const page = await context.newPage();
    const logs = [];
    page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") logs.push(`[${m.type()}] ${m.text()}`); });
    page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
    await page.goto(`${base}?scene=${scene}&mode=${mode}${process.env.EXTRA || ""}`, { waitUntil: "domcontentloaded", timeout: 120000 });
    try {
      await page.waitForFunction(() => window.__stage && Object.keys(window.__stage.anchors || {}).length > 0, null, { timeout: 90000 });
    } catch (e) {
      logs.push("[timeout] anchors never arrived");
    }
    await page.waitForTimeout(2500);
    const info = await page.evaluate(() => ({
      anchors: window.__stage?.anchors,
      quality: window.__stage?.quality,
      failed: window.__stage?.failed,
      msg: window.__stage?.failureMessage,
    }));
    const file = path.join(outDir, `${name}-${vpName}.png`);
    await page.screenshot({ path: file });
    console.log(`--- ${name} (${vpName}) quality=${info.quality} failed=${info.failed} ${info.msg || ""}`);
    if (info.anchors) console.log("anchors:", JSON.stringify(info.anchors));
    if (logs.length) console.log(logs.slice(0, 12).join("\n"));
    await page.close();
  }
  await context.close();
}
await browser.close();
