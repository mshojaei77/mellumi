// Native Tauri end-to-end checks; run through scripts/test_native_desktop.ps1.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import path from "node:path";
import { Builder, By, Capabilities, Key } from "selenium-webdriver";

const appPath = process.env.REACTOR_TEST_APP;
const artifactsPath = process.env.REACTOR_TEST_ARTIFACTS;
const tauriDriverPath = process.env.REACTOR_TEST_TAURI_DRIVER;
const edgeDriverPath = process.env.REACTOR_TEST_EDGE_DRIVER;
const port = Number(process.env.REACTOR_TEST_PORT ?? "4444");
const nativePort = Number(process.env.REACTOR_TEST_NATIVE_PORT ?? "4445");

let driver;
let browser;

class BrowserElement {
  constructor(webdriver, selector, element = null) {
    this.webdriver = webdriver;
    this.selector = selector;
    this.element = element;
  }

  async resolve() {
    return this.element ?? this.webdriver.findElement(By.css(this.selector));
  }

  async isExisting() {
    if (this.element) return true;
    return (await this.webdriver.findElements(By.css(this.selector))).length > 0;
  }

  async isDisplayed() {
    return (await this.resolve()).isDisplayed();
  }

  async click() {
    return (await this.resolve()).click();
  }

  async getText() {
    return (await this.resolve()).getText();
  }

  async getAttribute(name) {
    return (await this.resolve()).getAttribute(name);
  }

  async getValue() {
    return (await this.resolve()).getAttribute("value");
  }

  async setValue(value) {
    const element = await this.resolve();
    await element.clear();
    return element.sendKeys(value);
  }

  async selectByAttribute(attribute, value) {
    const escaped = value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
    const option = await (await this.resolve()).findElement(
      By.css(`option[${attribute}="${escaped}"]`),
    );
    return option.click();
  }
}

class NativeBrowser {
  constructor(webdriver) {
    this.webdriver = webdriver;
  }

  $(selector) {
    return new BrowserElement(this.webdriver, selector);
  }

  async $$(selector) {
    const elements = await this.webdriver.findElements(By.css(selector));
    return elements.map((element) => new BrowserElement(this.webdriver, selector, element));
  }

  async waitUntil(condition, { timeout, timeoutMsg }) {
    const deadline = Date.now() + timeout;
    let lastError;
    while (Date.now() < deadline) {
      try {
        if (await condition()) return;
      } catch (error) {
        lastError = error;
      }
      await delay(100);
    }
    throw new Error(timeoutMsg, lastError ? { cause: lastError } : undefined);
  }

  async saveScreenshot(filePath) {
    const screenshot = await this.webdriver.takeScreenshot();
    await writeFile(filePath, Buffer.from(screenshot, "base64"));
  }

  async deleteSession() {
    return this.webdriver.quit();
  }

  async acceptAlert() {
    return this.webdriver.switchTo().alert().accept();
  }

  async execute(script, ...args) {
    return this.webdriver.executeScript(script, ...args);
  }

  async setWindowSize(width, height) {
    return this.webdriver.manage().window().setRect({ width, height });
  }

  async keys(value) {
    const key = value === "Enter" ? Key.ENTER : value;
    return this.webdriver.actions().sendKeys(key).perform();
  }
}

async function clickNavigation(label) {
  const button = await browser.$(`.sidebar-nav-item[aria-label="${label}"]`);
  assert.equal(await button.isExisting(), true, `The ${label} navigation button is missing.`);
  await button.click();
}

async function waitForHeading(id, text) {
  const heading = await browser.$(`#${id}`);
  await browser.waitUntil(
    async () => (await heading.isExisting()) && (await heading.getText()) === text,
    {
      timeout: 5_000,
      timeoutMsg: `${text} did not render.`,
    },
  );
}

async function clickButtonWithText(selector, label) {
  for (const button of await browser.$$(selector)) {
    if ((await button.getText()) === label) {
      await button.click();
      return;
    }
  }
  assert.fail(`The "${label}" button was not found inside ${selector}.`);
}

