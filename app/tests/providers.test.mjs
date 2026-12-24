import test from "node:test";
import assert from "node:assert/strict";
import { MODELS, publicCatalog } from "../lib/model-catalog.mjs";
import { NANO_BANANA_ENDPOINT, NANO_BANANA_EDIT_ENDPOINT } from "../lib/api302.mjs";
import { runProviderGeneration, clearUploadedReferenceCache } from "../lib/providers.mjs";
import { generateSpriteSheet } from "../lib/generate.mjs";
import { makeReferenceDataUrl, makeTransparentSheet } from "./helpers.mjs";

const STATUS_URL = "https://api.302.ai/ws/api/v3/predictions/task-123/result";
const RAW_URL = "https://mock.local/out.png";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

test("302 model pool is exactly the verified capability Top 10: 5 main, 3 flagship, 2 special", () => {
  const top = MODELS.filter((model) => model.providerId === "302");
  assert.deepEqual(top.map((model) => model.id), [
    "gpt-image-2.6-sunburst", "nano-banana-3", "mai-image-2.7", "flux-3.1-fast", "kling-image-4.0",
    "grok-imagine-image-2.0", "seedream-5.5", "muse-image", "qwen-image-3.0-pro", "minimax-h3-image"
  ]);
  assert.equal(top.filter((model) => model.tier === "main").length, 5);
  assert.equal(top.filter((model) => model.tier === "flagship").length, 3);
  assert.equal(top.filter((model) => model.tier === "special").length, 2);
  const catalog = publicCatalog();
  assert.deepEqual(catalog.providers.map((provider) => provider.id), ["302", "seedream", "kling", "custom"]);
  assert.equal(catalog.models.some((model) => "adapter" in model), false, "server adapter hints must not leak to the browser");
  assert.equal(catalog.providers.find((provider) => provider.id === "kling").fields.some((field) => field.key === "region"), true);
  assert.equal(catalog.providers.find((provider) => provider.id === "custom").fields.some((field) => field.key === "baseUrl"), true);
});

