import test from "node:test";
import assert from "node:assert/strict";
import {
  finalizeSpriteSheet,
  FRAME_SIZE_MIN,
  FRAME_SIZE_MAX
} from "../lib/sprite-image.mjs";
import { generateSpriteSheet } from "../lib/generate.mjs";
import {
  createPng,
  encodePng,
  decodePng,
  decodeJpeg,
  encodeJpeg,
  fillRect,
  cellsEqual,
  makeTransparentSheet
} from "./helpers.mjs";

test("frameSize omitted keeps the model's native cell size; explicit n enforces n x n cells", () => {
  const source = makeTransparentSheet({ rows: 3, cols: 3, cellSize: 384, margin: 36 });
  const native = finalizeSpriteSheet(source, 3, 3, { loopClosure: false });
  assert.equal(native.frameSize, null);
  assert.equal(native.width, 1152);
  assert.equal(native.cellWidth, 384);
  assert.equal(native.frameResampling.requested, false);
  assert.equal(native.frameResampling.mode, "native");

  const normalized = finalizeSpriteSheet(source, 3, 3, { loopClosure: true, frameSize: 256, transparent: true });
  const output = decodePng(normalized.buffer);
  assert.equal(normalized.frameSize, 256);
  assert.equal(normalized.width, 768);
  assert.equal(normalized.height, 768);
  assert.equal(normalized.cellWidth, 256);
  assert.equal(normalized.cellHeight, 256);
  assert.equal(output.width, 768);
  assert.equal(output.height, 768);
  assert.equal(normalized.loopClosed, true);
  assert.ok(cellsEqual(output, 3, 3), "the normalized last cell must be byte-identical to the first");
  assert.equal(normalized.frameResampling.requested, true);
  assert.equal(normalized.frameResampling.mode, "fit");
  assert.equal(normalized.frameResampling.sourceCellWidth, 384);
  assert.equal(normalized.frameResampling.upscaled, false);
  assert.equal(normalized.motionQa.cellWidth, 256);
  assert.equal(normalized.transparentPixels + normalized.semiTransparentPixels + normalized.opaquePixels, 768 * 768);
});

test("1x1 frameSize produces one n x n image and accepts the whole supported range", () => {
  const source = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 384, margin: 36 });
  for (const frameSize of [FRAME_SIZE_MIN, 256, FRAME_SIZE_MAX]) {
    const result = finalizeSpriteSheet(source, 1, 1, { loopClosure: true, frameSize, transparent: true });
    assert.equal(result.width, frameSize);
    assert.equal(result.height, frameSize);
    assert.equal(result.cellWidth, frameSize);
    assert.equal(result.cellHeight, frameSize);
    assert.equal(result.loopClosed, false);
    assert.equal(decodePng(result.buffer).width, frameSize);
  }
  const upscaled = finalizeSpriteSheet(source, 1, 1, { loopClosure: false, frameSize: 1024, transparent: true });
  assert.equal(upscaled.frameResampling.upscaled, true);
});

test("transparent 2x4 is contained inside n x n with transparent padding and no stretching", () => {
  const width = 1600;
  const height = 900;
  const sheet = encodePng(createPng(width, height, (png) => {
    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        fillRect(png, col * 400, row * 450, 400, 450, [40 + col * 40, 80 + row * 40, 130, 255]);
      }
    }
  }));
  const result = finalizeSpriteSheet(sheet, 2, 4, {
    loopClosure: false,
    outputFormat: "png",
    transparent: true,
    frameSize: 256
  });
  const output = decodePng(result.buffer);
  assert.equal(result.width, 1024);
  assert.equal(result.height, 512);
  assert.equal(result.cellWidth, 256);
  assert.equal(result.cellHeight, 256);
  assert.equal(result.frameResampling.mode, "contain");
  assert.equal(result.frameResampling.cropped, false);
  assert.equal(result.frameResampling.padded, true);
  assert.equal(result.frameResampling.resizedWidth, 228);
  assert.equal(result.frameResampling.resizedHeight, 256);
  const padLeft = Math.floor((256 - result.frameResampling.resizedWidth) / 2);
  const alphaAt = (x, y) => output.data[(y * output.width + x) * 4 + 3];
  assert.equal(alphaAt(padLeft - 1, 20), 0);
  assert.equal(alphaAt(padLeft + 10, 20), 255);
  assert.equal(alphaAt(padLeft + result.frameResampling.resizedWidth, 20), 0);
});

