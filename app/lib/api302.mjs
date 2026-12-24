// 302.ai API helpers. Everything in this module is used by the local-only
// generation pipeline; there are no upload or cloud-storage calls here.

// 302.ai model gemini-nano-banana-3 (Nano Banana 3), synchronous per-request billing.
// 2K: 0.14 PTC/request. Text-to-image and edit share the same request shape;
// edit accepts reference images (we send them inline as base64 data URLs).
export const NANO_BANANA_ENDPOINT = "https://api.302.ai/ws/api/v3/google/nano-banana-3/text-to-image";
export const NANO_BANANA_EDIT_ENDPOINT = "https://api.302.ai/ws/api/v3/google/nano-banana-3/edit";

export const MAX_REFERENCE_IMAGE_BYTES = 20 * 1024 * 1024;

// Supported sprite layouts (rows x cols). Square layouts request a 1:1 canvas;
// rectangular layouts use the closest aspect ratio supported by 302 (3:2 for
// 2x3, 16:9 for 2x4 because 2:1 is not in the provider enum).
export const GRID_PRESETS = Object.freeze({
  "1x1": Object.freeze({ rows: 1, cols: 1 }),
  "2x2": Object.freeze({ rows: 2, cols: 2 }),
  "2x3": Object.freeze({ rows: 2, cols: 3 }),
  "2x4": Object.freeze({ rows: 2, cols: 4 }),
  "3x3": Object.freeze({ rows: 3, cols: 3 })
});

export const SPRITE_ASPECT_RATIOS = Object.freeze({
  "1x1": "1:1",
  "2x2": "1:1",
  "2x3": "3:2",
  "2x4": "16:9",
  "3x3": "1:1"
});

export function getGridPreset(key) {
  const normalized = typeof key === "string" ? key.trim().toLowerCase() : "";
  const preset = GRID_PRESETS[normalized];
  if (!preset) return null;
  return { key: normalized, rows: preset.rows, cols: preset.cols, frames: preset.rows * preset.cols };
}

export function getSpriteAspectRatio(key) {
  return SPRITE_ASPECT_RATIOS[key] || "1:1";
}

export function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function validateRequestId(value) {
  return !!value && /^[A-Za-z0-9_-]+$/.test(value);
}

/**
 * Normalise a reference image sent inline with the generation request.
 * The browser reads the file and sends a `data:image/...;base64,...` URL; no
 * separate upload step is performed.
 */
export function normalizeReferenceDataUrl(value, maxBytes = MAX_REFERENCE_IMAGE_BYTES) {
  if (typeof value !== "string") {
    return { ok: false, error: "Reference image must be a PNG, JPEG or WebP base64 data URL." };
  }
  const input = value.trim();
  const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(input);
  if (!match) {
    return { ok: false, error: "Reference image must be a PNG, JPEG or WebP base64 data URL." };
  }
  const mime = match[1].toLowerCase() === "jpg" ? "jpeg" : match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, "");
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const bytes = Math.floor((base64.length * 3) / 4) - padding;
  if (bytes <= 0) {
    return { ok: false, error: "Reference image is empty." };
  }
  if (bytes > maxBytes) {
    return { ok: false, error: `Reference image must be ${Math.round(maxBytes / 1024 / 1024)} MB or smaller.` };
  }
  return { ok: true, dataUrl: `data:image/${mime};base64,${base64}`, bytes, mime };
}

export async function request302Json(apiKey, url, method, payload, timeoutMs = 240000, fetchImpl = globalThis.fetch) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: controller.signal
    });

    // Read the body while the timeout is still active: previously the timer was
    // cleared as soon as headers arrived, so a stalled body could hang forever.
    const text = await response.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    if (error.name === "AbortError") {
      return { ok: false, status: 408, data: { error: "Request timeout" } };
    }
    return { ok: false, status: 500, data: { error: error.message } };
  } finally {
    clearTimeout(timeoutId);
  }
}

const RETRYABLE_STATUSES = new Set([404, 408, 425, 429, 500, 502, 503, 504]);
const MAX_POLL_RETRIES = 5;

/**
 * Submit a queued 302.ai image task and poll until it completes.
 * Transient poll failures are retried with backoff; a completed response is
 * reused when it already contains the output URL (otherwise one final GET is
 * made). A task that completes at the deadline is still returned.
 */
