import { createHash } from "node:crypto";
import {
  NANO_BANANA_ENDPOINT,
  NANO_BANANA_EDIT_ENDPOINT,
  extractFirstImageUrl,
  runQueuedModel,
  wait
} from "./api302.mjs";
import { api302Failure, has302Error, pickErrorMessage } from "./api302-errors.mjs";
import { describeArkError } from "./ark-errors.mjs";
import { customFailure } from "./custom-errors.mjs";
import { describeKlingError, hasKlingError, klingFailure } from "./kling-errors.mjs";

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
    if (error.name === "AbortError") {
      return { ok: false, status: 408, data: { error: "Request timeout" }, transportError: "timeout" };
    }
    const causeCode = error?.cause?.code || error?.code || "";
    return {
      ok: false,
      status: 500,
      data: { error: causeCode ? `${error.message} (${causeCode})` : error.message },
      transportError: "network"
    };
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
    return api302Failure(response.ok ? 502 : response.status, response.data, {
      hintStatus: response.status,
      fallback: "请稍后重试。"
    });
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
  if (!response.ok) return api302Failure(response.status, response.data);
  const imageUrl = extractImageUrlDeep(response.data);
  const b64 = typeof response.data?.data?.[0]?.b64_json === "string" ? response.data.data[0].b64_json : "";
  if (b64) return { ok: true, status: 200, rawBuffer: Buffer.from(b64, "base64"), rawMime: "image/png", data: response.data };
  if (imageUrl) return { ok: true, status: 200, imageUrl, data: response.data };
  if (has302Error(response.data)) return api302Failure(502, response.data, { hintStatus: 0 });
  return { ok: false, status: 502, data: { error: "Seedream 302 返回中没有图片，请稍后重试。" } };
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
  if (!response.ok) return arkFailure(response.status, response.data);
  const b64 = response.data?.data?.[0]?.b64_json;
  if (typeof b64 === "string" && b64) {
    return { ok: true, status: 200, rawBuffer: Buffer.from(b64, "base64"), rawMime: outputFormat === "jpeg" ? "image/jpeg" : "image/png", data: response.data };
  }
  const imageUrl = extractFirstImageUrl(response.data);
  if (imageUrl) return { ok: true, status: 200, imageUrl, data: response.data };
  const upstreamError = Boolean(response.data?.error)
    || (Array.isArray(response.data?.data) && response.data.data.some((item) => item?.error));
  // A success status carrying an error payload is not a connectivity failure:
  // do not use HTTP 502 as a hint when the upstream error code is unknown.
  if (upstreamError) return arkFailure(502, response.data, 0);
  return { ok: false, status: 502, data: { error: "Seedream 官方返回中没有图片，请重试或检查模型响应格式。" } };
}

