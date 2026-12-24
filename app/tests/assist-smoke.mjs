import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { createPng, fillRect, encodePng, makeTransparentSheet } from "./helpers.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, "..");
const PORT = 8792;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profileDir = await mkdtemp(path.join(os.tmpdir(), "robin-assist-profile-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const goodSheet = makeTransparentSheet({ rows: 2, cols: 2, cellSize: 64, margin: 10 });
const badSheet = encodePng(createPng(128, 128, (png) => {
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 2; col += 1) {
      fillRect(png, col * 64 + 12, row * 64 + 12, 40, 36, [180, 92, 108, 255]);
    }
  }
}));

const pageErrors = [];
const externalRequests = [];
let submitted = [];
let responseMode = "good";
let serverProcess = null;
let browser = null;

async function serverReady() {
  try { return (await fetch(`${BASE}/health`)).ok; } catch { return false; }
}

function mockResponse(body, index) {
  const dim = body.grid === "3x3" ? 3 : body.grid === "2x2" ? 2 : 1;
  const rows = dim;
  const cols = dim;
  const isJpeg = body.outputFormat === "jpeg";
  const width = dim * 64;
  const height = dim * 64;
  const buffer = responseMode === "candidates" && index % 2 === 1 ? badSheet : goodSheet;
  // badSheet/goodSheet are 2x2. For this smoke all requested grids are 2x2.
  assert.equal(body.grid, "2x2");
  const frames = rows * cols;
  const total = width * height;
  const loopClosed = Boolean(body.loopClosure && frames > 1);
  const metadata = {
    grid: body.grid, rows, cols, frames, width, height, cellWidth: 64, cellHeight: 64, resolution: "2K",
    format: isJpeg ? "jpeg" : "png", mime: isJpeg ? "image/jpeg" : "image/png",
    transparent: Boolean(body.transparent && !isJpeg), loopClosed, alphaAvailable: !isJpeg,
    lowColorFrames: Boolean(body.lowColorFrames), matchReferenceLighting: Boolean(body.matchReferenceLighting),
    stabilizeMotion: Boolean(body.stabilizeMotion)
  };
  if (!isJpeg) {
    Object.assign(metadata, {
      transparentPixels: Math.round(total * 0.3), semiTransparentPixels: 300, opaquePixels: 0,
      transparentRatio: 0.3, semiTransparentRatio: 0.02, opaqueRatio: 0.68
    });
  }
  return {
    promptOriginal: body.prompt,
    promptUsed: `FIXED GUIDE\n${body.prompt}`,
    finalImageBase64: buffer.toString("base64"),
    finalMime: metadata.mime,
    fileName: `sprite-2x2-smoke-${index}.${isJpeg ? "jpg" : "png"}`,
    warnings: [],
    metadata
  };
}

async function setup() {
  serverProcess = spawn(process.execPath, ["server.mjs"], {
    cwd: APP, env: { ...process.env, PORT: String(PORT) }, stdio: "ignore"
  });
  for (let i = 0; i < 60 && !(await serverReady()); i += 1) await sleep(120);
  if (!(await serverReady())) throw new Error("assist smoke server did not start");
  browser = await puppeteer.launch({
    executablePath: CHROME, headless: true, userDataDir: profileDir,
    args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars"],
    defaultViewport: { width: 1440, height: 1100, deviceScaleFactor: 1 }
  });
  const page = await browser.newPage();
  page.on("pageerror", (error) => pageErrors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") pageErrors.push(`console: ${message.text()}`); });
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    const url = request.url();
    if (url === `${BASE}/api/generate` && request.method() === "POST") {
      const body = JSON.parse(request.postData());
      submitted.push(body);
      const index = submitted.length - 1;
      setTimeout(() => request.respond({
        status: 200, contentType: "application/json", body: JSON.stringify(mockResponse(body, index))
      }).catch(() => {}), 70);
      return;
    }
    if (!url.startsWith(BASE) && !url.startsWith("data:") && !url.startsWith("blob:")) externalRequests.push(url);
    request.continue().catch(() => {});
  });
  await page.goto(BASE, { waitUntil: "networkidle0" });
  await page.evaluate(() => window.__robinReady);
  await page.waitForFunction(() => document.querySelectorAll("#actionGuideSelect option").length > 10, { timeout: 10000 });
  return page;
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

