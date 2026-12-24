import { createHash } from "node:crypto";
import {
  NANO_BANANA_ENDPOINT,
  NANO_BANANA_EDIT_ENDPOINT,
  extractFirstImageUrl,
  pickErrorMessage,
  runQueuedModel,
  wait
} from "./api302.mjs";

const POLL_MS = 1800;
const KLING_REGIONS = {
  cn: "https://api-beijing.klingai.com",
  sg: "https://api-singapore.klingai.com"
};
const UPLOAD_302_ENDPOINT = "https://api.302ai.cn/302/upload-file";
const UPLOAD_CACHE_LIMIT = 128;
const uploadedReferenceCache = new Map();

export function clearUploadedReferenceCache() {
  uploadedReferenceCache.clear();
}

export function providerLabel(providerId) {
  return ({ "302": "302.ai", seedream: "Seedream 官方", kling: "可灵官方", custom: "自定义" })[providerId] || providerId;
}

export function validateCredentials(providerId, modelId, credentials = {}) {
  const key = String(credentials.apiKey || "").trim();
  if (!key) return `${providerLabel(providerId)} 缺少 API Key。`;
  if (providerId === "custom") {
    let base;
    try { base = new URL(String(credentials.baseUrl || "").trim()); } catch { return "自定义 Base URL 无效。"; }
    if (!["http:", "https:"].includes(base.protocol)) return "自定义 Base URL 只支持 http/https。";
    if (base.username || base.password) return "自定义 Base URL 不能内嵌用户名或密码。";
    if (!String(modelId || "").trim()) return "自定义模型 ID 不能为空。";
  }
  if (providerId === "kling" && credentials.region && !KLING_REGIONS[credentials.region]) return "可灵地域无效。";
  return "";
}

function authHeaders(apiKey, json = true) {
  return { Authorization: `Bearer ${apiKey}`, ...(json ? { "Content-Type": "application/json" } : {}) };
}

async function fetchJson(fetchImpl, url, options, timeoutMs = 600000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    if (error.name === "AbortError") return { ok: false, status: 408, data: { error: "Request timeout" } };
    return { ok: false, status: 500, data: { error: error.message } };
  } finally {
    clearTimeout(timer);
  }
}

function decodeDataUrl(dataUrl) {
  const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(dataUrl || "");
  if (!match) return null;
  const mime = `image/${match[1].toLowerCase() === "jpg" ? "jpeg" : match[1].toLowerCase()}`;
  return { buffer: Buffer.from(match[2].replace(/\s+/g, ""), "base64"), mime };
}

function extensionForMime(mime) {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  return "png";
}

// 302's Wavespeed edit endpoints expect publicly reachable image URLs rather
// than inline data URLs. Upload each distinct reference once per server
// process and reuse the returned URL for later requests with the same key.
async function uploadReferenceFor302Edit(apiKey, dataUrl, fetchImpl) {
  const cacheKey = createHash("sha256").update(apiKey).update("\0").update(dataUrl).digest("hex");
  if (uploadedReferenceCache.has(cacheKey)) return { ok: true, url: uploadedReferenceCache.get(cacheKey) };
  const decoded = decodeDataUrl(dataUrl);
  if (!decoded) return { ok: false, status: 400, data: { error: "参考图格式无效，无法上传到 302。" } };
  const form = new FormData();
  form.append("file", new Blob([decoded.buffer], { type: decoded.mime }), `reference.${extensionForMime(decoded.mime)}`);
  const response = await fetchJson(fetchImpl, UPLOAD_302_ENDPOINT, {
    method: "POST",
    headers: authHeaders(apiKey, false),
    body: form
  }, 120000);
  const uploaded = typeof response.data?.data === "string"
    ? response.data.data.trim()
    : typeof response.data?.data?.url === "string" ? response.data.data.url.trim() : "";
  if (!response.ok || Number(response.data?.code) !== 200 || !/^https?:\/\//i.test(uploaded)) {
    return {
      ok: false,
      status: response.ok ? 502 : response.status,
      data: { error: pickErrorMessage(response.data, "302 参考图上传失败") }
    };
  }
  if (uploadedReferenceCache.size >= UPLOAD_CACHE_LIMIT) {
    uploadedReferenceCache.delete(uploadedReferenceCache.keys().next().value);
  }
  uploadedReferenceCache.set(cacheKey, uploaded);
  return { ok: true, url: uploaded };
}