async function saveScreenshot(name) {
  await browser.saveScreenshot(path.join(artifactsPath, name));
}

before(async () => {
  for (const [name, value] of Object.entries({
    REACTOR_TEST_APP: appPath,
    REACTOR_TEST_ARTIFACTS: artifactsPath,
    REACTOR_TEST_TAURI_DRIVER: tauriDriverPath,
    REACTOR_TEST_EDGE_DRIVER: edgeDriverPath,
    REACTOR_TEST_NATIVE_PORT: process.env.REACTOR_TEST_NATIVE_PORT,
  })) {
    assert.ok(value, `${name} must be set by scripts/test_native_desktop.ps1`);
  }

  await mkdir(artifactsPath, { recursive: true });
  driver = spawn(
    tauriDriverPath,
    [
      "--port",
      String(port),
      "--native-port",
      String(nativePort),
      "--native-driver",
      edgeDriverPath,
    ],
    { stdio: "inherit", windowsHide: true },
  );
  driver.once("error", (error) => {
    throw new Error(`Could not start tauri-driver: ${error.message}`);
  });

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (driver.exitCode !== null) {
      throw new Error(`tauri-driver exited with code ${driver.exitCode}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/status`);
      if (response.ok) break;
    } catch {
      // The WebDriver endpoint is not listening yet.
    }
    await delay(150);
  }

  const capabilities = new Capabilities();
  capabilities.set("tauri:options", { application: appPath });
  capabilities.setBrowserName("wry");
  const webdriver = await new Builder()
    .usingServer(`http://127.0.0.1:${port}/`)
    .withCapabilities(capabilities)
    .build();
  browser = new NativeBrowser(webdriver);
});

after(async () => {
  if (browser) await browser.deleteSession().catch(() => undefined);
  if (driver && driver.exitCode === null) {
    driver.kill();
    await new Promise((resolve) => driver.once("exit", resolve));
  }
});

test("first-run onboarding offers honest provider setup without making a live request", async () => {
  try {
    await browser.waitUntil(() => browser.$(".onboarding-welcome").isExisting(), {
      timeout: 20_000,
      timeoutMsg: "The packaged backend did not reach the first-run onboarding screen.",
    });
  } catch (error) {
    await saveScreenshot("startup-failure.png").catch(() => undefined);
    const diagnostics = await browser
      .execute(() => ({
        title: document.title,
        url: window.location.href,
        text: document.body?.innerText?.slice(0, 2_000) ?? "",
      }))
      .catch(() => ({ title: "", url: "", text: "" }));
    await writeFile(
      path.join(artifactsPath, "startup-failure.json"),
      JSON.stringify(diagnostics, null, 2),
    );
    throw error;
  }
  await saveScreenshot("onboarding-welcome.png");

  assert.match(await browser.$("body").getText(), /Hey, I’m Mellumi/);
  await browser.$(".onboarding-welcome button").click();
  await browser.waitUntil(() => browser.$(".onboarding-connect").isExisting(), {
    timeout: 2_000,
    timeoutMsg: "The provider setup step did not open.",
  });
  await browser.$(".onboarding-options button:nth-child(2)").click();
  assert.equal(
    (await browser.$(".onboarding-options button:nth-child(2)").getAttribute("class")).includes(
      "onboarding-option-selected",
    ),
    true,
    "Selecting local inference should visibly preserve that choice.",
  );
  assert.equal(
    await browser.$(".provider-profile-form select").getValue(),
    "ollama",
    "The provider form must follow the selected local inference option.",
  );
  assert.equal(await browser.$(".onboarding-continue").isExisting(), false);
  assert.match(
    await browser.$(".onboarding-caveat").getText(),
    /won’t make a provider request until you send a message/i,
  );
  await saveScreenshot("onboarding-connect.png");

  const modelField = await browser.$(
    '.provider-profile-form input[placeholder="Enter the model ID from your provider"]',
  );
  await modelField.setValue("native-acceptance-model");
  await browser.$('.provider-profile-form button[type="submit"]').click();
  const continueButton = await browser.$(".onboarding-continue");
  await browser.waitUntil(() => continueButton.isExisting(), {
    timeout: 5_000,
    timeoutMsg: "A locally configured model did not enable the onboarding finish action.",
  });
  await continueButton.click();
  await browser.waitUntil(() => browser.$(".sidebar-primary-nav").isExisting(), {
    timeout: 5_000,
    timeoutMsg: "The standalone onboarding flow did not finish.",
  });
  const companion = await browser.$('.assistant-avatar-trigger svg[data-character="softfold"]');
  assert.equal(await companion.isExisting(), true, "The production app should show Softfold.");
  assert.equal(await companion.getAttribute("data-variant"), "velvet");
  assert.equal(await companion.getAttribute("data-state"), "idle");
  assert.match(await companion.getAttribute("aria-label"), /^Mellumi is /);
  const brandCompanion = await browser.$('.sidebar-brand-button svg[data-character="softfold"]');
  assert.equal(await brandCompanion.isExisting(), true, "The sidebar should show the brand character.");
  assert.equal(await brandCompanion.getAttribute("aria-hidden"), "true");
  await saveScreenshot("workspace-chat.png");
});