export async function runQueuedModel(apiKey, endpoint, input, timeoutMs = 1200000, fetchImpl = globalThis.fetch) {
  const submit = await request302Json(apiKey, endpoint, "POST", input, 240000, fetchImpl);
  if (!submit.ok) {
    return { ok: false, status: submit.status, stage: "submit", requestId: "", data: submit.data };
  }

  const requestId = submit.data?.data?.id;
  if (!validateRequestId(requestId)) {
    return {
      ok: false,
      status: 502,
      stage: "submit",
      requestId: "",
      data: { error: "No valid request_id", raw: submit.data }
    };
  }

  let statusUrl = submit.data?.data?.urls?.get;
  // 302.ai occasionally returns an unrendered template ({{ .Request.Scheme }}://...).
  // With a valid task id, fall back to the official result endpoint.
  if (!isHttpsUrl(statusUrl)) {
    try {
      const endpointUrl = new URL(endpoint);
      statusUrl = `${endpointUrl.protocol}//${endpointUrl.host}/ws/api/v3/predictions/${encodeURIComponent(requestId)}/result`;
    } catch {
      statusUrl = "";
    }
  }
  if (!statusUrl || !isHttpsUrl(statusUrl)) {
    return {
      ok: false,
      status: 502,
      stage: "submit",
      requestId,
      data: { error: "No valid status URL", raw: submit.data }
    };
  }

  const timeoutAt = Date.now() + timeoutMs;
  let transientFailures = 0;

  while (Date.now() < timeoutAt) {
    const statusResult = await request302Json(apiKey, statusUrl, "GET", null, 240000, fetchImpl);
    if (!statusResult.ok) {
      if (RETRYABLE_STATUSES.has(statusResult.status) && transientFailures < MAX_POLL_RETRIES) {
        transientFailures += 1;
        await wait(Math.min(1000 * 2 ** transientFailures, 8000));
        continue;
      }
      return { ok: false, status: statusResult.status, stage: "status", requestId, data: statusResult.data };
    }
    transientFailures = 0;

    const state = String(statusResult.data?.data?.status || "").toUpperCase();
    if (state === "COMPLETED") {
      let finalData = statusResult.data;
      // Some providers return only status on the first completed poll. Only in
      // that case do we make one final GET to fetch the outputs.
      if (!extractFirstImageUrl(finalData)) {
        const finalResult = await request302Json(apiKey, statusUrl, "GET", null, 240000, fetchImpl);
        if (!finalResult.ok) {
          return { ok: false, status: finalResult.status, stage: "result", requestId, data: finalResult.data };
        }
        finalData = finalResult.data;
      }
      return { ok: true, status: 200, stage: "result", requestId, data: finalData };
    }
    if (state === "FAILED") {
      return {
        ok: false,
        status: 502,
        stage: "result",
        requestId,
        data: { error: pickErrorMessage(statusResult.data, "Sprite generation task failed"), raw: statusResult.data }
      };
    }

    await wait(1800);
  }

  return {
    ok: false,
    status: 504,
    stage: "status",
    requestId,
    data: { error: "Timeout while waiting for the generation task; use the task id to check it before retrying" }
  };
}

export function extractFirstImageUrl(payload) {
  const candidates = [];
  if (typeof payload?.image?.url === "string") candidates.push(payload.image.url);
  if (Array.isArray(payload?.images)) {
    for (const img of payload.images) {
      if (typeof img === "string") candidates.push(img);
      if (img && typeof img.url === "string") candidates.push(img.url);
    }
  }
  if (Array.isArray(payload?.data?.outputs)) {
    for (const output of payload.data.outputs) {
      if (typeof output === "string") candidates.push(output);
    }
  }

  const stack = [payload];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    if (Array.isArray(current)) {
      current.forEach((item) => stack.push(item));
      continue;
    }
    if (typeof current !== "object") continue;
    for (const [key, value] of Object.entries(current)) {
      if (typeof value === "string" && value.startsWith("http")) {
        const looksLikeImage = /\.(png|jpg|jpeg|webp|gif)(\?|$)/i.test(value) || /(fal\.media|images|cdn|cloudfront)/i.test(value);
        const excluded = /(status|cancel|request|response)_?url/i.test(key);
        if (looksLikeImage && !excluded) candidates.push(value);
      } else if (value && typeof value === "object") {
        stack.push(value);
      }
    }
  }

  return [...new Set(candidates)].filter((url) => isHttpsUrl(url))[0] || "";
}

