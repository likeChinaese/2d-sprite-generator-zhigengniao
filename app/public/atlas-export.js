// Engine-atlas export builders. This module is intentionally DOM-free so the
// same canonical document / native files can be tested from Node and reused
// by a future CLI. The final sheet PNG is only referenced, never re-encoded.

export const ATLAS_SCHEMA = "robin.atlas";
export const ATLAS_VERSION = 1;
export const ATLAS_ENGINES = Object.freeze({
  godot: { label: "Godot 4.3+", extension: "tres" },
  cocos: { label: "Cocos2d-x 4.x / Cocos Creator 3.8", extension: "plist" },
  json: { label: "通用 JSON", extension: "json" }
});

export const ATLAS_FPS_MIN = 1;
export const ATLAS_FPS_MAX = 60;
export const ATLAS_FALLBACK_ANCHOR = Object.freeze({ x: 0.5, y: 1 });
const ANCHOR_EPSILON = 1e-6;

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function numberText(value) {
  return String(round(value, 6));
}

function floatText(value) {
  const rounded = round(value, 6);
  return Number.isInteger(rounded) ? `${rounded}.0` : String(rounded);
}

function normalizeFpsValue(value) {
  const fps = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (!Number.isInteger(fps) || fps < ATLAS_FPS_MIN || fps > ATLAS_FPS_MAX) {
    throw new Error(`FPS must be an integer between ${ATLAS_FPS_MIN} and ${ATLAS_FPS_MAX}`);
  }
  return fps;
}

/** True for names safe on every target engine and as a cross-platform file stem. */
export function isValidAtlasName(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(value);
}

export function assertAtlasName(value, label = "name") {
  if (!isValidAtlasName(value)) {
    throw new Error(`${label} must start with a letter/digit and use only letters, digits, "_" or "-" (max 48 characters)`);
  }
  return value;
}

function isValidAtlasFrameName(value) {
  // The animation prefix may use the full 48-character name budget and the
  // generated "_NN" suffix sits on top of that.
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value);
}

/** Turn a task key (for example "up-left" or "single") into a safe default slug. */
export function slugifyAtlasName(value, fallback = "sprite") {
  let slug = String(value ?? "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug) slug = fallback;
  if (!/^[a-z0-9]/.test(slug)) slug = `sprite-${slug}`;
  slug = slug.slice(0, 48).replace(/-+$/g, "");
  return isValidAtlasName(slug) ? slug : fallback;
}

export function defaultAtlasAssetName(taskKey, gridKey) {
  return slugifyAtlasName(`sprite-${taskKey || "single"}-${gridKey || "3x3"}`);
}

export function defaultAtlasAnimationName(taskKey) {
  if (!taskKey || taskKey === "single") return "default";
  return isValidAtlasName(taskKey) ? taskKey : slugifyAtlasName(taskKey, "default");
}

export function atlasImageExtension(format) {
  return format === "jpeg" ? "jpg" : "png";
}

function assertFrameAnchor(value) {
  if (!isPlainObject(value)) return false;
  const x = Number(value.x);
  const y = Number(value.y);
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1 && y >= 0 && y <= 1;
}

function resolveAnchor(mode, provided) {
  if (mode === "bottom") return { ...ATLAS_FALLBACK_ANCHOR };
  if (mode === "center") return { x: 0.5, y: 0.5 };
  if (mode === "auto") {
    if (assertFrameAnchor(provided)) {
      return { x: round(provided.x, 6), y: round(provided.y, 6) };
    }
    return { ...ATLAS_FALLBACK_ANCHOR };
  }
  throw new Error(`Unknown anchor mode: ${mode}`);
}

/**
 * Foot-centre anchor for one RGBA cell. Uses the same alpha thresholds as
 * motion-qa.js: visible alpha is > 16 and alpha < 250 means the image actually
 * has usable alpha (a fully opaque JPEG/PNG returns null so the caller can
 * fall back to bottom-centre). Coordinates are normalised to the cell with
 * origin at the top-left, y pointing down.
 */
export function computeFootAnchor(data, width, height) {
  if (!data || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("computeFootAnchor expects RGBA pixels with positive integer dimensions");
  }
  if (data.length < width * height * 4) throw new Error("RGBA pixel buffer is smaller than width * height * 4");
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let hasSoftAlpha = false;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha < 250) hasSoftAlpha = true;
      if (alpha > 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!hasSoftAlpha || maxX < 0) return null;
  const footBand = Math.max(3, Math.round(height * 0.06));
  const bandTop = Math.max(minY, maxY - footBand + 1);
  let weightedX = 0;
  let weight = 0;
  for (let y = bandTop; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 16) {
        weightedX += (x + 0.5) * alpha;
        weight += alpha;
      }
    }
  }
  if (weight <= 0) return null;
  return {
    x: round(clamp(weightedX / weight / width, 0, 1), 6),
    y: round(clamp((maxY + 1) / height, 0, 1), 6)
  };
}

