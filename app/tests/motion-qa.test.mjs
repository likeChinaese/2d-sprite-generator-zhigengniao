import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSpriteMotion, stabilizeSpriteFrames } from "../public/motion-qa.js";
import { finalizeSpriteSheet } from "../lib/sprite-image.mjs";
import { createPng, fillRect, encodePng, decodePng, cellsEqual } from "./helpers.mjs";

function makeSheet(cells, cellW = 40, cellH = 40) {
  const png = createPng(cellW * 2, cellH * 2, (image) => {
    cells.forEach((cell, index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      fillRect(image, col * cellW + cell.x, row * cellH + cell.y, cell.w, cell.h, cell.color);
    });
  });
  return encodePng(png);
}

const COLORS = [
  [200, 80, 80, 255],
  [100, 180, 90, 255],
  [110, 90, 200, 255],
  [190, 150, 70, 255]
];

test("motion QA passes distinct, aligned transparent frames without warnings", () => {
  const balanced = [
    [230, 130, 100, 255],
    [140, 170, 100, 255],
    [130, 150, 160, 255],
    [180, 150, 100, 255]
  ];
  const buffer = makeSheet(balanced.map((color) => ({ x: 12, y: 12, w: 16, h: 20, color })));
  const png = decodePng(buffer);
  const qa = analyzeSpriteMotion({ data: png.data, width: png.width, height: png.height, rows: 2, cols: 2, loopClosed: false, alphaAvailable: true });
  assert.equal(qa.verdict, "pass", JSON.stringify(qa.issues));
  assert.equal(qa.geometryAvailable, true);
  assert.equal(qa.uniqueFrames, 4);
  assert.equal(qa.drift.footY, 0);
  assert.equal(qa.drift.footCenterX, 0);
  assert.equal(qa.duplicatePairs.length, 0);
});

test("motion QA flags duplicate/stutter frames and empty cells", () => {
  const buffer = makeSheet([
    { x: 12, y: 12, w: 16, h: 20, color: COLORS[0] },
    { x: 12, y: 12, w: 16, h: 20, color: COLORS[0] },
    { x: 12, y: 12, w: 16, h: 20, color: COLORS[2] },
    { x: 0, y: 0, w: 0, h: 0, color: COLORS[3] }
  ]);
  const png = decodePng(buffer);
  const qa = analyzeSpriteMotion({ data: png.data, width: png.width, height: png.height, rows: 2, cols: 2, loopClosed: false, alphaAvailable: true });
  assert.equal(qa.verdict, "fail");
  assert.ok(qa.issues.some((issue) => issue.code === "DUPLICATE_FRAME"));
  assert.ok(qa.issues.some((issue) => issue.code === "EMPTY_FRAME"));
  assert.ok(qa.duplicatePairs.some((pair) => pair.from === 1 && pair.to === 2));
});

test("motion QA warns about anchor drift and optional stabilization reduces it", () => {
  const buffer = makeSheet([
    { x: 7, y: 8, w: 16, h: 20, color: COLORS[0] },
    { x: 15, y: 12, w: 16, h: 20, color: COLORS[1] },
    { x: 11, y: 6, w: 16, h: 20, color: COLORS[2] },
    { x: 4, y: 11, w: 16, h: 20, color: COLORS[3] }
  ]);
  const png = decodePng(buffer);
  const before = analyzeSpriteMotion({ data: png.data, width: png.width, height: png.height, rows: 2, cols: 2, loopClosed: false, alphaAvailable: true });
  assert.ok(before.drift.footY > 2);
  assert.ok(before.drift.footCenterX > 2);
  assert.ok(before.issues.some((issue) => issue.code === "FOOT_DRIFT"));
  assert.ok(before.issues.some((issue) => issue.code === "ANCHOR_DRIFT"));

  const finalized = finalizeSpriteSheet(buffer, 2, 2, { loopClosure: false, outputFormat: "png", stabilizeMotion: true });
  assert.equal(finalized.motionStabilization.applied, true);
  assert.ok(finalized.motionStabilization.cellsMoved >= 2);
  assert.equal(finalized.motionQa.drift.footY, 0);
  assert.ok(finalized.motionQa.drift.footCenterX <= 1);
  assert.ok(!finalized.motionQa.issues.some((issue) => issue.code === "FOOT_DRIFT"));
});

test("stabilization keeps loop closure and disabled mode stays byte-for-byte deterministic", () => {
  const buffer = makeSheet([
    { x: 7, y: 8, w: 16, h: 20, color: COLORS[0] },
    { x: 15, y: 12, w: 16, h: 20, color: COLORS[1] },
    { x: 11, y: 6, w: 16, h: 20, color: COLORS[2] },
    { x: 4, y: 11, w: 16, h: 20, color: COLORS[3] }
  ]);
  const finalized = finalizeSpriteSheet(buffer, 2, 2, { loopClosure: true, outputFormat: "png", stabilizeMotion: true });
  assert.equal(finalized.loopClosed, true);
  const final = decodePng(finalized.buffer);
  assert.equal(cellsEqual(final, 2, 2), true);
  assert.equal(finalized.motionQa.loopClosed, true);
  assert.equal(finalized.motionQa.issues.some((issue) => issue.code === "DUPLICATE_FRAME"), false);

  const plain = finalizeSpriteSheet(buffer, 2, 2, { loopClosure: false, outputFormat: "png", stabilizeMotion: false });
  assert.equal(plain.motionStabilization.applied, false);
  assert.equal(plain.motionStabilization.reason, "not-requested");
  const plainAgain = finalizeSpriteSheet(buffer, 2, 2, { loopClosure: false, outputFormat: "png", stabilizeMotion: false });
  assert.equal(Buffer.compare(plain.buffer, plainAgain.buffer), 0);
});