try {
  const page = await setup();
  assert.equal(await page.$$eval("#actionGuideSelect option", (nodes) => nodes.length), 15);
  assert.equal(await page.$eval("#openReferenceLibraryButton", (node) => node.classList.contains("hidden")), false);
  console.log("PASS action director loaded 14 original guides and the local reference library");

  // Apply an action guide to the single-mode prompt and options.
  await page.select("#actionGuideSelect", "attack_light");
  assert.equal(await page.$$eval("#guideStoryboard .guide-phase", (nodes) => nodes.length), 4);
  await page.click("#applyActionGuideButton");
  const prompt = await page.$eval("#promptInput", (node) => node.value);
  assert.match(prompt, /第 1 格（左上）— 蓄势/);
  assert.match(prompt, /第 4 格（右下）— 收势/);
  assert.match(prompt, /最后一格不要复制第 1 格/);
  assert.equal(await page.$eval('[data-grid="2x2"]', (node) => node.getAttribute("aria-pressed")), "true");
  assert.equal(await page.$eval('[data-loop="false"]', (node) => node.getAttribute("aria-pressed")), "true");
  assert.equal(await page.$eval("#stabilizeToggle", (node) => node.getAttribute("aria-pressed")), "true");
  console.log("PASS pose guide storyboard applies grid, loop, stabilization and frame-by-frame prompt");

  // Browse the full library, filter, animate a selection. The old text-only
  // "仅追加节奏文字" action must be gone; the pose-image action is the only one.
  const libraryResponse = await fetch(`${BASE}/api/reference-library`);
  assert.equal(libraryResponse.status, 200);
  const library = await libraryResponse.json();
  assert.equal(library.available, true);
  const totalActions = library.totalActions;
  assert.ok(totalActions >= 146);
  await page.click("#openReferenceLibraryButton");
  await page.waitForFunction(() => !document.querySelector("#referenceOverlay").classList.contains("hidden"));
  await page.waitForFunction((count) => document.querySelectorAll("#referenceGrid .reference-card").length === count, { timeout: 15000 }, totalActions);
  assert.ok((await page.$eval("#referenceCount", (node) => node.textContent)).includes(`${totalActions} / ${totalActions}`));
  assert.deepEqual(
    Object.fromEntries(await page.$$eval("#referenceSkeletonSelect option", (nodes) => nodes.filter((node) => node.value).map((node) => [node.value, node.textContent]))),
    Object.fromEntries(library.skeletons.map((skeleton) => [skeleton.id, `${skeleton.referenceNote}（${skeleton.actions.length}）`]))
  );
  await page.select("#referenceSkeletonSelect", "64px_chibi_2h");
  await page.waitForFunction(() => document.querySelectorAll("#referenceGrid .reference-card").length === 8);
  await page.click('#referenceGrid .reference-card[data-reference-id="64px_chibi_2h/diag_se_run"]');
  await page.waitForFunction(() => document.querySelector("#referencePreviewTitle").textContent === "奔跑·斜右下");
  assert.match(await page.$eval("#referencePreviewMeta", (node) => node.textContent), /^参考:64px 二头身Q版奔跑动作 · 6 帧 · 10 FPS/);
  await page.select("#referenceSkeletonSelect", "");
  await page.waitForFunction((count) => document.querySelectorAll("#referenceGrid .reference-card").length === count, {}, totalActions);
  await setValue(page, "#referenceSearchInput", "手枪");
  await page.waitForFunction(() => document.querySelectorAll("#referenceGrid .reference-card").length >= 1);
  assert.match(await page.$eval("#referenceGrid", (node) => node.innerText), /手枪/);
  await page.click("#referenceGrid .reference-card");
  await page.waitForFunction(() => !document.querySelector("#referencePoseButton").disabled);
  await page.waitForFunction(() => document.querySelector("#referencePreviewTitle").textContent.includes("手枪"));
  const refState = await page.evaluate(() => ({
    hasUse: Boolean(document.querySelector("#referenceUseButton")),
    promptHasHint: document.querySelector("#promptInput").value.includes("参考动作节奏")
  }));
  assert.equal(refState.hasUse, false, "text-only timing button must be removed");
  assert.equal(refState.promptHasHint, false);
  await page.click("#referenceClose");
  assert.equal(await page.$eval("#referenceOverlay", (node) => node.classList.contains("hidden")), true);
  console.log(`PASS reference library exposes all ${totalActions} actions, filters and previews; text-only append action is removed`);

  // Batch modes hide the large single-mode director and give every action card its own compact guide row.
  await page.click('[data-mode="actions"]');
  await page.waitForFunction(() => document.querySelectorAll("#taskList .task-card .task-guide-select").length === 4);
  assert.equal(await page.$eval(".assist-dock", (node) => getComputedStyle(node).display), "none");
  assert.equal(await page.$eval(".candidate-controls", (node) => getComputedStyle(node).display), "none");
  assert.equal(await page.$$eval("#taskList .task-card .task-guide-select option", (nodes) => nodes.length), 60);
  assert.match(await page.$eval('#taskList .task-card[data-prompt-key="hit"] .task-guide-select option:nth-child(2)', (node) => node.textContent), /推荐 · 轻受击/);
  await page.select('#taskList .task-card[data-prompt-key="hit"] .task-guide-select', "hit_heavy");
  assert.match(await page.$eval('[data-guide-hint="hit"]', (node) => node.textContent), /防卫 → 重击命中/);
  await page.click('#taskList .task-card[data-prompt-key="hit"] .task-guide-apply');
  assert.match(await page.$eval('#taskList textarea[data-prompt-key="hit"]', (node) => node.value), /第 9 格（右下）— 重新戒备/);
  assert.equal(await page.$eval('#taskList textarea[data-prompt-key="attack"]', (node) => node.value), "");
  assert.equal(await page.$eval('#taskList .task-card[data-prompt-key="hit"] input[data-opt-grid="3x3"]', (node) => node.checked), true);
  assert.equal(await page.$eval('#taskList .task-card[data-prompt-key="hit"] input[data-opt-bool="loopClosure"]', (node) => node.checked), false);
  assert.equal(await page.$eval('#taskList .task-card[data-prompt-key="hit"] input[data-opt-bool="stabilizeMotion"]', (node) => node.checked), true);
  assert.equal(await page.$eval('#taskList .task-card[data-prompt-key="hit"] .task-guide-library', (node) => getComputedStyle(node).display !== "none"), true);
  const fileInput = await page.$("#imageFileInput");
  await fileInput.uploadFile(path.join(HERE, "fixtures", "robin-idle-1x1.png"));
  await page.waitForFunction(() => !document.querySelector("#refTicket").classList.contains("hidden"), { timeout: 10000 });
  await page.click('#taskList .task-card[data-prompt-key="hit"] .task-guide-library');
  await page.waitForFunction(() => !document.querySelector("#referenceOverlay").classList.contains("hidden"));
  await setValue(page, "#referenceSearchInput", "欢呼胜利");
  await page.waitForFunction(() => document.querySelectorAll("#referenceGrid .reference-card").length > 0);
  await page.click("#referenceGrid .reference-card");
  await page.waitForFunction(() => !document.querySelector("#referencePoseButton").disabled);
  await page.click("#referencePoseButton");
  assert.match(await page.$eval("#statusText", (node) => node.innerText), /单帧动作/);
  assert.equal(await page.$eval("#referenceOverlay", (node) => node.classList.contains("hidden")), false);
  await setValue(page, "#referenceSearchInput", "斜右下");
  await page.waitForFunction(() => document.querySelectorAll('#referenceGrid .reference-card[data-reference-id="64px_3h/diag_se_run"]').length === 1);
  await page.click('#referenceGrid .reference-card[data-reference-id="64px_3h/diag_se_run"]');
  await page.waitForFunction(() => !document.querySelector("#referencePoseButton").disabled);
  await page.click("#referencePoseButton");
  await page.waitForFunction(() => document.querySelector("#referenceOverlay").classList.contains("hidden"));
  assert.match(await page.$eval('[data-pose-status="hit"]', (node) => node.innerText), /已附加「斜右下奔跑」.*第二张图发送/);
  assert.equal(await page.$eval('#taskList textarea[data-prompt-key="attack"]', (node) => node.value), "");
  await page.click('[data-mode="directions"]');
  await page.waitForFunction(() => document.querySelectorAll("#taskList .task-card .task-guide-select").length === 5);
  assert.equal(await page.$eval(".assist-dock", (node) => getComputedStyle(node).display), "none");
  await page.click('[data-mode="single"]');
  console.log("PASS batch modes hide the shared director and expose compact independent guide controls inside each action card");

  // Attach a pose guide to the single task: it must be sent as the second image alongside the character reference.
  await page.click("#openReferenceLibraryButton");
  await page.waitForFunction(() => !document.querySelector("#referenceOverlay").classList.contains("hidden"));
  await setValue(page, "#referenceSearchInput", "斜右下");
  await page.waitForFunction(() => document.querySelectorAll('#referenceGrid .reference-card[data-reference-id="64px_3h/diag_se_run"]').length === 1);
  await page.click('#referenceGrid .reference-card[data-reference-id="64px_3h/diag_se_run"]');
  await page.waitForFunction(() => !document.querySelector("#referencePoseButton").disabled);
  await page.click("#referencePoseButton");
  await page.waitForFunction(() => document.querySelector("#referenceOverlay").classList.contains("hidden"));
  assert.match(await page.$eval("#singlePoseStatus", (node) => node.innerText), /已附加「斜右下奔跑」.*第二张图发送/);
  console.log("PASS reference-library image attaches as a per-task pose guide, separate from the character reference");

  // Two candidate takes: only the adopted one enters browser history / IndexedDB.
  responseMode = "candidates";
  await setValue(page, "#promptInput", "多版候选测试：两次斩击姿态");
  await configureActiveProviderKey(page, "sk-e2e-test-only");
  await page.click('[data-candidate-count="2"]');
  assert.match(await page.$eval("#generateLabel", (node) => node.textContent), /2 版候选/);
  await page.click("#generateButton");
  await page.waitForFunction(() => {
    const button = document.querySelector("#generateButton");
    return !button.disabled && document.querySelectorAll("#resultTabs .result-tab.state-success").length === 2;
  }, { timeout: 20000 });
  assert.equal(submitted.length, 2);
  assert.equal(submitted[0].stabilizeMotion, true);
  assert.equal(submitted[1].stabilizeMotion, true);
  assert.match(submitted[0].referenceImageDataUrl, /^data:image\/png;base64,/);
  assert.match(submitted[0].poseReferenceDataUrl, /^data:image\/png;base64,/);
  assert.equal(submitted[1].poseReferenceDataUrl, submitted[0].poseReferenceDataUrl);
  assert.equal(await page.$$eval("#journalGrid .journal-card", (nodes) => nodes.length), 0);
  assert.equal(await page.$eval("#candidateBar", (node) => node.classList.contains("hidden")), false);
  await page.waitForFunction(() => /自动质检/.test(document.querySelector("#motionQaPanel").innerText), { timeout: 15000 });
  assert.doesNotMatch(await page.$eval("#motionQaPanel", (node) => node.innerText), /正在检查/);
  assert.doesNotMatch(await page.$eval("#motionQaPanel", (node) => node.innerText), /未通过/);
  await page.click('#resultTabs .result-tab:nth-child(2)');
  await page.waitForFunction(() => /未通过|重复\/卡顿帧/.test(document.querySelector("#motionQaPanel").innerText), { timeout: 15000 });
  await page.click('#resultTabs .result-tab:nth-child(1)');
  await page.click("#adoptCandidateButton");
  await page.waitForFunction(() => document.querySelectorAll("#journalGrid .journal-card").length === 1 && document.querySelector("#candidateBar").classList.contains("hidden"), { timeout: 15000 });
  assert.equal(await page.$$eval("#resultTabs .result-tab", (nodes) => nodes.length), 0);
  let db = await page.evaluate(async () => {
    const records = await (await import("./result-store.js")).listResults();
    return records.map((record) => ({ id: record.id, label: record.label, config: record.config, hasQa: Boolean(record.metadata?.motionQa) }));
  });
  assert.equal(db.length, 1);
  assert.equal(db[0].config.stabilizeMotion, true);
  assert.equal(db[0].hasQa, true);
  assert.equal(db[0].label, "候选 1");
  console.log("PASS two paid takes stay as candidates; auto QA flags the duplicate take; adopting saves only the chosen one");

  // Discard a second pair of candidates: history and IndexedDB stay unchanged.
  responseMode = "good";
  await page.click('[data-candidate-count="1"]');
  await page.click('[data-candidate-count="2"]');
  await setValue(page, "#promptInput", "多版候选放弃测试");
  await page.click("#generateButton");
  await page.waitForFunction(() => {
    const button = document.querySelector("#generateButton");
    return !button.disabled && document.querySelectorAll("#resultTabs .result-tab.state-success").length === 2 && !document.querySelector("#candidateBar").classList.contains("hidden");
  }, { timeout: 20000 });
  assert.equal(submitted.length, 4);
  assert.equal(await page.$$eval("#journalGrid .journal-card", (nodes) => nodes.length), 1);
  await page.click("#discardCandidatesButton");
  await page.waitForFunction(() => document.querySelectorAll("#resultTabs .result-tab").length === 0 && document.querySelector("#candidateBar").classList.contains("hidden"));
  assert.equal(await page.$$eval("#journalGrid .journal-card", (nodes) => nodes.length), 1);
  const afterDiscard = await page.evaluate(async () => (await (await import("./result-store.js")).listResults()).length);
  assert.equal(afterDiscard, 1);
  console.log("PASS discarding candidates leaves browser history and IndexedDB untouched");

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(externalRequests, []);
  assert.equal(await page.evaluate(() => localStorage.getItem("302-api-key")), "sk-e2e-test-only");
  await page.evaluate(() => localStorage.removeItem("302-api-key"));
  console.log("PASS assist smoke used local fixtures/mocks only with no page errors or external requests");
} finally {
  if (browser) await browser.close().catch(() => {});
  if (serverProcess) serverProcess.kill();
  await rm(profileDir, { recursive: true, force: true });
}
