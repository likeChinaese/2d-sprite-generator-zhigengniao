import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { makeTransparentSheet } from "./helpers.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, "..");
const BASE = "http://127.0.0.1:8787";
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const OUT = process.env.UI_BATCH_SCREENSHOT || "";

const assetDir = path.join(HERE, "fixtures");
const fixture3 = (await readFile(path.join(assetDir, "robin-idle-sheet.png"))).toString("base64");
const fixture2Png = (await readFile(path.join(assetDir, "robin-idle-2x2.png"))).toString("base64");
const fixture2Jpeg = (await readFile(path.join(assetDir, "robin-idle-2x2.jpg"))).toString("base64");
const fixture1 = (await readFile(path.join(assetDir, "robin-idle-1x1.png"))).toString("base64");
const fixture2x3 = makeTransparentSheet({ rows: 2, cols: 3, cellSize: 128, margin: 18 }).toString("base64");
const fixture2x4 = makeTransparentSheet({ rows: 2, cols: 4, cellSize: 128, margin: 18 }).toString("base64");
const referencePath = path.join(HERE, "fixtures", "512x512立绘.png");

async function serverReady() {
  try {
    const response = await fetch(`${BASE}/health`);
    return response.ok;
  } catch {
    return false;
  }
}

let serverProcess = null;
if (!(await serverReady())) {
  serverProcess = spawn(process.execPath, [path.join(APP, "server.mjs")], { cwd: APP, stdio: "ignore" });
  process.on("exit", () => { if (serverProcess) serverProcess.kill(); });
  for (let attempt = 0; attempt < 40 && !(await serverReady()); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  if (!(await serverReady())) throw new Error("UI smoke test could not start the local server on port 8787");
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars"],
  defaultViewport: { width: 1440, height: 1000, deviceScaleFactor: 1 }
});
const page = await browser.newPage();
const errors = [];
const externalRequests = [];
const submitted = [];
page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(`console: ${message.text()}`);
});

let mode = "success";
await page.setRequestInterception(true);
page.on("request", (request) => {
  const url = request.url();
  if (url === `${BASE}/api/generate` && request.method() === "POST") {
    const body = JSON.parse(request.postData());
    submitted.push(body);
    if (mode === "fail") {
      request.respond({
        status: 502,
        contentType: "application/json",
        body: JSON.stringify({ error: "模拟上游失败：请稍后重试", requestId: "mock-req-1" })
      }).catch(() => {});
      return;
    }
    const grid = body.grid;
    const [rows, cols] = {
      "1x1": [1, 1],
      "2x2": [2, 2],
      "2x3": [2, 3],
      "2x4": [2, 4],
      "3x3": [3, 3]
    }[grid] || [3, 3];
    const isJpeg = body.outputFormat === "jpeg";
    const fixture = grid === "1x1"
      ? { base64: fixture1, width: 512, height: 512, mime: "image/png" }
      : grid === "2x2"
        ? (isJpeg
          ? { base64: fixture2Jpeg, width: 1024, height: 1024, mime: "image/jpeg" }
          : { base64: fixture2Png, width: 1024, height: 1024, mime: "image/png" })
        : grid === "2x3"
          ? { base64: fixture2x3, width: 384, height: 256, mime: "image/png" }
          : grid === "2x4"
            ? { base64: fixture2x4, width: 512, height: 256, mime: "image/png" }
            : { base64: fixture3, width: 1536, height: 1536, mime: "image/png" };
    const metadata = {
      grid,
      rows,
      cols,
      frames: rows * cols,
      width: fixture.width,
      height: fixture.height,
      cellWidth: Math.floor(fixture.width / cols),
      cellHeight: Math.floor(fixture.height / rows),
      resolution: "2K",
      format: isJpeg ? "jpeg" : "png",
      mime: fixture.mime,
      transparent: isJpeg ? false : Boolean(body.transparent),
      loopClosed: Boolean(body.loopClosure && rows * cols > 1),
      alphaAvailable: !isJpeg,
      lowColorFrames: Boolean(body.lowColorFrames),
      matchReferenceLighting: Boolean(body.matchReferenceLighting)
    };
    if (!isJpeg) {
      const total = fixture.width * fixture.height;
      const transparentPixels = Math.round(total * 0.2968);
      const semiTransparentPixels = Math.round(total * 0.0339);
      Object.assign(metadata, {
        transparentPixels,
        semiTransparentPixels,
        opaquePixels: total - transparentPixels - semiTransparentPixels,
        transparentRatio: transparentPixels / total,
        semiTransparentRatio: semiTransparentPixels / total,
        opaqueRatio: (total - transparentPixels - semiTransparentPixels) / total,
        cellTransparentPixels: Array.from({ length: rows * cols }, (_, i) => i === 1 ? 0 : Math.round(transparentPixels / (rows * cols)))
      });
    }
    const payload = {
      promptOriginal: body.prompt,
      promptUsed: `TECHNICAL...\n${body.prompt}`,
      finalImageBase64: fixture.base64,
      finalMime: fixture.mime,
      fileName: `sprite-${grid}-mock-${submitted.length}.${isJpeg ? "jpg" : "png"}`,
      warnings: [],
      metadata
    };
    setTimeout(() => {
      request.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload)
      }).catch(() => {});
    }, 180);
    return;
  }
  if (!url.startsWith(BASE) && !url.startsWith("data:") && !url.startsWith("blob:")) externalRequests.push(url);
  request.continue().catch(() => {});
});

