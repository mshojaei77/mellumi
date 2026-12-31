import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const directory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(directory, "../..");
const browserCandidates = [
  process.env.MOCHI_BROWSER_PATH,
  path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
  path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
  path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
].filter(Boolean);
const executablePath = browserCandidates.find((candidate) => existsSync(candidate));

assert.ok(executablePath, "Set MOCHI_BROWSER_PATH or install Chrome/Edge to verify the studio.");
assert.ok(existsSync(path.join(desktopDirectory, "mochi-studio.html")));

const server = await createServer({
  configFile: path.join(desktopDirectory, "vite.config.ts"),
  root: desktopDirectory,
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
const browser = await chromium.launch({ executablePath, headless: true });

try {
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== "string", "Vite did not open a local HTTP port.");
  const origin = `http://127.0.0.1:${address.port}`;
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1100 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  const unexpectedRequests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("request", (request) => {
    if (!request.url().startsWith(origin)) unexpectedRequests.push(request.url());
  });

  await page.goto(`${origin}/mochi-studio.html`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".mochi-live-stage .mochi-avatar");
  const liveAvatar = page.locator(".mochi-live-stage .mochi-avatar");

  assert.equal(await liveAvatar.getAttribute("data-character"), "softfold");
  assert.equal(await liveAvatar.getAttribute("data-variant"), "velvet");
  assert.deepEqual(
    await page.locator(".mochi-live-stage").getAttribute("data-size"),
    "240",
  );
  assert.deepEqual(
    await liveAvatar.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return { width: bounds.width, height: bounds.height };
    }),
    { width: 240, height: 240 },
  );

  for (const [label, expectedSize] of [
    ["112 px", 112],
    ["64 px", 64],
    ["32 px", 32],
    ["240 px", 240],
  ]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    const bounds = await liveAvatar.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    });
    assert.deepEqual(bounds, { width: expectedSize, height: expectedSize });
  }

  const variantStops = {};
  for (const [label, variant] of [
    ["Velvet", "velvet"],
    ["Plush", "plush"],
    ["Minimal", "minimal"],
  ]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    variantStops[variant] = await liveAvatar.locator(".mochi-shell-stop-top").evaluate(
      (element) => getComputedStyle(element).stopColor,
    );
    assert.equal(await liveAvatar.getAttribute("data-variant"), variant);
  }
  assert.equal(new Set(Object.values(variantStops)).size, 3, "The material variants must render distinct palettes.");
  await page.getByRole("button", { name: "Velvet", exact: true }).click();
  assert.equal(await liveAvatar.getAttribute("data-variant"), "velvet");

  await page.getByRole("button", { name: "Working", exact: true }).click();
  await page.waitForTimeout(260);
  assert.equal(await liveAvatar.getAttribute("aria-label"), "Mellumi is working");
  assert.equal(
    await liveAvatar.locator(".mochi-laptop").evaluate((element) => getComputedStyle(element).visibility),
    "visible",
    "The laptop must appear only for actual working state.",
  );
  const workingPose = await liveAvatar.locator(".mochi-shell-group").evaluate(
    (element) => getComputedStyle(element).transform,
  );
  const workingArm = await liveAvatar.locator(".mochi-arm-left").evaluate(
    (element) => getComputedStyle(element).transform,
  );
  assert.notEqual(workingPose, "none", "Working must change Mochi's posture.");
  assert.notEqual(workingArm, "none", "Working must extend the arm toward the keyboard.");
  assert.ok(
    (await liveAvatar.locator(".mochi-hand-left").evaluate((element) => element.getAnimations().length)) > 0,
    "The typing hand must have a real animation.",
  );

  await page.getByRole("button", { name: "Reading", exact: true }).click();
  await page.waitForTimeout(260);
  assert.equal(
    await liveAvatar.locator(".mochi-book").evaluate((element) => getComputedStyle(element).visibility),
    "visible",
    "The book must appear only for actual reading state.",
  );
  const readingGaze = await liveAvatar.locator(".mochi-eye-gaze").first().evaluate(
    (element) => getComputedStyle(element).transform,
  );
  assert.notEqual(readingGaze, "none", "Reading must lower the eye gaze.");
  assert.equal(
    await liveAvatar.locator(".mochi-laptop").evaluate((element) => getComputedStyle(element).visibility),
    "hidden",
  );

  await page.getByRole("button", { name: "Idle", exact: true }).click();
  await page.waitForTimeout(260);
  assert.equal(
    await liveAvatar.locator(".mochi-laptop").evaluate((element) => getComputedStyle(element).visibility),
    "hidden",
  );
  assert.equal(
    await liveAvatar.locator(".mochi-book").evaluate((element) => getComputedStyle(element).visibility),
    "hidden",
  );
  assert.equal(
    await liveAvatar.locator(".mochi-laptop").evaluate((element) => element.getAnimations().length),
    0,
    "Hidden laptop geometry must not keep animating.",
  );

  await page.getByRole("button", { name: "Success", exact: true }).click();
  assert.equal(
    await liveAvatar.locator(".mochi-mouth-open").evaluate((element) => getComputedStyle(element).display),
    "block",
  );
  await page.getByRole("button", { name: "Error", exact: true }).click();
  assert.equal(
    await liveAvatar.locator(".mochi-mouth-concern").evaluate((element) => getComputedStyle(element).display),
    "block",
  );

  await page.getByRole("checkbox", { name: "Reduce motion" }).check();
  const reducedMotion = await liveAvatar.evaluate((element) => ({
    animation: getComputedStyle(element.querySelector(".mochi-shell-group")).animationName,
    transition: getComputedStyle(element.querySelector(".mochi-shell-group")).transitionDuration,
  }));
  assert.equal(reducedMotion.animation, "none");
  assert.ok(reducedMotion.transition.split(",").every((duration) => duration.trim() === "0s"));
  await page.getByRole("button", { name: "Offline", exact: true }).click();
  assert.equal(
    await liveAvatar.evaluate((element) => element.getAnimations({ subtree: true }).length),
    0,
    "Reduced-motion offline pose must be static.",
  );

  await page.getByRole("checkbox", { name: "Reduce motion" }).uncheck();
  await page.getByRole("button", { name: "Expressions" }).click();
  assert.equal(await page.locator(".mochi-expression-card").count(), 9);
  assert.equal(await page.locator(".mochi-expression-card .mochi-avatar").count(), 9);
  const expressionAnimationCounts = await page.locator(".mochi-expression-card .mochi-avatar").evaluateAll(
    (avatars) => avatars.map((avatar) => avatar.getAnimations({ subtree: true }).length),
  );
  const expressionAnimationNames = await page.locator(".mochi-expression-card .mochi-avatar").evaluateAll(
    (avatars) =>
      avatars.map((avatar) =>
        [...avatar.querySelectorAll("*")]
          .map((element) => getComputedStyle(element).animationName)
          .filter((name) => name !== "none"),
      ),
  );
  assert.ok(
    expressionAnimationCounts.every((count) => count === 0) &&
      expressionAnimationNames.every((names) => names.length === 0),
    `The expression sheet must stay still during pose review: ${JSON.stringify({ expressionAnimationCounts, expressionAnimationNames })}`,
  );
  assert.equal(
    await page.locator('.mochi-expression-card:has(.mochi-state-working) .mochi-laptop').evaluate(
      (element) => getComputedStyle(element).visibility,
    ),
    "visible",
  );
  assert.equal(
    await page.locator('.mochi-expression-card:has(.mochi-state-reading) .mochi-book').evaluate(
      (element) => getComputedStyle(element).visibility,
    ),
    "visible",
  );
  assert.equal(
    await page.locator('.mochi-expression-card:has(.mochi-state-offline) .mochi-avatar')
      .evaluate((element) => element.getAnimations({ subtree: true }).length),
    0,
  );
  await page.screenshot({
    path: path.join(directory, "expression-sheet.png"),
    fullPage: true,
    animations: "allow",
  });

  await page.getByRole("button", { name: "Refinements" }).click();
  assert.equal(await page.locator(".mochi-refinement-hero .mochi-avatar").count(), 9);
  assert.equal(await page.locator(".mochi-size-stage .mochi-avatar").count(), 27);
  const comparison = await page.locator(".mochi-surface-column").evaluateAll((columns) =>
    columns.map((column) => ({
      surface: column.getAttribute("data-background"),
      variants: [...column.querySelectorAll(".mochi-variant-study")].map((study) => ({
        title: study.querySelector("h4")?.textContent?.trim(),
        samples: [
          study.querySelector(".mochi-refinement-hero")?.getAttribute("data-size"),
          ...[...study.querySelectorAll(".mochi-size-stage")].map((stage) => stage.getAttribute("data-size")),
        ],
      })),
    })),
  );
  assert.equal(comparison.length, 3);
  for (const surfaceColumn of comparison) {
    assert.equal(surfaceColumn.variants.length, 3);
    for (const material of surfaceColumn.variants) {
      assert.deepEqual(material.samples, ["240", "112", "64", "32"]);
    }
  }
  await page.screenshot({
    path: path.join(directory, "refinement-comparison.png"),
    fullPage: true,
    animations: "allow",
  });

  await page.getByRole("button", { name: "Live preview" }).click();
  await page.getByRole("checkbox", { name: "Reduce motion" }).uncheck();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Acknowledgment", exact: true }).click();
  assert.equal(
    await liveAvatar.evaluate((element) => getComputedStyle(element.querySelector(".mochi-shell-group")).animationName),
    "none",
    "System reduced-motion preference must suppress gesture animation.",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("button", { name: "Acknowledgment", exact: true }).click();
  assert.equal(
    await liveAvatar.evaluate((element) => getComputedStyle(element.querySelector(".mochi-shell-group")).animationName),
    "mochi-acknowledge",
  );

  await page.getByRole("button", { name: "Working", exact: true }).click();
  const viewBoxBounds = await liveAvatar.evaluate((element) => {
    const box = element.getBBox();
    return { x: box.x, y: box.y, right: box.x + box.width, bottom: box.y + box.height };
  });
  assert.ok(viewBoxBounds.x >= 0 && viewBoxBounds.y >= 0, `Artwork begins outside the viewBox: ${JSON.stringify(viewBoxBounds)}`);
  assert.ok(viewBoxBounds.right <= 240 && viewBoxBounds.bottom <= 240, `Artwork clips the viewBox: ${JSON.stringify(viewBoxBounds)}`);

  await page.getByRole("button", { name: "Motion", exact: true }).click();
  await page.getByRole("button", {
    name: "Play idle → thinking → working → success",
    exact: true,
  }).click();
  const sequenceAvatar = page.locator(".mochi-motion-stage .mochi-avatar");
  const observedSequence = [];
  const sequenceDeadline = Date.now() + 7000;
  while (Date.now() < sequenceDeadline) {
    const currentState = await sequenceAvatar.getAttribute("data-state");
    if (currentState && observedSequence.at(-1) !== currentState) {
      observedSequence.push(currentState);
    }
    const sequenceStatus = (await page.locator(".mochi-motion-stage-wrap > p").textContent())?.trim();
    if (currentState === "idle" && sequenceStatus === "Idle pose") break;
    await page.waitForTimeout(100);
  }
  assert.deepEqual(
    observedSequence,
    ["idle", "thinking", "working", "success", "idle"],
    "The motion control must complete its full runtime-state sequence.",
  );
  assert.equal(
    (await page.locator(".mochi-motion-stage-wrap > p").textContent())?.trim(),
    "Idle pose",
    "The sequence must end in a settled idle pose.",
  );

  await page.getByRole("button", { name: "Live preview" }).click();
  await page.getByRole("button", { name: "Idle", exact: true }).click();
  await page.waitForTimeout(500);
  await page.screenshot({
    path: path.join(directory, "studio-preview.png"),
    fullPage: true,
    animations: "allow",
  });
  await page.setViewportSize({ width: 320, height: 700 });
  assert.ok(
    (await page.evaluate(() => document.documentElement.scrollWidth)) <= 320,
    "The live studio must not overflow a 320 px viewport.",
  );
  assert.deepEqual(errors, [], "The studio must run without browser errors.");
  assert.deepEqual(unexpectedRequests, [], "The studio must not load remote resources.");

  console.log(JSON.stringify({
    outputPaths: [
      path.join(directory, "refinement-comparison.png"),
      path.join(directory, "expression-sheet.png"),
      path.join(directory, "studio-preview.png"),
    ],
    executablePath,
    variants: Object.keys(variantStops),
    surfaces: comparison.length,
    renderedRefinementAvatars: 36,
    expressionStates: 9,
    remoteRequests: unexpectedRequests.length,
    browserErrors: errors.length,
  }));
} finally {
  await browser.close();
  await server.close();
}
