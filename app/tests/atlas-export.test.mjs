import test from "node:test";
import assert from "node:assert/strict";
import {
  ATLAS_SCHEMA,
  ATLAS_VERSION,
  atlasGodotTexturePath,
  buildAtlasDocument,
  buildAtlasTextFiles,
  computeFootAnchor,
  defaultAtlasAnimationName,
  defaultAtlasAssetName,
  isValidAtlasName,
  slugifyAtlasName,
  toCocosPlist,
  toGodotSpriteFrames,
  validateAtlasDocument
} from "../public/atlas-export.js";

function anchors(count, y = 0.9) {
  return Array.from({ length: count }, (_, index) => ({ x: 0.4 + index * 0.01, y }));
}

function makeDoc(overrides = {}) {
  return buildAtlasDocument({
    layout: { rows: 3, cols: 3 },
    image: { file: "robin-idle.png", width: 768, height: 768, format: "png", hasAlpha: true },
    animationName: "idle",
    fps: 12,
    loop: true,
    loopClosure: true,
    anchorMode: "auto",
    frameAnchors: anchors(9),
    ...overrides
  });
}

test("3x3 loop-closed atlas drops the duplicate last cell and keeps canonical timing/anchor data", () => {
  const document = makeDoc();
  assert.equal(document.schema, ATLAS_SCHEMA);
  assert.equal(document.version, ATLAS_VERSION);
  assert.equal(document.anchorSpace, "normalized-top-left");
  assert.deepEqual(document.source, { rows: 3, cols: 3, loopClosure: true });
  assert.deepEqual(document.image, {
    file: "robin-idle.png", width: 768, height: 768, format: "png", hasAlpha: true
  });
  assert.deepEqual(Object.keys(document.frames), ["idle_01", "idle_02", "idle_03", "idle_04", "idle_05", "idle_06", "idle_07", "idle_08"]);
  assert.deepEqual(document.frames.idle_01.rect, { x: 0, y: 0, w: 256, h: 256 });
  assert.deepEqual(document.frames.idle_04.rect, { x: 0, y: 256, w: 256, h: 256 });
  assert.deepEqual(document.frames.idle_08.rect, { x: 256, y: 512, w: 256, h: 256 });
  assert.equal(document.frames.idle_09, undefined);
  assert.deepEqual(document.frames.idle_01.anchor, { x: 0.4, y: 0.9 });
  assert.equal(document.frames.idle_01.trimmed, false);
  assert.equal(document.animations.idle.fps, 12);
  assert.equal(document.animations.idle.loop, true);
  assert.equal(document.animations.idle.loopMode, "forward");
  assert.deepEqual(document.animations.idle.frames.map((entry) => entry.frame), [
    "idle_01", "idle_02", "idle_03", "idle_04", "idle_05", "idle_06", "idle_07", "idle_08"
  ]);
  assert.equal(document.animations.idle.frames[0].durationMs, 83.333);
  assert.equal(document.animations.idle.frames[1].durationMs, 83.333);
  assert.equal(document.animations.idle.totalDurationMs, 666.664);
  assert.equal(validateAtlasDocument(document), document);
  assert.doesNotMatch(JSON.stringify(document), /prompt|apiKey|provider/i);
});

test("non-closed rectangular grids keep every cell, row-major, with integer rects and no leftover 9th frame", () => {
  const document = makeDoc({
    layout: { rows: 2, cols: 3 },
    image: { file: "robin-walk.jpg", width: 768, height: 512, format: "jpeg", hasAlpha: false },
    animationName: "walk",
    fps: 10,
    loop: false,
    loopClosure: false,
    anchorMode: "auto",
    frameAnchors: [{ x: 0.4, y: 0.8 }, null, { x: 0.42, y: 0.8 }, { x: 0.43, y: 0.8 }, { x: 0.44, y: 0.8 }, { x: 0.45, y: 0.8 }]
  });
  assert.equal(document.image.format, "jpeg");
  assert.equal(document.image.hasAlpha, false);
  assert.equal(document.frames.walk_06.rect.x, 512);
  assert.equal(document.frames.walk_04.rect.y, 256);
  assert.equal(document.frameCount, undefined);
  assert.equal(Object.keys(document.frames).length, 6);
  assert.equal(document.animations.walk.frames.length, 6);
  assert.equal(document.animations.walk.frames[0].durationMs, 100);
  assert.equal(document.animations.walk.totalDurationMs, 600);
  assert.equal(document.animations.walk.loop, false);
  assert.equal(document.source.loopClosure, false);
  // Auto anchors with a null detection fall back to bottom-centre.
  assert.deepEqual(document.frames.walk_01.anchor, { x: 0.4, y: 0.8 });
  assert.deepEqual(document.frames.walk_02.anchor, { x: 0.5, y: 1 });
  assert.deepEqual(document.frames.walk_03.anchor, { x: 0.42, y: 0.8 });
  assert.throws(() => toGodotSpriteFrames(makeDoc()), /texturePath/);
  assert.throws(() => toCocosPlist(makeDoc(), { textureFile: "../robin-idle.png" }), /textureFile/);
});