export function pickErrorMessage(data, fallback) {
  if (Array.isArray(data?.detail) && data.detail.length > 0) {
    const msg = data.detail.map((entry) => (typeof entry === "string" ? entry : entry?.msg || "")).filter(Boolean).join(" | ");
    if (msg) return msg;
  }
  if (typeof data?.error === "string" && data.error.trim()) return data.error.trim();
  if (data?.error && typeof data.error === "object") {
    const nested = data.error.message ?? data.error.msg ?? data.error.error;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  // Some queued 302.ai failures put the real message inside data.data.
  const innerError = data?.data?.error;
  if (typeof innerError === "string" && innerError.trim()) return innerError.trim();
  if (innerError && typeof innerError === "object") {
    const nested = innerError.message ?? innerError.msg ?? innerError.error;
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  if (typeof data?.data?.message === "string" && data.data.message.trim()) return data.data.message.trim();
  if (typeof data?.message === "string" && data.message.trim()) return data.message.trim();
  if (typeof data?.raw === "string" && data.raw.trim()) return data.raw.trim();
  return fallback;
}

export function buildSpritePrompt(basePrompt, grid, options = {}) {
  const layout = typeof grid === "string" ? getGridPreset(grid) : grid;
  if (!layout || !Number.isInteger(layout.rows) || !Number.isInteger(layout.cols)) {
    throw new Error("Unsupported sprite grid");
  }
  const loopClosure = options.loopClosure !== false;
  const outputFormat = String(options.outputFormat || "png").toLowerCase() === "jpeg" ? "jpeg" : "png";
  const transparent = options.transparent !== false && outputFormat === "png";
  const lowColorFrames = options.lowColorFrames === true;
  const matchReferenceLighting = options.matchReferenceLighting === true;
  const hasPoseReference = options.hasPoseReference === true;
  const { rows, cols } = layout;
  const frames = rows * cols;
  const formatLine = outputFormat === "jpeg"
    ? "OUTPUT FORMAT: JPEG (opaque image, no alpha channel)."
    : transparent
      ? "OUTPUT FORMAT: PNG with alpha channel."
      : "OUTPUT FORMAT: PNG.";
  const silhouetteLine = transparent
    ? "Strong clean silhouette against a fully transparent background."
    : "Strong clean silhouette against a plain solid flat-color background.";
  const transparentBackground = "100% transparent RGBA background, zero grid lines, zero borders or boxes, zero text or numbers, zero cast ground shadows.";
  const constraintBlocks = [];

  if (lowColorFrames) {
    constraintBlocks.push([
      "LOW-COLOR SPRITE ANIMATION — STRICT 30-COLOR PALETTE LIMIT:",
      "Limit the entire generated image to no more than 30 distinct colors.",
      frames > 1
        ? "Every cell and every frame must share one consistent limited palette."
        : "Use one coherent limited palette throughout the illustration.",
      "Use clean flat color areas; avoid gradients, dithering, color noise and unnecessary intermediate colors.",
      "Keep the character and all costume details readable with a clean silhouette."
    ]);
  }

  if (matchReferenceLighting) {
    constraintBlocks.push([
      "MATCH THE REFERENCE IMAGE'S LIGHTING AND TONAL VALUES:",
      "Keep the overall brightness, exposure, contrast, highlight and shadow levels visually consistent with the provided reference image in every cell and every frame.",
      "Do not brighten, darken, relight, add glow, or apply a different color grade.",
      "Preserve the reference image's light direction and tonal range on the character."
    ]);
  }

  function appendConstraintBlocks(lines) {
    for (const block of constraintBlocks) {
      lines.push("", ...block);
    }
  }

  function appendPoseReferenceBlock(lines) {
    if (!hasPoseReference) return;
    lines.push(
      "",
      "POSE AND MOTION GUIDE — SECOND INPUT IMAGE IS NOT THE CHARACTER:",
      "The FIRST input image defines the target character's identity, face, hair, outfit, colors, weapons, proportions, rendering style and lighting. The SECOND input image is a pose-and-timing guide made of colored mannequin blocks. Use the second image ONLY to decide the sequence of body poses, silhouette, limb positions, torso lean, stride, weight shift and motion phases.",
      frames === 1
        ? "Take the most representative pose from the second image and redraw the target character from the first image in that pose."
        : `Map the second image's pose phases in reading order onto the ${rows} by ${cols} output cells. If the guide's frame count or layout differs from ${frames} cells, repeat, omit or interpolate guide phases as needed so the motion stays smooth and fits the required grid.`,
      "Do NOT copy the guide's blue/yellow/green/purple color-block mannequin appearance, flat pixel-art style, colored outlines, clothing or identity. Never draw the mannequin itself. Every output cell must show the actual character from the first image, in the first image's original style, adopting the pose indicated by the second image.",
      "Do not copy any weapon shown in the pose guide. The target character keeps the weapons and accessories of the first image. The second image is a silent pose guide only and contributes no text, symbols, labels or background."
    );
  }

  if (frames === 1) {
    const lines = [
      "CREATE ONE FULL-BODY CHARACTER ILLUSTRATION — NOT a sprite sheet, NOT a grid of multiple figures.",
      "",
      "STRICT TECHNICAL REQUIREMENTS FOR THIS IMAGE:",
      "",
      "LAYOUT: ONE single 1:1 image containing exactly ONE full-body drawing of the character.",
      formatLine,
      transparent
        ? "Keep the character fully inside the frame with a generous empty transparent margin; nothing may cross the edges."
        : "Keep the character fully inside the frame with a small empty margin; nothing may cross the edges.",
      "",
      "FORBIDDEN: Absolutely no text, no numbers, no letters, no digits, no labels,",
      "no watermarks, no signatures, no UI elements anywhere in the image.",
      "",
      "CONSISTENCY: The character must match the reference image when one is provided.",
      "Same proportions, same level of detail, same art style throughout.",
      "Full body visible head to toe.",
      silhouetteLine
    ];
    if (transparent) lines.push("", transparentBackground);
    appendConstraintBlocks(lines);
    appendPoseReferenceBlock(lines);
    lines.push("", "PLAYER'S ORIGINAL PROMPT — follow it verbatim and do not rewrite, translate, or restyle it:", basePrompt);
    return lines.join("\n");
  }

  const rowWord = rows === 1 ? "row" : "rows";
  const colWord = cols === 1 ? "column" : "columns";
  const aspect = getSpriteAspectRatio(layout.key);
  const arrangement = `Place ${frames} SEPARATE full-body drawings of the same character in ${rows} ${rowWord} of ${cols} equal-width panels each.`;
  const margin = transparent ? "a generous empty transparent margin" : "a small empty margin";

  const lines = [
    "CREATE A SPRITE SHEET (AN ANIMATION FRAME SEQUENCE) — NOT a single character illustration.",
    "",
    "STRICT TECHNICAL REQUIREMENTS FOR THIS SPRITE SHEET:",
    "",
    `LAYOUT: ONE single image containing exactly ${rows} ${rowWord} by ${cols} ${colWord} — ${frames} equally sized cells in total. Use a canvas aspect ratio of about ${aspect}.`,
    formatLine,
    arrangement,
    `Keep every character, weapon and effect fully inside its own cell with ${margin}; nothing may cross a panel boundary.`,
    "Every cell must be the exact same dimensions, perfectly aligned, with no gaps or overlap.",
    "Reading order: left to right across each row, then top to bottom. Frame 1 is the top-left cell; the final frame is the bottom-right cell.",
    ""
  ];

  if (loopClosure) {
    lines.push(
      `LOOP CLOSURE (CRITICAL): The final frame (bottom-right cell) MUST be an EXACT COPY of frame 1 (top-left cell): same pose, same silhouette, same details. Frames 2 through ${frames - 1} contain the motion; the sequence returns to frame 1 at the end. Do not use the final frame for a new pose.`,
      ""
    );
  }

  lines.push(
    "FORBIDDEN: Absolutely no text, no numbers, no letters, no digits, no labels,",
    "no watermarks, no signatures, no UI elements anywhere in the image. The image must",
    "contain ONLY the character illustrations in the grid cells and nothing else.",
    "",
    "CONSISTENCY: The exact same single character must appear in every cell.",
    hasPoseReference
      ? "Every cell must depict the actual character from the FIRST input image; the SECOND input image is only a pose guide and is never a character to draw."
      : "When a reference image is provided, every cell must depict that character.",
    "Same proportions, same level of detail, same camera angle throughout.",
    "Full body visible head to toe in every cell.",
    silhouetteLine,
    "",
    "This is one continuous motion sequence. Each cell shows the next moment in the movement.",
    "The transition between the last cell of one row and the first cell of the next row",
    "must be just as smooth as transitions within a row — no jumps, no resets.",
    "",
    "For locomotion (walk/run): strictly alternate left and right legs — one leg extends forward",
    "while the other pushes behind. Each intermediate frame should show a clearly different leg position.",
    ""
  );

  if (loopClosure) {
    lines.push(`FINAL OUTPUT CHECK: The result must visibly be a sprite sheet made of ${frames} separate frames arranged in ${rows} ${rowWord} of ${cols} ${colWord}, not one single illustration. The final frame is an exact copy of frame 1.`);
  } else {
    lines.push(`FINAL OUTPUT CHECK: The result must visibly be a sprite sheet made of ${frames} separate frames arranged in ${rows} ${rowWord} of ${cols} ${colWord}, not one single illustration. Each cell must show a distinct moment in the sequence; do not duplicate the first frame in the final cell.`);
  }
  if (transparent) lines.push("", `BACKGROUND: ${transparentBackground}`);
  appendConstraintBlocks(lines);
  appendPoseReferenceBlock(lines);
  lines.push("", "PLAYER'S ORIGINAL PROMPT — follow it verbatim and do not rewrite, translate, or restyle it:", basePrompt);
  return lines.join("\n");
}
