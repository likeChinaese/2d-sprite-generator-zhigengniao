import test from "node:test";
import assert from "node:assert/strict";
import { buildSpritePrompt, NANO_BANANA_EDIT_ENDPOINT } from "../lib/api302.mjs";
import { generateSpriteSheet } from "../lib/generate.mjs";
import { makeReferenceDataUrl, makeTransparentSheet } from "./helpers.mjs";

const STATUS_URL = "https://api.302.ai/ws/api/v3/predictions/task123/result";
const RAW_URL = "https://mock.local/raw.png";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

test("pose-reference prompt block labels the second input as pose-only and keeps player text verbatim", () => {
  const raw = "  刘备向左奔跑，保留原文  ";
  const plain = buildSpritePrompt(raw, "3x3", { loopClosure: true });
  assert.doesNotMatch(plain, /SECOND INPUT IMAGE IS NOT THE CHARACTER/);
  const withPose = buildSpritePrompt(raw, "3x3", { loopClosure: true, hasPoseReference: true });
  assert.match(withPose, /POSE AND MOTION GUIDE — SECOND INPUT IMAGE IS NOT THE CHARACTER/);
  assert.match(withPose, /Do NOT copy the guide's blue\/yellow\/green\/purple color-block mannequin appearance/);
  assert.match(withPose, /The target character keeps the weapons and accessories of the first image/);
  assert.ok(withPose.endsWith(raw));
});

test("generateSpriteSheet sends character first and pose guide second in images[]", async () => {
  const raw = makeTransparentSheet({ rows: 2, cols: 2, cellSize: 36, margin: 8 });
  const reference = makeReferenceDataUrl();
  const pose = `data:image/png;base64,${makeTransparentSheet({ rows: 1, cols: 4, cellSize: 16, margin: 3 }).toString("base64")}`;
  let submittedBody = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target === NANO_BANANA_EDIT_ENDPOINT) {
      submittedBody = JSON.parse(options.body);
      return jsonResponse({
        code: 200,
        data: { id: "task123", status: "created", urls: { get: STATUS_URL } }
      });
    }
    if (target === STATUS_URL) return jsonResponse({ code: 200, data: { id: "task123", status: "completed", outputs: [RAW_URL] } });
    if (target === RAW_URL) return new Response(new Uint8Array(raw), { status: 200, headers: { "content-type": "image/png" } });
    throw new Error(`Unexpected fetch: ${target}`);
  };
  try {
    const result = await generateSpriteSheet({
      apiKey: "unit-test-key",
      prompt: "跟着第二张姿态参考图奔跑",
      gridKey: "2x2",
      referenceImageDataUrl: reference,
      poseReferenceDataUrl: pose,
      loopClosure: true,
      outputFormat: "png",
      transparent: true,
      stabilizeMotion: true
    });
    assert.equal(result.status, 200);
    assert.ok(submittedBody, "edit endpoint receives a request body");
    assert.equal(submittedBody.images.length, 2);
    assert.equal(submittedBody.images[0], reference);
    assert.equal(submittedBody.images[1], pose);
    assert.match(submittedBody.prompt, /SECOND INPUT IMAGE IS NOT THE CHARACTER/);
    assert.ok(submittedBody.prompt.endsWith("跟着第二张姿态参考图奔跑"));
    assert.equal(result.body.metadata.poseReferenceUsed, true);
    assert.equal(result.body.metadata.stabilizeMotion, true);
    assert.ok(result.body.metadata.motionQa);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("poseReferenceDataUrl requires a character reference and valid image data before any network call", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("must not call network"); };
  try {
    const pose = makeReferenceDataUrl();
    const noCharacter = await generateSpriteSheet({ apiKey: "unit-test-key", prompt: "x", gridKey: "2x2", poseReferenceDataUrl: pose });
    assert.equal(noCharacter.status, 400);
    assert.match(noCharacter.body.error, /requires referenceImageDataUrl/);
    const badPose = await generateSpriteSheet({
      apiKey: "unit-test-key", prompt: "x", gridKey: "2x2",
      referenceImageDataUrl: makeReferenceDataUrl(),
      poseReferenceDataUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw="
    });
    assert.equal(badPose.status, 400);
    assert.match(badPose.body.error, /Pose reference/);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
