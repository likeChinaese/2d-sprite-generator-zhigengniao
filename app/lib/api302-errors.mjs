// Friendly Chinese messages for 302.ai failures. 302 aggregates several
// upstream protocols, so errors can be OpenAI-style `error.code`, 302 wrapper
// `{ code, message }`, a failed queued task message, or only an HTTP status.

function clip(value, limit = 600) {
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

/** Extract the most useful human-readable message without translating it. */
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
  if (typeof data?.msg === "string" && data.msg.trim()) return data.msg.trim();
  if (typeof data?.data?.msg === "string" && data.data.msg.trim()) return data.data.msg.trim();
  if (typeof data?.raw === "string" && data.raw.trim()) return data.raw.trim();
  return fallback;
}

export function is302SuccessCode(code) {
  if (code === undefined || code === null) return true;
  return ["", "0", "200", "ok", "success"].includes(String(code).trim().toLowerCase());
}

function stringValue(value) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function read302Error(data) {
  const errorObjects = [data?.error, data?.data?.error].filter((value) => value && typeof value === "object" && !Array.isArray(value));
  let code = "";
  let type = "";
  for (const error of errorObjects) {
    code ||= stringValue(error.code);
    type ||= stringValue(error.type);
  }
  if (!code && !is302SuccessCode(data?.code)) code = stringValue(data.code);
  if (!code && !is302SuccessCode(data?.data?.code)) code = stringValue(data.data.code);
  if (!code) code = type;
  if (!type) type = stringValue(data?.type);

  let message = pickErrorMessage(data, "");
  if (/^(success|ok|successful)$/i.test(message.trim())) message = "";
  return { code, type, message };
}

function hintFor302Code(code) {
  if (!code) return "";
  const raw = code.toLowerCase();
  const key = raw.replace(/[\s_-]+/g, "");
  if (/^\d+$/.test(key)) {
    if (["1004", "2049", "401"].includes(key)) return "302.ai API Key 无效或已失效，请在“生图引擎”中重新填写正确的 302.ai API Key。";
    if (["1008", "402"].includes(key)) return "302.ai 账户余额或可用额度不足（进行中的任务还会暂时冻结部分额度），请到 302.ai 充值或调整 API Key 额度后重试。";
    if (key === "1026") return "302.ai 或上游模型审核未通过：输入或生成内容可能涉及敏感内容或版权限制，请调整提示词或参考图后重试。";
    if (key === "2013") return "302.ai 认为请求参数无效，请检查提示词、参考图、尺寸和选项后重试。";
    if (key === "403") return "302.ai 拒绝了本次访问：可能是 API Key 权限不足、模型不可用或账号受限，请在 302.ai 控制台检查 Key 与模型权限。";
    if (key === "404") return "302.ai 找不到对应模型或接口，请稍后重试；若持续出现请确认 302.ai 服务或模型是否已变更。";
    if (key === "408" || key === "504") return "请求 302.ai 超时，请检查网络后稍后重试，不要立即重复提交。";
    if (key === "413") return "上传的图片或请求内容过大，请压缩参考图或降低单帧尺寸后重试。";
    if (key === "429") return "302.ai 请求过于频繁或已达到限额，请稍后重试；若提示日限额，请到 302.ai 控制台检查或等待限额恢复。";
    if (["500", "502", "503"].includes(key)) return "302.ai 或上游模型服务暂时异常，请稍后重试。";
    return "";
  }
  if (key.includes("invalidparameter") || key.includes("missingparameter") || key === "invalidrequest" || key === "invalidrequesterror") {
    return "302.ai 认为请求参数无效或缺少必要参数，请检查提示词、参考图、尺寸和选项后重试。";
  }
  if (key.includes("unauthorized") || key.includes("authentication") || key.includes("invalidapikey") || key.includes("invalidtoken") || key.includes("tokenexpired") || key.includes("authfailed")) {
    return "302.ai API Key 无效或已失效，请在“生图引擎”中重新填写正确的 302.ai API Key。";
  }
  if (key.includes("insufficientbalance") || key.includes("insufficientfunds") || key.includes("notenoughbalance") || key.includes("insufficientquota") || key.includes("quotaexceeded") || key.includes("billing")) {
    return "302.ai 账户余额或可用额度不足（进行中的任务还会暂时冻结部分额度），请到 302.ai 充值或调整 API Key 额度后重试。";
  }
  if (key.includes("ratelimit") || key.includes("toomanyrequests") || key.includes("throttl") || key.includes("overloaded")) {
    return "302.ai 请求过于频繁或达到并发上限，请稍后重试。";
  }
  if (key.includes("contentpolicy") || key.includes("policyviolation") || key.includes("contentfilter") || key.includes("moderation") || key.includes("safety") || key.includes("sensitive") || key.includes("copyright")) {
    return "302.ai 或上游模型审核未通过：输入或生成内容可能涉及敏感内容或版权限制，请调整提示词或参考图后重试。";
  }
  if (key.includes("permissiondenied") || key.includes("accessdenied") || key.includes("forbidden") || key.includes("insufficientpermission")) {
    return "302.ai 拒绝了本次访问：可能是 API Key 权限不足、模型不可用或账号受限，请在 302.ai 控制台检查 Key 与模型权限。";
  }
  if (key.includes("modelnotfound") || key.includes("invalidmodel") || key.includes("modelunavailable") || key.includes("invalidendpoint")) {
    return "302.ai 找不到当前模型或模型暂不可用，请稍后重试；若持续出现请切换其他模型或确认 302.ai 服务状态。";
  }
  if (key.includes("timeout") || key.includes("timedout")) return "请求 302.ai 超时，请检查网络后稍后重试，不要立即重复提交。";
  if (key.includes("internalerror") || key.includes("internalservererror") || key.includes("servererror") || key.includes("serviceunavailable")) {
    return "302.ai 或上游模型服务暂时异常，请稍后重试。";
  }
  return "";
}