test("Feed, Ideas, Goals and Library use real state and safe empty states", async () => {
  await clickNavigation("Feed");
  await waitForHeading("feed-title", "Feed");
  await browser.waitUntil(() => browser.$(".surface-empty").isExisting(), {
    timeout: 5_000,
    timeoutMsg: "Feed did not show a real empty or loading state.",
  });
  assert.match(await browser.$(".consumer-surface").getText(), /saved work|caught up/i);
  await saveScreenshot("workspace-feed.png");

  await clickNavigation("Ideas");
  await waitForHeading("ideas-title", "Ideas");
  assert.match(await browser.$(".idea-list").getText(), /Research connectors aren’t enabled/);
  await saveScreenshot("workspace-ideas.png");

  await clickNavigation("Goals");
  await waitForHeading("goals-title", "Goals");
  const titleField = await browser.$('.goal-create-form input[placeholder="For example, learn German"]');
  await titleField.setValue("Native acceptance goal");
  await browser.$('.goal-create-form textarea[placeholder="Add a little context"]').setValue(
    "Created through the packaged desktop app.",
  );
  await browser.$(".goal-create-form button[type=submit]").click();

  const goal = await browser.$(".goal-item");
  await browser.waitUntil(async () => (await goal.getText()).includes("Native acceptance goal"), {
    timeout: 5_000,
    timeoutMsg: "The goal did not persist through the native IPC path.",
  });
  await saveScreenshot("workspace-goals.png");

  const linkChat = await browser.$(".goal-item .goal-link-actions button");
  await browser.waitUntil(() => linkChat.isExisting(), {
    timeout: 5_000,
    timeoutMsg: "The persisted main conversation was not available to link to the goal.",
  });
  await linkChat.click();
  await browser.waitUntil(
    async () => (await browser.$(".goal-item").getText()).includes("Conversation"),
    {
    timeout: 5_000,
    timeoutMsg: "The goal-to-conversation link was not persisted.",
    },
  );

  await clickButtonWithText(".goal-item .goal-actions button", "Pause");
  await browser.waitUntil(
    async () => (await browser.$(".goal-item").getText()).includes("Paused"),
    {
    timeout: 5_000,
    timeoutMsg: "The goal pause transition was not saved.",
    },
  );
  await clickButtonWithText(".goal-item .goal-actions button", "Resume");
  await browser.waitUntil(
    async () => (await browser.$(".goal-item").getText()).includes("Active"),
    {
    timeout: 5_000,
    timeoutMsg: "The goal resume transition was not saved.",
    },
  );

  await clickNavigation("Library");
  await waitForHeading("library-title", "Library");
  await browser.$(".library-header-actions button:last-child").click();
  const artifactTitle = await browser.$(".library-editor input");
  const artifactContent = await browser.$(".library-editor textarea");
  await artifactTitle.setValue("Native saved note");
  await artifactContent.setValue("# Checked locally\n\nThis note crossed desktop IPC.");
  await browser.$(".library-editor button[type=submit]").click();
  await browser.waitUntil(
    async () => (await browser.$(".library-index").getText()).includes("Native saved note"),
    {
      timeout: 5_000,
      timeoutMsg: "The artifact did not persist through the native IPC path.",
    },
  );
  await artifactTitle.setValue("Native saved note updated");
  await artifactContent.setValue(
    "# Checked locally\n\nThis note crossed desktop IPC and was updated.",
  );
  await browser.$(".library-editor button[type=submit]").click();
  await browser.waitUntil(
    async () =>
      (await browser.$(".library-index").getText()).includes("Native saved note updated"),
    {
      timeout: 5_000,
      timeoutMsg: "The artifact update did not persist through the native IPC path.",
    },
  );
  await browser.$(".library-header-actions button:first-child").click();
  await browser.waitUntil(
    async () =>
      (await browser.$(".library-editor textarea").getValue()) ===
      "# Checked locally\n\nThis note crossed desktop IPC and was updated.",
    {
      timeout: 5_000,
      timeoutMsg: "Refreshing the Library did not reload the saved artifact.",
    },
  );
  await saveScreenshot("workspace-library.png");
  await browser.$(".library-delete-action").click();
  await browser.acceptAlert();
  await browser.waitUntil(
    async () => (await browser.$$(".library-index-item")).length === 0,
    {
      timeout: 5_000,
      timeoutMsg: "The artifact delete action did not remove the saved note.",
    },
  );
});