/**
 * Build the canonical atlas document. `frameAnchors` is optional and only
 * consulted for anchorMode "auto"; entries may be null (fallback).
 */
export function buildAtlasDocument({
  layout,
  image,
  animationName,
  fps,
  loop = false,
  loopClosure = false,
  anchorMode = "auto",
  frameAnchors = []
} = {}) {
  if (!isPlainObject(layout)) throw new Error("Atlas layout is required");
  const rows = Number(layout.rows);
  const cols = Number(layout.cols);
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1) {
    throw new Error("Atlas layout rows/cols must be positive integers");
  }
  if (!isPlainObject(image)) throw new Error("Atlas image metadata is required");
  const width = Number(image.width);
  const height = Number(image.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < cols || height < rows) {
    throw new Error("Atlas image dimensions must be positive integers large enough for the grid");
  }
  if (width % cols !== 0 || height % rows !== 0) {
    throw new Error("Atlas image dimensions must be divisible by the grid columns/rows");
  }
  const format = image.format === "jpeg" || image.format === "jpg" ? "jpeg" : image.format === "png" ? "png" : "";
  if (!format) throw new Error("Atlas image format must be png or jpeg");
  if (typeof image.file !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]*\.(png|jpe?g)$/i.test(image.file)) {
    throw new Error("Atlas image.file must be a plain PNG/JPEG file name");
  }
  assertAtlasName(animationName, "Animation name");
  const fpsValue = normalizeFpsValue(fps);
  if (!["auto", "bottom", "center"].includes(anchorMode)) {
    throw new Error(`Unknown anchor mode: ${anchorMode}`);
  }

  const frameWidth = width / cols;
  const frameHeight = height / rows;
  const gridFrames = rows * cols;
  const loopClosed = Boolean(loopClosure) && gridFrames > 1;
  // A server-closed loop's last cell is an exact copy of cell 1. Playback and
  // the atlas intentionally use only the unique N-1 frames; the PNG is intact.
  const exportedFrames = loopClosed ? gridFrames - 1 : gridFrames;
  const durationMs = round(1000 / fpsValue, 3);
  const pad = Math.max(2, String(exportedFrames).length);
  const frames = {};
  const ordered = [];
  for (let index = 0; index < exportedFrames; index += 1) {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const name = `${animationName}_${String(index + 1).padStart(pad, "0")}`;
    frames[name] = {
      rect: { x: col * frameWidth, y: row * frameHeight, w: frameWidth, h: frameHeight },
      sourceSize: { w: frameWidth, h: frameHeight },
      trimmed: false,
      anchor: resolveAnchor(anchorMode, Array.isArray(frameAnchors) ? frameAnchors[index] : null)
    };
    ordered.push({ frame: name, durationMs });
  }

  const document = {
    schema: ATLAS_SCHEMA,
    version: ATLAS_VERSION,
    generator: "Robin Pictures / AI Sprite Sheet Generator",
    image: {
      file: image.file,
      width,
      height,
      format,
      hasAlpha: Boolean(image.hasAlpha)
    },
    anchorSpace: "normalized-top-left",
    source: { rows, cols, loopClosure: loopClosed },
    frames,
    animations: {
      [animationName]: {
        fps: fpsValue,
        loop: Boolean(loop),
        loopMode: "forward",
        totalDurationMs: round(durationMs * exportedFrames, 3),
        frames: ordered
      }
    }
  };
  validateAtlasDocument(document);
  return document;
}

