// Friendly Chinese messages for Volcengine Ark (Seedream official) failures.
// Classification uses the structured `error.code` from the Ark response, never
// words found in `error.message`; unknown codes keep the upstream message.

const EXACT_HINTS = new Map(Object.entries({
  "outputimagesensitivecontentdetected.policyviolation": "火山方舟版权限制：生成的图片可能涉及版权限制，请调整提示词或参考图后重试。",
  "inputtextsensitivecontentdetected.policyviolation": "火山方舟版权限制：提示词可能涉及版权限制，请修改提示词后重试。",
  "inputimagesensitivecontentdetected.policyviolation": "火山方舟版权限制：参考图可能涉及版权限制，请更换参考图后重试。",
  "outputimagesensitivecontentdetected": "火山方舟内容审核未通过：生成的图片可能包含敏感内容，请调整提示词或参考图后重试。",
  "inputtextsensitivecontentdetected": "火山方舟内容审核未通过：提示词可能包含敏感内容，请修改提示词后重试。",
  "inputimagesensitivecontentdetected": "火山方舟内容审核未通过：参考图可能包含敏感内容，请更换参考图后重试。",
  "inputimagesensitivecontentdetected.privacyinformation": "火山方舟隐私审核未通过：参考图可能包含真人，请更换参考图后重试。",
  "outputimagesensitivecontentdetected.deepfake": "火山方舟内容审核未通过：生成图片可能涉及伪造内容风险，请调整提示词后重试。",
  "contentsecuritydetectionerror": "火山引擎内容安全检测服务暂时异常，本次生成未完成，请稍后重试。",
  "modelnotopen": "火山方舟尚未开通该模型服务：请前往火山方舟控制台的「开通管理」开通对应模型后重试。",
  "invalidendpointormodel.notfound": "火山方舟找不到该模型或推理接入点，或当前账号无权访问。请检查模型 ID 和账号权限。",
  "invalidendpointormodel.modelidaccessdisabled": "当前账号不允许直接通过模型 ID 调用。请在火山方舟控制台确认账号权限，或使用有权限的推理接入点。",
  "invalidendpoint.closedendpoint": "该推理接入点已关闭或暂时不可用，请检查接入点状态后重试。",
  "operationdenied.servicenotopen": "该模型服务尚未开通或暂不可用，请前往火山方舟控制台「开通管理」检查并开通后重试。",
  "authenticationerror": "火山方舟 API Key 缺失或无效，请重新填写正确的方舟 API Key。",
  "invalidaccountstatus": "火山方舟账号状态异常，请先在火山方舟控制台检查账号状态。",
  "accessdenied": "当前账号或 API Key 无权访问该资源，请检查火山方舟的项目授权、模型开通状态或访问权限。",
  "accountoverdueerror": "火山引擎账号已欠费，请前往费用中心充值后再试。",
  "operationdenied.serviceoverdue": "火山引擎账号已欠费，请前往费用中心充值后再试。",
  "quotaexceeded": "火山方舟额度不足（可能是免费试用额度已用完）或当前排队任务过多，请检查账户额度，或稍后重试。",
  "accountquotaexceeded": "火山方舟账户额度不足，请检查账户余额、模型用量限额或稍后重试。",
  "setlimitexceeded": "已达到火山方舟设置的模型用量上限，请在方舟控制台「开通管理」调整用量上限后重试。",
  "invalidimageurl.invalidformat": "火山方舟无法解析参考图，请重新上传有效的 PNG / JPEG / WebP 图片。",
  "invalidimageurl.emptyurl": "火山方舟收到的参考图为空，请重新上传参考图。",
  "requesttimeout": "请求火山方舟超时，请检查网络后重试。",
  "internalserviceerror": "火山方舟服务内部异常，本次生成未完成，请稍后重试。",
  "modelloading": "火山方舟模型正在加载中，请稍后重试。",
  "serviceconnectionrefused": "火山方舟服务暂时不可用，请稍后重试。",
  "noavailableservice": "火山方舟暂时没有可用服务，请稍后重试。",
  "serveroverloaded": "火山方舟当前请求过多，请稍后重试。",
  "requestbursttoofast": "请求过于密集，请稍后重试。",
  "accountratelimitexceeded": "火山方舟请求过于频繁，请稍后重试。"
}));

