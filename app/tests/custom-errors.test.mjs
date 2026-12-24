import test from "node:test";
import assert from "node:assert/strict";
import { describeCustomError } from "../lib/custom-errors.mjs";
import { runProviderGeneration } from "../lib/providers.mjs";
import { makeReferenceDataUrl } from "./helpers.mjs";

const SECRET = "sk-gateway-secret-123456";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

function htmlResponse(body, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

async function runCustom(fetchImpl, { referenceDataUrl = "" } = {}) {
  return runProviderGeneration({
    providerId: "custom", modelId: "gpt-image-test", credentials: { apiKey: SECRET, baseUrl: "https://gateway.example/v1" },
    prompt: "mock prompt", aspectRatio: "1:1", outputFormat: "png", transparent: true, lowestTier: true,
    referenceDataUrl, fetchImpl
  });
}

test("custom gateway error codes, statuses, network failures and unsafe text become readable Chinese", () => {
  const unauthorized = describeCustomError({
    error: { code: "invalid_api_key", type: "authentication_error", message: `Incorrect API key provided: ${SECRET}.` }
  }, 401, { secrets: [SECRET] });
  assert.equal(unauthorized.code, "invalid_api_key");
  assert.equal(unauthorized.known, true);
  assert.match(unauthorized.message, /^自定义网关：API Key 无效或已过期/);
  assert.match(unauthorized.message, /上游信息：Incorrect API key provided: \[已隐藏\]/);
  assert.match(unauthorized.message, /错误码：invalid_api_key/);
  assert.equal(unauthorized.message.includes(SECRET), false, "the API key must be redacted from gateway echoes");

  const quota = describeCustomError({ code: "InsufficientQuota", message: "You exceeded your current quota." }, 429);
  assert.match(quota.message, /^自定义网关：网关账户余额、额度或账单状态异常/);
  assert.match(quota.message, /错误码：InsufficientQuota/);

  const rate = describeCustomError({ error: { type: "rate_limit_exceeded", message: "Too many requests." } }, 429);
  assert.match(rate.message, /请求过于频繁/);

  const model = describeCustomError({ error: { code: "model_not_found", message: "The model gpt-x does not exist." } }, 404);
  assert.match(model.message, /网关找不到该模型/);
  assert.match(model.message, /模型 ID/);

  const content = describeCustomError({ error: { type: "content_policy_violation", message: "Request rejected." } }, 400);
  assert.match(content.message, /审核未通过/);
  assert.match(content.message, /版权限制/);

  const editParam = describeCustomError({
    error: { type: "invalid_request_error", message: "Invalid request parameter." }
  }, 400, { operation: "edit" });
  assert.match(editParam.message, /请求参数或输入无效/);
  assert.match(editParam.message, /image \/ image\[\]/);
  assert.match(editParam.message, /去掉参考图/);

  const numeric = describeCustomError({ code: 402, message: "Payment required." }, 402);
  assert.match(numeric.message, /余额或额度不足/);

  const notFound = describeCustomError({ message: "Not Found" }, 404, { operation: "edit" });
  assert.match(notFound.message, /找不到请求的接口（\/images\/edits）/);
  assert.match(notFound.message, /Base URL/);
  assert.match(notFound.message, /上游信息：Not Found/);

  const html = describeCustomError({
    raw: "<!doctype html><html><head><title>502 Bad Gateway</title><style>body{color:red}</style></head><body><h1>502 Bad Gateway</h1><script>alert('secret')</script><p>nginx</p></body></html>"
  }, 502);
  assert.match(html.message, /网关返回了网页而不是 API JSON/);
  assert.match(html.message, /上游信息：502 Bad Gateway nginx/);
  assert.equal(html.rawWasHtml, true);
  assert.equal(html.message.includes("<html"), false);
  assert.equal(html.message.includes("alert("), false);
  assert.equal(html.message.includes("color:red"), false);

  const network = describeCustomError({ error: "fetch failed (ENOTFOUND)" }, 500, { transportError: "network" });
  assert.match(network.message, /无法连接网关/);
  assert.match(network.message, /ENOTFOUND/);
  assert.equal(network.message.includes("HTTP 500"), false);

  const timeout = describeCustomError({ error: "Request timeout" }, 408, { transportError: "timeout" });
  assert.match(timeout.message, /请求超时/);
  assert.match(timeout.message, /不要立即重复提交/);

  const unknown = describeCustomError({
    error: { code: "brand_new_code", message: "Weird gateway detail." }, request_id: "req-gateway-abcdef"
  }, 0);
  assert.equal(unknown.known, false);
  assert.equal(unknown.message, "自定义网关：请求失败（上游信息：Weird gateway detail.；错误码：brand_new_code）");
  assert.equal(unknown.requestId, "req-gateway-abcdef");
});

test("custom gateway provider failures retain Chinese guidance, raw text and redaction", async () => {
  let result = await runCustom(async () => jsonResponse({
    error: {
      code: "invalid_api_key", type: "authentication_error",
      message: `Incorrect API key provided: ${SECRET}.`
    }
  }, 401));
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
  assert.equal(result.errorCode, "invalid_api_key");
  assert.match(result.data.error, /^自定义网关：API Key 无效或已过期/);
  assert.match(result.data.error, /上游信息：Incorrect API key provided: \[已隐藏\]/);
  assert.equal(result.data.error.includes(SECRET), false);

  result = await runCustom(async () => {
    throw new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }) });
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 502);
  assert.match(result.data.error, /无法连接网关/);
  assert.match(result.data.error, /ENOTFOUND/);
});

test("custom edits parameter errors and HTML proxy/login pages are explained without dumping raw HTML", async () => {
  let result = await runCustom(async (url) => {
    assert.equal(String(url), "https://gateway.example/v1/images/edits");
    return jsonResponse({
      error: { type: "invalid_request_error", message: "multipart field image[] is not supported by this gateway" }
    }, 400);
  }, { referenceDataUrl: makeReferenceDataUrl() });
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  assert.equal(result.errorCode, "invalid_request_error");
  assert.match(result.data.error, /请求参数或输入无效/);
  assert.match(result.data.error, /image \/ image\[\]/);
  assert.match(result.data.error, /去掉参考图/);
  assert.match(result.data.error, /multipart field image\[\] is not supported/);

  result = await runCustom(async () => htmlResponse(
    "<html><head><title>502 Bad Gateway</title></head><body><h1>502 Bad Gateway</h1><script>alert('x')</script><p>nginx</p></body></html>", 502
  ));
  assert.equal(result.ok, false);
  assert.equal(result.status, 502);
  assert.match(result.data.error, /网关返回了网页而不是 API JSON/);
  assert.match(result.data.error, /502 Bad Gateway nginx/);
  assert.equal(result.data.error.includes("<html"), false);
  assert.equal(result.data.error.includes("alert("), false);

  result = await runCustom(async () => htmlResponse(
    "<html><body><form action=\"/login\">Please sign in to the gateway</form></body></html>", 200
  ));
  assert.equal(result.ok, false);
  assert.equal(result.status, 502);
  assert.match(result.data.error, /网关返回了网页而不是 API JSON/);
  assert.match(result.data.error, /Please sign in to the gateway/);
  assert.equal(result.data.error.includes("<form"), false);
});