/** Throws a descriptive Error when a canonical document is malformed. */
export function validateAtlasDocument(document) {
  const fail = (message) => { throw new Error(`Invalid atlas document: ${message}`); };
  if (!isPlainObject(document)) fail("document must be an object");
  if (document.schema !== ATLAS_SCHEMA) fail(`schema must be ${ATLAS_SCHEMA}`);
  if (document.version !== ATLAS_VERSION) fail(`version must be ${ATLAS_VERSION}`);
  if (!isPlainObject(document.image)) fail("image is missing");
  const { file, width, height, format } = document.image;
  if (typeof file !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]*\.(png|jpe?g)$/i.test(file)) fail("image.file is invalid");
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) fail("image dimensions are invalid");
  if (format !== "png" && format !== "jpeg") fail("image.format must be png or jpeg");
  if (typeof document.image.hasAlpha !== "boolean") fail("image.hasAlpha must be boolean");
  if (document.anchorSpace !== "normalized-top-left") fail("anchorSpace must be normalized-top-left");
  if (!isPlainObject(document.source) || !Number.isInteger(document.source.rows) || !Number.isInteger(document.source.cols)) {
    fail("source grid is missing");
  }
  if (typeof document.source.loopClosure !== "boolean") fail("source.loopClosure must be boolean");
  if (!isPlainObject(document.frames) || Object.keys(document.frames).length === 0) fail("frames must not be empty");
  for (const [name, frame] of Object.entries(document.frames)) {
    if (!isValidAtlasFrameName(`${name}`)) fail(`frame name ${name} is invalid`);
    if (!isPlainObject(frame) || !isPlainObject(frame.rect) || !isPlainObject(frame.sourceSize)) fail(`frame ${name} is malformed`);
    const { x, y, w, h } = frame.rect;
    if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1) fail(`frame ${name} rect is invalid`);
    if (x + w > width || y + h > height) fail(`frame ${name} rect exceeds the image`);
    if (!Number.isInteger(frame.sourceSize.w) || !Number.isInteger(frame.sourceSize.h)) fail(`frame ${name} sourceSize is invalid`);
    if (typeof frame.trimmed !== "boolean") fail(`frame ${name} trimmed must be boolean`);
    if (!isPlainObject(frame.anchor) || !assertFrameAnchor(frame.anchor)) fail(`frame ${name} anchor is invalid`);
  }
  if (!isPlainObject(document.animations) || Object.keys(document.animations).length === 0) fail("animations must not be empty");
  for (const [name, animation] of Object.entries(document.animations)) {
    if (!isValidAtlasName(name)) fail(`animation name ${name} is invalid`);
    if (!isPlainObject(animation)) fail(`animation ${name} is malformed`);
    if (!Number.isInteger(animation.fps) || animation.fps < ATLAS_FPS_MIN || animation.fps > ATLAS_FPS_MAX) fail(`animation ${name} fps is invalid`);
    if (typeof animation.loop !== "boolean") fail(`animation ${name} loop must be boolean`);
    if (animation.loopMode !== "forward") fail(`animation ${name} loopMode must be forward`);
    if (!Array.isArray(animation.frames) || animation.frames.length === 0) fail(`animation ${name} has no frames`);
    let sum = 0;
    for (const entry of animation.frames) {
      if (!isPlainObject(entry) || typeof entry.frame !== "string" || !(entry.frame in document.frames)) {
        fail(`animation ${name} references a missing frame`);
      }
      if (!Number.isFinite(entry.durationMs) || entry.durationMs <= 0) fail(`animation ${name} has an invalid durationMs`);
      sum += entry.durationMs;
    }
    if (!Number.isFinite(animation.totalDurationMs) || Math.abs(animation.totalDurationMs - sum) > 0.01) {
      fail(`animation ${name} totalDurationMs does not match its frames`);
    }
  }
  return document;
}

