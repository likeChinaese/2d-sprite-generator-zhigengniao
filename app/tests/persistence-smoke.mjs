import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { makeTransparentSheet } from "./helpers.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, "..");
const PORT = Number(process.env.PERSISTENCE_TEST_PORT || 8790);
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profileDir = await mkdtemp(path.join(os.tmpdir(), "robin-persistence-profile-"));
const mockPng = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 512, margin: 80 });
const mockBase64 = mockPng.toString("base64");
const mockMetadata = {
  grid: "1x1",
  rows: 1,
  cols: 1,
  frames: 1,
  width: 512,
  height: 512,
  cellWidth: 512,
  cellHeight: 512,
  resolution: "2K",
  format: "png",
  mime: "image/png",
  transparent: true,
  loopClosed: false,
  alphaAvailable: true,
  lowColorFrames: false,
  matchReferenceLighting: false
};
const mockPayload = {
  promptOriginal: "持久化测试单帧",
  promptUsed: "TECHNICAL TEST\n持久化测试单帧",
  finalImageBase64: mockBase64,
  finalMime: "image/png",
  fileName: "sprite-1x1-mock-persist.png",
  warnings: [],
  metadata: mockMetadata
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pageErrors = [];
const externalRequests = [];
let submitted = 0;

async function serverReady() {
  try {
    return (await fetch(`${BASE}/health`)).ok;
  } catch {
    return false;
  }
}

let serverProcess = null;
async function startServer() {
  if (await serverReady()) return;
  serverProcess = spawn(process.execPath, ["server.mjs"], {
    cwd: APP,
    env: { ...process.env, PORT: String(PORT) },
    stdio: "ignore"
  });
  for (let i = 0; i < 60 && !(await serverReady()); i += 1) await sleep(150);
  if (!(await serverReady())) throw new Error("Persistence test could not start the local server");
}

async function stopServer() {
  if (!serverProcess) return;
  serverProcess.kill();
  serverProcess = null;
  for (let i = 0; i < 30 && await serverReady(); i += 1) await sleep(100);
  assert.equal(await serverReady(), false, "local server should be stopped for restart persistence check");
}

function wirePage(page) {
  page.on("pageerror", (error) => pageErrors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(`console: ${message.text()}`);
  });
}

async function openApp(browser) {
  const page = await browser.newPage();
  wirePage(page);
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = request.url();
    if (url === `${BASE}/api/generate` && request.method() === "POST") {
      submitted += 1;
      setTimeout(() => {
        request.respond({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(mockPayload)
        }).catch(() => {});
      }, 60);
      return;
    }
    if (!url.startsWith(BASE) && !url.startsWith("data:") && !url.startsWith("blob:")) externalRequests.push(url);
    request.continue().catch(() => {});
  });
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function launchBrowser() {
  return puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: profileDir,
    args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars"],
    defaultViewport: { width: 1440, height: 1100, deviceScaleFactor: 1 }
  });
}

async function setValue(page, selector, value, eventName = "input") {
  await page.$eval(selector, (node, val, type) => {
    node.value = val;
    node.dispatchEvent(new Event(type, { bubbles: true }));
  }, value, eventName);
}

async function configureActiveProviderKey(page, key) {
  await page.click("#openModelManagerButton");
  await page.waitForFunction(() => !document.querySelector("#modelOverlay").classList.contains("hidden"));
  const providerId = await page.$eval("#modelTabs .model-tab.is-selected", (node) => node.dataset.providerId);
  await setValue(page, `#modelField_${providerId}_apiKey`, key);
  await page.click("#applyModelButton");
  await page.waitForFunction(() => document.querySelector("#modelOverlay").classList.contains("hidden"));
}

async function readDb(page) {
  return page.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("robin-pictures-dream-atelier");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const readStore = (name) => new Promise((resolve, reject) => {
      const request = database.transaction(name, "readonly").objectStore(name).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await readStore("results");
    const assets = await readStore("assets");
    database.close();
    return {
      records: records.map((record) => {
        const { thumbnailDataUrl, ...meta } = record;
        return { ...meta, hasThumbnail: thumbnailDataUrl.startsWith("data:image/png;base64,") };
      }),
      assets: assets.map((asset) => ({ id: asset.id, size: asset.blob.size, type: asset.blob.type }))
    };
  });
}

async function historyCount(page) {
  return page.$$eval("#journalGrid .journal-card", (nodes) => nodes.length);
}

async function waitHistory(page, count) {
  await page.waitForFunction((expected) => document.querySelectorAll("#journalGrid .journal-card").length === expected, { timeout: 30000 }, count);
}

