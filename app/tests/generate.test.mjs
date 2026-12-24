import test from "node:test";
import assert from "node:assert/strict";
import { generateSpriteSheet } from "../lib/generate.mjs";
import {
  NANO_BANANA_ENDPOINT,
  NANO_BANANA_EDIT_ENDPOINT,
  runQueuedModel
} from "../lib/api302.mjs";
import {
  decodePng,
  decodeJpeg,
  cellsEqual,
  makeRawSheet,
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

function makeSubmitResponse(id = "task123", useTemplateBug = true) {
  return {
    code: 200,
    message: "success",
    data: {
      id,
      status: "created",
      urls: {
        get: useTemplateBug
          ? `{{ .Request.Scheme }}://subdomain-chat.302.ai/ws/api/v3/predictions/${id}/result`
          : `https://api.302.ai/ws/api/v3/predictions/${id}/result`
      }
    }
  };
}

test("2x2 PNG generation with inline reference: loop-closed, transparent, no Removebg", async () => {
  const raw = makeTransparentSheet({ rows: 2, cols: 2, cellSize: 36, margin: 8 });
  const reference = makeReferenceDataUrl();
  const prompt = "  关羽，三国武将，绿色战袍\n第二行 — 原样保留!  ";
  const calls = [];
  let submittedBody = null;
  let pollCount = 0;

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push(target);
    if (target === NANO_BANANA_EDIT_ENDPOINT) {
      submittedBody = JSON.parse(options.body);
      return jsonResponse(makeSubmitResponse());
    }
    if (target === STATUS_URL) {
      pollCount += 1;
      return jsonResponse({
        code: 200,
        data: { id: "task123", model: "google/nano-banana-3/edit", status: "completed", outputs: [RAW_PNG_URL] }
      });
    }
    if (target === RAW_PNG_URL) return binaryResponse(raw);
    throw new Error(`Unexpected fetch: ${target}`);
  };

  try {
    let rawBackup = null;
    const result = await generateSpriteSheet({
      apiKey: "unit-test-key",
      prompt,
      gridKey: "2x2",
      referenceImageDataUrl: reference,
      loopClosure: true,
      outputFormat: "png",
      transparent: true,
      onRawBuffer: async (buffer) => { rawBackup = Buffer.from(buffer); }
    });

    assert.equal(result.status, 200);
    assert.equal(result.body.promptOriginal, prompt);
    assert.ok(submittedBody.prompt.endsWith(prompt));
    assert.equal(submittedBody.images.length, 1);
    assert.equal(submittedBody.images[0], reference);
    assert.equal(submittedBody.aspect_ratio, "1:1");
    assert.equal(submittedBody.resolution, "2k");
    assert.equal(submittedBody.output_format, "png");
    assert.equal("apiKey" in submittedBody, false);
    assert.match(submittedBody.prompt, /LOOP CLOSURE \(CRITICAL\)/);
    assert.match(submittedBody.prompt, /100% transparent RGBA background/);
    assert.match(submittedBody.prompt, /OUTPUT FORMAT: PNG with alpha channel\./);
    assert.equal(pollCount, 1);
    assert.ok(rawBackup, "raw backup callback must run");
    assert.equal(Buffer.compare(rawBackup, raw), 0);
    assert.ok(calls.every((target) => !target.includes("upload-file")), "no upload endpoint may be called");
    assert.ok(calls.every((target) => !target.includes("removebg")), "Removebg may not be called by the default pipeline");
    assert.ok(calls.every((target) => !target.includes("chat/completions")), "no LLM rewrite may be called");

    assert.equal(result.body.finalMime, "image/png");
    assert.equal(typeof result.body.finalImageBase64, "string");
    assert.equal("finalPngBase64" in result.body, false);
    assert.match(result.body.fileName, /^sprite-2x2-.*\.png$/);
    assert.equal(result.body.metadata.grid, "2x2");
    assert.equal(result.body.metadata.frames, 4);
    assert.equal(result.body.metadata.loopClosed, true);
    assert.equal(result.body.metadata.transparent, true);
    assert.equal(result.body.metadata.alphaAvailable, true);
    assert.equal(result.body.metadata.width, 72);
    assert.equal(result.body.metadata.height, 72);
    assert.equal(result.body.metadata.cellWidth, 36);
    assert.ok(result.body.metadata.transparentRatio > 0);
    assert.deepEqual(result.body.warnings, []);

    const final = decodePng(Buffer.from(result.body.finalImageBase64, "base64"));
    assert.equal(final.width, 72);
    assert.equal(final.height, 72);
    assert.ok(cellsEqual(final, 2, 2), "first and last cells must be pixel-identical");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("2x3 and 2x4 rectangular layouts request supported aspect ratios, crop all frames and close the loop", async () => {
  const cases = [
    ["2x3", 2, 3, 6, "3:2"],
    ["2x4", 2, 4, 8, "16:9"]
  ];
  for (const [gridKey, rows, cols, frames, aspect] of cases) {
    const raw = makeTransparentSheet({ rows, cols, cellSize: 36, margin: 6 });
    const reference = makeReferenceDataUrl();
    let submittedBody = null;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target === NANO_BANANA_EDIT_ENDPOINT) {
        submittedBody = JSON.parse(options.body);
        return jsonResponse(makeSubmitResponse());
      }
      if (target === STATUS_URL) return jsonResponse({ code: 200, data: { id: "task123", status: "completed", outputs: [RAW_PNG_URL] } });
      if (target === RAW_PNG_URL) return binaryResponse(raw);
      throw new Error(`Unexpected fetch: ${target}`);
    };
    try {
      const result = await generateSpriteSheet({
        apiKey: "unit-test-key", prompt: `${gridKey} 动作序列`, gridKey,
        referenceImageDataUrl: reference, loopClosure: true, outputFormat: "png",
        transparent: true, stabilizeMotion: false
      });
      assert.equal(result.status, 200, `${gridKey} should generate`);
      assert.equal(submittedBody.aspect_ratio, aspect);
      assert.match(submittedBody.prompt, new RegExp(`exactly ${rows} rows by ${cols} columns — ${frames} equally sized cells`));
      assert.equal(result.body.metadata.grid, gridKey);
      assert.equal(result.body.metadata.rows, rows);
      assert.equal(result.body.metadata.cols, cols);
      assert.equal(result.body.metadata.frames, frames);
      assert.equal(result.body.metadata.cellWidth, 36);
      assert.equal(result.body.metadata.cellHeight, 36);
      assert.match(result.body.fileName, new RegExp(`^sprite-${gridKey}-.*\\.png$`));
      const final = decodePng(Buffer.from(result.body.finalImageBase64, "base64"));
      assert.equal(final.width, cols * 36);
      assert.equal(final.height, rows * 36);
      assert.ok(cellsEqual(final, rows, cols), `${gridKey} first and last cells must be pixel-identical`);
    } finally {
      globalThis.fetch = realFetch;
    }
  }
});

test("1x1 text-to-image PNG with no reference and no loop closure copy", async () => {
  const raw = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 72, margin: 14 });
  const calls = [];
  let submittedBody = null;

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    calls.push(target);
    if (target === NANO_BANANA_ENDPOINT) {
      submittedBody = JSON.parse(options.body);
      return jsonResponse(makeSubmitResponse());
    }
    if (target === STATUS_URL) {
      return jsonResponse({ code: 200, data: { id: "task123", status: "completed", outputs: [RAW_PNG_URL] } });
    }
    if (target === RAW_PNG_URL) return binaryResponse(raw);
    throw new Error(`Unexpected fetch: ${target}`);
  };

  try {
    const result = await generateSpriteSheet({
      apiKey: "unit-test-key",
      prompt: "关羽，水墨国风，全身完整",
      gridKey: "1x1",
      loopClosure: true,
      outputFormat: "png",
      transparent: true
    });
    assert.equal(result.status, 200);
    assert.equal("images" in submittedBody, false);
    assert.match(submittedBody.prompt, /ONE FULL-BODY CHARACTER ILLUSTRATION/);
    assert.doesNotMatch(submittedBody.prompt, /LOOP CLOSURE/);
    assert.match(submittedBody.prompt, /100% transparent RGBA background/);
    assert.match(submittedBody.prompt, /关羽，水墨国风，全身完整$/);
    assert.equal(result.body.metadata.frames, 1);
    assert.equal(result.body.metadata.loopClosed, false);
    assert.equal(result.body.metadata.transparent, true);
    assert.equal(result.body.finalMime, "image/png");
    assert.equal(calls.some((target) => target.includes("removebg")), false);
    const final = decodePng(Buffer.from(result.body.finalImageBase64, "base64"));
    assert.equal(final.width, 72);
    assert.equal(final.height, 72);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("loopClosure=false and transparent=false: prompt omits both, no copy, opaque accepted", async () => {
  const raw = makeRawSheet(72);
  let submittedBody = null;

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target === NANO_BANANA_ENDPOINT) {
      submittedBody = JSON.parse(options.body);
      return jsonResponse(makeSubmitResponse());
    }
    if (target === STATUS_URL) {
      return jsonResponse({ code: 200, data: { id: "task123", status: "completed", outputs: [RAW_PNG_URL] } });
    }
    if (target === RAW_PNG_URL) return binaryResponse(raw);
    throw new Error(`Unexpected fetch: ${target}`);
  };

  try {
    const result = await generateSpriteSheet({
      apiKey: "k",
      prompt: "idle character",
      gridKey: "2x2",
      loopClosure: false,
      outputFormat: "png",
      transparent: false
    });
    assert.equal(result.status, 200);
    assert.doesNotMatch(submittedBody.prompt, /LOOP CLOSURE/);
    assert.doesNotMatch(submittedBody.prompt, /EXACT COPY of frame 1/);
    assert.doesNotMatch(submittedBody.prompt, /100% transparent RGBA background/);
    assert.match(submittedBody.prompt, /do not duplicate the first frame in the final cell/);
    assert.match(submittedBody.prompt, /OUTPUT FORMAT: PNG\./);
    assert.match(submittedBody.prompt, /plain solid flat-color background/);
    assert.equal(result.body.metadata.loopClosed, false);
    assert.equal(result.body.metadata.transparent, false);
    assert.equal(result.body.metadata.alphaAvailable, true);
    assert.equal(result.body.metadata.transparentPixels, 0);
    assert.deepEqual(result.body.warnings, [], "transparent option is off, so no transparency warning");
    const final = decodePng(Buffer.from(result.body.finalImageBase64, "base64"));
    assert.equal(cellsEqual(final, 2, 2), false, "last cell must remain independent when loop closure is off");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("JPEG output is requested and returned as JPEG without alpha", async () => {
  const raw = makeJpegSheet(72);
  let submittedBody = null;

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target === NANO_BANANA_ENDPOINT) {
      submittedBody = JSON.parse(options.body);
      return jsonResponse(makeSubmitResponse());
    }
    if (target === STATUS_URL) {
      return jsonResponse({ code: 200, data: { id: "task123", status: "completed", outputs: [RAW_JPG_URL] } });
    }
    if (target === RAW_JPG_URL) return binaryResponse(raw, "image/jpeg");
    throw new Error(`Unexpected fetch: ${target}`);
  };

  try {
    const result = await generateSpriteSheet({
      apiKey: "k",
      prompt: "idle character",
      gridKey: "2x2",
      loopClosure: true,
      outputFormat: "jpeg",
      transparent: false
    });
    assert.equal(result.status, 200);
    assert.equal(submittedBody.output_format, "jpeg");
    assert.match(submittedBody.prompt, /OUTPUT FORMAT: JPEG/);
    assert.doesNotMatch(submittedBody.prompt, /100% transparent RGBA background/);
    assert.equal(result.body.finalMime, "image/jpeg");
    assert.match(result.body.fileName, /^sprite-2x2-.*\.jpg$/);
    assert.equal(result.body.metadata.format, "jpeg");
    assert.equal(result.body.metadata.alphaAvailable, false);
    assert.equal(result.body.metadata.transparent, false);
    assert.equal(result.body.metadata.loopClosed, true);
    assert.equal("transparentPixels" in result.body.metadata, false);
    assert.equal(result.body.warnings.length, 0);
    const final = Buffer.from(result.body.finalImageBase64, "base64");
    assert.equal(final[0], 0xff);
    assert.equal(final[1], 0xd8);
    const decoded = decodeJpeg(final);
    assert.equal(decoded.width, 72);
    assert.equal(decoded.height, 72);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("transparent prompt with opaque model output succeeds with a warning", async () => {
  const raw = makeRawSheet(72);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target === NANO_BANANA_ENDPOINT) return jsonResponse(makeSubmitResponse());
    if (target === STATUS_URL) return jsonResponse({ code: 200, data: { id: "task123", status: "completed", outputs: [RAW_PNG_URL] } });
    if (target === RAW_PNG_URL) return binaryResponse(raw);
    throw new Error(`Unexpected fetch: ${target}`);
  };
  try {
    const result = await generateSpriteSheet({
      apiKey: "k",
      prompt: "idle character",
      gridKey: "2x2",
      loopClosure: false,
      outputFormat: "png",
      transparent: true
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.metadata.transparent, false);
    assert.equal(result.body.metadata.alphaAvailable, true);
    assert.ok(result.body.warnings.some((warning) => warning.includes("没有透明像素")));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("JPEG + transparency and invalid option values fail before any external request", async () => {
  const realFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error("should not be called");
  };
  try {
    const jpegTransparent = await generateSpriteSheet({
      apiKey: "k", prompt: "x", gridKey: "2x2", outputFormat: "jpeg", transparent: true
    });
    assert.equal(jpegTransparent.status, 400);
    assert.match(jpegTransparent.body.error, /JPEG does not support transparency/);

    const badFormat = await generateSpriteSheet({ apiKey: "k", prompt: "x", gridKey: "1x1", outputFormat: "webp" });
    assert.equal(badFormat.status, 400);
    assert.match(badFormat.body.error, /Unsupported output format/);

    const badBool = await generateSpriteSheet({ apiKey: "k", prompt: "x", gridKey: "1x1", transparent: "yes" });
    assert.equal(badBool.status, 400);
    assert.match(badBool.body.error, /transparent must be a boolean/);

    const badReference = await generateSpriteSheet({
      apiKey: "k",
      prompt: "x",
      gridKey: "1x1",
      referenceImageDataUrl: "https://example.com/reference.png"
    });
    assert.equal(badReference.status, 400);
    assert.match(badReference.body.error, /base64 data URL/);

    const badGrid = await generateSpriteSheet({ apiKey: "k", prompt: "x", gridKey: "1x4" });
    assert.equal(badGrid.status, 400);
    assert.match(badGrid.body.error, /1x1, 2x2, 2x3, 2x4 or 3x3/);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("raw image download is retried after a transient network failure", async () => {
  const raw = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 72, margin: 14 });
  let rawAttempts = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target === NANO_BANANA_ENDPOINT) return jsonResponse(makeSubmitResponse());
    if (target === STATUS_URL) return jsonResponse({ code: 200, data: { id: "task123", status: "completed", outputs: [RAW_PNG_URL] } });
    if (target === RAW_PNG_URL) {
      rawAttempts += 1;
      if (rawAttempts === 1) throw new TypeError("fetch failed");
      return binaryResponse(raw);
    }
    throw new Error(`Unexpected fetch: ${target}`);
  };
  try {
    const result = await generateSpriteSheet({
      apiKey: "k",
      prompt: "idle character",
      gridKey: "1x1",
      loopClosure: false,
      outputFormat: "png",
      transparent: true
    });
    assert.equal(result.status, 200);
    assert.equal(rawAttempts, 2);
    assert.equal(result.body.metadata.width, 72);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("transient poll errors are retried and the completed response is returned", async () => {
  const realFetch = globalThis.fetch;
  let polls = 0;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target === NANO_BANANA_ENDPOINT) return jsonResponse(makeSubmitResponse("task123", false));
    if (target === STATUS_URL) {
      polls += 1;
      if (polls === 1) return jsonResponse({ error: { message: "rate limited" } }, 429);
      return jsonResponse({ code: 200, data: { id: "task123", status: "completed", outputs: [RAW_PNG_URL] } });
    }
    throw new Error(`Unexpected fetch: ${target}`);
  };
  try {
    const result = await runQueuedModel("k", NANO_BANANA_ENDPOINT, { prompt: "x" }, 15000);
    assert.equal(result.ok, true);
    assert.equal(polls, 2);
    assert.equal(result.requestId, "task123");
    assert.equal(result.data.data.outputs[0], RAW_PNG_URL);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("low-color and reference-lighting prompt blocks flow through generation and metadata", async () => {
  const raw = makeTransparentSheet({ rows: 2, cols: 2, cellSize: 36, margin: 8 });
  const reference = makeReferenceDataUrl();
  const prompt = "  角色待机呼吸，保留原文\n第二行 ";
  let submittedBody = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target === NANO_BANANA_EDIT_ENDPOINT) {
      submittedBody = JSON.parse(options.body);
      return jsonResponse(makeSubmitResponse());
    }
    if (target === STATUS_URL) {
      return jsonResponse({ code: 200, data: { id: "task123", status: "completed", outputs: [RAW_PNG_URL] } });
    }
    if (target === RAW_PNG_URL) return binaryResponse(raw);
    throw new Error(`Unexpected fetch: ${target}`);
  };
  try {
    const result = await generateSpriteSheet({
      apiKey: "k",
      prompt,
      gridKey: "2x2",
      referenceImageDataUrl: reference,
      loopClosure: true,
      outputFormat: "png",
      transparent: true,
      lowColorFrames: true,
      matchReferenceLighting: true
    });
    assert.equal(result.status, 200);
    assert.ok(submittedBody.prompt.endsWith(prompt));
    assert.match(submittedBody.prompt, /no more than 30 distinct colors/i);
    assert.match(submittedBody.prompt, /MATCH THE REFERENCE IMAGE'S LIGHTING/);
    assert.equal(submittedBody.images[0], reference);
    assert.equal(result.body.promptOriginal, prompt);
    assert.equal(result.body.metadata.lowColorFrames, true);
    assert.equal(result.body.metadata.matchReferenceLighting, true);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("new look options are validated before any external request", async () => {
  const realFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error("should not be called");
  };
  try {
    const lightingWithoutReference = await generateSpriteSheet({
      apiKey: "k",
      prompt: "x",
      gridKey: "2x2",
      matchReferenceLighting: true
    });
    assert.equal(lightingWithoutReference.status, 400);
    assert.match(lightingWithoutReference.body.error, /requires a reference image/);

    const badLowColor = await generateSpriteSheet({
      apiKey: "k",
      prompt: "x",
      gridKey: "2x2",
      lowColorFrames: "yes"
    });
    assert.equal(badLowColor.status, 400);
    assert.match(badLowColor.body.error, /lowColorFrames must be a boolean/);

    const badLighting = await generateSpriteSheet({
      apiKey: "k",
      prompt: "x",
      gridKey: "2x2",
      matchReferenceLighting: "yes"
    });
    assert.equal(badLighting.status, 400);
    assert.match(badLighting.body.error, /matchReferenceLighting must be a boolean/);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});