test("opaque 2x4 is center-cropped to square without transparent padding or stretching", () => {
  const width = 1600;
  const height = 900;
  const png = createPng(width, height, (image) => {
    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        fillRect(image, col * 400, row * 450, 400, 450, [30 + col * 30, 90 + row * 30, 150, 255]);
      }
    }
  });
  const pngResult = finalizeSpriteSheet(encodePng(png), 2, 4, {
    loopClosure: false,
    outputFormat: "png",
    transparent: false,
    frameSize: 128
  });
  assert.equal(pngResult.width, 512);
  assert.equal(pngResult.height, 256);
  assert.equal(pngResult.frameResampling.mode, "cover");
  assert.equal(pngResult.frameResampling.cropped, true);
  assert.equal(pngResult.transparentPixels, 0);
  assert.equal(pngResult.opaquePixels, 512 * 256);

  const jpegResult = finalizeSpriteSheet(encodeJpeg(encodePng(png)), 2, 4, {
    loopClosure: true,
    outputFormat: "jpeg",
    transparent: false,
    frameSize: 128
  });
  const jpegOutput = decodeJpeg(jpegResult.buffer);
  assert.equal(jpegResult.width, 512);
  assert.equal(jpegResult.height, 256);
  assert.equal(jpegResult.cellWidth, 128);
  assert.equal(jpegResult.cellHeight, 128);
  assert.equal(jpegResult.frameResampling.mode, "cover");
  assert.equal(jpegOutput.width, 512);
  assert.equal(jpegOutput.height, 256);
  assert.equal(jpegResult.alphaAvailable, false);
});

test("frameSize rejects non-integers and values outside the supported range", () => {
  const source = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 64, margin: 8 });
  for (const invalid of [31, 2049, 256.5, "256", true, NaN]) {
    assert.throws(() => finalizeSpriteSheet(source, 1, 1, { frameSize: invalid }), /frameSize must be an integer/);
  }
});

test("generate validates frameSize before any external request and reports final dimensions", async () => {
  const raw = makeTransparentSheet({ rows: 2, cols: 2, cellSize: 160, margin: 16 });
  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls += 1;
    assert.equal(String(url), "https://gateway.example/v1/images/generations");
    assert.equal(JSON.parse(options.body).size, "1024x1024");
    return new Response(JSON.stringify({ data: [{ b64_json: raw.toString("base64") }] }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
  try {
    const base = {
      apiKey: "unit-test-key",
      provider: "custom",
      modelId: "test-model",
      providerConfig: { apiKey: "unit-test-key", baseUrl: "https://gateway.example/v1" },
      prompt: "frameSize test",
      gridKey: "2x2",
      referenceImageDataUrl: undefined,
      poseReferenceDataUrl: undefined,
      loopClosure: false,
      outputFormat: "png",
      transparent: true,
      lowColorFrames: false,
      matchReferenceLighting: false,
      stabilizeMotion: false
    };
    const invalid = await generateSpriteSheet({ ...base, frameSize: 31 });
    assert.equal(invalid.status, 400);
    assert.match(invalid.body.error, /frameSize must be an integer between 32 and 2048/);
    assert.equal(calls, 0, "invalid frameSize must be rejected before the provider call");

    const result = await generateSpriteSheet({ ...base, frameSize: 128 });
    assert.equal(calls, 1);
    assert.equal(result.status, 200);
    assert.equal(result.body.metadata.frameSize, 128);
    assert.equal(result.body.metadata.cellWidth, 128);
    assert.equal(result.body.metadata.cellHeight, 128);
    assert.equal(result.body.metadata.width, 256);
    assert.equal(result.body.metadata.height, 256);
    assert.equal(result.body.metadata.sourceCellWidth, 160);
    assert.equal(result.body.metadata.frameResampling.mode, "fit");
    const output = decodePng(Buffer.from(result.body.finalImageBase64, "base64"));
    assert.equal(output.width, 256);
    assert.equal(output.height, 256);
    assert.deepEqual(result.body.warnings, []);
  } finally {
    globalThis.fetch = realFetch;
  }
});