await page.goto(BASE, { waitUntil: "networkidle0" });
await page.evaluate(() => document.fonts.ready);
await page.evaluate(() => { try {
  localStorage.removeItem("302-api-key");
  localStorage.removeItem("robin-provider-configs-v1");
  localStorage.removeItem("robin-active-image-model-v1");
  localStorage.removeItem("robin-model-preferences-v1");
} catch {} });
await page.reload({ waitUntil: "networkidle0" });

async function setValue(selector, value, eventName = "input") {
  await page.$eval(selector, (node, val, type) => {
    node.value = val;
    node.dispatchEvent(new Event(type, { bubbles: true }));
  }, value, eventName);
}

async function configureActiveProviderKey(key) {
  await page.click("#openModelManagerButton");
  await page.waitForFunction(() => !document.querySelector("#modelOverlay").classList.contains("hidden"));
  const providerId = await page.$eval("#modelTabs .model-tab.is-selected", (node) => node.dataset.providerId);
  await setValue(`#modelField_${providerId}_apiKey`, key);
  await page.click("#applyModelButton");
  await page.waitForFunction(() => document.querySelector("#modelOverlay").classList.contains("hidden"));
}

async function text(selector) {
  return page.$eval(selector, (node) => node.textContent.trim());
}

async function taskInput(taskKey, selector) {
  return page.$eval(`#taskList .task-card[data-prompt-key="${taskKey}"] ${selector}`, (node) => ({
    checked: node.checked,
    disabled: node.disabled
  }));
}

async function clickTaskOption(taskKey, selector) {
  await page.$eval(`#taskList .task-card[data-prompt-key="${taskKey}"] ${selector}`, (node) => node.click());
}

// 1) The initial page must not contain demo inputs, results, or history.
assert.equal(await page.$eval("#promptInput", (node) => node.value), "");
assert.match(await page.$eval("#refTicket", (node) => node.className), /hidden/);
assert.doesNotMatch(await page.$eval("#uploadRefButton", (node) => node.className), /hidden/);
assert.equal(await page.$$eval("#journalGrid .journal-card", (nodes) => nodes.length), 0);
assert.doesNotMatch(await page.$eval("#historyEmpty", (node) => node.className), /hidden/);
assert.match(await page.$eval("#resultTabs", (node) => node.className), /hidden/);
assert.doesNotMatch(await page.$eval("#emptyState", (node) => node.className), /hidden/);
assert.equal(await page.$eval("#lightingToggle", (node) => node.disabled), true);
assert.equal(await text("#generateLabel"), "启幕 · 生成精灵图");
assert.equal(await page.$eval("#statusText", (node) => node.innerText.trim()), "就绪");
assert.equal(await page.evaluate(() => document.fonts.check('16px "Noto Serif SC"') && document.fonts.check('16px "Cinzel"')), true);
assert.equal(await page.evaluate(() => document.body.innerText.includes("星夜歌者") || document.body.innerText.includes("月下回眸") || document.body.innerText.includes("银河咏叹")), false);
console.log("PASS initial content is empty and all demo cases are gone");