test("settings, connectors, themes and responsive layouts work natively", async () => {
  await clickNavigation("Settings");
  await waitForHeading("settings-title", "Settings");

  assert.equal(await browser.$("#provider-settings-title").isExisting(), true);
  assert.equal(await browser.$("#integrations-title").isExisting(), true);
  const memoryPreference = await browser.$("#include-memory-setting");
  assert.equal(await memoryPreference.isExisting(), true);
  assert.equal(
    await browser.execute(() => document.querySelector("#include-memory-setting").checked),
    true,
    "Saved memory should be included by default.",
  );
  await memoryPreference.click();
  const settingsSaveButton = await browser.$("#save-conversation-preferences");
  await settingsSaveButton.click();
  try {
    await browser.waitUntil(
      async () => (await settingsSaveButton.getText()) === "Save preferences",
      {
        timeout: 5_000,
        timeoutMsg: "The saved-memory preference did not finish saving through desktop IPC.",
      },
    );
  } catch (failure) {
    await saveScreenshot("settings-memory-save-failure.png").catch(() => undefined);
    const diagnostics = await browser
      .execute(() => ({
        saveButtonText:
          document.querySelector("#save-conversation-preferences")?.textContent?.trim() ?? "",
        saveButtonDisabled:
          document.querySelector("#save-conversation-preferences")?.hasAttribute("disabled") ??
          false,
        memoryChecked:
          document.querySelector("#include-memory-setting")?.checked ?? null,
        bodyText: document.body?.innerText?.slice(-1_500) ?? "",
      }))
      .catch(() => ({}));
    await writeFile(
      path.join(artifactsPath, "settings-memory-save-failure.json"),
      JSON.stringify(diagnostics, null, 2),
    );
    throw failure;
  }
  assert.equal(
    await browser.execute(() => document.querySelector("#include-memory-setting").checked),
    false,
  );

  const appearance = await browser.$("#appearance-setting");
  assert.equal(await appearance.isExisting(), true);
  await appearance.selectByAttribute("value", "dark");
  await browser.waitUntil(
    async () => (await browser.$("html").getAttribute("data-theme")) === "dark",
    { timeout: 2_000, timeoutMsg: "Dark appearance was not applied." },
  );
  assert.equal(
    await browser.execute(() => getComputedStyle(document.documentElement).backgroundColor),
    "rgb(32, 32, 35)",
  );
  await saveScreenshot("workspace-settings-dark.png");

  await appearance.selectByAttribute("value", "light");
  await browser.waitUntil(
    async () => (await browser.$("html").getAttribute("data-theme")) === "light",
    { timeout: 2_000, timeoutMsg: "Light appearance was not applied." },
  );

  await browser.setWindowSize(1280, 800);
  const wide = await browser.execute(() => ({
    width: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
  }));
  assert.ok(wide.documentWidth <= wide.width, `Wide layout overflow: ${JSON.stringify(wide)}.`);
  await saveScreenshot("workspace-settings-wide.png");

  await browser.setWindowSize(320, 700);
  const narrow = await browser.execute(() => ({
    width: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
  }));
  assert.ok(narrow.width <= 400, `The native window did not reach a narrow viewport: ${narrow.width}.`);
  assert.ok(
    narrow.documentWidth <= narrow.width,
    `Narrow layout overflow: ${JSON.stringify(narrow)}.`,
  );
  await saveScreenshot("workspace-settings-narrow.png");
  await browser.setWindowSize(800, 600);
});

