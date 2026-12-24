import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { makeTransparentSheet } from "./helpers.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, "..");
const PORT = Number(process.env.ATLAS_SMOKE_PORT || 8796);
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profileDir = await mkdtemp(path.join(os.tmpdir(), "robin-atlas-profile-"));
const downloadDir = await mkdtemp(path.join(os.tmpdir(), "robin-atlas-downloads-"));
const CELL = 128;
const MARGIN = 24;
const sheet = makeTransparentSheet({ rows: 3, cols: 3, cellSize: CELL, margin: MARGIN });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
const externalRequests = [];
let serverProcess = null;
let browser = null;

function readStoredZip(buffer) {
  const files = new Map();
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    assert.equal(method, 0, "atlas zip should use stored entries");
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString("utf8");
    const start = offset + 30 + nameLength + extraLength;
    files.set(name, buffer.subarray(start, start + size));
    offset = start + size;
  }
  assert.ok(offset > 0, "zip should contain local file entries");
  return files;
}

async function waitForDownload(fileName) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      const info = await stat(path.join(downloadDir, fileName));
      if (info.isFile() && info.size > 0) return await readFile(path.join(downloadDir, fileName));
    } catch {}
    await sleep(100);
  }
  throw new Error(`atlas download did not appear: ${fileName} (have: ${(await readdir(downloadDir)).join(", ")})`);
}

async function setValue(page, selector, value, eventName = "input") {
  await page.$eval(selector, (node, val, type) => {
    node.value = val;
    node.dispatchEvent(new Event(type, { bubbles: true }));
  }, value, eventName);
}

async function serverReady() {
  try { return (await fetch(`${BASE}/health`)).ok; } catch { return false; }
}

