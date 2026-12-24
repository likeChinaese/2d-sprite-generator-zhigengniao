import test from "node:test";
import assert from "node:assert/strict";
import {
  GRID_PRESETS,
  MAX_REFERENCE_IMAGE_BYTES,
  NANO_BANANA_ENDPOINT,
  NANO_BANANA_EDIT_ENDPOINT,
  getGridPreset,
  getSpriteAspectRatio,
  normalizeReferenceDataUrl,
  pickErrorMessage,
  buildSpritePrompt
} from "../lib/api302.mjs";
import { makeReferenceDataUrl } from "./helpers.mjs";

test("image generation endpoints point at gemini-nano-banana-3", () => {
  assert.equal(NANO_BANANA_ENDPOINT, "https://api.302.ai/ws/api/v3/google/nano-banana-3/text-to-image");
  assert.equal(NANO_BANANA_EDIT_ENDPOINT, "https://api.302.ai/ws/api/v3/google/nano-banana-3/edit");
});

test("layout presets include 1x1, 2x2, 2x3, 2x4 and 3x3", () => {
  assert.deepEqual(Object.keys(GRID_PRESETS), ["1x1", "2x2", "2x3", "2x4", "3x3"]);
  assert.deepEqual(
    Object.fromEntries(Object.entries(GRID_PRESETS).map(([key, value]) => [key, value.rows * value.cols])),
    { "1x1": 1, "2x2": 4, "2x3": 6, "2x4": 8, "3x3": 9 }
  );
  const aspects = { "1x1": "1:1", "2x2": "1:1", "2x3": "3:2", "2x4": "16:9", "3x3": "1:1" };
  for (const key of ["1x1", "2x2", "2x3", "2x4", "3x3"]) {
    assert.equal(getGridPreset(key).key, key);
    assert.equal(getSpriteAspectRatio(key), aspects[key]);
  }
  assert.deepEqual(getGridPreset("2x3"), { key: "2x3", rows: 2, cols: 3, frames: 6 });
  assert.deepEqual(getGridPreset("2x4"), { key: "2x4", rows: 2, cols: 4, frames: 8 });
  for (const bad of ["1x4", "2x5", "4x2", "4x4", "2x2x", "", "3×3", "6x6", "2x4x"]) {
    assert.equal(getGridPreset(bad), null, `should reject ${bad}`);
  }
});

test("1x1 prompt asks for one illustration and reflects format/transparent options", () => {
  const raw = "  关羽，水墨风\n第二行 — keep 100% 原样!  ";
  const prompt = buildSpritePrompt(raw, "1x1");
  assert.ok(prompt.endsWith(raw), "player prompt must be preserved verbatim at the end");
  assert.match(prompt, /ONE FULL-BODY CHARACTER ILLUSTRATION/);
  assert.match(prompt, /NOT a sprite sheet/);
  assert.doesNotMatch(prompt, /LOOP CLOSURE/);
  assert.match(prompt, /OUTPUT FORMAT: PNG with alpha channel\./);
  assert.match(prompt, /100% transparent RGBA background/);
  assert.doesNotMatch(prompt, /for clean background removal/);

  const opaque = buildSpritePrompt(raw, "1x1", { transparent: false });
  assert.doesNotMatch(opaque, /100% transparent RGBA background/);
  assert.match(opaque, /OUTPUT FORMAT: PNG\./);
  assert.match(opaque, /plain solid flat-color background/);

  const jpeg = buildSpritePrompt(raw, "1x1", { outputFormat: "jpeg", transparent: false });
  assert.match(jpeg, /OUTPUT FORMAT: JPEG/);
  assert.doesNotMatch(jpeg, /100% transparent RGBA background/);
});