// 2) Original random-inspiration feature works, but only after a click.
await page.click("#surpriseButton");
const inspired = await page.$eval("#promptInput", (node) => node.value);
assert.ok(inspired.length > 2);
await setValue("#promptInput", "");
assert.equal(await page.$eval("#promptInput", (node) => node.value), "");
console.log("PASS surprise button fills only on demand");

// 3) Existing option linkage: 1x1 disables loop; JPEG disables and clears transparency, PNG restores it.
assert.deepEqual(await page.$$eval("#layoutGrid [data-grid]", (nodes) => nodes.map((node) => node.dataset.grid)), ["1x1", "2x2", "2x3", "2x4", "3x3"]);
await page.click('[data-grid="1x1"]');
assert.equal(await page.$eval('[data-loop="true"]', (node) => node.disabled), true);
await page.click('[data-grid="2x3"]');
assert.equal(await text("#layoutCanvasNote"), "2K · 3:2 请求画布");
assert.equal(await page.$eval('[data-loop="true"]', (node) => node.disabled), false);
await page.click('[data-grid="2x4"]');
assert.equal(await text("#layoutCanvasNote"), "2K · 16:9 请求画布");
assert.equal(await page.$eval('[data-loop="true"]', (node) => node.disabled), false);
await page.click('[data-grid="3x3"]');
assert.equal(await text("#layoutCanvasNote"), "2K · 1:1 请求画布");
assert.equal(await page.$eval('[data-loop="true"]', (node) => node.disabled), false);
await page.click('[data-format="jpeg"]');
assert.equal(await page.$eval('[data-transparent="true"]', (node) => node.disabled), true);
assert.equal(await page.$eval('[data-transparent="true"]', (node) => node.getAttribute("aria-pressed")), "false");
await page.click('[data-format="png"]');
assert.equal(await page.$eval('[data-transparent="true"]', (node) => node.disabled), false);
assert.equal(await page.$eval('[data-transparent="true"]', (node) => node.getAttribute("aria-pressed")), "true");
console.log("PASS original layout/format/transparency controls still work");

// 4) Reference upload, lighting dependency, remove/readd, and both new options.
let fileInput = await page.$("#imageFileInput");
await fileInput.uploadFile(referencePath);
await page.waitForFunction(() => !document.querySelector("#refTicket").classList.contains("hidden"));
assert.match(await text("#refFileName"), /512x512立绘\.png/);
assert.equal(await page.$eval("#lightingToggle", (node) => node.disabled), false);
await page.click("#lightingToggle");
assert.equal(await page.$eval("#lightingToggle", (node) => node.getAttribute("aria-pressed")), "true");
await page.click("#removeImageButton");
assert.match(await page.$eval("#refTicket", (node) => node.className), /hidden/);
assert.equal(await page.$eval("#lightingToggle", (node) => node.disabled), true);
assert.equal(await page.$eval("#lightingToggle", (node) => node.getAttribute("aria-pressed")), "false");
fileInput = await page.$("#imageFileInput");
await fileInput.uploadFile(referencePath);
await page.waitForFunction(() => !document.querySelector("#refTicket").classList.contains("hidden"));
await page.click("#lightingToggle");
await page.click("#lowColorToggle");
assert.equal(await page.$eval("#lowColorToggle", (node) => node.getAttribute("aria-pressed")), "true");
assert.equal(await page.$eval("#lightingToggle", (node) => node.getAttribute("aria-pressed")), "true");
console.log("PASS reference upload and both new prompt-option toggles");