function hintFor302Message(message) {
  const text = String(message || "").toLowerCase();
  if (!text) return "";
  if (/日限额|每日.{0,4}(?:限额|上限|额度)|daily\s+(?:spend\s+)?limit|daily\s+quota/.test(text)) {
    return "302.ai API Key 的每日消费限额已用完，请到 302.ai 控制台检查或调整限额，或等待限额恢复后再试。";
  }
  if (/insufficient\s+(?:balance|funds|credit|quota)|not\s+enough\s+(?:balance|quota)|balance\s+(?:is\s+)?(?:low|not\s+enough)|余额不足|可用额度不足|欠费|payment required|billing/.test(text)) {
    return "302.ai 账户余额或可用额度不足（进行中的任务还会暂时冻结部分额度），请到 302.ai 充值或调整 API Key 额度后重试。";
  }
  if (/rate[\s_-]?limit|too many requests|请求过于频繁|请求频率|限流|rpm limit|tpm limit/.test(text)) {
    return "302.ai 请求过于频繁或达到并发上限，请稍后重试。";
  }
  if (/content[\s_-]?policy|policy[\s_-]?violation|moderation|sensitive content|copyright|content[\s_-]?filter|safety filter|审核未通过|违规|敏感内容|版权限制/.test(text)) {
    return "302.ai 或上游模型审核未通过：输入或生成内容可能涉及敏感内容或版权限制，请调整提示词或参考图后重试。";
  }
  if (/invalid.*api[\s_-]?key|api[\s_-]?key.*(?:invalid|missing|expired)|incorrect api key|unauthorized|authentication failed|token expired|鉴权失败|key.*无效/.test(text)) {
    return "302.ai API Key 无效或已失效，请在“生图引擎”中重新填写正确的 302.ai API Key。";
  }
  if (/permission denied|access denied|forbidden|no permission|无权访问|权限不足/.test(text)) {
    return "302.ai 拒绝了本次访问：可能是 API Key 权限不足、模型不可用或账号受限，请在 302.ai 控制台检查 Key 与模型权限。";
  }
  if (/model.*(?:not found|not exist|unavailable|not available)|model_not_found|模型.*(?:不存在|不可用|未找到)/.test(text)) {
    return "302.ai 找不到当前模型或模型暂不可用，请稍后重试；若持续出现请切换其他模型或确认 302.ai 服务状态。";
  }
  if (/timeout|timed out|超时/.test(text)) return "请求 302.ai 超时，请检查网络后稍后重试，不要立即重复提交。";
  if (/invalid (?:parameter|request)|missing (?:required )?parameter|参数.*(?:错误|无效|缺失)|缺少.*(?:参数|必填)/.test(text)) {
    return "302.ai 认为请求参数无效或缺少必要参数，请检查提示词、参考图、尺寸和选项后重试。";
  }
  if (/internal (?:server )?error|service unavailable|bad gateway|服务器内部错误|服务暂不可用/.test(text)) {
    return "302.ai 或上游模型服务暂时异常，请稍后重试。";
  }
  return "";
}