function normalizeGodotResourceDir(value) {
  let directory = String(value || "").trim().replace(/\/+$/g, "");
  if (!directory.startsWith("res://")) throw new Error("Godot resource directory must start with res://");
  const rest = directory.slice("res://".length);
  const segments = rest ? rest.split("/") : [];
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || segment.includes("\\") || segment.includes('"') || /[\u0000-\u001f]/.test(segment))) {
    throw new Error("Godot resource directory contains an unsafe path segment");
  }
  return `res://${segments.join("/")}`;
}

export function atlasGodotTexturePath(document, resourceDir) {
  validateAtlasDocument(document);
  const base = normalizeGodotResourceDir(resourceDir || `res://sprites/${document.image.file.replace(/\.[^.]+$/, "")}`);
  return `${base}/${document.image.file}`;
}

/**
 * Godot 4 SpriteFrames resource. Per-frame duration is a relative weight and
 * animation speed is FPS, matching SpriteFrames.get_frame_duration().
 * SpriteFrames has no pivot property: anchors remain in the canonical JSON.
 */
export function toGodotSpriteFrames(document, { texturePath } = {}) {
  validateAtlasDocument(document);
  if (typeof texturePath !== "string" || !texturePath.startsWith("res://") || texturePath.includes("..") || texturePath.includes("\\") || texturePath.includes('"') || /[\u0000-\u001f]/.test(texturePath)) {
    throw new Error("Godot texturePath must be a safe res:// path");
  }
  const frameNames = Object.keys(document.frames);
  const subId = new Map();
  frameNames.forEach((name, index) => {
    subId.set(name, `AtlasTexture_${String(index + 1).padStart(2, "0")}`);
  });
  const lines = [
    `[gd_resource type="SpriteFrames" load_steps=${frameNames.length + 2} format=3]`,
    "",
    `[ext_resource type="Texture2D" path="${texturePath}" id="1_atlas"]`,
    ""
  ];
  for (const name of frameNames) {
    const { x, y, w, h } = document.frames[name].rect;
    lines.push(
      `[sub_resource type="AtlasTexture" id="${subId.get(name)}"]`,
      `atlas = ExtResource("1_atlas")`,
      `region = Rect2(${x}, ${y}, ${w}, ${h})`,
      ""
    );
  }
  const animationBlocks = Object.entries(document.animations).map(([name, animation]) => {
    const frameBlocks = animation.frames.map((entry) => [
      "{",
      // Four decimals keeps a uniform 1000/fps frame at exactly 1.0 despite
      // durationMs being rounded to three decimals in the canonical JSON.
      `"duration": ${floatText(round((entry.durationMs * animation.fps) / 1000, 4))},`,
      `"texture": SubResource("${subId.get(entry.frame)}")`,
      "}"
    ].join("\n"));
    return [
      "{",
      `"frames": [${frameBlocks.join(", ")}],`,
      `"loop": ${animation.loop},`,
      `"name": &"${name}",`,
      `"speed": ${floatText(animation.fps)}`,
      "}"
    ].join("\n");
  });
  lines.push("[resource]", `animations = [${animationBlocks.join(", ")}]`, "");
  return lines.join("\n");
}

