import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAppServer, HOST } from "../server.mjs";
import {
  NANO_BANANA_ENDPOINT,
  NANO_BANANA_EDIT_ENDPOINT
} from "../lib/api302.mjs";
import {
  decodePng,
  cellsEqual,
  makeTransparentSheet,
  makeJpegSheet,
  makeReferenceDataUrl
} from "./helpers.mjs";

const RAW_PNG_URL = "https://mock.local/raw.png";
const RAW_JPG_URL = "https://mock.local/raw.jpg";
const STATUS_URL = "https://api.302.ai/ws/api/v3/predictions/task123/result";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

function binaryResponse(buffer, contentType = "image/png") {
  return new Response(new Uint8Array(buffer), { status: 200, headers: { "content-type": contentType } });
}

test("local-only server: options, crash fixes, no legacy/Removebg routes, working generation", async (t) => {
  const generatedDir = await mkdtemp(path.join(os.tmpdir(), "302sprite-server-test-"));
  const server = createAppServer({ generatedDir });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, HOST, resolve);
  });
  const address = server.address();
  const baseUrl = `http://${HOST}:${address.port}`;
  const originalFetch = globalThis.fetch;
  const externalCalls = [];
  const rawTransparent = makeTransparentSheet({ rows: 2, cols: 2, cellSize: 36, margin: 8 });
  const rawJpeg = makeJpegSheet(72);
  const reference = makeReferenceDataUrl();
  const mockState = { mode: "png", fail: false, submitted: null };

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.startsWith(baseUrl)) return originalFetch(url, options);
    externalCalls.push(target);
    if (target === NANO_BANANA_EDIT_ENDPOINT || target === NANO_BANANA_ENDPOINT) {
      mockState.submitted = JSON.parse(options.body);
      return jsonResponse({
        code: 200,
        data: {
          id: "task123",
          status: "created",
          urls: { get: "{{ .Request.Scheme }}://subdomain-chat.302.ai/ws/api/v3/predictions/task123/result" }
        }
      });
    }
    if (target === STATUS_URL) {
      if (mockState.fail) {
        return jsonResponse({ code: 200, data: { id: "task123", status: "failed", error: "content policy rejected" } });
      }
      return jsonResponse({
        code: 200,
        data: { id: "task123", status: "completed", outputs: [mockState.mode === "jpeg" ? RAW_JPG_URL : RAW_PNG_URL] }
      });
    }
    if (target === RAW_PNG_URL) return binaryResponse(rawTransparent);
    if (target === RAW_JPG_URL) return binaryResponse(rawJpeg, "image/jpeg");
    throw new Error(`Unexpected external fetch: ${target}`);
  };

  t.after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
    await rm(generatedDir, { recursive: true, force: true });
  });

  const local = (pathname, init) => originalFetch(baseUrl + pathname, init);

  await t.test("listens on loopback and answers health", async () => {
    assert.equal(address.address, HOST);
    assert.equal(address.address, "127.0.0.1");
    const response = await local("/health");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(response.headers.get("access-control-allow-origin"), null, "no wildcard CORS");
  });

  await t.test("null JSON body no longer crashes the server", async () => {
    const response = await local("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json", "x-302-key": "dummy" },
      body: "null"
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /JSON object/);
    assert.equal((await local("/health")).status, 200, "server must still be alive");
  });

  await t.test("old /api/upload null-body crash path is gone", async () => {
    const response = await local("/api/upload", {
      method: "POST",
      headers: { "content-type": "application/json", "x-302-key": "dummy" },
      body: "null"
    });
    assert.equal(response.status, 404);
    assert.equal((await local("/health")).status, 200, "server must still be alive");
  });

  await t.test("a malformed Host header no longer crashes the server", async () => {
    const health = await new Promise((resolve, reject) => {
      const request = http.request(
        { host: "127.0.0.1", port: address.port, path: "/health", method: "GET", headers: { Host: "[" } },
        (response) => {
          let body = "";
          response.on("data", (chunk) => { body += chunk; });
          response.on("end", () => resolve({ status: response.statusCode, body }));
        }
      );
      request.on("error", reject);
      request.end();
    });
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.body), { ok: true });
    assert.equal((await local("/health")).status, 200, "server must still be alive");
  });

  await t.test("legacy cloud/upload/showcase/media routes and Removebg are gone", async () => {
    externalCalls.length = 0;
    for (const [method, pathname] of [
      ["POST", "/api/upload"],
      ["POST", "/api/showcase"],
      ["POST", "/api/remove-background"],
      ["GET", "/api/fal/media?url=https://example.com/a.png"],
      ["GET", "/select.html"],
      ["GET", "/showcase.json"],
      ["GET", "/gif.worker.js"]
    ]) {
      const response = await local(pathname, { method });
      assert.equal(response.status, 404, `${method} ${pathname} should be 404`);
    }
    assert.equal(externalCalls.length, 0, "legacy routes must make no external request");
  });

  await t.test("auth and method validation", async () => {
    externalCalls.length = 0;
    const missing = await local("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "x", grid: "1x1" })
    });
    assert.equal(missing.status, 401);

    const bodyOnly = await local("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "x", grid: "1x1", apiKey: "should-not-work" })
    });
    assert.equal(bodyOnly.status, 401, "API key must be sent in x-302-key header, not body");

    const invalidJson = await local("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json", "x-302-key": "dummy" },
      body: "{broken"
    });
    assert.equal(invalidJson.status, 400);

    const wrongMethod = await local("/api/generate", { method: "GET" });
    assert.equal(wrongMethod.status, 405);
    assert.equal(externalCalls.length, 0);
  });

  await t.test("serves the local page with option controls and no external resources", async () => {
    const response = await local("/");
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /1×1/);
    assert.match(html, /2×2/);
    assert.match(html, /3×3/);
    assert.match(html, /首尾帧相同/);
    assert.match(html, /输出格式/);
    assert.match(html, /透明底/);
    assert.match(html, /data-format="jpeg"/);
    assert.match(html, /openModelManagerButton/);
    assert.match(html, /activeModelKeyState/);
    assert.doesNotMatch(html, /id="apiKeyInput"|id="keySaved"|id="clearKeyButton"|id="referenceUseButton"/);
    assert.match(html, /data-mode="single"/);
    assert.match(html, /data-mode="actions"/);
    assert.match(html, /data-mode="directions"/);
    assert.match(html, /id="lowColorToggle"/);
    assert.match(html, /id="lightingToggle"/);
    assert.match(html, /id="resultTabs"/);
    assert.match(html, /id="historyEmpty"/);
    assert.match(html, /支持低色帧动画/);
    assert.match(html, /明暗与原图一致/);
    assert.match(html, /id="generateButton"/);
    assert.doesNotMatch(html, /星夜歌者|月下回眸|银河咏叹|当前成片|sk-dream-/);
    assert.doesNotMatch(html, /Removebg|removebg/i);
    assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  });

  await t.test("default generation: native transparent PNG, loop-closed, no Removebg", async () => {
    mockState.mode = "png";
    mockState.fail = false;
    mockState.submitted = null;
    externalCalls.length = 0;
    const prompt = "  关羽，三国武将，绿色战袍\n原样保留!  ";
    const response = await local("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json", "x-302-key": "mock-key" },
      body: JSON.stringify({ prompt, grid: "2x2", referenceImageDataUrl: reference })
    });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    const data = JSON.parse(text);
    assert.equal(data.promptOriginal, prompt);
    assert.equal(data.finalMime, "image/png");
    assert.equal(typeof data.finalImageBase64, "string");
    assert.match(data.fileName, /^sprite-2x2-.*\.png$/);
    assert.equal(data.metadata.grid, "2x2");
    assert.equal(data.metadata.frames, 4);
    assert.equal(data.metadata.loopClosed, true);
    assert.equal(data.metadata.transparent, true);
    assert.equal(data.metadata.alphaAvailable, true);
    assert.ok(data.rawBackup.endsWith(".png"));
    assert.ok(data.localBackup.endsWith(".png"));
    assert.equal(mockState.submitted.output_format, "png");
    assert.match(mockState.submitted.prompt, /100% transparent RGBA background/);
    assert.match(mockState.submitted.prompt, /LOOP CLOSURE/);
    assert.ok(externalCalls.every((target) => !target.includes("upload-file")));
    assert.ok(externalCalls.every((target) => !target.includes("removebg")));

    const rawOnDisk = await readFile(path.join(generatedDir, data.rawBackup));
    assert.equal(Buffer.compare(rawOnDisk, rawTransparent), 0);
    const finalOnDisk = await readFile(path.join(generatedDir, data.localBackup));
    assert.equal(Buffer.compare(finalOnDisk, Buffer.from(data.finalImageBase64, "base64")), 0);
    const final = decodePng(finalOnDisk);
    assert.equal(final.width, 72);
    assert.equal(final.height, 72);
    assert.ok(cellsEqual(final, 2, 2));
  });

  await t.test("option request: loopClosure=false + JPEG uses .jpg backups and no alpha metadata", async () => {
    mockState.mode = "jpeg";
    mockState.fail = false;
    mockState.submitted = null;
    externalCalls.length = 0;
    const response = await local("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json", "x-302-key": "mock-key" },
      body: JSON.stringify({
        prompt: "idle character",
        grid: "2x2",
        referenceImageDataUrl: reference,
        loopClosure: false,
        outputFormat: "jpeg",
        transparent: false
      })
    });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    const data = JSON.parse(text);
    assert.equal(data.finalMime, "image/jpeg");
    assert.match(data.fileName, /^sprite-2x2-.*\.jpg$/);
    assert.ok(data.rawBackup.endsWith(".jpg"));
    assert.ok(data.localBackup.endsWith(".jpg"));
    assert.equal(mockState.submitted.output_format, "jpeg");
    assert.doesNotMatch(mockState.submitted.prompt, /LOOP CLOSURE/);
    assert.doesNotMatch(mockState.submitted.prompt, /100% transparent RGBA background/);
    assert.equal(data.metadata.format, "jpeg");
    assert.equal(data.metadata.loopClosed, false);
    assert.equal(data.metadata.alphaAvailable, false);
    assert.equal(data.metadata.transparent, false);
    assert.equal("transparentPixels" in data.metadata, false);
    const rawOnDisk = await readFile(path.join(generatedDir, data.rawBackup));
    assert.equal(Buffer.compare(rawOnDisk, rawJpeg), 0);
    const finalOnDisk = await readFile(path.join(generatedDir, data.localBackup));
    assert.equal(finalOnDisk[0], 0xff);
    assert.equal(finalOnDisk[1], 0xd8);
  });

  await t.test("JPEG + transparent is rejected without an external call", async () => {
    externalCalls.length = 0;
    const response = await local("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json", "x-302-key": "mock-key" },
      body: JSON.stringify({ prompt: "x", grid: "2x2", referenceImageDataUrl: reference, outputFormat: "jpeg", transparent: true })
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /JPEG does not support transparency/);
    assert.equal(externalCalls.length, 0);
  });

  await t.test("new prompt options are forwarded through the local API", async () => {
    mockState.mode = "png";
    mockState.fail = false;
    mockState.submitted = null;
    externalCalls.length = 0;
    const response = await local("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json", "x-302-key": "mock-key" },
      body: JSON.stringify({
        prompt: "  待机呼吸，原文保留  ",
        grid: "2x2",
        frameSize: 32,
        referenceImageDataUrl: reference,
        lowColorFrames: true,
        matchReferenceLighting: true
      })
    });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    const data = JSON.parse(text);
    assert.equal(data.metadata.lowColorFrames, true);
    assert.equal(data.metadata.matchReferenceLighting, true);
    assert.equal(data.metadata.frameSize, 32);
    assert.equal(data.metadata.cellWidth, 32);
    assert.equal(data.metadata.cellHeight, 32);
    assert.equal(data.metadata.width, 64);
    assert.equal(data.metadata.height, 64);
    assert.equal(data.metadata.sourceCellWidth, 36);
    assert.equal(data.metadata.frameResampling.mode, "fit");
    const final = decodePng(Buffer.from(data.finalImageBase64, "base64"));
    assert.equal(final.width, 64);
    assert.equal(final.height, 64);
    assert.match(mockState.submitted.prompt, /no more than 30 distinct colors/i);
    assert.match(mockState.submitted.prompt, /MATCH THE REFERENCE IMAGE'S LIGHTING/);
    assert.ok(mockState.submitted.prompt.endsWith("  待机呼吸，原文保留  "));
  });

  await t.test("an upstream failure is surfaced without writing a false backup", async () => {
    mockState.mode = "png";
    mockState.fail = true;
    externalCalls.length = 0;
    const response = await local("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json", "x-302-key": "mock-key" },
      body: JSON.stringify({ prompt: "x", grid: "1x1", referenceImageDataUrl: reference })
    });
    assert.equal(response.status, 502);
    const data = await response.json();
    assert.match(data.error, /审核未通过/);
    assert.equal(data.error.includes("content policy rejected"), false);
    assert.equal(data.requestId, "task123");
    assert.equal(data.rawBackup, undefined);
  });
});
