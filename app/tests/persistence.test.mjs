import test from "node:test";
import assert from "node:assert/strict";
import { normalizeRecord, sha256Blob, isQuotaError } from "../public/result-store.js";

test("stored result records keep only allow-listed metadata and drop secrets or transient URLs", () => {
  const input = {
    id: "result-1",
    batchId: "batch-1",
    taskId: "task-1",
    index: 2,
    key: "idle",
    label: "待机",
    prompt: "original player prompt",
    promptOriginal: "original player prompt",
    config: {
      grid: "3x3",
      frameSize: 256,
      loopClosure: true,
      outputFormat: "png",
      transparent: true,
      lowColorFrames: false,
      matchReferenceLighting: true,
      stabilizeMotion: true,
      apiKey: "should-not-survive"
    },
    fileName: "sprite-3x3-test.png",
    format: "png",
    mime: "image/png",
    loopClosed: true,
    warnings: ["one warning"],
    metadata: { grid: "3x3", transparent: true, nested: { safe: 1 } },
    completedAt: 1700000000000,
    thumbnailDataUrl: "data:image/png;base64,AAAA",
    source: "generated",
    apiKey: "sk-never-store",
    authorization: "Bearer sk-never-store",
    headers: { "x-302-key": "sk-never-store" },
    finalSheetUrl: "blob:http://127.0.0.1/transient",
    request: { apiKey: "sk-never-store" }
  };
  const clean = normalizeRecord(input, { size: 1234, sha256: "abc123", savedAt: 1700000001000 });
  assert.equal(clean.id, "result-1");
  assert.equal(clean.label, "待机");
  assert.deepEqual(clean.config, {
    providerId: "302",
    providerName: "302.ai",
    modelId: "nano-banana-3",
    modelName: "Nano Banana 3",
    grid: "3x3",
    frameSize: 256,
    loopClosure: true,
    outputFormat: "png",
    transparent: true,
    lowColorFrames: false,
    matchReferenceLighting: true,
    stabilizeMotion: true
  });
  assert.deepEqual(clean.metadata, { grid: "3x3", transparent: true, nested: { safe: 1 } });
  assert.equal(clean.size, 1234);
  assert.equal(clean.sha256, "abc123");
  assert.equal(clean.savedAt, 1700000001000);
  assert.equal("apiKey" in clean, false);
  assert.equal("authorization" in clean, false);
  assert.equal("headers" in clean, false);
  assert.equal("finalSheetUrl" in clean, false);
  assert.equal("request" in clean, false);
  assert.doesNotMatch(JSON.stringify(clean), /sk-never-store|should-not-survive|Bearer/);
});

test("record normalization rejects incomplete or unsupported records", () => {
  assert.throws(() => normalizeRecord({}, {}), /missing an id/);
  assert.throws(() => normalizeRecord({ id: "x", batchId: "b", format: "webp" }, {}), /unsupported format/);
  const fallback = normalizeRecord({ id: "x", batchId: "b", format: "jpeg", mime: "image/png", completedAt: "bad" }, { size: 2, savedAt: 99 });
  assert.equal(fallback.mime, "image/jpeg");
  assert.equal(fallback.loopClosed, false);
  assert.equal(fallback.config.loopClosure, true);
  assert.equal(fallback.config.frameSize, null);
  assert.equal(fallback.completedAt, 99);
  const outOfRange = normalizeRecord({ id: "x", batchId: "b", format: "png", config: { frameSize: 31 } }, {});
  assert.equal(outOfRange.config.frameSize, null);
});

test("browser blob hashing supports integrity checks and quota errors are recognizable", async () => {
  const digest = await sha256Blob(new Blob(["hello"]));
  assert.equal(digest, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  assert.equal(isQuotaError({ code: "QUOTA_EXCEEDED" }), true);
  assert.equal(isQuotaError({ name: "QuotaExceededError" }), true);
  assert.equal(isQuotaError({ name: "AbortError" }), false);
});
