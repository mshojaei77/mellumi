import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const directory = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(directory, "comparison-sheet.html");
const outputPath = path.join(directory, "comparison-sheet.png");
const candidates = [
  process.env.MOCHI_BROWSER_PATH,
  path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
  path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
].filter(Boolean);
const executablePath = candidates.find((candidate) => existsSync(candidate));

assert.ok(executablePath, "Set MOCHI_BROWSER_PATH or install Chrome/Edge to render the comparison sheet.");

const browser = await chromium.launch({ executablePath, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 }, deviceScaleFactor: 1 });
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });

  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll(".sample img")];
    return images.length === 36 && images.every((image) => image.complete && image.naturalWidth === 240);
  });

  const renderedSizes = await page.locator(".sample img").evaluateAll((images) =>
    images.map((image) => ({
      size: Number(image.dataset.size),
      width: image.getBoundingClientRect().width,
      height: image.getBoundingClientRect().height,
    })),
  );
  assert.equal(renderedSizes.length, 36, "The sheet must render 3 concepts × 3 backgrounds × 4 sizes.");
  for (const image of renderedSizes) {
    assert.equal(image.width, image.size);
    assert.equal(image.height, image.size);
  }
  assert.deepEqual([...new Set(renderedSizes.map((image) => image.size))].sort((a, b) => a - b), [32, 64, 112, 240]);
  assert.deepEqual(browserErrors, [], "The comparison sheet must render without browser errors.");

  await page.screenshot({ path: outputPath, fullPage: true, animations: "disabled" });
  const dimensions = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
  console.log(JSON.stringify({ outputPath, executablePath, renderedImages: renderedSizes.length, sizes: [240, 112, 64, 32], dimensions }));
} finally {
  await browser.close();
}