// 5) Batch interface: big shared controls are hidden, the shared reference sits above the enlarged list,
//    and each action has its own compact checkboxes for layout + the five prompt options.
await page.click('[data-mode="actions"]');
assert.deepEqual(await page.$$eval("#taskList .task-title", (nodes) => nodes.map((n) => n.textContent.trim())), ["攻击", "受击", "移动", "待机"]);
assert.match(await page.$eval("#singleFields", (node) => node.className), /hidden/);
assert.doesNotMatch(await page.$eval("#batchArea", (node) => node.className), /hidden/);
assert.match(await page.$eval("#sharedStageOptions", (node) => node.className), /hidden/);
assert.equal(await page.evaluate(() => {
  const shared = document.querySelector(".input-tools");
  const list = document.querySelector("#batchArea");
  return Boolean(shared.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);
}), true);
assert.equal(await page.$$eval("#taskList .task-card", (nodes) => nodes.length), 4);
assert.equal(await page.$$eval("#taskList .task-card input[type=checkbox]", (nodes) => nodes.length), 48);
for (const key of ["attack", "hit", "move", "idle"]) {
  assert.equal((await taskInput(key, 'input[data-opt-grid="3x3"]')).checked, true);
  assert.equal((await taskInput(key, 'input[data-opt-grid="2x2"]')).checked, false);
  assert.equal((await taskInput(key, 'input[data-opt-grid="2x3"]')).checked, false);
  assert.equal((await taskInput(key, 'input[data-opt-grid="2x4"]')).checked, false);
  assert.equal((await taskInput(key, 'input[data-opt-format="png"]')).checked, true);
  assert.equal((await taskInput(key, 'input[data-opt-format="jpeg"]')).checked, false);
  assert.deepEqual(await taskInput(key, 'input[data-opt-bool="loopClosure"]'), { checked: true, disabled: false });
  assert.deepEqual(await taskInput(key, 'input[data-opt-bool="transparent"]'), { checked: true, disabled: false });
  assert.equal((await taskInput(key, 'input[data-opt-bool="lowColorFrames"]')).checked, false);
  assert.deepEqual(await taskInput(key, 'input[data-opt-bool="matchReferenceLighting"]'), { checked: false, disabled: false });
}
assert.equal(await page.$eval("#taskCounter", (node) => node.textContent.trim()), "已填写 0 / 4 · 空白项跳过");

await setValue('#taskList textarea[data-prompt-key="attack"]', "攻击：角色向前挥剑，剑光划过，收势回到站姿");
await setValue('#taskList textarea[data-prompt-key="hit"]', "受击：向后仰身，护住胸口，随后稳住身体");
assert.equal(await text("#generateLabel"), "一键提交 · 批量生成 2 项");
await setValue('#taskList textarea[data-prompt-key="move"]', "移动：向侧前方迈步，发丝与裙摆跟随摆动");
await setValue('#taskList textarea[data-prompt-key="idle"]', "待机：轻轻呼吸，衣摆与发丝微微浮动");
assert.equal(await text("#generateLabel"), "一键提交 · 批量生成 4 项");

// Attack: add the two new constraints only to this task.
await clickTaskOption("attack", 'input[data-opt-bool="lowColorFrames"]');
await clickTaskOption("attack", 'input[data-opt-bool="matchReferenceLighting"]');
assert.equal((await taskInput("attack", 'input[data-opt-bool="lowColorFrames"]')).checked, true);
assert.equal((await taskInput("attack", 'input[data-opt-bool="matchReferenceLighting"]')).checked, true);
assert.equal((await taskInput("hit", 'input[data-opt-bool="lowColorFrames"]')).checked, false);
assert.equal((await taskInput("idle", 'input[data-opt-bool="matchReferenceLighting"]')).checked, false);