test("1x1 and every supported grid produce valid documents in loop and non-loop modes", () => {
  const grids = [
    ["1x1", 1, 1], ["2x2", 2, 2], ["2x3", 2, 3], ["2x4", 2, 4], ["3x3", 3, 3]
  ];
  for (const [key, rows, cols] of grids) {
    const width = cols * 96;
    const height = rows * 96;
    const total = rows * cols;
    for (const loopClosure of [false, true]) {
      const document = makeDoc({
        layout: { rows, cols },
        image: { file: `robin-${key}.png`, width, height, format: "png", hasAlpha: true },
        animationName: "default",
        fps: 15,
        loop: loopClosure,
        loopClosure,
        anchorMode: "bottom",
        frameAnchors: []
      });
      const expectedFrames = loopClosure && total > 1 ? total - 1 : total;
      assert.equal(Object.keys(document.frames).length, expectedFrames, `${key} loop=${loopClosure}`);
      assert.equal(document.animations.default.frames.length, expectedFrames, `${key} loop=${loopClosure}`);
      assert.equal(document.source.loopClosure, loopClosure && total > 1);
      assert.deepEqual(document.frames.default_01.anchor, { x: 0.5, y: 1 });
      for (const frame of Object.values(document.frames)) {
        assert.equal(frame.rect.w, 96);
        assert.equal(frame.rect.h, 96);
        assert.ok(frame.rect.x + frame.rect.w <= width);
        assert.ok(frame.rect.y + frame.rect.h <= height);
      }
    }
  }
});

test("anchor modes: auto uses detected anchors, bottom/center override, auto falls back to bottom-centre", () => {
  const detected = makeDoc({ anchorMode: "auto", frameAnchors: [{ x: 0.4571234, y: 0.937654 }, null] });
  assert.deepEqual(detected.frames.idle_01.anchor, { x: 0.457123, y: 0.937654 });
  assert.deepEqual(detected.frames.idle_02.anchor, { x: 0.5, y: 1 });
  const bottom = makeDoc({ anchorMode: "bottom", frameAnchors: anchors(9) });
  assert.deepEqual(bottom.frames.idle_01.anchor, { x: 0.5, y: 1 });
  const center = makeDoc({ anchorMode: "center", frameAnchors: anchors(9) });
  assert.deepEqual(center.frames.idle_01.anchor, { x: 0.5, y: 0.5 });
  assert.throws(() => makeDoc({ anchorMode: "top" }), /anchor mode/i);
  const invalidAuto = makeDoc({ frameAnchors: [{ x: 1.2, y: 0.5 }] });
  assert.deepEqual(invalidAuto.frames.idle_01.anchor, { x: 0.5, y: 1 });
});

test("computeFootAnchor detects an alpha-weighted foot centre and rejects opaque/empty cells", () => {
  const width = 32;
  const height = 32;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 8; y <= 23; y += 1) {
    for (let x = 10; x <= 19; x += 1) {
      const offset = (y * width + x) * 4;
      rgba[offset] = 200;
      rgba[offset + 1] = 120;
      rgba[offset + 2] = 50;
      rgba[offset + 3] = 255;
    }
  }
  const anchor = computeFootAnchor(rgba, width, height);
  assert.ok(anchor);
  assert.equal(anchor.x, 0.46875);
  assert.equal(anchor.y, 0.75);
  // A fully opaque image has no usable silhouette signal.
  rgba.fill(255);
  assert.equal(computeFootAnchor(rgba, width, height), null);
  // An entirely transparent cell is empty.
  rgba.fill(0);
  assert.equal(computeFootAnchor(rgba, width, height), null);
  assert.throws(() => computeFootAnchor(rgba, 0, height), /positive integer/);
  assert.throws(() => computeFootAnchor(rgba.slice(0, 5), width, height), /smaller/);
});

