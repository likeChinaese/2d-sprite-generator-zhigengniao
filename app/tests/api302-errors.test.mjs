import test from "node:test";
import assert from "node:assert/strict";
import { describe302Error } from "../lib/api302-errors.mjs";
import { NANO_BANANA_ENDPOINT, runQueuedModel } from "../lib/api302.mjs";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

test("302.ai error codes, messages and HTTP statuses produce Chinese hints with safe fallback", () => {
  const cases = [
    {
      data: { error: { message: "api key 日限额已用完", type: "rate_limit_exceeded" } },
      status: 429,
      expected: [/每日消费限额/, /302\.ai 控制台/]
    },
    {
      data: { code: "InsufficientBalance", message: "Insufficient balance.", type: "billing_error" },
      status: 402,
      expected: [/余额或可用额度不足/, /充值或调整 API Key 额度/]
    },
    {
      data: { error: { code: "invalid_api_key", message: "Incorrect API key provided." } },
      status: 401,
      expected: [/API Key 无效或已失效/, /重新填写/]
    },
    {
      data: { error: { type: "content_policy_violation", message: "Your request was rejected by content policy." } },
      status: 400,
      expected: [/审核未通过/, /版权限制/, /调整提示词或参考图/]
    },
    {
      data: { code: "RateLimitExceeded", message: "Too many requests." },
      status: 429,
      expected: [/请求过于频繁/, /稍后重试/]
    },
    {
      data: { code: "InvalidParameter", message: "input.prompt is invalid." },
      status: 422,
      expected: [/请求参数无效/, /提示词/]
    },
    {
      data: { code: "InternalError", message: "Internal server error." },
      status: 500,
      expected: [/服务暂时异常/, /稍后重试/]
    },
    {
      data: { error: { code: "model_not_found", message: "The model does not exist." } },
      status: 404,
      expected: [/找不到当前模型/, /切换其他模型/]
    },
    {
      data: { error: { code: "1008", message: "insufficient balance" } },
      status: 200,
      expected: [/余额或可用额度不足/]
    }
  ];
  for (const { data, status, expected } of cases) {
    const result = describe302Error(data, status);
    assert.equal(result.known, true, JSON.stringify(data));
    for (const pattern of expected) assert.match(result.message, pattern, result.message);
  }

  const daily = describe302Error({ error: { message: "api key 日限额已用完", type: "rate_limit_exceeded" } }, 429);
  assert.match(daily.message, /每日消费限额/);
  assert.equal(daily.message.includes("请求过于频繁"), false, "daily spending limit must be more specific than generic rate limiting");

  const statusOnly = describe302Error({}, 402);
  assert.match(statusOnly.message, /余额或可用额度不足/);
  assert.match(statusOnly.message, /HTTP 402/);
  assert.equal(statusOnly.known, true);

  const statusWithRaw = describe302Error({ error: { message: "Model access is not enabled for this key." } }, 403);
  assert.match(statusWithRaw.message, /拒绝了本次访问/);
  assert.match(statusWithRaw.message, /上游信息：Model access is not enabled/);

  const unknown = describe302Error({ error: { code: "BrandNew.Code", message: "Unexpected upstream detail." } }, 0);
  assert.equal(unknown.known, false);
  assert.equal(unknown.message, "Unexpected upstream detail.（错误码：BrandNew.Code）");

  const successLooking = describe302Error({ code: 200, message: "success", data: {} }, 200, { fallback: "没有有效任务 ID。" });
  assert.equal(successLooking.message, "没有有效任务 ID。");

  const withId = describe302Error({
    code: "InsufficientBalance", message: "Insufficient balance.", request_id: "req-302-abcdef"
  }, 402);
  assert.equal(withId.requestId, "req-302-abcdef");
  assert.equal(withId.message.includes("req-302-abcdef"), false, "request id is carried separately by the API response");
});

test("302 queued submission localizes HTTP and business errors and safely handles a missing task id", async () => {
  const unauthorized = await runQueuedModel("k", NANO_BANANA_ENDPOINT, {}, 1000, async () => jsonResponse({
    error: { code: "invalid_api_key", message: "Incorrect API key provided.", type: "authentication_error" }
  }, 401));
  assert.equal(unauthorized.ok, false);
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.stage, "submit");
  assert.equal(unauthorized.errorCode, "invalid_api_key");
  assert.match(unauthorized.data.error, /API Key 无效或已失效/);
  assert.equal(unauthorized.data.error.includes("Incorrect API key provided"), false);

  const business = await runQueuedModel("k", NANO_BANANA_ENDPOINT, {}, 1000, async () => jsonResponse({
    code: "InsufficientBalance", message: "Account balance is insufficient.", request_id: "req-302-abcdef"
  }));
  assert.equal(business.ok, false);
  assert.equal(business.status, 502);
  assert.equal(business.stage, "submit");
  assert.equal(business.errorCode, "InsufficientBalance");
  assert.equal(business.requestId, "req-302-abcdef");
  assert.match(business.data.error, /余额或可用额度不足/);
  assert.equal(business.data.error.includes("No valid request_id"), false);

  const noTask = await runQueuedModel("k", NANO_BANANA_ENDPOINT, {}, 1000, async () => jsonResponse({
    code: 200, message: "success", data: {}
  }));
  assert.equal(noTask.ok, false);
  assert.equal(noTask.status, 502);
  assert.match(noTask.data.error, /没有返回有效的任务 ID/);
  assert.equal(noTask.data.error.includes("success"), false);
});

test("302 queued task failures and poll errors explain themselves in Chinese and keep the task id", async () => {
  const statusUrl = "https://api.302.ai/ws/api/v3/predictions/task-302-1/result";
  const submit = async () => jsonResponse({
    code: 200, data: { id: "task-302-1", status: "created", urls: { get: statusUrl } }
  });
  const fetchWithPoll = (pollPayload, pollStatus = 200) => async (url) => {
    if (String(url) === NANO_BANANA_ENDPOINT) return submit();
    if (String(url) === statusUrl) return jsonResponse(pollPayload, pollStatus);
    throw new Error(`unexpected fetch ${url}`);
  };

  const failed = await runQueuedModel("k", NANO_BANANA_ENDPOINT, {}, 1000, fetchWithPoll({
    code: 200, data: { id: "task-302-1", status: "failed", error: "content policy rejected" }
  }));
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 502);
  assert.equal(failed.stage, "result");
  assert.equal(failed.requestId, "task-302-1");
  assert.match(failed.data.error, /审核未通过/);
  assert.equal(failed.data.error.includes("content policy rejected"), false);

  const pollError = await runQueuedModel("k", NANO_BANANA_ENDPOINT, {}, 1000, fetchWithPoll({
    code: "InsufficientBalance", message: "Account balance is too low.", request_id: "req-302-poll-abcdef"
  }, 402));
  assert.equal(pollError.ok, false);
  assert.equal(pollError.status, 402);
  assert.equal(pollError.stage, "status");
  assert.equal(pollError.errorCode, "InsufficientBalance");
  assert.equal(pollError.requestId, "task-302-1", "the task id should be kept for status checks");
  assert.match(pollError.data.error, /余额或可用额度不足/);
});