// Hit: 2x2 + no loop + JPEG. Its JPEG switch must not touch Attack's PNG/alpha selection.
await clickTaskOption("hit", 'input[data-opt-grid="2x2"]');
assert.equal((await taskInput("hit", 'input[data-opt-grid="2x2"]')).checked, true);
assert.equal((await taskInput("hit", 'input[data-opt-grid="3x3"]')).checked, false);
assert.equal((await taskInput("attack", 'input[data-opt-grid="3x3"]')).checked, true);
await clickTaskOption("hit", 'input[data-opt-format="jpeg"]');
assert.equal((await taskInput("hit", 'input[data-opt-format="jpeg"]')).checked, true);
assert.deepEqual(await taskInput("hit", 'input[data-opt-bool="transparent"]'), { checked: false, disabled: true });
assert.deepEqual(await taskInput("attack", 'input[data-opt-bool="transparent"]'), { checked: true, disabled: false });
await clickTaskOption("hit", 'input[data-opt-bool="loopClosure"]');
assert.equal((await taskInput("hit", 'input[data-opt-bool="loopClosure"]')).checked, false);

// JPEG -> PNG restores this task's previous transparency, then switch it back to JPEG.
await clickTaskOption("hit", 'input[data-opt-format="png"]');
assert.deepEqual(await taskInput("hit", 'input[data-opt-bool="transparent"]'), { checked: true, disabled: false });
await clickTaskOption("hit", 'input[data-opt-format="jpeg"]');
assert.deepEqual(await taskInput("hit", 'input[data-opt-bool="transparent"]'), { checked: false, disabled: true });

// Move: choosing 1x1 disables and unchecks only this task's loop option.
await clickTaskOption("move", 'input[data-opt-grid="1x1"]');
assert.deepEqual(await taskInput("move", 'input[data-opt-bool="loopClosure"]'), { checked: false, disabled: true });
assert.deepEqual(await taskInput("attack", 'input[data-opt-bool="loopClosure"]'), { checked: true, disabled: false });
await clickTaskOption("move", 'input[data-opt-grid="2x4"]');
assert.equal((await taskInput("move", 'input[data-opt-grid="2x4"]')).checked, true);
assert.equal((await taskInput("attack", 'input[data-opt-grid="2x4"]')).checked, false);
assert.deepEqual(await taskInput("move", 'input[data-opt-bool="loopClosure"]'), { checked: false, disabled: false });

// Idle: rectangular 2x3 layout (6 frames) remains closed-loop, independent from Move's 2x4.
await clickTaskOption("idle", 'input[data-opt-grid="2x3"]');
assert.equal((await taskInput("idle", 'input[data-opt-grid="2x3"]')).checked, true);
assert.equal((await taskInput("idle", 'input[data-opt-bool="loopClosure"]')).checked, true);

// Reference removal clears the per-task lighting tick, then re-upload makes it selectable again.
await page.click("#removeImageButton");
assert.equal((await taskInput("attack", 'input[data-opt-bool="matchReferenceLighting"]')).checked, false);
assert.equal((await taskInput("attack", 'input[data-opt-bool="matchReferenceLighting"]')).disabled, true);
fileInput = await page.$("#imageFileInput");
await fileInput.uploadFile(referencePath);
await page.waitForFunction(() => !document.querySelector("#refTicket").classList.contains("hidden"));
assert.equal((await taskInput("attack", 'input[data-opt-bool="matchReferenceLighting"]')).disabled, false);
assert.equal((await taskInput("attack", 'input[data-opt-bool="matchReferenceLighting"]')).checked, false);
await clickTaskOption("attack", 'input[data-opt-bool="matchReferenceLighting"]');