test("name helpers, default names and option validation", () => {
  assert.equal(isValidAtlasName("idle_01"), true);
  assert.equal(isValidAtlasName("bad name"), false);
  assert.equal(isValidAtlasName("bad.name"), false);
  assert.equal(slugifyAtlasName("Attack! Big"), "attack-big");
  assert.equal(slugifyAtlasName(""), "sprite");
  assert.equal(defaultAtlasAssetName("up-left", "3x3"), "sprite-up-left-3x3");
  assert.equal(defaultAtlasAssetName("single", "2x4"), "sprite-single-2x4");
  assert.equal(defaultAtlasAnimationName("single"), "default");
  assert.equal(defaultAtlasAnimationName("up-left"), "up-left");
  assert.equal(defaultAtlasAnimationName(""), "default");
  assert.throws(() => makeDoc({ animationName: "idle 01" }), /Animation name/);
  assert.throws(() => makeDoc({ fps: 0 }), /FPS/);
  assert.throws(() => makeDoc({ fps: 61 }), /FPS/);
  assert.throws(() => makeDoc({ fps: 12.5 }), /FPS/);
  assert.throws(() => makeDoc({ image: { file: "robin.png", width: 767, height: 768, format: "png", hasAlpha: true } }), /divisible/);
  assert.throws(() => makeDoc({ image: { file: "robin.webp", width: 768, height: 768, format: "png", hasAlpha: true } }), /image.file/);
  const longest = "a".repeat(48);
  const longDoc = makeDoc({ animationName: longest });
  assert.equal(longDoc.frames[`${longest}_01`].rect.w, 256);
  assert.equal(validateAtlasDocument(longDoc), longDoc);
});

test("validateAtlasDocument rejects out-of-bounds rects, missing frame references and bad totals", () => {
  const outOfBounds = structuredClone(makeDoc());
  outOfBounds.frames.idle_08.rect.x = 600;
  assert.throws(() => validateAtlasDocument(outOfBounds), /exceeds the image/);
  const missing = structuredClone(makeDoc());
  missing.animations.idle.frames[0].frame = "idle_99";
  assert.throws(() => validateAtlasDocument(missing), /missing frame/);
  const badTotal = structuredClone(makeDoc());
  badTotal.animations.idle.totalDurationMs = 1;
  assert.throws(() => validateAtlasDocument(badTotal), /totalDurationMs/);
  const badSchema = structuredClone(makeDoc());
  badSchema.schema = "other";
  assert.throws(() => validateAtlasDocument(badSchema), /schema/);
  assert.throws(() => validateAtlasDocument(null), /must be an object/);
});