test("multi-frame prompts including 2x3 and 2x4 add loop/transparent/format text only when selected", () => {
  for (const [key, rows, cols, frames] of [["2x2", 2, 2, 4], ["2x3", 2, 3, 6], ["2x4", 2, 4, 8], ["3x3", 3, 3, 9]]) {
    const raw = "  关羽，三国武将，绿色战袍  ";
    const loopPrompt = buildSpritePrompt(raw, key);
    assert.ok(loopPrompt.endsWith(raw));
    assert.match(loopPrompt, new RegExp(`exactly ${rows} rows by ${cols} columns — ${frames} equally sized cells`));
    assert.match(loopPrompt, /LOOP CLOSURE \(CRITICAL\)/);
    assert.match(loopPrompt, /EXACT COPY of frame 1/);
    assert.match(loopPrompt, new RegExp(`Frames 2 through ${frames - 1} contain the motion`));
    assert.match(loopPrompt, /100% transparent RGBA background/);
    assert.match(loopPrompt, /OUTPUT FORMAT: PNG with alpha channel\./);
    assert.match(loopPrompt, /generous empty transparent margin/);
    assert.match(loopPrompt, new RegExp(`canvas aspect ratio of about ${getSpriteAspectRatio(key)}`));

    const openPrompt = buildSpritePrompt(raw, key, { loopClosure: false, transparent: false });
    assert.doesNotMatch(openPrompt, /LOOP CLOSURE/);
    assert.doesNotMatch(openPrompt, /EXACT COPY of frame 1/);
    assert.doesNotMatch(openPrompt, /Frames 2 through/);
    assert.doesNotMatch(openPrompt, /100% transparent RGBA background/);
    assert.match(openPrompt, /do not duplicate the first frame in the final cell/);
    assert.match(openPrompt, /plain solid flat-color background/);

    const jpegPrompt = buildSpritePrompt(raw, key, { loopClosure: false, transparent: false, outputFormat: "jpeg" });
    assert.match(jpegPrompt, /OUTPUT FORMAT: JPEG/);
    assert.doesNotMatch(jpegPrompt, /OUTPUT FORMAT: PNG/);
  }
});

test("buildSpritePrompt rejects unknown layouts", () => {
  assert.throws(() => buildSpritePrompt("x", "1x4"));
  assert.throws(() => buildSpritePrompt("x", "9x9"));
});

test("low-color and reference-lighting constraints are appended only when enabled", () => {
  const raw = "  原样保留的角色提示词\n第二行 unchanged  ";
  const plain = buildSpritePrompt(raw, "3x3", { loopClosure: false, transparent: false });
  assert.doesNotMatch(plain, /no more than 30 distinct colors/i);
  assert.doesNotMatch(plain, /MATCH THE REFERENCE IMAGE'S LIGHTING/);

  const lowColor = buildSpritePrompt(raw, "3x3", { lowColorFrames: true });
  assert.ok(lowColor.endsWith(raw));
  assert.match(lowColor, /LOW-COLOR SPRITE ANIMATION — STRICT 30-COLOR PALETTE LIMIT/);
  assert.match(lowColor, /no more than 30 distinct colors/i);
  assert.match(lowColor, /Every cell and every frame must share one consistent limited palette/);
  assert.doesNotMatch(lowColor, /MATCH THE REFERENCE IMAGE'S LIGHTING/);

  const lighting = buildSpritePrompt(raw, "3x3", { matchReferenceLighting: true });
  assert.ok(lighting.endsWith(raw));
  assert.match(lighting, /MATCH THE REFERENCE IMAGE'S LIGHTING AND TONAL VALUES/);
  assert.match(lighting, /overall brightness, exposure, contrast/);
  assert.match(lighting, /Do not brighten, darken, relight, add glow/);
  assert.doesNotMatch(lighting, /no more than 30 distinct colors/i);

  const both = buildSpritePrompt(raw, "1x1", {
    lowColorFrames: true,
    matchReferenceLighting: true
  });
  assert.ok(both.endsWith(raw));
  assert.match(both, /no more than 30 distinct colors/i);
  assert.match(both, /one coherent limited palette/);
  assert.match(both, /MATCH THE REFERENCE IMAGE'S LIGHTING/);
});

test("inline reference data URLs are normalised and validated", () => {
  const dataUrl = makeReferenceDataUrl();
  const result = normalizeReferenceDataUrl(`  ${dataUrl}\n`);
  assert.equal(result.ok, true);
  assert.equal(result.mime, "png");
  assert.equal(result.dataUrl, dataUrl);
  assert.ok(result.bytes > 0);

  for (const bad of [
    "",
    "https://example.com/reference.png",
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    "data:text/plain;base64,aGVsbG8=",
    "data:image/png;base64,!!!!",
    null,
    {}
  ]) {
    assert.equal(normalizeReferenceDataUrl(bad).ok, false, `should reject ${String(bad)}`);
  }

  assert.equal(normalizeReferenceDataUrl(dataUrl, 4).ok, false, "size limit should be enforced");
  assert.ok(MAX_REFERENCE_IMAGE_BYTES >= 10 * 1024 * 1024);
});

test("nested 302.ai error messages are extracted", () => {
  assert.equal(
    pickErrorMessage({ error: { message: "api key 日限额已用完", type: "rate_limit_exceeded" } }, "fallback"),
    "api key 日限额已用完"
  );
  assert.equal(pickErrorMessage({ detail: [{ msg: "first" }, "second"] }, "fallback"), "first | second");
  assert.equal(pickErrorMessage({ data: { error: "content policy rejected" } }, "fallback"), "content policy rejected");
  assert.equal(pickErrorMessage({}, "fallback"), "fallback");
});