await page.click('[data-mode="directions"]');
assert.deepEqual(await page.$$eval("#taskList .task-title", (nodes) => nodes.map((n) => n.textContent.trim())), ["向左移动", "向上移动", "向下移动", "左上移动", "左下移动"]);
assert.equal(await page.$eval('#taskList textarea[data-prompt-key="left"]', (node) => node.value), "");
assert.equal(await page.$eval("#taskCounter", (node) => node.textContent.trim()), "已填写 0 / 5 · 空白项跳过");
assert.equal(await page.$$eval("#taskList .task-card input[type=checkbox]", (nodes) => nodes.length), 60);
for (const key of ["left", "up", "down", "up-left", "down-left"]) {
  assert.equal((await taskInput(key, 'input[data-opt-grid="2x3"]')).checked, false);
  assert.equal((await taskInput(key, 'input[data-opt-grid="2x4"]')).checked, false);
}
await clickTaskOption("left", 'input[data-opt-grid="2x4"]');
assert.equal((await taskInput("left", 'input[data-opt-grid="2x4"]')).checked, true);
assert.equal((await taskInput("left", 'input[data-opt-grid="3x3"]')).checked, false);
await page.click('[data-mode="actions"]');
assert.equal(await page.$eval('#taskList textarea[data-prompt-key="attack"]', (node) => node.value), "攻击：角色向前挥剑，剑光划过，收势回到站姿");
assert.equal((await taskInput("hit", 'input[data-opt-grid="2x2"]')).checked, true);
assert.equal((await taskInput("hit", 'input[data-opt-format="jpeg"]')).checked, true);
assert.equal((await taskInput("hit", 'input[data-opt-bool="transparent"]')).disabled, true);
assert.equal((await taskInput("move", 'input[data-opt-bool="loopClosure"]')).checked, false);
assert.equal((await taskInput("attack", 'input[data-opt-bool="lowColorFrames"]')).checked, true);
assert.equal((await taskInput("attack", 'input[data-opt-bool="matchReferenceLighting"]')).checked, true);
console.log("PASS per-task layout/option chips, dependency rules and draft persistence");

// 6) One-click batch generation, tabs and switching.
assert.equal(await page.$("#apiKeyInput"), null, "topbar quick API key input must be removed");
assert.equal(await text("#activeModelKeyState"), "Key 未配置");
await configureActiveProviderKey("sk-e2e-test-only");
assert.equal(await text("#activeModelKeyState"), "Key 已配置");
await page.click("#generateButton");
await page.waitForFunction(() => document.querySelectorAll("#resultTabs .result-tab").length === 4, { timeout: 5000 });
assert.doesNotMatch(await page.$eval("#resultTabs", (node) => node.className), /hidden/);
assert.deepEqual(await page.$$eval("#resultTabs .result-tab span:first-child", (nodes) => nodes.map((n) => n.textContent.trim())), ["攻击", "受击", "移动", "待机"]);
await page.waitForFunction(() => document.querySelectorAll("#resultTabs .result-tab.state-success").length === 4, { timeout: 20000 });
assert.equal(submitted.length, 4);
const expectedPrompts = [
  "攻击：角色向前挥剑，剑光划过，收势回到站姿",
  "受击：向后仰身，护住胸口，随后稳住身体",
  "移动：向侧前方迈步，发丝与裙摆跟随摆动",
  "待机：轻轻呼吸，衣摆与发丝微微浮动"
];
const expectedConfigs = [
  { grid: "3x3", loopClosure: true, outputFormat: "png", transparent: true, lowColorFrames: true, matchReferenceLighting: true },
  { grid: "2x2", loopClosure: false, outputFormat: "jpeg", transparent: false, lowColorFrames: false, matchReferenceLighting: false },
  { grid: "2x4", loopClosure: false, outputFormat: "png", transparent: true, lowColorFrames: false, matchReferenceLighting: false },
  { grid: "2x3", loopClosure: true, outputFormat: "png", transparent: true, lowColorFrames: false, matchReferenceLighting: false }
];
for (let i = 0; i < 4; i += 1) {
  const body = submitted[i];
  assert.equal(body.prompt, expectedPrompts[i]);
  assert.deepEqual(
    {
      grid: body.grid,
      loopClosure: body.loopClosure,
      outputFormat: body.outputFormat,
      transparent: body.transparent,
      lowColorFrames: body.lowColorFrames,
      matchReferenceLighting: body.matchReferenceLighting
    },
    expectedConfigs[i],
    `task ${i} must use its own snapshot`
  );
  assert.match(body.referenceImageDataUrl, /^data:image\/png;base64,/);
}
assert.equal(await page.$eval("#generateButton", (node) => node.disabled), false);
assert.equal(await page.$eval("#emptyGuide", (node) => node.classList.contains("hidden")), true);
assert.equal(await page.$eval("#downloadSheetButton", (node) => node.disabled), false);
assert.equal(await page.$eval("#stageScreen", (node) => node.classList.contains("is-transparent-png")), true);
assert.match(
  await page.$eval("#stageScreen", (node) => getComputedStyle(node, "::after").backgroundImage),
  /repeating-conic-gradient/i,
  "transparent PNG should show the checkerboard stage"
);
assert.equal(await page.$$eval("#journalGrid .journal-card", (nodes) => nodes.length), 4);
assert.match(await text("#specText"), /3 行 × 3 列/);
assert.match(await text("#downloadFramesBadge"), /9 张/);
assert.equal(await text("#sceneCaptionTitle"), "攻击");
assert.match(await text("#statusChipText"), /已成片 · 4 项/);
assert.match(await page.$eval("#screenChips", (node) => node.innerText), /低色 ≤30 色/);
assert.match(await page.$eval("#screenChips", (node) => node.innerText), /明暗随原图/);
assert.equal(await page.evaluate(() => document.body.innerText.includes("星夜歌者") || document.body.innerText.includes("月下回眸") || document.body.innerText.includes("银河咏叹")), false);