test("302 Top 10 lowest-tier mock contracts hit the expected endpoints and payloads", async () => {
  const overrides = {
    "gpt-image-2.6-sunburst": { quality: "low", resolution: "1k", output_format: "png" },
    "mai-image-2.7": { resolution: "1k" },
    "flux-3.1-fast": { resolution: "1k", mode: "fast", output_format: "png" },
    "kling-image-4.0": { resolution: "2k", num_images: 1, output_format: "png" },
    "grok-imagine-image-2.0": { resolution: "1k", quality: "low" },
    "muse-image": { output_format: "png" },
    "qwen-image-3.0-pro": { resolution: "1k" },
    "minimax-h3-image": { resolution: "1k", output_format: "png" }
  };
  for (const id of Object.keys(overrides)) {
    const model = MODELS.find((item) => item.providerId === "302" && item.id === id);
    const calls = [];
    const fakeFetch = async (url, options = {}) => {
      calls.push({ url: String(url), body: options.body ? JSON.parse(options.body) : null });
      if (String(url) === model.adapter.endpoint) {
        return jsonResponse({ code: 200, data: { id: "task-123", status: "created", urls: { get: STATUS_URL } } });
      }
      if (String(url) === STATUS_URL) {
        return jsonResponse({ code: 200, data: { id: "task-123", status: "COMPLETED", outputs: [RAW_URL] } });
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    const result = await runProviderGeneration({
      providerId: "302", modelId: id, model, credentials: { apiKey: "unit-key" }, prompt: "mock prompt",
      aspectRatio: "1:1", outputFormat: "png", transparent: true, lowestTier: true, fetchImpl: fakeFetch
    });
    assert.equal(result.ok, true, `${id} should complete`);
    assert.equal(result.imageUrl, RAW_URL, `${id} should expose extracted image URL`);
    assert.equal(calls[0].url, model.adapter.endpoint);
    assert.deepEqual(calls[0].body, {
      prompt: "mock prompt", aspect_ratio: "1:1", enable_sync_mode: false, enable_base64_output: false,
      ...overrides[id]
    }, `${id} lowest-tier body`);
    assert.equal(calls.length, 2, `${id} should poll once in mock`);
  }
});

test("Nano Banana 3 keeps the existing direct route and Seedream 5.5 uses 302 Doubao direct", async () => {
  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    calls.push({ url: String(url), body: options.body ? JSON.parse(options.body) : null });
    if (String(url) === NANO_BANANA_ENDPOINT) return jsonResponse({ code: 200, data: { id: "task-123", urls: { get: STATUS_URL } } });
    if (String(url) === STATUS_URL) return jsonResponse({ code: 200, data: { id: "task-123", status: "COMPLETED", outputs: [RAW_URL] } });
    if (String(url) === "https://api.302.ai/doubao/images/generations") return jsonResponse({ data: [{ url: "https://mock.local/seedream.png" }] });
    throw new Error(`unexpected fetch ${url}`);
  };
  const nb3 = await runProviderGeneration({
    providerId: "302", modelId: "nano-banana-3", model: MODELS.find((m) => m.providerId === "302" && m.id === "nano-banana-3"),
    credentials: { apiKey: "unit-key" }, prompt: "mock prompt", aspectRatio: "1:1", outputFormat: "png", lowestTier: true, fetchImpl: fakeFetch
  });
  assert.equal(nb3.ok, true);
  assert.deepEqual(calls[0], { url: NANO_BANANA_ENDPOINT, body: { prompt: "mock prompt", aspect_ratio: "1:1", resolution: "1k", output_format: "png" } });
  calls.length = 0;
  const sd = await runProviderGeneration({
    providerId: "302", modelId: "seedream-5.5", model: MODELS.find((m) => m.providerId === "302" && m.id === "seedream-5.5"),
    credentials: { apiKey: "unit-key" }, prompt: "mock prompt", aspectRatio: "1:1", outputFormat: "png", lowestTier: true, fetchImpl: fakeFetch
  });
  assert.equal(sd.ok, true);
  assert.equal(calls[0].url, "https://api.302.ai/doubao/images/generations");
  assert.deepEqual(calls[0].body, {
    model: "doubao-seedream-5-5-261028", prompt: "mock prompt", size: "2K", watermark: false,
    response_format: "url", stream: false, sequential_image_generation: "disabled"
  });
});

test("Seedream official, Kling official and custom OpenAI Images contracts work with mocked transports", async () => {
  const sheetB64 = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 72, margin: 10 }).toString("base64");
  // Seedream official — single API key, synchronous b64_json, reference images array.
  let captured = null;
  let result = await runProviderGeneration({
    providerId: "seedream", modelId: "seedream-5.5", model: MODELS.find((m) => m.providerId === "seedream"), credentials: { apiKey: "ark-key" },
    prompt: "seedream prompt", aspectRatio: "1:1", outputFormat: "png", transparent: true, referenceDataUrl: makeReferenceDataUrl(),
    lowestTier: true, fetchImpl: async (url, options = {}) => { captured = { url: String(url), options, body: JSON.parse(options.body) }; return jsonResponse({ data: [{ b64_json: sheetB64 }] }); }
  });
  assert.equal(result.ok, true);
  assert.equal(captured.url, "https://ark.cn-beijing.volces.com/api/v3/images/generations");
  assert.equal(captured.options.headers.Authorization, "Bearer ark-key");
  assert.equal(captured.body.model, "doubao-seedream-5-5-261028");
  assert.equal(captured.body.size, "1536x1536");
  assert.equal(captured.body.background, "transparent");
  assert.equal(captured.body.response_format, "b64_json");
  assert.equal(captured.body.watermark, false);
  assert.equal(Array.isArray(captured.body.image), true);
  assert.equal(result.rawBuffer.length > 100, true);

  // Kling official — single API key, new /image-generation/kling-4.0 + /tasks polling.
  const klingCalls = [];
  result = await runProviderGeneration({
    providerId: "kling", modelId: "kling-image-4.0", model: MODELS.find((m) => m.providerId === "kling"),
    credentials: { apiKey: "kling-key", region: "sg" }, prompt: "kling prompt", aspectRatio: "16:9", outputFormat: "png", fetchImpl: async (url, options = {}) => {
      klingCalls.push({ url: String(url), options });
      if (String(url).endsWith("/image-generation/kling-4.0")) return jsonResponse({ data: { id: "kling-task-1", status: "submitted" } });
      if (String(url).includes("/tasks?task_ids=kling-task-1")) return jsonResponse({ data: [{ id: "kling-task-1", status: "succeeded", outputs: [{ type: "image", url: RAW_URL }] }] });
      throw new Error(`unexpected fetch ${url}`);
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.imageUrl, RAW_URL);
  assert.equal(klingCalls[0].url, "https://api-singapore.klingai.com/image-generation/kling-4.0");
  const klingBody = JSON.parse(klingCalls[0].options.body);
  assert.deepEqual(klingBody.contents, [{ type: "prompt", text: "kling prompt" }]);
  assert.equal(klingBody.settings.resolution, "2k");
  assert.equal(klingBody.settings.aspect_ratio, "16:9");
  assert.equal(klingCalls[0].options.headers.Authorization, "Bearer kling-key");
  assert.equal(klingCalls[1].options.headers.Authorization, "Bearer kling-key");

  // Custom OpenAI Images — generations JSON (URL or b64 accepted), no response_format for new models.
  let customCaptured = null;
  result = await runProviderGeneration({
    providerId: "custom", modelId: "gpt-image-1", credentials: { apiKey: "custom-key", baseUrl: "https://gateway.example/v1" },
    prompt: "custom prompt", aspectRatio: "1:1", outputFormat: "png", transparent: false, fetchImpl: async (url, options = {}) => {
      customCaptured = { url: String(url), options, body: JSON.parse(options.body) };
      return jsonResponse({ data: [{ url: "https://mock.local/custom.png" }] });
    }
  });
  assert.equal(result.ok, true);
  assert.equal(customCaptured.url, "https://gateway.example/v1/images/generations");
  assert.equal(customCaptured.options.headers.Authorization, "Bearer custom-key");
  assert.equal(customCaptured.body.model, "gpt-image-1");
  assert.equal(customCaptured.body.response_format, undefined);
  assert.equal(customCaptured.body.size, "1024x1024");
  assert.equal(customCaptured.body.output_format, "png");

  // Custom single-reference edit — multipart /images/edits, no response_format, image field present.
  let editCaptured = null;
  result = await runProviderGeneration({
    providerId: "custom", modelId: "gpt-image-1", credentials: { apiKey: "custom-key", baseUrl: "https://gateway.example/v1" },
    prompt: "edit prompt", aspectRatio: "1:1", outputFormat: "png", transparent: true, referenceDataUrl: makeReferenceDataUrl(),
    fetchImpl: async (url, options = {}) => {
      editCaptured = { url: String(url), options };
      return jsonResponse({ data: [{ b64_json: sheetB64 }] });
    }
  });
  assert.equal(result.ok, true);
  assert.equal(editCaptured.url, "https://gateway.example/v1/images/edits");
  assert.equal(editCaptured.options.body instanceof FormData, true);
  assert.equal(editCaptured.options.body.get("model"), "gpt-image-1");
  assert.equal(editCaptured.options.body.get("prompt"), "edit prompt");
  assert.equal(editCaptured.options.body.get("response_format"), null);
  assert.equal(editCaptured.options.body.get("background"), "transparent");
  assert.equal(editCaptured.options.body.get("image").name, "reference.png");

  // Custom two-image edit — OpenAI Images multipart uses repeated image[] fields.
  let multiCaptured = null;
  const multiReference = makeReferenceDataUrl();
  result = await runProviderGeneration({
    providerId: "custom", modelId: "gpt-image-1", credentials: { apiKey: "custom-key", baseUrl: "https://gateway.example/v1" },
    prompt: "multi edit prompt", aspectRatio: "1:1", outputFormat: "png", transparent: true,
    referenceDataUrl: multiReference, poseReferenceDataUrl: multiReference,
    fetchImpl: async (url, options = {}) => {
      multiCaptured = { url: String(url), options };
      return jsonResponse({ data: [{ b64_json: sheetB64 }] });
    }
  });
  assert.equal(result.ok, true);
  assert.equal(multiCaptured.url, "https://gateway.example/v1/images/edits");
  assert.equal(multiCaptured.options.body instanceof FormData, true);
  assert.equal(multiCaptured.options.body.getAll("image[]").length, 2);
  assert.equal(multiCaptured.options.body.getAll("image[]")[0].name, "character.png");
  assert.equal(multiCaptured.options.body.getAll("image[]")[1].name, "pose.png");
  assert.equal(multiCaptured.options.body.get("image"), null);

  // Kling official — character + pose become ordered refer_image contents.
  const klingReference = makeReferenceDataUrl();
  let klingWithRefsBody = null;
  result = await runProviderGeneration({
    providerId: "kling", modelId: "kling-image-4.0", model: MODELS.find((m) => m.providerId === "kling"),
    credentials: { apiKey: "kling-key", region: "cn" }, prompt: "kling refs prompt", aspectRatio: "1:1",
    referenceDataUrl: klingReference, poseReferenceDataUrl: klingReference,
    fetchImpl: async (url, options = {}) => {
      if (String(url).endsWith("/image-generation/kling-4.0")) {
        klingWithRefsBody = JSON.parse(options.body);
        return jsonResponse({ data: { id: "kling-task-2", status: "submitted" } });
      }
      if (String(url).includes("/tasks?task_ids=kling-task-2")) {
        return jsonResponse({ data: [{ id: "kling-task-2", status: "succeeded", outputs: [{ type: "image", url: RAW_URL }] }] });
      }
      throw new Error(`unexpected fetch ${url}`);
    }
  });
  assert.equal(result.ok, true);
  assert.equal(klingWithRefsBody.contents.length, 3);
  assert.deepEqual(klingWithRefsBody.contents[0], { type: "prompt", text: "kling refs prompt" });
  assert.deepEqual(klingWithRefsBody.contents[1], {
    type: "refer_image", url: klingReference.split(",")[1], id: "character"
  });
  assert.deepEqual(klingWithRefsBody.contents[2], {
    type: "refer_image", url: klingReference.split(",")[1], id: "pose"
  });
});

test("all 302 models and Kling official now advertise reference and pose support", () => {
  const top = MODELS.filter((model) => model.providerId === "302");
  for (const model of top) {
    assert.ok((model.capabilities.reference || 0) > 0, `${model.id} supports reference images`);
    assert.equal(model.capabilities.poseReference, true, `${model.id} supports pose reference`);
    if (model.adapter.kind === "wavespeed") {
      assert.equal(typeof model.adapter.editEndpoint, "string", `${model.id} has an edit endpoint`);
      assert.ok(model.adapter.editEndpoint.endsWith("/edit"), `${model.id} edit endpoint is /edit`);
      assert.ok(Array.isArray(model.adapter.editParams), `${model.id} has an edit param allowlist`);
    }
  }
  const kling = MODELS.find((model) => model.providerId === "kling");
  assert.equal(kling.capabilities.poseReference, true);
  assert.ok(kling.capabilities.reference > 0);
});

test("302 Wavespeed edit models upload refs once, send ordered images and per-model params", async () => {
  const ids = [
    "gpt-image-2.6-sunburst", "mai-image-2.7", "flux-3.1-fast", "kling-image-4.0",
    "grok-imagine-image-2.0", "muse-image", "qwen-image-3.0-pro", "minimax-h3-image"
  ];
  const expectedByModel = {
    "gpt-image-2.6-sunburst": { aspect_ratio: "1:1", resolution: "1k", quality: "low", output_format: "png" },
    "mai-image-2.7": {},
    "flux-3.1-fast": { aspect_ratio: "1:1", resolution: "1k", mode: "fast", output_format: "png" },
    "kling-image-4.0": { aspect_ratio: "1:1", resolution: "2k", num_images: 1, output_format: "png" },
    "grok-imagine-image-2.0": { resolution: "1k", quality: "low" },
    "muse-image": { aspect_ratio: "1:1", output_format: "png" },
    "qwen-image-3.0-pro": { aspect_ratio: "1:1", resolution: "1k" },
    "minimax-h3-image": { aspect_ratio: "1:1", resolution: "1k", output_format: "png" }
  };
  const uploadEndpoint = "https://api.302ai.cn/302/upload-file";
  const reference = makeReferenceDataUrl();
  const pose = `data:image/png;base64,${makeTransparentSheet({ rows: 1, cols: 4, cellSize: 16, margin: 3 }).toString("base64")}`;
  const uploadCalls = [];
  const editBodies = new Map();
  let uploadSeq = 0;
  const fakeFetch = async (url, options = {}) => {
    const target = String(url);
    if (target === uploadEndpoint) {
      uploadCalls.push(options);
      uploadSeq += 1;
      return jsonResponse({ code: 200, message: "success", data: `https://file.302.ai/gpt/imgs/test/ref-${uploadSeq}.png` });
    }
    if (target === STATUS_URL) return jsonResponse({ code: 200, data: { id: "task-123", status: "COMPLETED", outputs: [RAW_URL] } });
    const model = MODELS.find((item) => item.adapter?.editEndpoint === target);
    if (model) {
      editBodies.set(model.id, JSON.parse(options.body));
      return jsonResponse({ code: 200, data: { id: "task-123", status: "created", urls: { get: STATUS_URL } } });
    }
    throw new Error(`unexpected fetch ${target}`);
  };
  clearUploadedReferenceCache();
  try {
    for (const id of ids) {
      const model = MODELS.find((item) => item.providerId === "302" && item.id === id);
      const result = await runProviderGeneration({
        providerId: "302", modelId: id, model, credentials: { apiKey: "unit-key" }, prompt: "mock prompt",
        aspectRatio: "1:1", outputFormat: "png", transparent: true, lowestTier: true,
        referenceDataUrl: reference, poseReferenceDataUrl: pose, fetchImpl: fakeFetch
      });
      assert.equal(result.ok, true, `${id} edit should complete`);
      assert.equal(result.imageUrl, RAW_URL, `${id} should expose extracted image URL`);
      assert.deepEqual(editBodies.get(id), {
        prompt: "mock prompt",
        images: ["https://file.302.ai/gpt/imgs/test/ref-1.png", "https://file.302.ai/gpt/imgs/test/ref-2.png"],
        enable_sync_mode: false, enable_base64_output: false,
        ...expectedByModel[id]
      }, `${id} edit body`);
    }
    assert.equal(uploadCalls.length, 2, "two distinct references are uploaded once and cached across models");
    assert.equal(uploadCalls[0].headers.Authorization, "Bearer unit-key");
    assert.equal(uploadCalls[0].body instanceof FormData, true);
    assert.equal(uploadCalls[0].body.get("file").name, "reference.png");
  } finally {
    clearUploadedReferenceCache();
  }
});

test("302 Wavespeed edit full pipeline records poseReferenceUsed and passes image validation", async () => {
  const raw = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 72, margin: 10 });
  const reference = makeReferenceDataUrl();
  const pose = `data:image/png;base64,${raw.toString("base64")}`;
  const model = MODELS.find((item) => item.providerId === "302" && item.id === "gpt-image-2.6-sunburst");
  let editBody = null;
  const originalFetch = globalThis.fetch;
  clearUploadedReferenceCache();
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target === "https://api.302ai.cn/302/upload-file") {
      return jsonResponse({ code: 200, data: `https://file.302.ai/gpt/imgs/test/upload-${Math.random()}.png` });
    }
    if (target === model.adapter.editEndpoint) {
      editBody = JSON.parse(options.body);
      return jsonResponse({ code: 200, data: { id: "task-123", status: "created", urls: { get: STATUS_URL } } });
    }
    if (target === STATUS_URL) return jsonResponse({ code: 200, data: { id: "task-123", status: "COMPLETED", outputs: [RAW_URL] } });
    if (target === RAW_URL) return new Response(new Uint8Array(raw), { status: 200, headers: { "content-type": "image/png" } });
    throw new Error(`unexpected fetch ${target}`);
  };
  try {
    const result = await generateSpriteSheet({
      apiKey: "unit-key", provider: "302", modelId: "gpt-image-2.6-sunburst", prompt: "mock edit",
      gridKey: "1x1", frameSize: 64, loopClosure: false, outputFormat: "png", transparent: true,
      referenceImageDataUrl: reference, poseReferenceDataUrl: pose
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.metadata.poseReferenceUsed, true);
    assert.equal(result.body.metadata.modelId, "gpt-image-2.6-sunburst");
    assert.equal(editBody.images.length, 2);
    assert.match(editBody.prompt, /SECOND INPUT IMAGE IS NOT THE CHARACTER/);
    assert.ok(result.body.metadata.motionQa);
  } finally {
    globalThis.fetch = originalFetch;
    clearUploadedReferenceCache();
  }
});