test("Godot .tres contains SpriteFrames, AtlasTexture regions, relative durations, fps and loop", () => {
  const document = makeDoc();
  const texturePath = atlasGodotTexturePath(document, "res://sprites/robin-idle/");
  assert.equal(texturePath, "res://sprites/robin-idle/robin-idle.png");
  const tres = toGodotSpriteFrames(document, { texturePath });
  assert.match(tres, /^\[gd_resource type="SpriteFrames" load_steps=10 format=3\]/);
  assert.match(tres, /\[ext_resource type="Texture2D" path="res:\/\/sprites\/robin-idle\/robin-idle\.png" id="1_atlas"\]/);
  assert.equal((tres.match(/\[sub_resource type="AtlasTexture"/g) || []).length, 8);
  assert.match(tres, /region = Rect2\(256, 512, 256, 256\)/);
  assert.doesNotMatch(tres, /AtlasTexture_09/);
  assert.match(tres, /"duration": 1\.0,/);
  assert.match(tres, /"loop": true,/);
  assert.match(tres, /"name": &"idle",/);
  assert.match(tres, /"speed": 12\.0/);
  assert.match(tres, /animations = \[\{/);
  assert.match(tres, /SubResource\("AtlasTexture_08"\)/);
  assert.throws(() => toGodotSpriteFrames(document, { texturePath: "sprites/robin.png" }), /res:\/\//);
  assert.throws(() => toGodotSpriteFrames(document, { texturePath: "res://sprites/../robin.png" }), /res:\/\//);
  assert.throws(() => toGodotSpriteFrames(document, { texturePath: 'res://sprites/a"b.png' }), /res:\/\//);
  const noLoop = makeDoc({ loop: false });
  assert.match(toGodotSpriteFrames(noLoop, { texturePath }), /"loop": false/);
});

test("Cocos plist uses format 3, TexturePacker frame keys and bottom-left anchors", () => {
  const document = makeDoc();
  const plist = toCocosPlist(document, { textureFile: "robin-idle.png" });
  assert.match(plist, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(plist, /<key>format<\/key>\s*<integer>3<\/integer>/);
  assert.match(plist, /<key>textureFileName<\/key>\s*<string>robin-idle\.png<\/string>/);
  assert.match(plist, /<key>realTextureFileName<\/key>\s*<string>robin-idle\.png<\/string>/);
  assert.match(plist, /<key>size<\/key>\s*<string>\{768,768\}<\/string>/);
  assert.equal((plist.match(/<key>idle_0\d\.png<\/key>/g) || []).length, 8);
  assert.doesNotMatch(plist, /idle_09\.png/);
  assert.match(plist, /<key>idle_01\.png<\/key>\s*<dict>\s*<key>anchor<\/key>\s*<string>\{0\.4,0\.1\}<\/string>/);
  assert.match(plist, /<key>frame<\/key>\s*<string>\{\{0,0\},\{256,256\}\}<\/string>/);
  assert.match(plist, /<key>idle_08\.png<\/key>[\s\S]*?<string>\{\{256,512\},\{256,256\}\}<\/string>/);
  assert.match(plist, /<key>sourceColorRect<\/key>\s*<string>\{\{0,0\},\{256,256\}\}<\/string>/);
  assert.match(plist, /<key>sourceSize<\/key>\s*<string>\{256,256\}<\/string>/);
  assert.equal((plist.match(/<key>anchor<\/key>/g) || []).length, 8);
  assert.equal((plist.match(/<dict>/g) || []).length, (plist.match(/<\/dict>/g) || []).length);
  assert.match(plist, /<\/plist>\n$/);
  assert.throws(() => toCocosPlist(document, { textureFile: "nested/robin-idle.png" }), /textureFile/);
});

test("text package always includes canonical JSON and the selected engine file only", () => {
  const document = makeDoc();
  const godot = buildAtlasTextFiles(document, { engine: "godot", godotResourceDir: "res://sprites/robin-idle/" });
  assert.deepEqual(godot.map((file) => file.name), ["robin-idle.atlas.json", "robin-idle.tres", "README.txt"]);
  assert.deepEqual(JSON.parse(godot[0].text), document);
  assert.match(godot[1].text, /SpriteFrames/);
  assert.match(godot[2].text, /GODOT 4\.3\+/);
  assert.match(godot[2].text, /res:\/\/sprites\/robin-idle\/robin-idle\.png/);
  assert.match(godot[2].text, /NO pivot property/);
  assert.match(godot[2].text, /Example using frame 1's anchor \(0\.4, 0\.9\) at 256x256: offset = Vector2\(-102\.4, -230\.4\)/);

  const cocos = buildAtlasTextFiles(document, { engine: "cocos" });
  assert.deepEqual(cocos.map((file) => file.name), ["robin-idle.atlas.json", "robin-idle.plist", "README.txt"]);
  assert.match(cocos[1].text, /<plist version="1\.0">/);
  assert.match(cocos[2].text, /COCOS2D-X 4\.x \/ COCOS CREATOR 3\.8/);
  assert.match(cocos[2].text, /setDelayPerUnit\(1\.0f \/ fps\)/);

  const json = buildAtlasTextFiles(document, { engine: "json" });
  assert.deepEqual(json.map((file) => file.name), ["robin-idle.atlas.json", "README.txt"]);
  assert.throws(() => buildAtlasTextFiles(document, { engine: "unity" }), /Unknown atlas engine/);
});