function buildWavespeedInput(adapter, prompt, aspectRatio, { lowestTier = false, edit = false } = {}) {
  const editParams = Array.isArray(adapter.editParams) ? adapter.editParams : [];
  const allows = (key) => !edit || editParams.includes(key);
  const input = { prompt };
  if (allows("aspect_ratio")) input.aspect_ratio = aspectRatio;
  input.enable_sync_mode = false;
  input.enable_base64_output = false;
  for (const key of ["resolution", "quality", "mode", "num_images", "output_format"]) {
    if (adapter[key] !== undefined && allows(key)) input[key] = adapter[key];
  }
  if (lowestTier && adapter.lowest) {
    for (const [key, value] of Object.entries(adapter.lowest)) {
      if (allows(key)) input[key] = value;
    }
  }
  return input;
}

function fromOpenAiImagePayload(data) {
  const first = Array.isArray(data?.data) ? data.data[0] : null;
  if (typeof first?.b64_json === "string" && first.b64_json) {
    const mime = first.mime_type || "image/png";
    return { ok: true, rawBuffer: Buffer.from(first.b64_json, "base64"), rawMime: mime };
  }
  const url = Array.isArray(data?.data)
    ? (typeof first?.url === "string" ? first.url : "")
    : "";
  if (/^https?:\/\//i.test(url)) return { ok: true, imageUrl: url };
  return { ok: false };
}

function isImageUrl(value) {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return false;
  return /\.(png|jpe?g|webp|gif)(\?|$)/i.test(value) || /(wavespeed|302\.ai|aliyuncs|volces|klingai|byteimg|tos-|cloudfront|fal\.media)/i.test(value);
}

function extractImageUrlDeep(payload) {
  const direct = extractFirstImageUrl(payload);
  if (direct) return direct;
  const seen = new Set();
  const stack = [payload];
  while (stack.length) {
    const node = stack.pop();
    if (!node || seen.has(node)) continue;
    if (typeof node === "string") { if (isImageUrl(node)) return node; continue; }
    if (typeof node !== "object") continue;
    seen.add(node);
    for (const value of Object.values(node)) {
      if (typeof value === "string" && isImageUrl(value)) return value;
      if (value && typeof value === "object") stack.push(value);
    }
  }
  return "";
}

function seedreamSize(aspectRatio, lowest, providerId) {
  // 302's documented Seedream endpoint exposes 2K/4K; official Ark also accepts WxH and 1K.
  if (providerId === "302") return "2K";
  if (aspectRatio === "3:2") return lowest ? "1872x1248" : "2304x1536";
  if (aspectRatio === "16:9") return lowest ? "2048x1152" : "2560x1440";
  return lowest ? "1536x1536" : "2048x2048";
}

async function runSeedream302({ model, apiKey, prompt, aspectRatio, referenceDataUrl, poseReferenceDataUrl, lowestTier, fetchImpl }) {
  const refs = [referenceDataUrl, poseReferenceDataUrl].filter(Boolean);
  const body = {
    model: model.adapter.upstreamModel,
    prompt,
    size: seedreamSize(aspectRatio, lowestTier, "302"),
    watermark: false,
    response_format: "url",
    stream: false,
    sequential_image_generation: "disabled"
  };
  if (refs.length) body.image = refs;
  const response = await fetchJson(fetchImpl, model.adapter.endpoint, {
    method: "POST", headers: authHeaders(apiKey), body: JSON.stringify(body)
  });
  if (!response.ok) return { ok: false, status: response.status, data: response.data };
  const imageUrl = extractImageUrlDeep(response.data);
  const b64 = typeof response.data?.data?.[0]?.b64_json === "string" ? response.data.data[0].b64_json : "";
  if (b64) return { ok: true, status: 200, rawBuffer: Buffer.from(b64, "base64"), rawMime: "image/png", data: response.data };
  if (imageUrl) return { ok: true, status: 200, imageUrl, data: response.data };
  return { ok: false, status: 502, data: { error: "Seedream 302 返回中没有图片" } };
}

async function runSeedreamOfficial({ apiKey, prompt, aspectRatio, transparent, outputFormat, referenceDataUrl, poseReferenceDataUrl, lowestTier, fetchImpl }) {
  const refs = [referenceDataUrl, poseReferenceDataUrl].filter(Boolean);
  const body = {
    model: "doubao-seedream-5-5-261028",
    prompt,
    size: seedreamSize(aspectRatio, lowestTier, "seedream"),
    output_format: outputFormat,
    background: transparent ? "transparent" : "opaque",
    response_format: "b64_json",
    watermark: false
  };
  if (refs.length) body.image = refs;
  const response = await fetchJson(fetchImpl, "https://ark.cn-beijing.volces.com/api/v3/images/generations", {
    method: "POST", headers: authHeaders(apiKey), body: JSON.stringify(body)
  });
  if (!response.ok) return { ok: false, status: response.status, data: response.data };
  const b64 = response.data?.data?.[0]?.b64_json;
  if (typeof b64 === "string" && b64) {
    return { ok: true, status: 200, rawBuffer: Buffer.from(b64, "base64"), rawMime: outputFormat === "jpeg" ? "image/jpeg" : "image/png", data: response.data };
  }
  const imageUrl = extractFirstImageUrl(response.data);
  if (imageUrl) return { ok: true, status: 200, imageUrl, data: response.data };
  return { ok: false, status: 502, data: { error: "Seedream 官方返回中没有图片" } };
}

async function runKlingOfficial({
  apiKey, region, prompt, aspectRatio, lowestTier, referenceDataUrl, poseReferenceDataUrl, fetchImpl
}) {
  const base = KLING_REGIONS[region] || KLING_REGIONS.cn;
  const contents = [{ type: "prompt", text: prompt }];
  const referenceInputs = [
    { dataUrl: referenceDataUrl, id: "character" },
    { dataUrl: poseReferenceDataUrl, id: "pose" }
  ];
  for (const { dataUrl, id } of referenceInputs) {
    if (!dataUrl) continue;
    const decoded = decodeDataUrl(dataUrl);
    if (!decoded) return { ok: false, status: 400, data: { error: "可灵参考图格式无效。" } };
    // Kling Image 4.0 accepts public URLs or Base64; send raw Base64 here.
    contents.push({ type: "refer_image", url: decoded.buffer.toString("base64"), id });
  }
  const submit = await fetchJson(fetchImpl, `${base}/image-generation/kling-4.0`, {
    method: "POST",
    headers: authHeaders(apiKey),
    body: JSON.stringify({
      contents,
      settings: { result_type: "single", n: 1, resolution: "2k", aspect_ratio: aspectRatio },
      options: { watermark_info: { enabled: false } }
    })
  });
  if (!submit.ok) return { ok: false, status: submit.status, data: submit.data };
  const taskId = submit.data?.data?.id;
  if (!taskId) return { ok: false, status: 502, data: { error: "可灵没有返回任务 ID" } };
  const deadline = Date.now() + 600000;
  while (Date.now() < deadline) {
    await wait(POLL_MS);
    const poll = await fetchJson(fetchImpl, `${base}/tasks?task_ids=${encodeURIComponent(taskId)}`, {
      method: "GET", headers: authHeaders(apiKey, false)
    });
    if (!poll.ok) return { ok: false, status: poll.status, data: poll.data, requestId: taskId };
    const task = Array.isArray(poll.data?.data) ? poll.data.data[0] : null;
    const state = String(task?.status || "").toLowerCase();
    if (state === "succeeded" || state === "success" || state === "completed") {
      const imageUrl = extractImageUrlDeep({ outputs: task.outputs || [] });
      if (imageUrl) return { ok: true, status: 200, imageUrl, data: poll.data, requestId: taskId };
      return { ok: false, status: 502, data: { error: "可灵任务成功但 outputs 中没有图片", raw: poll.data }, requestId: taskId };
    }
    if (state === "failed" || state === "error") {
      return { ok: false, status: 502, data: { error: task?.message || "可灵生成失败", raw: poll.data }, requestId: taskId };
    }
  }
  return { ok: false, status: 504, data: { error: "可灵生成超时；任务 ID 已保留在错误上下文中" }, requestId: taskId };
}

async function runCustomOpenAi({ credentials, modelId, prompt, aspectRatio, transparent, outputFormat, referenceDataUrl, poseReferenceDataUrl, lowestTier, fetchImpl }) {
  const baseUrl = String(credentials.baseUrl || "").replace(/\/+$/, "");
  const size = aspectRatio === "3:2" || aspectRatio === "16:9" ? "1536x1024" : "1024x1024";
  const refs = [referenceDataUrl, poseReferenceDataUrl].filter(Boolean);
  const decodedRefs = refs.map((ref) => decodeDataUrl(ref));
  if (decodedRefs.some((ref) => !ref)) return { ok: false, status: 400, data: { error: "自定义供应商的参考图格式无效。" } };
  if (decodedRefs.length > 0) {
    const form = new FormData();
    form.append("model", modelId);
    form.append("prompt", prompt);
    form.append("n", "1");
    form.append("size", size);
    form.append("output_format", outputFormat);
    form.append("background", transparent ? "transparent" : "opaque");
    if (decodedRefs.length === 1) {
      const ref = decodedRefs[0];
      form.append("image", new Blob([ref.buffer], { type: ref.mime }), `reference.${extensionForMime(ref.mime)}`);
    } else {
      // OpenAI Images edits accepts multiple files; multipart uses repeated
      // `image[]` fields for the list. Gateway compatibility is not guaranteed.
      decodedRefs.forEach((ref, index) => {
        const name = index === 0 ? "character" : "pose";
        form.append("image[]", new Blob([ref.buffer], { type: ref.mime }), `${name}.${extensionForMime(ref.mime)}`);
      });
    }
    const response = await fetchImpl(`${baseUrl}/images/edits`, {
      method: "POST", headers: authHeaders(credentials.apiKey, false), body: form
    }).then(async (res) => {
      const text = await res.text();
      let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
      return { ok: res.ok, status: res.status, data };
    }).catch((error) => ({ ok: false, status: 500, data: { error: error.message } }));
    if (!response.ok) return { ok: false, status: response.status, data: response.data };
    const parsed = fromOpenAiImagePayload(response.data);
    return parsed.ok ? { ...parsed, status: 200, data: response.data } : { ok: false, status: 502, data: { error: "兼容网关返回中没有图片", raw: response.data } };
  }
  const response = await fetchJson(fetchImpl, `${baseUrl}/images/generations`, {
    method: "POST",
    headers: authHeaders(credentials.apiKey),
    body: JSON.stringify({ model: modelId, prompt, n: 1, size, output_format: outputFormat, background: transparent ? "transparent" : "opaque" })
  });
  if (!response.ok) return { ok: false, status: response.status, data: response.data };
  const parsed = fromOpenAiImagePayload(response.data);
  if (parsed.ok) return { ...parsed, status: 200, data: response.data };
  const imageUrl = extractImageUrlDeep(response.data);
  if (imageUrl) return { ok: true, status: 200, imageUrl, data: response.data };
  return { ok: false, status: 502, data: { error: "兼容网关返回中没有图片", raw: response.data } };
}

/**
 * Run one generation through the selected provider/model. The function only
 * performs the provider call; prompt construction, downloading, grid cropping,
 * loop closure, QA, backups and storage stay in generate.mjs.
 */
export async function runProviderGeneration({
  providerId, modelId, model, credentials = {}, prompt, aspectRatio,
  referenceDataUrl = "", poseReferenceDataUrl = "", transparent = true,
  outputFormat = "png", lowestTier = false, fetchImpl = globalThis.fetch
}) {
  const apiKey = String(credentials.apiKey || "").trim();
  try {
    if (providerId === "302") {
      if (!model?.adapter) return { ok: false, status: 400, data: { error: "未找到 302.ai 模型配置。" } };
      if (model.adapter.kind === "nano-banana-direct") {
        const input = {
          prompt,
          aspect_ratio: aspectRatio,
          resolution: lowestTier ? "1k" : "2k",
          output_format: outputFormat
        };
        const refs = [referenceDataUrl, poseReferenceDataUrl].filter(Boolean);
        if (refs.length) input.images = refs;
        const endpoint = refs.length ? NANO_BANANA_EDIT_ENDPOINT : NANO_BANANA_ENDPOINT;
        const result = await runQueuedModel(apiKey, endpoint, input, 600000, fetchImpl);
        if (result.ok) {
          const imageUrl = extractImageUrlDeep(result.data);
          return imageUrl ? { ...result, imageUrl } : { ok: false, status: 502, data: { error: "302.ai 返回中没有图片", raw: result.data } };
        }
        return result;
      }
      if (model.adapter.kind === "wavespeed") {
        const adapter = model.adapter;
        const refs = [referenceDataUrl, poseReferenceDataUrl].filter(Boolean);
        const editing = refs.length > 0;
        if (editing && !adapter.editEndpoint) {
          return { ok: false, status: 400, data: { error: `${model.name} 尚未接入参考图编辑端点。` } };
        }
        const input = buildWavespeedInput(adapter, prompt, aspectRatio, { lowestTier, edit: editing });
        if (editing) {
          const imageUrls = [];
          for (const ref of refs) {
            const uploaded = await uploadReferenceFor302Edit(apiKey, ref, fetchImpl);
            if (!uploaded.ok) {
              return {
                ok: false,
                status: uploaded.status,
                data: { error: `${model.name} 参考图上传失败：${pickErrorMessage(uploaded.data, "302 参考图上传失败")}` }
              };
            }
            imageUrls.push(uploaded.url);
          }
          input.images = imageUrls;
        }
        const result = await runQueuedModel(apiKey, editing ? adapter.editEndpoint : adapter.endpoint, input, 600000, fetchImpl);
        if (result.ok) {
          const imageUrl = extractImageUrlDeep(result.data);
          return imageUrl ? { ...result, imageUrl } : { ok: false, status: 502, data: { error: "302.ai Wavespeed 返回中没有图片", raw: result.data } };
        }
        return result;
      }
      if (model.adapter.kind === "seedream-302") {
        return runSeedream302({ model, apiKey, prompt, aspectRatio, referenceDataUrl, poseReferenceDataUrl, lowestTier, fetchImpl });
      }
      return { ok: false, status: 400, data: { error: "302.ai 模型适配器未实现。" } };
    }
    if (providerId === "seedream") {
      return runSeedreamOfficial({ apiKey, prompt, aspectRatio, transparent, outputFormat, referenceDataUrl, poseReferenceDataUrl, lowestTier, fetchImpl });
    }
    if (providerId === "kling") {
      return runKlingOfficial({
        apiKey, region: credentials.region || "cn", prompt, aspectRatio, lowestTier,
        referenceDataUrl, poseReferenceDataUrl, fetchImpl
      });
    }
    if (providerId === "custom") {
      return runCustomOpenAi({ credentials, modelId, prompt, aspectRatio, transparent, outputFormat, referenceDataUrl, poseReferenceDataUrl, lowestTier, fetchImpl });
    }
    return { ok: false, status: 400, data: { error: "未知的生图供应商。" } };
  } catch (error) {
    return { ok: false, status: 500, data: { error: error?.message || String(error) } };
  }
}

export function providerErrorText(result, fallback = "Sprite generation failed") {
  return pickErrorMessage(result?.data, fallback);
}

export function allImageUrlsInPayload(payload) {
  return extractImageUrlDeep(payload);
}
