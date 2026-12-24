import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, "..");
const PORT = Number(process.env.MODEL_SMOKE_PORT || 8799);
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profileDir = await mkdtemp(path.join(os.tmpdir(), "robin-model-smoke-"));
const fixture1 = (await readFile(path.join(HERE, "fixtures", "robin-idle-1x1.png"))).toString("base64");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const requests = [];
const errors = [];
const externalRequests = [];
let serverProcess = null;
let browser = null;

async function serverReady() { try { return (await fetch(`${BASE}/health`)).ok; } catch { return false; } }
async function setValue(page, selector, value, eventName = "input") {
  await page.$eval(selector, (node, val, type) => {
    node.value = val;
    node.dispatchEvent(new Event(type, { bubbles: true }));
  }, value, eventName);
}
function decodeProviderConfig(value) {
  return JSON.parse(Buffer.from(value, "base64").toString("utf-8"));
}

try {
  serverProcess = spawn(process.execPath, ["server.mjs"], { cwd: APP, env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  for (let i = 0; i < 60 && !(await serverReady()); i += 1) await sleep(120);
  if (!(await serverReady())) throw new Error("model manager smoke server did not start");
  browser = await puppeteer.launch({
    executablePath: CHROME, headless: true, userDataDir: profileDir,
    args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars"],
    defaultViewport: { width: 1440, height: 1050, deviceScaleFactor: 1 }
  });
  const page = await browser.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") errors.push(`console: ${message.text()}`); });
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = request.url();
    if (url === `${BASE}/api/generate` && request.method() === "POST") {
      const body = JSON.parse(request.postData());
      requests.push({ body, headers: request.headers() });
      const metadata = {
        providerId: body.provider, providerName: body.provider === "custom" ? "自定义" : "302.ai",
        modelId: body.model, modelName: body.model, grid: body.grid, rows: 1, cols: 1, frames: 1,
        width: 512, height: 512, cellWidth: 512, cellHeight: 512, resolution: "2K", format: "png",
        mime: "image/png", transparent: false, loopClosed: false, alphaAvailable: true, lowColorFrames: false,
        matchReferenceLighting: false, stabilizeMotion: false
      };
      setTimeout(() => request.respond({
        status: 200, contentType: "application/json",
        body: JSON.stringify({
          promptOriginal: body.prompt, promptUsed: body.prompt, finalImageBase64: fixture1, finalMime: "image/png",
          fileName: `sprite-1x1-${requests.length}.png`, warnings: [], metadata
        })
      }).catch(() => {}), 80);
      return;
    }
    if (!url.startsWith(BASE) && !url.startsWith("data:") && !url.startsWith("blob:")) externalRequests.push(url);
    request.continue().catch(() => {});
  });

  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  await page.evaluate(() => { window.__opened = []; window.open = (...args) => { window.__opened.push(args); return null; }; });
  assert.equal(await page.$eval("#activeModelPill", (node) => node.textContent), "302.ai · Nano Banana 3");
  assert.equal(await page.$eval("#activeModelKeyState", (node) => node.textContent), "Key 未配置");
  assert.equal(await page.$("#apiKeyInput"), null, "topbar quick key input removed");
  assert.equal(await page.$("#keySaved"), null, "topbar saved tag removed");
  assert.equal(await page.$("#clearKeyButton"), null, "topbar clear button removed");
  assert.equal(await page.$("#referenceUseButton"), null, "text-only reference action removed");

  // 0) Missing key: clicking Generate opens the manager on the active tab, focuses AppKey, and sends nothing.
  await setValue(page, "#promptInput", "缺少 Key 测试");
  await page.click('[data-grid="1x1"]');
  await page.click("#generateButton");
  await page.waitForFunction(() => !document.querySelector("#modelOverlay").classList.contains("hidden"));
  assert.equal(requests.length, 0, "missing key must not send a generation request");
  assert.equal(await page.$eval('#modelTabs [data-provider-id="302"]', (node) => node.classList.contains("is-selected") && node.classList.contains("is-effective")), true);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "modelField_302_apiKey");
  assert.match(await page.$eval("#modelPanelHint", (node) => node.innerText), /尚未配置 302\.ai 的 AppKey/);
  assert.match(await page.$eval("#statusText", (node) => node.innerText), /尚未配置 302\.ai/);
  await page.click("#modelClose");
  console.log("PASS missing key auto-opens manager on active tab, focuses AppKey, explains where to configure, no request sent");

  // 1) Open defaults to the effective provider tab, gold badge, exactly Top 10 models.
  await page.click("#openModelManagerButton");
  await page.waitForFunction(() => !document.querySelector("#modelOverlay").classList.contains("hidden"));
  assert.deepEqual(await page.$$eval("#modelTabs .model-tab strong", (nodes) => nodes.map((node) => node.textContent)), ["302.ai", "Seedream", "可灵", "自定义"]);
  assert.equal(await page.$eval('#modelTabs [data-provider-id="302"]', (node) => node.classList.contains("is-selected") && node.classList.contains("is-effective")), true);
  assert.equal(await page.$eval('#modelTabs [data-provider-id="302"] .model-effective-badge', (node) => getComputedStyle(node).display !== "none"), true);
  assert.equal(await page.$eval('#modelTabs [data-provider-id="seedream"]', (node) => node.classList.contains("is-effective") || node.classList.contains("is-selected")), false);
  assert.deepEqual(await page.$$eval("#modelList .model-choice", (nodes) => nodes.map((node) => node.dataset.modelChoice)), [
    "gpt-image-2.6-sunburst", "nano-banana-3", "mai-image-2.7", "flux-3.1-fast", "kling-image-4.0",
    "grok-imagine-image-2.0", "seedream-5.5", "muse-image", "qwen-image-3.0-pro", "minimax-h3-image"
  ]);
  assert.equal(await page.$eval('#modelList [data-model-choice="nano-banana-3"]', (node) => node.classList.contains("is-selected")), true);
  assert.match(await page.$eval('#modelList [data-model-choice="nano-banana-3"]', (node) => node.innerText), /当前生效/);
  assert.match(await page.$eval("#modelListCount", (node) => node.textContent), /10 \/ 10 · 仅能力榜 Top 10/);
  await page.click("#modelKeyLinkButton");
  assert.equal(await page.evaluate(() => window.__opened[0][0]), "https://302.ai/");
  console.log("PASS open lands on effective provider; active badge; 302 page shows exactly Top 10");

  // 2) Dynamic official-provider fields + custom model textarea.
  await page.click('#modelTabs [data-provider-id="seedream"]');
  assert.equal(await page.$eval('#modelTabs [data-provider-id="302"]', (node) => node.classList.contains("is-effective")), true);
  assert.equal(await page.$eval('#modelTabs [data-provider-id="seedream"]', (node) => node.classList.contains("is-selected")), true);
  assert.equal(await page.$eval('#modelFields [data-model-field="apiKey"]', (node) => node.closest(".model-field").innerText.includes("方舟 API Key")), true);
  assert.equal(await page.$$eval("#modelList .model-choice", (nodes) => nodes.length), 1);
  await setValue(page, "#modelField_seedream_apiKey", "ark-test-key");
  assert.match(await page.$eval("#modelFields .model-key-status-row", (node) => node.innerText), /Key 已保存到本机/);
  await page.click('.model-clear-key[data-clear-provider-key="seedream"]');
  assert.equal(await page.$eval("#modelField_seedream_apiKey", (node) => node.value), "");
  assert.match(await page.$eval("#modelFields .model-key-status-row", (node) => node.innerText), /尚未填写 API Key/);
  assert.match(await page.$eval("#modelPanelHint", (node) => node.innerText), /已清除 Seedream 的 API Key/);
  await setValue(page, "#modelField_seedream_apiKey", "ark-test-key");
  await page.click('#modelTabs [data-provider-id="kling"]');
  assert.equal(await page.$eval("#modelField_kling_region", (node) => node.tagName), "SELECT");
  assert.equal(await page.$eval('#modelField_kling_region option[value="sg"]', (node) => Boolean(node)), true);
  await page.select("#modelField_kling_region", "sg");
  await setValue(page, "#modelField_kling_apiKey", "kling-test-key");
  await page.click('#modelTabs [data-provider-id="custom"]');
  assert.equal(await page.$eval("#modelField_custom_baseUrl", (node) => node.type), "url");
  assert.equal(await page.$eval("#modelField_custom_modelsText", (node) => node.tagName), "TEXTAREA");
  await setValue(page, "#modelField_custom_baseUrl", "https://gateway.example/v1");
  await setValue(page, "#modelField_custom_apiKey", "custom-test-key");
  await setValue(page, "#modelField_custom_modelsText", "gpt-image-1\nmy-model");
  await page.waitForFunction(() => document.querySelectorAll("#modelList .model-choice").length === 2);
  await page.$eval('#modelList [data-model-choice="my-model"] input', (node) => node.click());
  await page.waitForFunction(() => document.querySelector('#modelList [data-model-choice="my-model"]').classList.contains("is-selected"));
  console.log("PASS dynamic fields: Seedream key, Kling region+key, custom baseURL+key+model IDs");

  // 3) Apply custom model, reopen defaults to custom, then apply a 302 model.
  await page.click("#applyModelButton");
  await page.waitForFunction(() => document.querySelector("#modelOverlay").classList.contains("hidden"));
  assert.equal(await page.$eval("#activeModelPill", (node) => node.textContent), "自定义 · my-model");
  assert.equal(await page.$eval("#activeModelKeyState", (node) => node.textContent), "Key 已配置");
  assert.equal(await page.$eval("#uploadRefButton", (node) => node.disabled), false);
  await page.click("#openModelManagerButton");
  await page.waitForFunction(() => !document.querySelector("#modelOverlay").classList.contains("hidden"));
  assert.equal(await page.$eval('#modelTabs [data-provider-id="custom"]', (node) => node.classList.contains("is-effective") && node.classList.contains("is-selected")), true);
  assert.equal(await page.$eval("#modelField_custom_baseUrl", (node) => node.value), "https://gateway.example/v1");
  assert.equal(await page.$eval('#modelList [data-model-choice="my-model"]', (node) => node.classList.contains("is-selected")), true);
  await page.click('#modelTabs [data-provider-id="302"]');
  assert.equal(await page.$eval('#modelTabs [data-provider-id="custom"]', (node) => node.classList.contains("is-effective")), true);
  await page.$eval('#modelList [data-model-choice="gpt-image-2.6-sunburst"] input', (node) => node.click());
  await setValue(page, "#modelField_302_apiKey", "sk-302-model-test");
  await page.click("#applyModelButton");
  await page.waitForFunction(() => document.querySelector("#modelOverlay").classList.contains("hidden"));
  assert.equal(await page.$eval("#activeModelPill", (node) => node.textContent), "302.ai · GPT Image 2.6 Sunburst");
  assert.equal(await page.$eval("#activeModelKeyState", (node) => node.textContent), "Key 已配置");
  assert.equal(await page.$eval("#uploadRefButton", (node) => node.disabled), false, "GPT Image 2.6 now allows reference upload");
  console.log("PASS apply custom then GPT 2.6; effective badge follows active provider; capability updates top controls");

  // 4) Generate through the real UI with mock response for custom and 302 and inspect request snapshots.
  await page.click('[data-grid="1x1"]');
  await setValue(page, "#promptInput", "模型接口测试 A");
  await page.click("#openModelManagerButton");
  await page.waitForFunction(() => !document.querySelector("#modelOverlay").classList.contains("hidden"));
  await page.click('#modelTabs [data-provider-id="custom"]');
  await page.click("#applyModelButton");
  await page.waitForFunction(() => document.querySelector("#modelOverlay").classList.contains("hidden"));
  await page.click("#generateButton");
  await page.waitForFunction(() => document.querySelectorAll("#journalGrid .journal-card").length === 1, { timeout: 20000 });
  const customReq = requests[0];
  assert.equal(customReq.body.provider, "custom");
  assert.equal(customReq.body.model, "my-model");
  assert.equal(customReq.headers["x-302-key"], undefined);
  assert.deepEqual(decodeProviderConfig(customReq.headers["x-provider-config"]), { apiKey: "custom-test-key", region: "", baseUrl: "https://gateway.example/v1" });
  assert.equal(await page.$eval("#activeModelPill", (node) => node.textContent), "自定义 · my-model");

  await page.click("#openModelManagerButton");
  await page.waitForFunction(() => !document.querySelector("#modelOverlay").classList.contains("hidden"));
  await page.click('#modelTabs [data-provider-id="302"]');
  await page.$eval('#modelList [data-model-choice="gpt-image-2.6-sunburst"] input', (node) => node.click());
  await page.click("#applyModelButton");
  await page.waitForFunction(() => document.querySelector("#modelOverlay").classList.contains("hidden"));
  await setValue(page, "#promptInput", "模型接口测试 B");
  await page.click("#generateButton");
  await page.waitForFunction(() => document.querySelectorAll("#journalGrid .journal-card").length === 2, { timeout: 20000 });
  const gptReq = requests[1];
  assert.equal(gptReq.body.provider, "302");
  assert.equal(gptReq.body.model, "gpt-image-2.6-sunburst");
  assert.equal(gptReq.headers["x-302-key"], "sk-302-model-test");
  assert.equal(gptReq.headers["x-provider-config"], undefined);
  assert.equal(await page.$eval("#activeModelPill", (node) => node.textContent), "302.ai · GPT Image 2.6 Sunburst");
  console.log("PASS generation routes provider/model; 302 uses x-302-key, custom uses x-provider-config; both save results");

  // 5) Reload: active provider/model and per-provider drafts/keys survive; manager opens on active tab.
  await page.reload({ waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  assert.equal(await page.$eval("#activeModelPill", (node) => node.textContent), "302.ai · GPT Image 2.6 Sunburst");
  assert.equal(await page.$eval("#activeModelKeyState", (node) => node.textContent), "Key 已配置");
  await page.click("#openModelManagerButton");
  await page.waitForFunction(() => !document.querySelector("#modelOverlay").classList.contains("hidden"));
  assert.equal(await page.$eval('#modelTabs [data-provider-id="302"]', (node) => node.classList.contains("is-selected") && node.classList.contains("is-effective")), true);
  assert.equal(await page.$eval('#modelList [data-model-choice="gpt-image-2.6-sunburst"] input', (node) => node.checked), true);
  assert.equal(await page.$eval("#modelField_302_apiKey", (node) => node.value), "sk-302-model-test");
  await page.click('#modelTabs [data-provider-id="seedream"]');
  assert.equal(await page.$eval("#modelField_seedream_apiKey", (node) => node.value), "ark-test-key");
  await page.click('#modelTabs [data-provider-id="kling"]');
  assert.equal(await page.$eval("#modelField_kling_region", (node) => node.value), "sg");
  assert.equal(await page.$eval("#modelField_kling_apiKey", (node) => node.value), "kling-test-key");
  await page.click('#modelTabs [data-provider-id="custom"]');
  assert.equal(await page.$eval("#modelField_custom_baseUrl", (node) => node.value), "https://gateway.example/v1");
  assert.equal(await page.$eval("#modelField_custom_modelsText", (node) => node.value), "gpt-image-1\nmy-model");
  assert.equal(await page.$eval("#modelField_custom_apiKey", (node) => node.value), "custom-test-key");
  console.log("PASS reload restores active model and per-provider secrets/fields; manager opens at effective tab");

  // 6) Clearing the active 302 key must survive browser autofill and reloads.
  // The reported case had Chrome autofill styling on the password field.
  // Simulate the password manager filling a replacement input if the form is
  // remounted; clearing must instead update the existing input in place.
  await page.click('#modelTabs [data-provider-id="302"]');
  await page.click("#modelField_302_apiKey");
  await page.keyboard.press("End");
  await page.keyboard.type("-edited");
  const edited302Key = "sk-302-model-test-edited";
  assert.equal(await page.$eval("#modelField_302_apiKey", (node) => node.value), edited302Key);
  assert.equal(await page.$eval("#modelField_302_apiKey", (node) => node.autocomplete), "new-password");
  await page.evaluate((autofilledKey) => {
    const root = document.querySelector("#modelFields");
    const selector = "#modelField_302_apiKey";
    window.__autofillInjected = 0;
    window.__beforeClearInput = document.querySelector(selector);
    const observer = new MutationObserver(() => {
      const input = document.querySelector(selector);
      if (input && input !== window.__autofillSeenInput) {
        window.__autofillSeenInput = input;
        if (!input.value) {
          input.value = autofilledKey;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          window.__autofillInjected += 1;
        }
      }
    });
    window.__autofillSeenInput = window.__beforeClearInput;
    observer.observe(root, { childList: true, subtree: true });
    window.__autofillObserver = observer;
  }, edited302Key);
  await page.click('.model-clear-key[data-clear-provider-key="302"]');
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(await page.$eval("#modelField_302_apiKey", (node) => node.value), "");
  assert.equal(await page.evaluate(() => window.__autofillInjected), 0, "clear must not remount the password field and invite autofill");
  assert.equal(await page.evaluate(() => document.querySelector("#modelField_302_apiKey") === window.__beforeClearInput), true);
  assert.equal(await page.$eval("#activeModelKeyState", (node) => node.textContent), "Key 未配置");
  assert.match(await page.$eval("#modelFields .model-key-status-row", (node) => node.innerText), /尚未填写 API Key/);
  assert.match(await page.$eval("#modelPanelHint", (node) => node.innerText), /已清除 302\.ai 的 API Key/);
  assert.equal(await page.$eval("#modelFields .model-clear-key", (node) => node.disabled), true);
  const clearedStorage = await page.evaluate(() => ({
    legacy: localStorage.getItem("302-api-key"),
    configs: JSON.parse(localStorage.getItem("robin-provider-configs-v1") || "{}")
  }));
  assert.equal(clearedStorage.legacy, null, "legacy 302 key mirror must be removed");
  assert.equal(clearedStorage.configs["302"].apiKey, "", "stored 302 key must be cleared");
  await page.click("#modelClose");
  await page.reload({ waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  assert.equal(await page.$eval("#activeModelPill", (node) => node.textContent), "302.ai · GPT Image 2.6 Sunburst");
  assert.equal(await page.$eval("#activeModelKeyState", (node) => node.textContent), "Key 未配置");
  await page.click("#openModelManagerButton");
  await page.waitForFunction(() => !document.querySelector("#modelOverlay").classList.contains("hidden"));
  assert.equal(await page.$eval("#modelField_302_apiKey", (node) => node.value), "");
  assert.match(await page.$eval("#modelFields .model-key-status-row", (node) => node.innerText), /尚未填写 API Key/);
  assert.equal(await page.$eval("#modelFields .model-clear-key", (node) => node.disabled), true);
  console.log("PASS clearing active 302 key survives password-manager autofill, closes/reopens, and persists after reload");

  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  assert.equal(JSON.stringify(requests).includes("ark-test-key"), false, "non-selected provider keys are not sent");
  console.log("PASS no page errors, no external network, no cross-provider credential leakage");
} finally {
  if (browser) await browser.close().catch(() => {});
  if (serverProcess) serverProcess.kill();
  await rm(profileDir, { recursive: true, force: true });
}