function hintFor302Status(status) {
  if (status === 400 || status === 422) return "302.ai 认为请求参数或输入无效，请检查提示词、参考图、尺寸和选项后重试。";
  if (status === 401) return "302.ai API Key 无效或已失效，请在“生图引擎”中重新填写正确的 302.ai API Key。";
  if (status === 402) return "302.ai 账户余额或可用额度不足（进行中的任务还会暂时冻结部分额度），请到 302.ai 充值或调整 API Key 额度后重试。";
  if (status === 403) return "302.ai 拒绝了本次访问：可能是 API Key 权限不足、模型不可用或账号受限，请在 302.ai 控制台检查 Key 与模型权限。";
  if (status === 404) return "302.ai 找不到对应模型或接口，请稍后重试；若持续出现请确认 302.ai 服务或模型是否已变更。";
  if (status === 408 || status === 504) return "请求 302.ai 超时，请检查网络后稍后重试，不要立即重复提交。";
  if (status === 413) return "上传的图片或请求内容过大，请压缩参考图或降低单帧尺寸后重试。";
  if (status === 429) return "302.ai 请求过于频繁或已达到限额，请稍后重试；若提示日限额，请到 302.ai 控制台检查或等待限额恢复。";
  if (status >= 500) return "302.ai 或上游模型服务暂时异常，请稍后重试。";
  return "";
}

function normalizeRequestId(value) {
  const text = stringValue(value);
  return /^[A-Za-z0-9][A-Za-z0-9_-]{5,}$/.test(text) ? text : "";
}

export function extract302RequestId(data, message = "") {
  for (const value of [
    data?.request_id, data?.requestId,
    data?.error?.request_id, data?.error?.requestId,
    data?.data?.request_id, data?.data?.requestId,
    data?.data?.error?.request_id, data?.data?.error?.requestId
  ]) {
    const id = normalizeRequestId(value);
    if (id) return id;
  }
  const match = /(?:request[\s_-]?id)\s*[:：=]?\s*([A-Za-z0-9][A-Za-z0-9_-]{5,})/i.exec(String(message || ""));
  return match ? match[1] : "";
}

/** True when a 302 success-status payload actually carries an error object/code. */
export function has302Error(data) {
  if (!data || typeof data !== "object") return false;
  if (data.error) return true;
  if (data.code !== undefined && data.code !== null && !is302SuccessCode(data.code)) return true;
  if (data.data?.error) return true;
  if (data.data?.code !== undefined && data.data?.code !== null && !is302SuccessCode(data.data.code)) return true;
  return Array.isArray(data.detail) && data.detail.length > 0;
}

/**
 * Convert a 302.ai failure into one display-ready Chinese message plus the
 * upstream code/request id. Unknown errors keep the upstream text instead of
 * being guessed into the wrong category.
 */
export function describe302Error(data, status = 0, { fallback = "" } = {}) {
  const { code, type, message: rawMessage } = read302Error(data);
  let hint = hintFor302Code(code);
  if (rawMessage) {
    const messageHint = hintFor302Message(rawMessage);
    // A generic rate-limit code can still carry the more specific "daily
    // spending limit" message from 302; prefer that actionable explanation.
    if (messageHint && (!hint || messageHint.includes("每日消费限额"))) hint = messageHint;
  }
  let fromStatus = false;
  if (!hint && status) {
    hint = hintFor302Status(status);
    fromStatus = Boolean(hint);
  }
  let base = hint || clip(rawMessage) || fallback || "302.ai 生成失败，请稍后重试或检查生成设置。";
  if (fromStatus && rawMessage) base += `（上游信息：${clip(rawMessage, 220)}）`;
  const displayStatus = status >= 400 ? status : 0;
  const meta = code ? `（错误码：${code}）` : displayStatus ? `（HTTP ${displayStatus}）` : "";
  return {
    message: `${base}${meta}`,
    code,
    type,
    rawMessage: clip(rawMessage),
    requestId: extract302RequestId(data, rawMessage),
    known: Boolean(hint)
  };
}

/** Standard failure shape for 302 paths, ready for providerErrorText/generate. */
export function api302Failure(status, data, { hintStatus = status, stage = "", fallback = "", requestId = "" } = {}) {
  const described = describe302Error(data, hintStatus, { fallback });
  return {
    ok: false,
    status,
    ...(stage ? { stage } : {}),
    requestId: requestId || described.requestId,
    data: { error: described.message },
    ...(described.code ? { errorCode: described.code } : {})
  };
}