test("custom OpenAI Images full pipeline records provider/model metadata and produces a valid final image", async () => {
  const raw = makeTransparentSheet({ rows: 1, cols: 1, cellSize: 72, margin: 10 }).toString("base64");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({ data: [{ b64_json: raw }] });
  try {
    const result = await generateSpriteSheet({
      apiKey: "custom-key", provider: "custom", modelId: "gpt-image-1", providerConfig: { baseUrl: "https://gateway.example/v1" },
      prompt: "一个角色", gridKey: "1x1", outputFormat: "png", transparent: false, loopClosure: false, lowColorFrames: false,
      matchReferenceLighting: false, stabilizeMotion: false
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.metadata.providerId, "custom");
    assert.equal(result.body.metadata.providerName, "自定义");
    assert.equal(result.body.metadata.modelId, "gpt-image-1");
    assert.equal(result.body.metadata.frames, 1);
    assert.equal(typeof result.body.finalImageBase64, "string");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Seedream official localizes common Ark errors and retains error code and request id", async () => {
  const model = MODELS.find((item) => item.providerId === "seedream");
  const cases = [
    {
      status: 400,
      payload: {
        error: {
          code: "OutputImageSensitiveContentDetected.PolicyViolation",
          message: "The request failed because the output image may be related to copyright restrictions. Request ID: req-copyright-1234.",
          type: "BadRequest"
        }
      },
      expected: /版权限制.*生成的图片/,
      requestId: "req-copyright-1234"
    },
    {
      status: 404,
      payload: {
        error: {
          code: "ModelNotOpen",
          message: "Your account 123 has not activated the model doubao-seedream-5-5-261028. Please activate the model service in the Ark Console.",
          type: "NotFound"
        }
      },
      expected: /尚未开通.*开通管理/
    },
    {
      status: 401,
      payload: { error: { code: "AuthenticationError", message: "The API key or AK/SK in the request is missing or invalid. Request ID: req-auth-12345.", type: "Unauthorized" } },
      expected: /API Key.*无效/,
      requestId: "req-auth-12345"
    },
    {
      status: 429,
      payload: { error: { code: "QuotaExceeded", message: "free trial quota exhausted", type: "TooManyRequests" } },
      expected: /额度不足/
    },
    {
      status: 400,
      payload: { error: { code: "OutputImageSensitiveContentDetected", message: "The output image may contain sensitive information.", type: "BadRequest" } },
      expected: /内容审核未通过/
    }
  ];

  for (const entry of cases) {
    const result = await runProviderGeneration({
      providerId: "seedream", modelId: "seedream-5.5", model, credentials: { apiKey: "ark-key" },
      prompt: "mock prompt", aspectRatio: "1:1", outputFormat: "png", transparent: true,
      fetchImpl: async () => jsonResponse(entry.payload, entry.status)
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, entry.status);
    assert.equal(result.errorCode, entry.payload.error.code);
    assert.match(result.data.error, entry.expected);
    assert.equal(result.data.error.includes(entry.payload.error.code), true);
    if (entry.requestId) assert.equal(result.requestId, entry.requestId);
  }
});

test("Seedream official surfaces upstream errors even when HTTP is 200 or error is per-image", async () => {
  const model = MODELS.find((item) => item.providerId === "seedream");
  const runWith = async (payload, status = 200) => runProviderGeneration({
    providerId: "seedream", modelId: "seedream-5.5", model, credentials: { apiKey: "ark-key" },
    prompt: "mock prompt", aspectRatio: "1:1", outputFormat: "png", transparent: true,
    fetchImpl: async () => jsonResponse(payload, status)
  });

  const topLevel = await runWith({
    error: { code: "ModelNotOpen", message: "Your account has not activated the model." }
  });
  assert.equal(topLevel.ok, false);
  assert.equal(topLevel.status, 502);
  assert.equal(topLevel.errorCode, "ModelNotOpen");
  assert.match(topLevel.data.error, /尚未开通/);
  assert.equal(topLevel.data.error.includes("没有图片"), false, "upstream error must not be replaced by a generic no-image message");

  const unknownTopLevel = await runWith({
    error: { code: "BrandNewError.Code", message: "A new upstream failure that must stay visible." }
  });
  assert.equal(unknownTopLevel.ok, false);
  assert.match(unknownTopLevel.data.error, /A new upstream failure that must stay visible/);
  assert.equal(unknownTopLevel.data.error.includes("无法连接火山方舟"), false, "a 200 error payload must not be misreported as a network failure");

  const perImage = await runWith({
    data: [{ error: { code: "OutputImageSensitiveContentDetected.PolicyViolation", message: "copyright restrictions" } }]
  });
  assert.equal(perImage.ok, false);
  assert.equal(perImage.status, 502);
  assert.equal(perImage.errorCode, "OutputImageSensitiveContentDetected.PolicyViolation");
  assert.match(perImage.data.error, /版权限制/);

  const empty = await runWith({ data: [] });
  assert.equal(empty.ok, false);
  assert.equal(empty.status, 502);
  assert.match(empty.data.error, /返回中没有图片/);
});

test("generateSpriteSheet exposes localized Seedream failure code and request id to the local API", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    error: {
      code: "OutputImageSensitiveContentDetected.PolicyViolation",
      message: "The output image may be related to copyright restrictions. Request ID: req-pipeline-9876.",
      type: "BadRequest"
    }
  }, 400);
  try {
    const result = await generateSpriteSheet({
      apiKey: "ark-key", provider: "seedream", modelId: "seedream-5.5", prompt: "mock prompt",
      gridKey: "1x1", frameSize: 64, loopClosure: false, outputFormat: "png", transparent: true
    });
    assert.equal(result.status, 400);
    assert.match(result.body.error, /版权限制.*生成的图片/);
    assert.equal(result.body.errorCode, "OutputImageSensitiveContentDetected.PolicyViolation");
    assert.equal(result.body.requestId, "req-pipeline-9876");
    assert.equal("finalImageBase64" in result.body, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("302.ai Seedream and reference-upload failures use localized messages", async () => {
  const seedream = MODELS.find((item) => item.providerId === "302" && item.id === "seedream-5.5");
  let result = await runProviderGeneration({
    providerId: "302", modelId: "seedream-5.5", model: seedream, credentials: { apiKey: "unit-key" },
    prompt: "mock prompt", aspectRatio: "1:1", outputFormat: "png", transparent: true,
    fetchImpl: async () => jsonResponse({ error: { code: "InsufficientBalance", message: "Account balance is insufficient." } }, 402)
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 402);
  assert.equal(result.errorCode, "InsufficientBalance");
  assert.match(result.data.error, /余额或可用额度不足/);
  assert.equal(result.data.error.includes("Account balance is insufficient"), false);

  const wavespeed = MODELS.find((item) => item.providerId === "302" && item.id === "gpt-image-2.6-sunburst");
  clearUploadedReferenceCache();
  try {
    result = await runProviderGeneration({
      providerId: "302", modelId: wavespeed.id, model: wavespeed, credentials: { apiKey: "unit-key" },
      prompt: "mock prompt", aspectRatio: "1:1", outputFormat: "png", transparent: true,
      referenceDataUrl: makeReferenceDataUrl(),
      fetchImpl: async (url) => {
        assert.equal(String(url), "https://api.302ai.cn/302/upload-file");
        return jsonResponse({ error: { code: "invalid_api_key", message: "Incorrect API key provided." } }, 401);
      }
    });
  } finally {
    clearUploadedReferenceCache();
  }
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
  assert.equal(result.errorCode, "invalid_api_key");
  assert.match(result.data.error, /GPT Image 2\.6 Sunburst 参考图上传失败/);
  assert.match(result.data.error, /API Key 无效或已失效/);
});
