// Kling official API uses a top-level numeric business code (`0` = success)
// plus an English/Chinese message and a request id. See the public error-code
// table: https://klingai.com/document-api/api/get-started/error-codes

function clip(value, limit = 600) {
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

const KLING_HINTS = new Map(Object.entries({
  "1000": "可灵 API 鉴权失败，请检查 API Key 是否正确。",
  "1001": "可灵请求缺少 Authorization，请重新填写正确的可灵 API Key。",
  "1002": "可灵 API Key 无效，请重新填写正确的可灵 API Key。",
  "1003": "可灵 API Key 尚未生效，请检查 Key 的有效时间，等待生效或重新创建。",
  "1004": "可灵 API Key 已失效，请重新创建并填写有效的 API Key。",
  "1100": "可灵账户状态异常，请前往可灵控制台检查账户配置。",
  "1101": "可灵账户已欠费（后付费场景），请充值或确保余额充足后再试。",
  "1102": "可灵资源包已用完或已过期，请购买额外资源包或开通后付费服务。",
  "1103": "当前账号无权使用该可灵接口或模型，请检查账户权限。",
  "1200": "可灵认为请求参数非法，请检查提示词、尺寸和选项后重试。",
  "1201": "可灵认为请求参数非法（如 Key 写错或取值无效），请根据上游说明检查提示词、参数和参考图。",
  "1202": "可灵接口不支持当前请求方法，请确认服务端接口版本；这不是提示词问题。",
  "1203": "可灵找不到请求的模型或资源，请稍后重试或确认可灵接口或模型是否已变更。",
  "1300": "可灵平台策略拦截了本次请求，请调整提示词或参考图后重试。",
  "1301": "可灵内容安全审核未通过，请修改提示词或更换参考图后重试。",
  "1302": "可灵 API 请求过快，已触发速率限制，请稍后重试。",
  "1303": "可灵并发或 QPS 超出当前资源包限制，请降低请求频率或稍后重试。",
  "1304": "触发了可灵 IP 白名单策略，请检查调用 API 所用的公网出口 IP 是否已加入白名单。",
  "1305": "当前公网出口 IP 不在可灵 API Key 的白名单内，请到可灵控制台「API 密钥 → 编辑」中添加该 IP 或网段后重试。",
  "5000": "可灵服务内部错误，本次生成未完成，请稍后重试。",
  "5001": "可灵服务暂时不可用或正在维护，请稍后重试。",
  "5002": "可灵服务内部超时，请稍后重试；不要立即重复提交。"
}));

const KLING_STATUS_BY_CODE = new Map(Object.entries({
  "1000": 401, "1001": 401, "1002": 401, "1003": 401, "1004": 401,
  "1100": 429, "1101": 429, "1102": 429, "1103": 403,
  "1200": 400, "1201": 400, "1202": 404, "1203": 404,
  "1300": 400, "1301": 400, "1302": 429, "1303": 429, "1304": 429, "1305": 403,
  "5000": 500, "5001": 503, "5002": 504
}));

function stringValue(value) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function isKlingSuccessCode(code) {
  const value = stringValue(code).toLowerCase();
  return value === "0" || value === "" || value === "success";
}

/** True when an HTTP-success payload still carries a Kling business failure. */
export function hasKlingError(data) {
  if (!data || typeof data !== "object") return false;
  if (data.code !== undefined && data.code !== null) return !isKlingSuccessCode(data.code);
  return Boolean(data.error);
}

function readKlingError(data) {
  const errorObject = data?.error && typeof data.error === "object" ? data.error : null;
  let code = stringValue(errorObject?.code);
  if (!code) code = stringValue(data?.code);
  if (isKlingSuccessCode(code)) code = "";
  const type = stringValue(errorObject?.type) || stringValue(data?.type);
  let message = "";
  for (const value of [data?.message, data?.msg, errorObject?.message, errorObject?.msg, data?.data?.message]) {
    if (typeof value === "string" && value.trim()) { message = value.trim(); break; }
  }
  if (!message && typeof data?.error === "string") message = data.error.trim();
  if (!message && typeof data?.raw === "string") message = data.raw.trim();
  return { code, type, message };
}

function hintForKlingMessage(message) {
  const text = String(message || "").toLowerCase();
  if (!text) return "";
  if (/版权|copyright/.test(text)) return "可灵审核提示内容可能涉及版权限制，请调整提示词或参考图后重试。";
  if (/content.?policy|content.?security|敏感|违规|审核|safety|policy violation/.test(text)) {
    return "可灵内容安全审核未通过，请修改提示词或更换参考图后重试。";
  }
  if (/insufficient balance|overdue|欠费|余额不足/.test(text)) return "可灵账户已欠费或余额不足，请充值后再试。";
  if (/resource pack|资源包/.test(text)) return "可灵资源包已用完或已过期，请购买额外资源包或开通后付费服务。";
  if (/rate.?limit|too many requests|请求过快|限流/.test(text)) return "可灵 API 请求过快，已触发速率限制，请稍后重试。";
  if (/whitelist|白名单/.test(text)) return "触发了可灵 IP 白名单策略，请检查调用 API 所用的公网出口 IP 是否已加入白名单。";
  if (/invalid.*api.?key|unauthorized|authentication|鉴权失败|key.*无效/.test(text)) return "可灵 API Key 无效或已失效，请重新填写正确的可灵 API Key。";
  if (/timeout|timed out|超时/.test(text)) return "可灵生成任务等待超时，请先根据任务 ID 核对状态，不要立即重复提交。";
  if (/internal error|服务器内部|service unavailable|maintenance|维护/.test(text)) return "可灵服务暂时异常或正在维护，请稍后重试。";
  return "";
}

function hintForKlingStatus(status) {
  if (status === 400 || status === 422) return "可灵认为请求参数或输入无效，请检查提示词、参考图、尺寸和选项后重试。";
  if (status === 401) return "可灵 API Key 缺失、无效或已过期，请重新填写正确的可灵 API Key。";
  if (status === 403) return "可灵拒绝了本次访问，请检查 API Key 或账号是否有该模型、接口的权限。";
  if (status === 404) return "可灵找不到请求的模型或接口，请稍后重试；若持续出现请确认可灵服务或模型是否已变更。";
  if (status === 408 || status === 504) return "请求可灵超时，请稍后根据任务 ID 核对状态，不要立即重复提交。";
  if (status === 429) return "可灵请求过于频繁、并发超限或账户额度不足，请稍后重试并检查可灵账户状态。";
  if (status >= 500) return "可灵服务暂时异常，请稍后重试。";
  return "";
}

function normalizeRequestId(value) {
  const text = stringValue(value);
  return /^[A-Za-z0-9][A-Za-z0-9_-]{5,}$/.test(text) ? text : "";
}

function extractRequestId(data, message = "") {
  for (const value of [
    data?.request_id, data?.requestId,
    data?.error?.request_id, data?.error?.requestId,
    data?.data?.request_id, data?.data?.requestId
  ]) {
    const id = normalizeRequestId(value);
    if (id) return id;
  }
  const match = /(?:request[\s_-]?id)\s*[:：=]?\s*([A-Za-z0-9][A-Za-z0-9_-]{5,})/i.exec(String(message || ""));
  return match ? match[1] : "";
}

/**
 * Convert a Kling failure into one display-ready Chinese message + code.
 * Official numeric codes win; status and message are only fallbacks.
 */
export function describeKlingError(data, status = 0, { fallback = "", transportError = "" } = {}) {
  const { code, type, message: rawMessage } = readKlingError(data);
  let hint = "";
  let fromStatus = false;
  let displayStatus = status;
  if (transportError === "timeout") {
    hint = "请求可灵超时，请检查网络后稍后重试。";
    displayStatus = 0;
  } else if (transportError === "network") {
    hint = "无法连接可灵 API，请检查网络连接后重试。";
    displayStatus = 0;
  } else if (code && KLING_HINTS.has(code)) {
    hint = KLING_HINTS.get(code);
  } else if (!code && rawMessage) {
    hint = hintForKlingMessage(rawMessage);
    if (!hint && status) { hint = hintForKlingStatus(status); fromStatus = Boolean(hint); }
  } else if (!code && status) {
    hint = hintForKlingStatus(status);
    fromStatus = Boolean(hint);
  }

  let base = hint
    || (rawMessage ? `可灵返回：${clip(rawMessage)}` : "")
    || fallback
    || "可灵请求失败，请稍后重试或检查生成设置。";
  if ((fromStatus || (transportError === "network" && rawMessage)) && rawMessage) base += `（上游信息：${clip(rawMessage, 220)}）`;
  const meta = code ? `（错误码：${code}）` : displayStatus >= 400 ? `（HTTP ${displayStatus}）` : "";
  return {
    message: `${base}${meta}`,
    code,
    type,
    rawMessage: clip(rawMessage),
    requestId: extractRequestId(data, rawMessage),
    known: Boolean(hint)
  };
}

/** Standard Kling failure shape; HTTP-200 business failures get a mapped status. */
export function klingFailure(httpStatus, data, {
  hintStatus = httpStatus, stage = "", fallback = "", requestId = "", transportError = ""
} = {}) {
  const described = describeKlingError(data, hintStatus, { fallback, transportError });
  let status = httpStatus;
  if (transportError === "timeout") status = 504;
  else if (transportError === "network") status = 502;
  else if (!(httpStatus >= 400)) status = KLING_STATUS_BY_CODE.get(described.code) || 502;
  return {
    ok: false,
    status,
    ...(stage ? { stage } : {}),
    requestId: requestId || described.requestId,
    data: { error: described.message },
    ...(described.code ? { errorCode: described.code } : {})
  };
}
