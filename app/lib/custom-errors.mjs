// Custom OpenAI-compatible gateways have no single official error table.
// Prefer structured code/type, then unambiguous messages, then HTTP status.
// The gateway's own (sanitized) text is always kept for troubleshooting.

import { pickErrorMessage } from "./api302-errors.mjs";

const EDIT_COMPATIBILITY = "若使用了参考图，网关可能不支持 OpenAI Images edits 的 image / image[] 或透明参数；可先去掉参考图或换用兼容网关测试。";

function clip(value, limit = 420) {
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function stringValue(value) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function isSuccessCode(code) {
  if (code === undefined || code === null) return true;
  return ["", "0", "200", "ok", "success", "successful"].includes(stringValue(code).toLowerCase());
}

function looksLikeHtml(text) {
  return /<(?:!doctype|html|head|body|title|h[1-6]|div|p|center|pre|script|style)\b/i.test(String(text || ""));
}

function stripHtml(text) {
  let output = String(text || "");
  if (!looksLikeHtml(output)) return output.trim();
  output = output
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'");
  return output.replace(/\s+/g, " ").trim();
}

/** Strip HTML/scripts, redact keys, then clip. */
export function sanitizeGatewayText(text, secrets = []) {
  let output = stripHtml(text);
  for (const secret of secrets) {
    const value = typeof secret === "string" ? secret.trim() : "";
    if (value.length >= 6) output = output.split(value).join("[已隐藏]");
  }
  output = output.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [已隐藏]");
  output = output.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-[已隐藏]");
  output = output.replace(/\b(api[_-]?key|token)(\s*[:=]\s*["']?)([A-Za-z0-9._~+/=-]{8,})/gi, "$1$2[已隐藏]");
  return clip(output);
}

function readCustomError(data, secrets) {
  const errorObject = data?.error && typeof data.error === "object" && !Array.isArray(data.error) ? data.error : null;
  let code = stringValue(errorObject?.code);
  let type = stringValue(errorObject?.type) || stringValue(data?.type);
  if (!code && !isSuccessCode(data?.code)) code = stringValue(data.code);
  if (!code && !isSuccessCode(data?.data?.code)) code = stringValue(data.data.code);
  if (!code) code = type;
  let message = pickErrorMessage(data, "");
  if (/^(success|successful|ok)$/i.test(message.trim())) message = "";
  const rawText = typeof data?.raw === "string" ? data.raw : "";
  const rawSource = message || rawText;
  return {
    code: sanitizeGatewayText(code, secrets),
    type: sanitizeGatewayText(type, secrets),
    rawSource,
    raw: sanitizeGatewayText(rawSource, secrets),
    html: looksLikeHtml(rawSource)
  };
}

function hintForCustomCode(code, type, operation) {
  const key = `${code} ${type}`.toLowerCase().replace(/[\s_-]+/g, "");
  if (!key.trim()) return "";
  if (/^\d+$/.test(key)) return hintForCustomStatus(Number(key), operation);
  if (key.includes("invalidapikey") || key.includes("authentication") || key.includes("unauthorized")
    || key.includes("invalidtoken") || key.includes("tokenexpired") || key.includes("authfailed")) {
    return "API Key 无效或已过期，请检查网关的 Key、权限与账户状态。";
  }
  if (key.includes("insufficientquota") || key.includes("insufficientbalance") || key.includes("insufficientfunds")
    || key.includes("billing") || key.includes("quotaexceeded") || key.includes("notenoughbalance")) {
    return "网关账户余额、额度或账单状态异常，请到对应网关控制台充值或调整额度。";
  }
  if (key.includes("ratelimit") || key.includes("toomanyrequests") || key.includes("throttl")) {
    return "请求过于频繁或达到网关并发上限，请稍后重试。";
  }
  if (key.includes("modelnotfound") || key.includes("modelnotexist") || key.includes("unknownmodel") || key.includes("invalidmodel")) {
    return "网关找不到该模型：请检查模型 ID 是否在网关中存在，以及当前 Key 是否有该模型权限。";
  }
  if (key.includes("contentpolicy") || key.includes("contentfilter") || key.includes("moderation")
    || key.includes("safety") || key.includes("policyviolation") || key.includes("sensitive") || key.includes("copyright")) {
    return "网关或上游模型审核未通过：输入或生成内容可能涉及敏感内容或版权限制，请调整提示词或参考图后重试。";
  }
  if (key.includes("invalidimage") || key.includes("imageformat") || key.includes("imagesize")) {
    return "网关不接受该参考图或图片参数：请确认图片有效，并检查网关是否支持 image / image[] 与透明背景参数。";
  }
  if (key.includes("invalidrequest") || key.includes("invalidparameter") || key.includes("missingparameter")) {
    return `网关认为请求参数或输入无效，请检查模型 ID、尺寸、输出格式和选项。${operation === "edit" ? EDIT_COMPATIBILITY : ""}`;
  }
  if (key.includes("internalerror") || key.includes("servererror") || key.includes("serviceunavailable")) {
    return "网关或上游模型服务暂时异常，请稍后重试。";
  }
  if (key.includes("timeout") || key.includes("timedout")) return "请求网关超时，请稍后重试，不要立即重复提交。";
  return "";
}

function hintForCustomMessage(message, operation) {
  const text = String(message || "").toLowerCase();
  if (!text) return "";
  if (/invalid.*api[\s_-]?key|api[\s_-]?key.*(?:invalid|missing|expired)|incorrect api key|unauthorized|authentication failed|token expired|鉴权失败|key.*无效/.test(text)) {
    return "API Key 无效或已过期，请检查网关的 Key、权限与账户状态。";
  }
  if (/insufficient\s+(?:balance|funds|quota)|insufficient_quota|billing|余额不足|欠费|可用额度不足|quota exceeded/.test(text)) {
    return "网关账户余额、额度或账单状态异常，请到对应网关控制台充值或调整额度。";
  }
  if (/rate[\s_-]?limit|too many requests|请求过于频繁|限流/.test(text)) return "请求过于频繁或达到网关并发上限，请稍后重试。";
  if (/model.*(?:not found|not exist|does not exist)|unknown model|模型.*(?:不存在|未找到)/.test(text)) {
    return "网关找不到该模型：请检查模型 ID 是否在网关中存在，以及当前 Key 是否有该模型权限。";
  }
  if (/content[\s_-]?policy|policy[\s_-]?violation|moderation|sensitive content|copyright|content[\s_-]?filter|审核未通过|敏感内容|版权限制/.test(text)) {
    return "网关或上游模型审核未通过：输入或生成内容可能涉及敏感内容或版权限制，请调整提示词或参考图后重试。";
  }
  if (/multipart|image\[\]|unsupported.*image|image.*unsupported|invalid image|unsupported.*background/.test(text)) {
    return "网关不接受当前参考图或图片参数：它可能不支持 OpenAI Images edits 的 image / image[] 或透明参数。";
  }
  if (/invalid (?:parameter|request)|missing (?:required )?parameter|参数无效|参数错误/.test(text)) {
    return `网关认为请求参数或输入无效，请检查模型 ID、尺寸、输出格式和选项。${operation === "edit" ? EDIT_COMPATIBILITY : ""}`;
  }
  if (/timeout|timed out|超时/.test(text)) return "请求网关超时，请稍后重试，不要立即重复提交。";
  if (/internal (?:server )?error|service unavailable|bad gateway|服务器内部错误|服务暂不可用/.test(text)) {
    return "网关或上游模型服务暂时异常，请稍后重试。";
  }
  return "";
}

function hintForCustomStatus(status, operation) {
  if (status === 400 || status === 422) {
    return `网关认为请求参数或输入无效，请检查模型 ID、尺寸、输出格式和选项。${operation === "edit" ? EDIT_COMPATIBILITY : ""}`;
  }
  if (status === 401) return "鉴权失败或 API Key 无效，请检查网关的 Key、权限与账户状态。";
  if (status === 402) return "网关账户余额或额度不足，请到对应网关控制台充值或调整额度。";
  if (status === 403) return "网关拒绝了访问，请检查 API Key 权限、账户余额、模型权限或 IP 限制。";
  if (status === 404) {
    const endpoint = operation === "edit" ? "/images/edits" : "/images/generations";
    return `找不到请求的接口（${endpoint}）：请检查 Base URL 是否包含正确的前缀，以及网关是否支持该图片接口。`;
  }
  if (status === 408 || status === 504) return "请求网关超时。网关可能仍在处理，请先核对网关状态或账单，不要立即重复提交。";
  if (status === 413) return "参考图或请求内容过大，请压缩参考图或降低尺寸后重试。";
  if (status === 429) return "请求过于频繁或达到网关限额，请稍后重试并检查网关账户的额度与用量。";
  if (status >= 500) return "网关或上游模型服务暂时异常，请稍后重试。";
  return "";
}

function extractRequestId(data, message = "") {
  for (const value of [
    data?.request_id, data?.requestId,
    data?.error?.request_id, data?.error?.requestId,
    data?.data?.request_id, data?.data?.requestId
  ]) {
    const text = stringValue(value);
    if (/^[A-Za-z0-9][A-Za-z0-9_-]{5,}$/.test(text)) return text;
  }
  const match = /(?:request[\s_-]?id)\s*[:：=]?\s*([A-Za-z0-9][A-Za-z0-9_-]{5,})/i.exec(String(message || ""));
  return match ? match[1] : "";
}

/**
 * Build a Chinese-led message that always keeps the gateway's sanitized text.
 * `operation` is "edit" for /images/edits or "generate" for /images/generations.
 */
export function describeCustomError(data, status = 0, {
  operation = "generate", transportError = "", secrets = [], fallback = ""
} = {}) {
  const { code, type, raw, rawSource, html } = readCustomError(data, secrets);
  let hint = "";
  let fromStatus = false;
  if (transportError === "timeout") {
    hint = "请求超时。网关可能仍在生成，请先核对网关任务、用量或账单，不要立即重复提交。";
  } else if (transportError === "network") {
    hint = "无法连接网关，请检查 Base URL、网络、DNS 或 HTTPS 证书。";
  } else if (html && !code) {
    hint = "网关返回了网页而不是 API JSON，可能 Base URL 填到了站点首页/管理页，或请求被代理、登录页拦截。";
  } else {
    hint = hintForCustomCode(code, type, operation);
    if (!hint && raw) hint = hintForCustomMessage(raw, operation);
    if (!hint && status) {
      hint = hintForCustomStatus(status, operation);
      fromStatus = Boolean(hint);
    }
  }
  const base = hint || fallback || (raw ? "请求失败" : "请求失败，请检查 Base URL、模型 ID 和网关服务状态。");
  const details = [];
  if (raw) details.push(`上游信息：${raw}`);
  if (code) details.push(`错误码：${code}`);
  else if (!transportError && status >= 400) details.push(`HTTP ${status}`);
  const message = `自定义网关：${base}${details.length > 0 ? `（${details.join("；")}）` : ""}`;
  return {
    message,
    code,
    type,
    rawMessage: raw,
    rawWasHtml: html && looksLikeHtml(rawSource),
    requestId: extractRequestId(data, rawSource),
    known: Boolean(hint)
  };
}

export function customFailure(httpStatus, data, options = {}) {
  const hintStatus = options.hintStatus ?? httpStatus;
  const described = describeCustomError(data, hintStatus, options);
  let status = httpStatus;
  if (options.transportError === "timeout") status = 504;
  else if (options.transportError === "network") status = 502;
  return {
    ok: false,
    status,
    ...(options.stage ? { stage: options.stage } : {}),
    data: { error: described.message },
    ...(described.code ? { errorCode: described.code } : {}),
    ...(described.requestId ? { requestId: described.requestId } : {})
  };
}