function clip(value, limit = 600) {
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function normalizeError(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const code = typeof value.code === "string" ? value.code.trim() : "";
  const message = typeof value.message === "string" ? value.message.trim()
    : typeof value.msg === "string" ? value.msg.trim() : "";
  const type = typeof value.type === "string" ? value.type.trim() : "";
  return code || message ? { code, message, type } : null;
}

/** Read a canonical Ark error: top-level error, per-image error, or raw text. */
function readArkError(data) {
  const topLevel = normalizeError(data?.error);
  if (topLevel) return topLevel;
  if (Array.isArray(data?.data)) {
    for (const item of data.data) {
      const perImage = normalizeError(item?.error);
      if (perImage) return perImage;
    }
  }
  const nested = normalizeError(data?.data?.error);
  if (nested) return nested;
  for (const value of [data?.error, data?.message, data?.data?.message, data?.raw]) {
    if (typeof value === "string" && value.trim()) return { code: "", message: value.trim(), type: "" };
  }
  return null;
}

function contentSide(code) {
  const key = code.toLowerCase();
  if (key.startsWith("inputimage")) return "reference";
  if (key.startsWith("inputtext") || key.startsWith("inputaudio") || key.startsWith("inputvideo")) return "input";
  return "output";
}

function statusHint(status) {
  if (status === 401) return "火山方舟 API Key 缺失或无效，请重新填写正确的方舟 API Key。";
  if (status === 408 || status === 504) return "请求火山方舟超时，请检查网络后重试。";
  if (status === 429) return "火山方舟请求过于频繁或额度不足，请稍后重试并检查账户额度。";
  if (status >= 500) return "暂时无法连接火山方舟或方舟服务异常，请检查网络后稍后重试。";
  if (status === 403) return "火山方舟拒绝了本次访问，请检查模型开通状态、账号权限或 API Key 权限。";
  if (status === 404) return "火山方舟未找到请求的模型或接口，请检查模型 ID 和账号权限。";
  return "";
}

/** `code` comes from Ark; `status` is only a fallback for responses without a code. */
export function arkErrorHint(code, status = 0) {
  const key = String(code || "").trim().toLowerCase();
  if (key) {
    if (EXACT_HINTS.has(key)) return EXACT_HINTS.get(key);
    if (key.includes("policyviolation")) {
      const side = contentSide(key);
      if (side === "reference") return "火山方舟版权限制：参考图可能涉及版权限制，请更换参考图后重试。";
      if (side === "input") return "火山方舟版权限制：输入内容可能涉及版权限制，请修改后重试。";
      return "火山方舟版权限制：生成的图片可能涉及版权限制，请调整提示词或参考图后重试。";
    }
    if (key.includes("privacyinformation")) return "火山方舟隐私审核未通过：输入或生成内容可能包含真人，请更换参考图或调整提示词后重试。";
    if (key.includes("deepfake")) return "火山方舟内容审核未通过：内容可能涉及伪造风险，请调整提示词后重试。";
    if (key.includes("riskdetection")) {
      const side = contentSide(key);
      if (side === "reference") return "火山引擎风险识别未通过：参考图可能包含敏感内容，请更换参考图后重试。";
      if (side === "input") return "火山引擎风险识别未通过：提示词可能包含敏感内容，请修改提示词后重试。";
      return "火山引擎风险识别未通过：生成的图片可能包含敏感内容，请调整提示词或参考图后重试。";
    }
    if (key.includes("sensitivecontentdetected")) {
      const side = contentSide(key);
      if (side === "reference") return "火山方舟内容审核未通过：参考图可能包含敏感内容，请更换参考图后重试。";
      if (side === "input") return "火山方舟内容审核未通过：提示词可能包含敏感内容，请修改提示词后重试。";
      return "火山方舟内容审核未通过：生成的图片可能包含敏感内容，请调整提示词或参考图后重试。";
    }
    if (key.includes("ratelimit") || key.includes("concurrentrequestslimit")) {
      return "火山方舟请求过于频繁或达到并发上限，请稍后重试。";
    }
    if (key.startsWith("invalidparameter") || key.startsWith("missingparameter")) {
      return "火山方舟认为请求参数无效或缺少必要参数，请检查模型、尺寸和图片设置。";
    }
    if (key.startsWith("invalidimageurl")) return "火山方舟无法接受参考图，请重新上传有效的 PNG / JPEG / WebP 图片。";
    if (key.includes("overdue")) return "火山引擎账号已欠费，请前往费用中心充值后再试。";
    if (key.includes("quota") || key.startsWith("setlimitexceeded")) {
      return "火山方舟额度不足或已达到用量上限，请检查账户余额和模型用量限额后重试。";
    }
    if (key.startsWith("invalidendpointormodel")) {
      return "火山方舟找不到该模型或推理接入点，或当前账号无权访问。请检查模型 ID 和账号权限。";
    }
  }
  return statusHint(status);
}

function directRequestId(data) {
  const candidates = [
    data?.request_id, data?.requestId,
    data?.error?.request_id, data?.error?.requestId,
    data?.data?.error?.request_id, data?.data?.error?.requestId
  ];
  for (const value of candidates) {
    if (typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{5,}$/.test(value.trim())) return value.trim();
  }
  return "";
}

/** Ark embeds the request id in `message` for most inference errors. */
export function extractArkRequestId(message, data) {
  const direct = directRequestId(data);
  if (direct) return direct;
  const match = /(?:ARKRequest\s*ID|CSDRequestId|Request\s*ID|Request\s*Id|RequestId)\s*[:：=]?\s*([A-Za-z0-9][A-Za-z0-9_-]{5,})/i.exec(String(message || ""));
  return match ? match[1] : "";
}

/**
 * Turn an Ark failure payload into one display-ready Chinese message plus the
 * original code and request id for diagnostics. Unknown errors fall back to
 * the upstream message rather than being misclassified.
 */
export function describeArkError(data, status = 0) {
  const found = readArkError(data) || { code: "", message: "", type: "" };
  const code = found.code;
  const rawMessage = found.message;
  const hint = arkErrorHint(code, status);
  const base = hint || rawMessage || "火山方舟生成失败，请稍后重试或检查生成设置。";
  const meta = code ? `（错误码：${code}）` : status ? `（HTTP ${status}）` : "";
  return {
    message: `${base}${meta}`,
    code,
    type: found.type,
    rawMessage: clip(rawMessage),
    requestId: extractArkRequestId(rawMessage, data),
    known: Boolean(hint)
  };
}
