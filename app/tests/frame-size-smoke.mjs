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
const PORT = Number(process.env.FRAME_SIZE_SMOKE_PORT || 8798);
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profileDir = await mkdtemp(path.join(os.tmpdir(), "robin-frame-size-profile-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const GRID = {
  "1x1": { rows: 1, cols: 1 },
  "2x2": { rows: 2, cols: 2 },
  "2x3": { rows: 2, cols: 3 },
  "2x4": { rows: 2, cols: 4 },
  "3x3": { rows: 3, cols: 3 }
};
const sheets = new Map();
const requests = [];
const errors = [];
const externalRequests = [];
let serverProcess = null;
let browser = null;

function sheetFor(gridKey, frameSize) {
  const key = `${gridKey}@${frameSize}`;
  if (!sheets.has(key)) {
    const { rows, cols } = GRID[gridKey];
    sheets.set(key, makeTransparentSheet({ rows, cols, cellSize: frameSize, margin: Math.max(3, Math.round(frameSize * 0.12)) }));
  }
  return sheets.get(key);
}

async function serverReady() {
  try { return (await fetch(`${BASE}/health`)).ok; } catch { return false; }
}

async function setValue(page, selector, value, eventName = "input") {
  await page.$eval(selector, (node, val, type) => {
    node.value = val;
    node.dispatchEvent(new Event(type, { bubbles: true }));
  }, value, eventName);
}

async function historyCount(page) {
  return page.$$eval("#journalGrid .journal-card", (nodes) => nodes.length);
}

async function waitHistory(page, count) {
  await page.waitForFunction((expected) => document.querySelectorAll("#journalGrid .journal-card").length === expected, { timeout: 30000 }, count);
}

try {
  serverProcess = spawn(process.execPath, ["server.mjs"], { cwd: APP, env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  for (let i = 0; i < 60 && !(await serverReady()); i += 1) await sleep(120);
  if (!(await serverReady())) throw new Error("frame size smoke server did not start");
  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: profileDir,
    args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars"],
    defaultViewport: { width: 1440, height: 1150, deviceScaleFactor: 1 }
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
      const grid = GRID[body.grid];
      const n = body.frameSize;
      const image = sheetFor(body.grid, n);
      const rows = grid.rows;
      const cols = grid.cols;
      const metadata = {
        grid: body.grid,
        rows,
        cols,
        frames: rows * cols,
        width: cols * n,
        height: rows * n,
        cellWidth: n,
        cellHeight: n,
        frameSize: n,
        sourceCellWidth: n,
        sourceCellHeight: n,
        frameResampling: { requested: true, mode: "fit", outputCellWidth: n, outputCellHeight: n },
        resolution: "2K",
        format: "png",
        mime: "image/png",
        transparent: true,
        loopClosed: body.grid !== "1x1" && body.loopClosure !== false,
        alphaAvailable: true,
        lowColorFrames: Boolean(body.lowColorFrames),
        matchReferenceLighting: Boolean(body.matchReferenceLighting),
        providerId: body.provider,
        providerName: "302.ai",
        modelId: body.model,
        modelName: "Nano Banana 3",
        stabilizeMotion: Boolean(body.stabilizeMotion)
      };
      setTimeout(() => request.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          promptOriginal: body.prompt,
          promptUsed: body.prompt,
          finalImageBase64: image.toString("base64"),
          finalMime: "image/png",
          fileName: `sprite-${body.grid}-mock-size-${requests.length}.png`,
          warnings: [],
          metadata
        })
      }).catch(() => {}), 50);
      return;
    }
    if (!url.startsWith(BASE) && !url.startsWith("data:") && !url.startsWith("blob:")) externalRequests.push(url);
    request.continue().catch(() => {});
  });

  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  assert.equal(await page.$eval("#frameSizeInput", (node) => node.value), "256");
  assert.equal(await page.$eval("#frameSizeEcho", (node) => node.textContent), "256");
  assert.equal(await page.$eval("#singleFrameSizeRow", (node) => node.classList.contains("hidden")), false);
  await page.click("#openModelManagerButton");
  await setValue(page, "#modelField_302_apiKey", "sk-frame-size-smoke-only");
  await page.click("#applyModelButton");
  await page.waitForFunction(() => document.querySelector("#modelOverlay").classList.contains("hidden"));

  // Single mode: invalid n is blocked before any request; valid n is sent, displayed and stored.
  await page.click('[data-grid="1x1"]');
  assert.equal(await page.$eval("#frameSizeInput", (node) => node.value), "1024", "untouched 1x1 should default to 1024");
  assert.equal(await page.$eval("#frameSizeEcho", (node) => node.textContent), "1024");
  await setValue(page, "#promptInput", "单帧尺寸约束测试");
  await setValue(page, "#frameSizeInput", "31");
  await page.click("#generateButton");
  await page.waitForFunction(() => document.querySelector("#statusText").classList.contains("is-error"));
  assert.equal(requests.length, 0);
  assert.match(await page.$eval("#statusText", (node) => node.innerText), /32–2048/);
  assert.equal(await page.$eval("#frameSizeInput", (node) => node.classList.contains("is-invalid")), true);
  assert.equal(await page.evaluate(() => document.activeElement?.id), "frameSizeInput");
  await setValue(page, "#frameSizeInput", "300");
  assert.equal(await page.$eval("#frameSizeEcho", (node) => node.textContent), "300");
  assert.equal(await page.$eval("#frameSizeInput", (node) => node.classList.contains("is-invalid")), false);
  await page.click("#generateButton");
  await waitHistory(page, 1);
  await page.waitForFunction(() => document.querySelector("#statusText").classList.contains("is-success"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.frameSize, 300);
  assert.equal(requests[0].body.grid, "1x1");
  assert.match(await page.$eval("#specText", (node) => node.textContent), /单帧 300 × 300 px/);
  assert.match(await page.$eval("#screenChips", (node) => node.innerText), /单帧 300×300/);
  await page.click('[data-grid="2x2"]');
  assert.equal(await page.$eval("#frameSizeInput", (node) => node.value), "300", "a manually edited size is kept when switching layout");
  await page.click('[data-grid="1x1"]');
  assert.equal(await page.$eval("#frameSizeInput", (node) => node.value), "300");

  // Action commission: four independent inputs; only filled tasks are submitted with their own n.
  await page.click('[data-mode="actions"]');
  await page.waitForFunction(() => document.querySelectorAll("#taskList .task-card").length === 4);
  assert.equal(await page.$eval("#singleFrameSizeRow", (node) => node.classList.contains("hidden")), true);
  assert.deepEqual(await page.$$eval("#taskList .task-card input[data-opt-size]", (nodes) => nodes.map((node) => node.value)), ["256", "256", "256", "256"]);
  await page.$eval('#taskList .task-card[data-prompt-key="attack"] input[data-opt-grid="1x1"]', (node) => node.click());
  await page.waitForFunction(() => document.querySelector('#taskList .task-card[data-prompt-key="attack"] input[data-opt-size]').value === "1024");
  assert.equal(await page.$eval('#taskList .task-card[data-prompt-key="attack"] [data-size-echo="attack"]', (node) => node.textContent), "1024");
  await page.$eval('#taskList .task-card[data-prompt-key="attack"] input[data-opt-grid="3x3"]', (node) => node.click());
  await page.waitForFunction(() => document.querySelector('#taskList .task-card[data-prompt-key="attack"] input[data-opt-size]').value === "256");
  await setValue(page, '#taskList textarea[data-prompt-key="attack"]', "攻击动作测试");
  await setValue(page, '#taskList textarea[data-prompt-key="hit"]', "受击动作测试");
  await setValue(page, '#taskList .task-card[data-prompt-key="attack"] input[data-opt-size]', "128");
  await setValue(page, '#taskList .task-card[data-prompt-key="hit"] input[data-opt-size]', "96");
  await setValue(page, '#taskList .task-card[data-prompt-key="move"] input[data-opt-size]', "10");
  await page.click("#generateButton");
  await waitHistory(page, 3);
  await page.waitForFunction(() => document.querySelector("#statusText").classList.contains("is-success"));
  assert.equal(requests.length, 3);
  assert.deepEqual(requests.slice(1).map((item) => item.body.frameSize), [128, 96]);
  assert.deepEqual(requests.slice(1).map((item) => item.body.prompt), ["攻击动作测试", "受击动作测试"]);

  // Direction commission: five independent inputs and its own request snapshot.
  await page.click('[data-mode="directions"]');
  await page.waitForFunction(() => document.querySelectorAll("#taskList .task-card").length === 5);
  assert.deepEqual(await page.$$eval("#taskList .task-card input[data-opt-size]", (nodes) => nodes.map((node) => node.value)), ["256", "256", "256", "256", "256"]);
  await setValue(page, '#taskList textarea[data-prompt-key="left"]', "向左移动尺寸测试");
  await setValue(page, '#taskList .task-card[data-prompt-key="left"] input[data-opt-size]', "160");
  await page.click("#generateButton");
  await waitHistory(page, 4);
  await page.waitForFunction(() => document.querySelector("#statusText").classList.contains("is-success"));
  assert.equal(requests.length, 4);
  assert.equal(requests[3].body.frameSize, 160);
  assert.equal(requests[3].body.prompt, "向左移动尺寸测试");

  // Per-task values survive mode switches; invalid values on skipped empty tasks never block submission.
  await page.click('[data-mode="actions"]');
  await page.waitForFunction(() => document.querySelectorAll("#taskList .task-card").length === 4);
  assert.deepEqual(await page.$$eval("#taskList .task-card input[data-opt-size]", (nodes) => nodes.map((node) => node.value)), ["128", "96", "10", "256"]);
  await page.click('[data-mode="single"]');
  assert.equal(await page.$eval("#frameSizeInput", (node) => node.value), "300");
  assert.equal(await page.$eval("#singleFrameSizeRow", (node) => node.classList.contains("hidden")), false);

  const stored = await page.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("robin-pictures-dream-atelier");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise((resolve, reject) => {
      const request = database.transaction("results", "readonly").objectStore("results").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.close();
    return records.map((record) => ({ prompt: record.prompt, frameSize: record.config.frameSize, metaSize: record.metadata.frameSize }));
  });
  assert.deepEqual(stored.map((record) => record.frameSize).sort((a, b) => a - b), [96, 128, 160, 300]);
  assert.ok(stored.every((record) => record.frameSize === record.metaSize));

  // Reload restores each result's saved frameSize from its own snapshot.
  await page.reload({ waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  await waitHistory(page, 4);
  assert.equal(await page.$eval("#frameSizeInput", (node) => node.value), "256", "fresh page single mode starts at 3x3 default 256");
  await page.click("#journalGrid .journal-card:last-child");
  await page.waitForFunction(() => /已从浏览器本机恢复/.test(document.querySelector("#statusText").innerText), { timeout: 15000 });
  assert.match(await page.$eval("#specText", (node) => node.textContent), /单帧 300 × 300 px/);

  assert.equal(requests.every((item) => /^\d+$/.test(String(item.body.frameSize))), true);
  assert.equal(JSON.stringify(requests.map((item) => item.body)).includes("sk-frame-size-smoke-only"), false, "fake API key never enters request bodies");
  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  console.log("PASS frameSize defaults 256; untouched 1x1 auto-switches to 1024 and back; manual sizes survive layout/mode switches");
  console.log("PASS invalid n blocks before any request; valid 300/128/96/160 snapshots are sent, displayed, stored and restored");
  console.log("PASS no page errors, no external network, no API key in request bodies");
} finally {
  if (browser) await browser.close().catch(() => {});
  if (serverProcess) serverProcess.kill();
  await rm(profileDir, { recursive: true, force: true });
}