await page.click('#resultTabs .result-tab[data-task-id$="-hit"]');
assert.equal(await text("#sceneCaptionTitle"), "受击");
assert.equal(await page.$eval("#stageScreen", (node) => node.classList.contains("is-transparent-png")), false);
assert.equal(await page.$eval("#stageScreen", (node) => getComputedStyle(node, "::after").content), "none");
assert.match(await text("#specText"), /2 行 × 2 列/);
assert.match(await text("#specText"), /JPEG/);
assert.match(await text("#downloadSheetLabel"), /JPEG/);
assert.match(await text("#downloadFramesLabel"), /JPEG/);
assert.equal(await text("#downloadFramesBadge"), "4 张");
assert.match(await page.$eval("#screenChips", (node) => node.innerText), /JPEG/);
assert.doesNotMatch(await page.$eval("#screenChips", (node) => node.innerText), /低色 ≤30 色|明暗随原图/);
assert.match(await page.$eval("#qualityLine", (node) => node.innerText), /无透明通道/);

await page.click('#resultTabs .result-tab[data-task-id$="-move"]');
assert.equal(await text("#sceneCaptionTitle"), "移动");
assert.equal(await page.$eval("#previewCanvas", (node) => node.hidden), false);
assert.equal(await page.$eval("#stageScreen", (node) => node.classList.contains("is-transparent-png")), true);
assert.match(await page.$eval('#resultTabs .result-tab.is-active', (node) => node.textContent), /移动/);
assert.match(await text("#specText"), /2 行 × 4 列/);
assert.match(await text("#specText"), /无闭环/);
assert.equal(await text("#filmstripCaption"), "8 帧序列");

await page.click('#resultTabs .result-tab[data-task-id$="-idle"]');
assert.equal(await text("#sceneCaptionTitle"), "待机");
assert.match(await text("#specText"), /2 行 × 3 列/);
assert.equal(await text("#downloadFramesBadge"), "6 张");
assert.equal(await text("#filmstripCaption"), "5 帧循环");
if (OUT) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const batchHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewport({ width: 1440, height: batchHeight, deviceScaleFactor: 1 });
  await new Promise((resolve) => setTimeout(resolve, 250));
  await page.screenshot({ path: OUT });
}

// 7) Full-sheet modal from the real preview canvas + Esc close.
await page.click("#previewCanvas");
await page.waitForFunction(() => !document.querySelector("#sheetOverlay").classList.contains("hidden"));
assert.match(await page.$eval("#sheetOverlayImg", (node) => node.getAttribute("src")), /^blob:/);
await page.keyboard.press("Escape");
assert.equal(await page.$eval("#sheetOverlay", (node) => node.classList.contains("hidden")), true);
console.log("PASS batch submission payloads, result tabs, tab switching, history, modal");

assert.deepEqual(errors, []);
assert.deepEqual(externalRequests, []);
console.log("PASS no page errors and no external network requests were made");

await browser.close();
if (serverProcess) serverProcess.kill();