function xmlEscape(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/**
 * TexturePacker-style Cocos2d plist (format 3). Frame keys carry the ".png"
 * suffix used by TexturePacker/Cocos even when the texture itself is JPEG.
 * Cocos anchors use the bottom-left origin, so y is inverted from the
 * canonical top-left normalized anchor.
 */
export function toCocosPlist(document, { textureFile } = {}) {
  validateAtlasDocument(document);
  if (typeof textureFile !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]*\.(png|jpe?g)$/i.test(textureFile)) {
    throw new Error("Cocos textureFile must be a plain PNG/JPEG file name");
  }
  const frames = Object.entries(document.frames).map(([name, frame]) => {
    const { x, y, w, h } = frame.rect;
    const anchorY = round(1 - frame.anchor.y, 6);
    return [
      `    <key>${xmlEscape(name)}.png</key>`,
      "    <dict>",
      "      <key>anchor</key>",
      `      <string>{${numberText(frame.anchor.x)},${numberText(anchorY)}}</string>`,
      "      <key>frame</key>",
      `      <string>{{${x},${y}},{${w},${h}}}</string>`,
      "      <key>offset</key>",
      "      <string>{0,0}</string>",
      "      <key>rotated</key>",
      "      <false/>",
      "      <key>sourceColorRect</key>",
      `      <string>{{0,0},{${w},${h}}}</string>`,
      "      <key>sourceSize</key>",
      `      <string>{${w},${h}}</string>`,
      "    </dict>"
    ].join("\n");
  }).join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>frames</key>",
    "  <dict>",
    frames,
    "  </dict>",
    "  <key>metadata</key>",
    "  <dict>",
    "    <key>format</key>",
    "    <integer>3</integer>",
    "    <key>realTextureFileName</key>",
    `    <string>${xmlEscape(textureFile)}</string>`,
    "    <key>size</key>",
    `    <string>{${document.image.width},${document.image.height}}</string>`,
    "    <key>textureFileName</key>",
    `    <string>${xmlEscape(textureFile)}</string>`,
    "  </dict>",
    "</dict>",
    "</plist>",
    ""
  ].join("\n");
}