let browser;
try {
  await startServer();
  browser = await launchBrowser();
  let page = await openApp(browser);

  // 1. Fresh profile: no pre-seeded or automatically imported results.
  assert.equal(await historyCount(page), 0);
  assert.match(await page.$eval("#storageStatusText", (node) => node.textContent), /尚未保存成片/);
  assert.equal(await page.$eval("#historyEmpty", (node) => node.classList.contains("hidden")), false);
  assert.equal(await page.$("#importSeedButton"), null, "removed embedded-result import button must stay absent");
  assert.equal(await page.$eval("#clearSavedButton", (node) => node.disabled), true);
  let snapshot = await readDb(page);
  assert.equal(snapshot.records.length, 0);
  assert.equal(snapshot.assets.length, 0);
  console.log("PASS fresh browser profile has an empty persistent library and no embedded-result button");

  // 2. A successful mocked generation is saved automatically with hashed Blob and allow-listed metadata.
  await page.click('[data-mode="single"]');
  await page.click('[data-grid="1x1"]');
  await setValue(page, "#promptInput", "持久化测试单帧");
  await configureActiveProviderKey(page, "sk-e2e-test-only");
  await page.click("#generateButton");
  await waitHistory(page, 1);
  await page.waitForFunction(() => document.querySelector("#statusText").classList.contains("is-success"), { timeout: 15000 });
  assert.equal(await page.$eval("#previewCanvas", (node) => node.hidden), false);
  assert.match(await page.$eval("#specText", (node) => node.textContent), /1 行 × 1 列.*512 × 512 px/);
  assert.equal(submitted, 1);
  snapshot = await readDb(page);
  assert.equal(snapshot.records.length, 1);
  assert.equal(snapshot.assets.length, 1);
  const generated = snapshot.records.find((record) => record.prompt === "持久化测试单帧");
  assert.ok(generated, "generated result record exists");
  assert.equal(generated.key, "single");
  assert.equal(generated.config.grid, "1x1");
  assert.equal(generated.config.matchReferenceLighting, false);
  assert.ok(generated.hasThumbnail && generated.sha256.length === 64 && generated.size > 1000);
  assert.doesNotMatch(JSON.stringify(generated), /sk-e2e-test-only|apiKey|authorization|x-302-key/i);
  assert.match(await page.$eval("#storageStatusText", (node) => node.textContent), /已保存 1 项/);
  console.log("PASS successful generation saves its hashed Blob and metadata automatically; API key never enters IndexedDB");

  // 3. Close browser AND restart the local server; same profile restores the result and history.
  await browser.close();
  browser = null;
  await stopServer();
  await startServer();
  browser = await launchBrowser();
  page = await openApp(browser);
  await waitHistory(page, 1);
  assert.match(await page.$eval("#storageStatusText", (node) => node.textContent), /已保存 1 项/);
  assert.match(await page.$eval("#statusText", (node) => node.innerText), /已从浏览器本机恢复 1 项成片/);
  assert.match(await page.$eval("#specText", (node) => node.textContent), /1 行 × 1 列.*512 × 512 px/);
  assert.equal(await page.$eval("#sceneCaptionTitle", (node) => node.textContent.trim()), "单个委托");
  await page.click('#journalGrid .journal-card[data-result-id]');
  await page.waitForFunction(() => /已从浏览器本机恢复/.test(document.querySelector("#statusText").innerText), { timeout: 15000 });
  assert.equal(await page.$eval("#previewCanvas", (node) => node.hidden), false);
  console.log("PASS closing the browser and restarting the server preserves the result and history card restores it");

  // 4. Clear both stores; reload must stay empty and must not re-import embedded results.
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click("#clearSavedButton");
  await waitHistory(page, 0);
  await page.waitForFunction(() => document.querySelector("#previewCanvas").hidden && document.querySelector("#emptyState").classList.contains("hidden") === false);
  assert.equal(await page.$eval("#clearSavedButton", (node) => node.disabled), true);
  assert.equal(await page.$("#importSeedButton"), null);
  snapshot = await readDb(page);
  assert.equal(snapshot.records.length, 0);
  assert.equal(snapshot.assets.length, 0);
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  await waitHistory(page, 0);
  assert.match(await page.$eval("#storageStatusText", (node) => node.textContent), /尚未保存成片/);
  assert.equal(await page.$eval("#historyEmpty", (node) => node.classList.contains("hidden")), false);
  console.log("PASS clearing removes history and preview and leaves nothing to re-import on reload");

  // 5. Simulated quota failure must not hide the generated result or leave half-written DB rows.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    window.__originalIdbPut = original;
    IDBObjectStore.prototype.put = function putWithQuotaFailure(value) {
      if (this.name === "assets") throw new DOMException("quota test", "QuotaExceededError");
      return original.call(this, value);
    };
  });
  await page.click('[data-grid="1x1"]');
  await setValue(page, "#promptInput", "配额失败仍可预览");
  await page.click("#generateButton");
  await waitHistory(page, 1);
  await page.waitForFunction(() => !document.querySelector("#storageNotice").classList.contains("hidden"), { timeout: 15000 });
  assert.match(await page.$eval("#storageNotice", (node) => node.textContent), /存储空间不足/);
  assert.match(await page.$eval("#statusText", (node) => node.innerText), /未能保存到浏览器/);
  assert.equal(await page.$eval("#previewCanvas", (node) => node.hidden), false);
  assert.match(await page.$eval("#specText", (node) => node.textContent), /512 × 512 px/);
  assert.equal(await page.$eval("#clearSavedButton", (node) => node.disabled), true);
  snapshot = await readDb(page);
  assert.equal(snapshot.records.length, 0, "failed transaction must not leave metadata-only records");
  assert.equal(snapshot.assets.length, 0, "failed transaction must not leave orphan blobs");
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  await waitHistory(page, 0);
  console.log("PASS quota failure keeps the generated preview with a clear warning and writes no partial records");

  assert.equal(submitted, 2);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(externalRequests, []);
  console.log("PASS persistence test used only local data/mocks, had no page errors and no external requests");
} finally {
  if (browser) await browser.close().catch(() => {});
  await stopServer();
  await rm(profileDir, { recursive: true, force: true });
}
