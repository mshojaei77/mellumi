import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const directory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(directory, "../..");
const outputDirectory = path.join(directory, "motion");
const browserCandidates = [
  process.env.MOCHI_BROWSER_PATH,
  path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
  path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
].filter(Boolean);
const executablePath = browserCandidates.find((candidate) => existsSync(candidate));

assert.ok(executablePath, "Set MOCHI_BROWSER_PATH or install Chrome/Edge to capture motion.");
await mkdir(outputDirectory, { recursive: true });

const server = await createServer({
  configFile: path.join(desktopDirectory, "vite.config.ts"),
  root: desktopDirectory,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
const browser = await chromium.launch({ executablePath, headless: true });
const captures = [];

try {
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== "string", "Vite did not open a local HTTP port.");
  const origin = `http://127.0.0.1:${address.port}`;
  const page = await browser.newPage({
    viewport: { width: 1440, height: 980 },
    deviceScaleFactor: 1,
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(`${origin}/mochi-studio.html`, { waitUntil: "domcontentloaded" });
  await page.getByRole("checkbox", { name: "Reduce motion" }).uncheck();

  const preview = page.locator(".mochi-live-stage .mochi-avatar");
  assert.equal(await preview.count(), 1);
  assert.equal(await preview.getAttribute("data-character"), "softfold");

  async function captureFrames(group, count, intervalMs) {
    const startedAt = Date.now();
    for (let frame = 0; frame < count; frame += 1) {
      if (frame > 0) await page.waitForTimeout(intervalMs);
      const file = `${group}-${String(frame + 1).padStart(2, "0")}.png`;
      await preview.screenshot({ path: path.join(outputDirectory, file), animations: "allow" });
      captures.push({
        group,
        frame: frame + 1,
        elapsedMs: Date.now() - startedAt,
        file,
        state: await preview.getAttribute("data-state"),
      });
    }
  }

  for (const [label, group, count, interval] of [
    ["Idle", "idle", 16, 360],
    ["Acknowledgment", "acknowledgment", 8, 110],
    ["Working", "working", 9, 125],
    ["Reading", "reading", 9, 360],
    ["Success", "success", 8, 90],
  ]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await page.waitForTimeout(80);
    await captureFrames(group, count, interval);
    if (group === "idle") {
      const blinkStartedAt = Date.now();
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll(".mochi-live-stage .mochi-eye-group")].every((eye) => {
            const value = getComputedStyle(eye).transform;
            return value !== "none" && Math.abs(new DOMMatrixReadOnly(value).m22) < 0.5;
          }),
        null,
        { polling: "raf", timeout: 6000 },
      );
      const file = "idle-blink.png";
      await preview.screenshot({ path: path.join(outputDirectory, file), animations: "allow" });
      captures.push({
        group: "idle",
        frame: 17,
        elapsedMs: Date.now() - blinkStartedAt,
        file,
        state: "idle",
        event: "both eyes closed for blink",
      });
    }
  }

  await page.getByRole("button", { name: "Motion", exact: true }).click();
  const sequenceButton = page.getByRole("button", {
    name: "Play idle → thinking → working → success",
    exact: true,
  });
  await sequenceButton.click();
  const sequencePreview = page.locator(".mochi-motion-stage .mochi-avatar");
  assert.equal(await sequencePreview.getAttribute("data-state"), "idle");
  const sequenceStates = [];
  const sequenceStartedAt = Date.now();
  for (let frame = 0; frame < 18; frame += 1) {
    const file = `transition-${String(frame + 1).padStart(2, "0")}.png`;
    await sequencePreview.screenshot({
      path: path.join(outputDirectory, file),
      animations: "allow",
    });
    captures.push({
      group: "idle-thinking-working-success-idle",
      frame: frame + 1,
      elapsedMs: Date.now() - sequenceStartedAt,
      file,
      state: await sequencePreview.getAttribute("data-state"),
    });
    const currentState = captures.at(-1)?.state;
    if (currentState && sequenceStates.at(-1) !== currentState) sequenceStates.push(currentState);
    if (frame < 17) await page.waitForTimeout(180);
  }
  assert.deepEqual(
    sequenceStates,
    ["idle", "thinking", "working", "success", "idle"],
    "The sequential capture must include the complete state transition and final idle pose.",
  );
  await page.getByRole("button", { name: "Stop sequence" }).click().catch(() => undefined);

  const groups = [
    { id: "idle", title: "Idle breathing and blink" },
    { id: "acknowledgment", title: "Acknowledgment nod" },
    { id: "working", title: "Focused laptop typing" },
    { id: "reading", title: "Reading and page movement" },
    { id: "success", title: "Success gesture" },
    { id: "transition", title: "Idle → thinking → working → success → idle" },
  ];
  const contactHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Mochi motion capture frames</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px; color: #302b38; background: #f3f1ef; font: 14px/1.45 "Segoe UI Variable", "Segoe UI", system-ui, sans-serif; }
    h1 { margin: 0; font-size: 30px; letter-spacing: -.035em; }
    .intro { margin: 6px 0 24px; color: #625c68; }
    section { margin: 0 0 24px; padding: 16px; border: 1px solid #ddd7df; border-radius: 16px; background: #fff; }
    h2 { margin: 0 0 12px; font-size: 16px; }
    .frames { display: grid; grid-template-columns: repeat(auto-fit, minmax(124px, 1fr)); gap: 10px; }
    figure { min-width: 0; margin: 0; text-align: center; }
    img { display: block; width: min(100%, 160px); aspect-ratio: 1; object-fit: contain; margin: 0 auto 5px; background: radial-gradient(ellipse, #eeeaf2, #fff 68%); }
    figcaption { color: #625c68; font-size: 11px; }
    code { color: #51416f; font: 11px "Cascadia Code", Consolas, monospace; }
    @media (max-width: 540px) { body { padding: 14px; } .frames { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  </style>
</head>
<body>
  <h1>Softfold motion frames</h1>
  <p class="intro">Sequential screenshots of the production SVG component, captured in local Chrome with motion enabled.</p>
  ${groups.map((group) => {
    const frames = captures.filter((capture) =>
      group.id === "transition"
        ? capture.group === "idle-thinking-working-success-idle"
        : capture.group === group.id,
    );
    return `<section><h2>${group.title}</h2><div class="frames">${frames.map((frame) =>
      `<figure><img src="./${frame.file}" alt="${group.title}, frame ${frame.frame}"><figcaption><code>${frame.elapsedMs} ms</code> · ${frame.event ?? frame.state}</figcaption></figure>`,
    ).join("")}</div></section>`;
  }).join("")}
</body>
</html>`;
  await writeFile(path.join(outputDirectory, "contact-sheet.html"), contactHtml, "utf8");
  await writeFile(
    path.join(outputDirectory, "capture-manifest.json"),
    `${JSON.stringify({
      renderer: "local Chrome",
      component: "desktop/src/components/Mascot.tsx",
      variant: "velvet",
      reducedMotion: false,
      capturedFrames: captures.length,
      groups,
      stateTransitions: sequenceStates,
      captures,
    }, null, 2)}\n`,
    "utf8",
  );

  const contactPage = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
  await contactPage.goto(`${origin}/design/mochi/motion/contact-sheet.html`, {
    waitUntil: "networkidle",
  });
  await contactPage.screenshot({
    path: path.join(directory, "motion-contact-sheet.png"),
    fullPage: true,
    animations: "allow",
  });

  console.log(JSON.stringify({
    outputDirectory,
    contactSheet: path.join(directory, "motion-contact-sheet.png"),
    frames: captures.length,
    groups: groups.map((group) => group.title),
    stateTransitions: sequenceStates,
    executablePath,
  }));
} finally {
  await browser.close();
  await server.close();
}
