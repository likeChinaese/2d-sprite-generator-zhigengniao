import test from "node:test";
import assert from "node:assert/strict";
import { finalizeSpriteSheet, getCellGeometry, detectImageFormat } from "../lib/sprite-image.mjs";
import {
  createPng,
  encodePng,
  decodePng,
  decodeJpeg,
  encodeJpeg,
  fillRect,
  cellsEqual,
  makeTransparentSheet,
  makeJpegSheet
} from "./helpers.mjs";

test("getCellGeometry floors to whole cells and handles remainders", () => {
  assert.deepEqual(getCellGeometry(2048, 2048, 3, 3), {
    rows: 3, cols: 3, cellWidth: 682, cellHeight: 682, width: 2046, height: 2046
  });
  assert.deepEqual(getCellGeometry(2048, 2048, 2, 2), {
    rows: 2, cols: 2, cellWidth: 1024, cellHeight: 1024, width: 2048, height: 2048
  });
  assert.deepEqual(getCellGeometry(2048, 1365, 2, 3), {
    rows: 2, cols: 3, cellWidth: 682, cellHeight: 682, width: 2046, height: 1364
  });
  // 2x4 requests the provider's closest supported 16:9 canvas; keep real
  // equal-width cells instead of stretching them to squares.
  assert.deepEqual(getCellGeometry(2048, 1152, 2, 4), {
    rows: 2, cols: 4, cellWidth: 512, cellHeight: 576, width: 2048, height: 1152
  });
  assert.throws(() => getCellGeometry(1, 1, 2, 2));
});

test("detectImageFormat recognizes PNG and JPEG signatures", () => {
  const png = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 16, margin: 4 });
  assert.equal(detectImageFormat(png), "png");
  assert.equal(detectImageFormat(encodeJpeg(png)), "jpeg");
  assert.equal(detectImageFormat(Buffer.from("not an image")), "");
  assert.equal(detectImageFormat(Buffer.alloc(0)), "");
});

test("1x1 PNG: single image, alpha counted, no loop copy", () => {
  const source = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 40, margin: 8 });
  const result = finalizeSpriteSheet(source, 1, 1);
  const output = decodePng(result.buffer);
  assert.equal(result.format, "png");
  assert.equal(result.mime, "image/png");
  assert.equal(result.frames, 1);
  assert.equal(result.loopClosed, false);
  assert.equal(result.alphaAvailable, true);
  assert.equal(output.width, 40);
  assert.equal(output.height, 40);
  assert.equal(result.transparentPixels, 40 * 40 - 24 * 24);
  assert.equal(result.cellTransparentPixels[0], result.transparentPixels);
  assert.equal(result.emptyTransparencyCells, 0);
  const before = decodePng(source);
  assert.equal(Buffer.compare(before.data, output.data), 0, "1x1 pixel data should be preserved");
});

test("2x2 PNG loopClosure=true copies first cell to last", () => {
  const source = makeTransparentSheet({ rows: 2, cols: 2, cellSize: 32, margin: 7 });
  const result = finalizeSpriteSheet(source, 2, 2, { loopClosure: true });
  const output = decodePng(result.buffer);
  assert.equal(output.width, 64);
  assert.equal(output.height, 64);
  assert.equal(result.frames, 4);
  assert.equal(result.loopClosed, true);
  assert.ok(cellsEqual(output, 2, 2), "first and last cells must be byte-identical");
  assert.ok(result.transparentPixels > 0);
  assert.equal(result.cellTransparentPixels.length, 4);
  assert.equal(result.cellTransparentPixels[0], result.cellTransparentPixels[3]);
  assert.equal(
    result.transparentPixels + result.semiTransparentPixels + result.opaquePixels,
    output.width * output.height
  );
});

test("loopClosure=false keeps the last cell independent", () => {
  const source = makeTransparentSheet({ rows: 2, cols: 2, cellSize: 32, margin: 7 });
  const result = finalizeSpriteSheet(source, 2, 2, { loopClosure: false });
  const output = decodePng(result.buffer);
  assert.equal(result.loopClosed, false);
  assert.equal(result.frames, 4);
  assert.equal(cellsEqual(output, 2, 2), false, "last cell must remain its own frame");
});

test("3x3 PNG crops the remainder and copies first cell when loopClosure=true", () => {
  // 94x94 is not divisible by 3; output must be 93x93 (31px cells).
  const padded = createPng(94, 94, (image) => {
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        fillRect(image, col * 31 + 6, row * 31 + 6, 19, 19, [30 + row * 40, 80 + col * 50, 120, 255]);
      }
    }
  });
  const result = finalizeSpriteSheet(encodePng(padded), 3, 3, { loopClosure: true });
  const output = decodePng(result.buffer);
  assert.equal(output.width, 93);
  assert.equal(output.height, 93);
  assert.equal(result.cellWidth, 31);
  assert.equal(result.cellHeight, 31);
  assert.equal(result.loopClosed, true);
  assert.ok(cellsEqual(output, 3, 3));
});

test("PNG without transparency is allowed (transparent option handled by prompt)", () => {
  const png = createPng(16, 16, (image) => {
    fillRect(image, 0, 0, 16, 16, [180, 160, 90, 255]);
  });
  const result = finalizeSpriteSheet(encodePng(png), 2, 2, { loopClosure: false });
  assert.equal(result.transparentPixels, 0);
  assert.equal(result.semiTransparentPixels, 0);
  assert.equal(result.opaquePixels, 256);
  assert.equal(result.alphaAvailable, true);
});

test("near-opaque alpha (250-254) is counted as solid, not semi-transparent", () => {
  const png = createPng(2, 2, (image) => {
    image.data[3] = 0;
    image.data[7] = 254;
    image.data[11] = 255;
    image.data[15] = 200;
  });
  const result = finalizeSpriteSheet(encodePng(png), 1, 1);
  assert.equal(result.transparentPixels, 1);
  assert.equal(result.opaquePixels, 2);
  assert.equal(result.semiTransparentPixels, 1);
});

test("JPEG output is encoded as JPEG and has no alpha stats", () => {
  const source = makeJpegSheet(72);
  assert.equal(detectImageFormat(source), "jpeg");
  const result = finalizeSpriteSheet(source, 2, 2, { loopClosure: true, outputFormat: "jpeg" });
  const decoded = decodeJpeg(result.buffer);
  assert.equal(result.format, "jpeg");
  assert.equal(result.mime, "image/jpeg");
  assert.equal(result.alphaAvailable, false);
  assert.equal(result.loopClosed, true);
  assert.equal(result.width, 72);
  assert.equal(result.height, 72);
  assert.equal(result.transparentPixels, undefined);
  assert.equal(result.buffer[0], 0xff);
  assert.equal(result.buffer[1], 0xd8);
  assert.equal(decoded.width, 72);
  assert.equal(decoded.height, 72);
});

test("JPEG input to PNG output is decoded correctly", () => {
  const source = makeJpegSheet(72);
  const result = finalizeSpriteSheet(source, 2, 2, { loopClosure: false, outputFormat: "png" });
  const output = decodePng(result.buffer);
  assert.equal(result.format, "png");
  assert.equal(output.width, 72);
  assert.equal(output.height, 72);
  assert.equal(result.alphaAvailable, true);
  assert.equal(result.transparentPixels, 0, "JPEG has no alpha channel");
});