test("the collapsible sidebar and side-chat lifecycle stay keyboard-addressable", async () => {
  await browser.setWindowSize(1280, 800);
  const collapse = await browser.$('button[aria-label="Collapse sidebar"]');
  assert.equal(await collapse.isExisting(), true);
  await collapse.click();
  await browser.waitUntil(
    () => browser.$('button[aria-label="Expand sidebar"]').isExisting(),
    { timeout: 2_000, timeoutMsg: "The sidebar did not collapse." },
  );
  assert.equal(await browser.$('.sidebar-nav-item[aria-label="Goals"]').isExisting(), true);
  await browser.$('button[aria-label="Expand sidebar"]').click();
  await browser.keys("Enter");
  await browser.waitUntil(
    () => browser.$('button[aria-label="Expand sidebar"]').isExisting(),
    { timeout: 2_000, timeoutMsg: "Keyboard activation did not collapse the sidebar." },
  );
  await browser.$('button[aria-label="Expand sidebar"]').click();

  const newChat = await browser.$('button[aria-label="Create side chat"]');
  await newChat.click();
  const sideChat = await browser.$('.sidebar-chat-item[aria-label="New conversation"]');
  await browser.waitUntil(() => sideChat.isExisting(), {
    timeout: 5_000,
    timeoutMsg: "A side chat was not saved through the native backend.",
  });
  await browser.waitUntil(() => browser.$(".conversation-overflow > summary").isExisting(), {
    timeout: 5_000,
    timeoutMsg: "Side-chat actions did not appear.",
  });

  await browser.$(".conversation-overflow > summary").click();
  const actionButtons = await browser.$$(".conversation-overflow-menu button");
  let rename;
  for (const button of actionButtons) {
    if ((await button.getText()) === "Rename") rename = button;
  }
  assert.ok(rename, "The side chat does not expose its rename action.");
  await rename.click();
  const titleInput = await browser.$('.rename-conversation-form input[aria-label="Conversation title"]');
  await titleInput.setValue("Native acceptance chat");
  await browser.$('.rename-conversation-form button[type=submit]').click();

  const renamedChat = await browser.$('.sidebar-chat-item[aria-label="Native acceptance chat"]');
  await browser.waitUntil(() => renamedChat.isExisting(), {
    timeout: 5_000,
    timeoutMsg: "The side-chat rename was not persisted.",
  });
  await browser.$('input[aria-label="Search side chats"]').setValue("Native acceptance");
  assert.equal(await renamedChat.isDisplayed(), true);
  await saveScreenshot("workspace-side-chat.png");

  await browser.$('button[aria-label="Open main chat"]').click();
  await browser.waitUntil(
    () => browser.$(".conversation-actions").isExisting().then((exists) => !exists),
    { timeout: 2_000, timeoutMsg: "The main conversation was not restored." },
  );
  assert.equal(await browser.$(".composer").isExisting(), true);
});