function buildAtlasReadme(document, { engine, godotTexturePath }) {
  const [animationName, animation] = Object.entries(document.animations)[0] || ["", null];
  const frames = animation ? animation.frames.length : 0;
  const image = document.image;
  const firstFrame = animation ? document.frames[animation.frames[0].frame] : null;
  const firstAnchor = firstFrame ? firstFrame.anchor : ATLAS_FALLBACK_ANCHOR;
  const anchorOffset = firstFrame
    ? `   Example using frame 1's anchor (${firstAnchor.x}, ${firstAnchor.y}) at ${firstFrame.rect.w}x${firstFrame.rect.h}: offset = Vector2(${round(-firstAnchor.x * firstFrame.rect.w, 3)}, ${round(-firstAnchor.y * firstFrame.rect.h, 3)}).`
    : "";
  const lines = [
    "ROBIN PICTURES / AI SPRITE SHEET GENERATOR - ATLAS EXPORT",
    "=========================================================",
    "",
    `Image: ${image.file} (${image.width} x ${image.height}, ${image.format.toUpperCase()})`,
    `Animation: ${animationName} | ${animation?.fps} FPS | loop=${animation?.loop}`,
    `Export frames: ${frames} | Grid: ${document.source.rows} rows x ${document.source.cols} cols | Grid loop copy: ${document.source.loopClosure}`,
    `Frame duration: ${animation?.frames?.[0]?.durationMs} ms | Total: ${animation?.totalDurationMs} ms`,
    "",
    "FILES",
    "-----",
    `- ${image.file}      sprite sheet referenced by the metadata`,
    `- ${image.file.replace(/\.[^.]+$/, "")}.atlas.json  canonical atlas data (all fields)`,
    engine === "godot" ? `- ${image.file.replace(/\.[^.]+$/, "")}.tres  Godot 4.3+ SpriteFrames resource` : "",
    engine === "cocos" ? `- ${image.file.replace(/\.[^.]+$/, "")}.plist  Cocos2d-x / Cocos Creator atlas` : "",
    "",
    "CANONICAL JSON",
    "--------------",
    "- frames[*].rect: pixels, origin at the atlas image top-left, y down.",
    "- frames[*].anchor: normalized within the frame, origin top-left (x right, y down).",
    "  The anchor is the detected foot-centre on transparent PNGs; it falls back to",
    "  bottom-centre (0.5, 1.0) when alpha is unavailable or no silhouette exists.",
    "- animations[*].frames: playback order. durationMs is authoritative time per frame.",
    "- animations[*].loop: whether playback repeats. loopMode is forward.",
    document.source.loopClosure
      ? "- The last grid cell was a server-made copy of frame 1 and is excluded from the\n  playback/animation list. The PNG still contains all grid cells."
      : "- No loop-closure copy was removed; all grid cells are in the animation list.",
    "",
    engine === "godot" ? [
      "GODOT 4.3+",
      "----------",
      `1. Put ${image.file} and the .tres in the same folder. The resource expects the texture at:`,
      `   ${godotTexturePath || "res://sprites/" + image.file}`,
      "2. Give the .tres to AnimatedSprite2D.sprite_frames and play the animation by name.",
      `3. SpriteFrames stores regions, FPS/duration and loop, but it has NO pivot property.`,
      "   For a single shared foot anchor, set AnimatedSprite2D.centered = false and",
      "   offset = Vector2(-anchor.x * frameWidth, -anchor.y * frameHeight), then",
      "   position the node at the feet. Per-frame anchors are in atlas.json; use a",
      "   custom loader if you need every frame's own pivot (enable motion stabilization",
      "   to make the anchors consistent).",
      anchorOffset,
      ""
    ].join("\n") : "",
    engine === "cocos" ? [
      "COCOS2D-X 4.x / COCOS CREATOR 3.8",
      "---------------------------------",
      `1. Keep ${image.file} and the .plist in the same folder. In Cocos Creator 3.8 import`,
      "   the folder as an atlas (plist + png); in Cocos2d-x load it with:",
      "     SpriteFrameCache::getInstance()->addSpriteFramesWithFile(\"" + image.file.replace(/\.[^.]+$/, "") + ".plist\");",
      "2. plist frame keys are animationName_NN.png (for example " + (animation?.frames?.[0]?.frame || "idle_01") + ".png).",
      "   The anchor is stored per frame in Cocos bottom-left normalized coordinates.",
      "3. The plist format has no timing or loop fields. Use fps/loop from atlas.json:",
      "     Animation* animation = Animation::create();",
      "     // add each SpriteFrame from SpriteFrameCache in animation order",
      "     animation->setDelayPerUnit(1.0f / fps); animation->setLoops(loop ? -1 : 1);",
      "     Animate* action = Animate::create(animation);",
      "   In Cocos Creator 3.8, create an AnimationClip over the SpriteFrames with",
      "   sample rate = fps and wrap mode = Loop (or Normal when loop=false).",
      ""
    ].join("\n") : "",
    "NOTES",
    "-----",
    "- Coordinates use the final sheet dimensions; the PNG was not re-encoded.",
    "- No prompt, provider, API key or request metadata is written into this package.",
    ""
  ];
  return lines.filter((line) => line !== null && line !== undefined).join("\n").replace(/\n{3,}/g, "\n\n");
}

/**
 * Return the text files for an atlas package. Names are relative to the asset
 * folder; the browser downloader adds the folder and the PNG bytes.
 */
export function buildAtlasTextFiles(document, { engine = "json", godotResourceDir } = {}) {
  validateAtlasDocument(document);
  if (!(engine in ATLAS_ENGINES)) throw new Error(`Unknown atlas engine: ${engine}`);
  const stem = document.image.file.replace(/\.[^.]+$/, "");
  const files = [
    { name: `${stem}.atlas.json`, text: `${JSON.stringify(document, null, 2)}\n` }
  ];
  let godotTexturePath = "";
  if (engine === "godot") {
    godotTexturePath = atlasGodotTexturePath(document, godotResourceDir);
    files.push({ name: `${stem}.tres`, text: toGodotSpriteFrames(document, { texturePath: godotTexturePath }) });
  } else if (engine === "cocos") {
    files.push({ name: `${stem}.plist`, text: toCocosPlist(document, { textureFile: document.image.file }) });
  }
  files.push({ name: "README.txt", text: buildAtlasReadme(document, { engine, godotTexturePath }) });
  return files;
}

export { normalizeFpsValue as normalizeAtlasFps };