try {
  serverProcess = spawn(process.execPath, ["server.mjs"], {
    cwd: APP,
    env: { ...process.env, PORT: String(PORT) },
    stdio: "ignore"
  });
  for (let i = 0; i < 60 && !(await serverReady()); i += 1) await sleep(120);
  if (!(await serverReady())) throw new Error("atlas smoke server did not start");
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
  const cdp = await page.createCDPSession();
  await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = request.url();
    if (url === `${BASE}/api/generate` && request.method() === "POST") {
      const body = JSON.parse(request.postData());
      const metadata = {
        grid: body.grid,
        rows: 3,
        cols: 3,
        frames: 9,
        width: 3 * CELL,
        height: 3 * CELL,
        cellWidth: CELL,
        cellHeight: CELL,
        frameSize: CELL,
        format: "png",
        mime: "image/png",
        transparent: true,
        loopClosed: true,
        alphaAvailable: true,
        stabilizeMotion: false,
        providerId: "302",
        providerName: "302.ai",
        modelId: body.model,
        modelName: "Nano Banana 3"
      };
      setTimeout(() => request.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          promptOriginal: body.prompt,
          promptUsed: body.prompt,
          finalImageBase64: sheet.toString("base64"),
          finalMime: "image/png",
          fileName: "sprite-3x3-atlas-mock.png",
          warnings: [],
          metadata
        })
      }).catch(() => {}), 40);
      return;
    }
    if (!url.startsWith(BASE) && !url.startsWith("data:") && !url.startsWith("blob:")) externalRequests.push(url);
    request.continue().catch(() => {});
  });

  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  await page.click("#openModelManagerButton");
  await setValue(page, "#modelField_302_apiKey", "sk-atlas-smoke-only");
  await page.click("#applyModelButton");
  await page.waitForFunction(() => document.querySelector("#modelOverlay").classList.contains("hidden"));
  await setValue(page, "#promptInput", "Atlas smoke");
  await page.click("#generateButton");
  await page.waitForFunction(() => document.querySelector("#statusText").classList.contains("is-success"), { timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll("#journalGrid .journal-card").length === 1);
  assert.equal(await page.$eval("#downloadAtlasButton", (node) => node.disabled), false);
  assert.equal(await page.$eval("#downloadSheetButton", (node) => node.disabled), false);
  assert.equal(await page.$eval("#downloadFramesButton", (node) => node.disabled), false);

  // Godot: default export uses N-1 frames, loop=true, 12 FPS and auto anchors.
  await page.click("#downloadAtlasButton");
  await page.waitForFunction(() => !document.querySelector("#atlasOverlay").classList.contains("hidden"));
  assert.equal(await page.$eval('input[name="atlasEngine"][value="godot"]', (node) => node.checked), true);
  assert.equal(await page.$eval("#atlasAssetName", (node) => node.value), "sprite-single-3x3");
  assert.equal(await page.$eval("#atlasAnimationName", (node) => node.value), "default");
  assert.equal(await page.$eval("#atlasFps", (node) => node.value), "12");
  assert.equal(await page.$eval("#atlasLoop", (node) => node.checked), true);
  assert.match(await page.$eval("#atlasSummary", (node) => node.textContent), /图集 9 格 → 动画 8 帧/);
  assert.match(await page.$eval("#atlasSummary", (node) => node.textContent), /自动识别 8\/8 帧/);
  assert.match(await page.$eval("#atlasHint", (node) => node.textContent), /不含逐帧 pivot/);
  assert.equal(await page.$eval("#atlasResourcePath", (node) => node.value), "res://sprites/sprite-single-3x3");
  if (process.env.ATLAS_SMOKE_SCREENSHOT) {
    await page.screenshot({ path: process.env.ATLAS_SMOKE_SCREENSHOT, fullPage: false });
  }

  // Invalid names disable export and expose an accessible error.
  await setValue(page, "#atlasAssetName", "bad name");
  assert.equal(await page.$eval("#atlasDownloadButton", (node) => node.disabled), true);
  assert.equal(await page.$eval("#atlasAssetName", (node) => node.getAttribute("aria-invalid")), "true");
  assert.match(await page.$eval("#atlasHint", (node) => node.textContent), /资源名/);

  await setValue(page, "#atlasAssetName", "robin-godot");
  await setValue(page, "#atlasAnimationName", "idle");
  assert.equal(await page.$eval("#atlasResourcePath", (node) => node.value), "res://sprites/robin-godot");
  assert.equal(await page.$eval("#atlasAssetName", (node) => node.getAttribute("aria-invalid")), null);
  assert.equal(await page.$eval("#atlasDownloadButton", (node) => node.disabled), false);
  await page.click("#atlasDownloadButton");
  const godotZip = await waitForDownload("robin-godot-atlas-godot.zip");
  const godotFiles = readStoredZip(godotZip);
  assert.deepEqual([...godotFiles.keys()].sort(), [
    "robin-godot/README.txt",
    "robin-godot/robin-godot.atlas.json",
    "robin-godot/robin-godot.png",
    "robin-godot/robin-godot.tres"
  ].sort());
  const godotDoc = JSON.parse(godotFiles.get("robin-godot/robin-godot.atlas.json").toString("utf8"));
  assert.equal(godotDoc.animations.idle.frames.length, 8);
  assert.equal(godotDoc.animations.idle.loop, true);
  assert.equal(godotDoc.animations.idle.fps, 12);
  assert.equal(godotDoc.frames.idle_01.anchor.x, 0.5);
  assert.equal(godotDoc.frames.idle_01.anchor.y, (CELL - MARGIN) / CELL);
  assert.equal(godotDoc.frames.idle_09, undefined);
  const godotTres = godotFiles.get("robin-godot/robin-godot.tres").toString("utf8");
  assert.match(godotTres, /type="SpriteFrames" load_steps=10 format=3/);
  assert.match(godotTres, /path="res:\/\/sprites\/robin-godot\/robin-godot\.png"/);
  assert.match(godotTres, /"name": &"idle"/);
  assert.match(godotTres, /"loop": true/);
  assert.equal((godotTres.match(/type="AtlasTexture"/g) || []).length, 8);
  const exportedPng = godotFiles.get("robin-godot/robin-godot.png");
  assert.deepEqual([...exportedPng.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(exportedPng.readUInt32BE(16), 3 * CELL);
  assert.equal(exportedPng.readUInt32BE(20), 3 * CELL);

  // Cocos: same canonical frames, native plist, no .tres; loop toggle changes only loop.
  await page.click('input[name="atlasEngine"][value="cocos"]');
  assert.equal(await page.$eval("#atlasResourcePathRow", (node) => node.classList.contains("hidden")), true);
  await setValue(page, "#atlasAssetName", "robin-cocos");
  await setValue(page, "#atlasFps", "10");
  await page.$eval("#atlasLoop", (node) => { node.checked = false; node.dispatchEvent(new Event("change", { bubbles: true })); });
  assert.match(await page.$eval("#atlasSummary", (node) => node.textContent), /100 ms\/帧/);
  assert.match(await page.$eval("#atlasSummary", (node) => node.textContent), /图集 9 格 → 动画 8 帧/);
  await page.click("#atlasDownloadButton");
  const cocosZip = await waitForDownload("robin-cocos-atlas-cocos.zip");
  const cocosFiles = readStoredZip(cocosZip);
  assert.deepEqual([...cocosFiles.keys()].sort(), [
    "robin-cocos/README.txt",
    "robin-cocos/robin-cocos.atlas.json",
    "robin-cocos/robin-cocos.plist",
    "robin-cocos/robin-cocos.png"
  ].sort());
  const cocosDoc = JSON.parse(cocosFiles.get("robin-cocos/robin-cocos.atlas.json").toString("utf8"));
  assert.equal(cocosDoc.animations.idle.fps, 10);
  assert.equal(cocosDoc.animations.idle.loop, false);
  assert.equal(cocosDoc.animations.idle.frames[0].durationMs, 100);
  assert.equal(cocosDoc.animations.idle.frames.length, 8);
  const cocosPlist = cocosFiles.get("robin-cocos/robin-cocos.plist").toString("utf8");
  assert.match(cocosPlist, /<key>idle_01\.png<\/key>/);
  assert.match(cocosPlist, /<key>idle_08\.png<\/key>/);
  assert.doesNotMatch(cocosPlist, /idle_09\.png/);
  assert.match(cocosPlist, new RegExp(`<string>\\{0\\.5,${1 - (CELL - MARGIN) / CELL}\\}</string>`));
  assert.match(cocosPlist, /<key>format<\/key>\s*<integer>3<\/integer>/);

  // JSON-only and restored-history export.
  await page.click('input[name="atlasEngine"][value="json"]');
  await setValue(page, "#atlasAssetName", "robin-json");
  await page.click("#atlasDownloadButton");
  const jsonZip = await waitForDownload("robin-json-atlas-json.zip");
  const jsonFiles = readStoredZip(jsonZip);
  assert.deepEqual([...jsonFiles.keys()].sort(), [
    "robin-json/README.txt", "robin-json/robin-json.atlas.json", "robin-json/robin-json.png"
  ].sort());
  await page.click("#atlasClose");
  assert.equal(await page.$eval("#atlasOverlay", (node) => node.classList.contains("hidden")), true);
  await page.reload({ waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  await page.waitForFunction(() => document.querySelectorAll("#journalGrid .journal-card").length === 1);
  await page.click("#journalGrid .journal-card");
  await page.waitForFunction(() => !document.querySelector("#downloadAtlasButton").disabled);
  await page.click("#downloadAtlasButton");
  await page.waitForFunction(() => !document.querySelector("#atlasOverlay").classList.contains("hidden"));
  assert.match(await page.$eval("#atlasSummary", (node) => node.textContent), /图集 9 格 → 动画 8 帧/);
  await page.click("#atlasClose");

  assert.deepEqual(externalRequests, []);
  assert.deepEqual(errors, []);
  console.log("PASS atlas export: Godot tres, Cocos plist, canonical JSON, anchors, loop exclusion, history restore; no page errors/external requests");
} finally {
  if (browser) await browser.close().catch(() => {});
  if (serverProcess) serverProcess.kill();
  await rm(profileDir, { recursive: true, force: true }).catch(() => {});
  await rm(downloadDir, { recursive: true, force: true }).catch(() => {});
}