function arkFailure(status, data, hintStatus = status) {
  const described = describeArkError(data, hintStatus);
  return {
    ok: false,
    status,
    data: { error: described.message },
    ...(described.code ? { errorCode: described.code } : {}),
    ...(described.requestId ? { requestId: described.requestId } : {})
  };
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
  if (!submit.ok || hasKlingError(submit.data)) {
    return klingFailure(submit.status, submit.data, { stage: "submit", transportError: submit.transportError || "" });
  }
  const taskId = submit.data?.data?.id;
  if (!taskId) {
    return {
      ok: false,
      status: 502,
      data: { error: "可灵没有返回任务 ID，请稍后重试或检查服务响应格式。" },
      ...(submit.data?.request_id ? { requestId: String(submit.data.request_id) } : {})
    };
  }
  const deadline = Date.now() + 600000;
  while (Date.now() < deadline) {
    await wait(POLL_MS);
    const poll = await fetchJson(fetchImpl, `${base}/tasks?task_ids=${encodeURIComponent(taskId)}`, {
      method: "GET", headers: authHeaders(apiKey, false)
    });
    if (!poll.ok || hasKlingError(poll.data)) {
      return klingFailure(poll.status, poll.data, {
        stage: "status",
        requestId: taskId,
        transportError: poll.transportError || ""
      });
    }
    const task = Array.isArray(poll.data?.data) ? poll.data.data[0] : null;
    const state = String(task?.status || "").toLowerCase();
    if (state === "succeeded" || state === "success" || state === "completed") {
      const imageUrl = extractImageUrlDeep({ outputs: task.outputs || [] });
      if (imageUrl) return { ok: true, status: 200, imageUrl, data: poll.data, requestId: taskId };
      return { ok: false, status: 502, data: { error: "可灵任务成功但 outputs 中没有图片", raw: poll.data }, requestId: taskId };
    }
    if (state === "failed" || state === "error") {
      const reason = task?.message || task?.status_msg || task?.task_status_msg
        || task?.error?.message || (typeof task?.error === "string" ? task.error : "") || "";
      const taskCode = task?.error_code ?? task?.error?.code ?? task?.code;
      const described = describeKlingError({
        ...(taskCode !== undefined && taskCode !== null ? { code: taskCode } : {}),
        ...(reason ? { message: reason } : {}),
        ...(poll.data?.request_id ? { request_id: poll.data.request_id } : {})
      }, 0, { fallback: "可灵生成任务失败，未返回具体原因。" });
      return {
        ok: false,
        status: 502,
        stage: "result",
        requestId: taskId,
        data: { error: described.message },
        ...(described.code ? { errorCode: described.code } : {})
      };
    }
  }
  return { ok: false, status: 504, data: { error: "可灵生成任务等待超时；请先根据任务 ID 核对状态，不要立即重复提交。" }, requestId: taskId };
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
    const response = await fetchJson(fetchImpl, `${baseUrl}/images/edits`, {
      method: "POST", headers: authHeaders(credentials.apiKey, false), body: form
    });
    if (!response.ok) {
      return customFailure(response.status, response.data, {
        operation: "edit",
        transportError: response.transportError || "",
        secrets: [credentials.apiKey],
        stage: "submit"
      });
    }
    const parsed = fromOpenAiImagePayload(response.data);
    if (parsed.ok) return { ...parsed, status: 200, data: response.data };
    return customFailure(502, response.data, {
      hintStatus: 0,
      operation: "edit",
      secrets: [credentials.apiKey],
      fallback: "返回中没有图片，请检查网关响应格式。"
    });
  }
  const response = await fetchJson(fetchImpl, `${baseUrl}/images/generations`, {
    method: "POST",
    headers: authHeaders(credentials.apiKey),
    body: JSON.stringify({ model: modelId, prompt, n: 1, size, output_format: outputFormat, background: transparent ? "transparent" : "opaque" })
  });
  if (!response.ok) {
    return customFailure(response.status, response.data, {
      operation: "generate",
      transportError: response.transportError || "",
      secrets: [credentials.apiKey],
      stage: "submit"
    });
  }
  const parsed = fromOpenAiImagePayload(response.data);
  if (parsed.ok) return { ...parsed, status: 200, data: response.data };
  const imageUrl = extractImageUrlDeep(response.data);
  if (imageUrl) return { ok: true, status: 200, imageUrl, data: response.data };
  return customFailure(502, response.data, {
    hintStatus: 0,
    operation: "generate",
    secrets: [credentials.apiKey],
    fallback: "返回中没有图片，请检查网关响应格式。"
  });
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
          return imageUrl ? { ...result, imageUrl } : api302Failure(502, result.data, {
            hintStatus: 0,
            fallback: "302.ai 返回中没有图片，请稍后重试。"
          });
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
              return { ...uploaded, data: { error: `${model.name} 参考图上传失败：${uploaded.data.error}` } };
            }
            imageUrls.push(uploaded.url);
          }
          input.images = imageUrls;
        }
        const result = await runQueuedModel(apiKey, editing ? adapter.editEndpoint : adapter.endpoint, input, 600000, fetchImpl);
        if (result.ok) {
          const imageUrl = extractImageUrlDeep(result.data);
          return imageUrl ? { ...result, imageUrl } : api302Failure(502, result.data, {
            hintStatus: 0,
            fallback: "302.ai Wavespeed 返回中没有图片，请稍后重试。"
          });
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
