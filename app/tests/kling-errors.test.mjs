import test from "node:test";
import assert from "node:assert/strict";
import { describeKlingError } from "../lib/kling-errors.mjs";
import { runProviderGeneration } from "../lib/providers.mjs";
import { MODELS } from "../lib/model-catalog.mjs";

const KLING_MODEL = MODELS.find((item) => item.providerId === "kling");
const KLING_ENDPOINT = "https://api-beijing.klingai.com/image-generation/kling-4.0";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

async function runKling(fetchImpl) {
  return runProviderGeneration({
    providerId: "kling", modelId: "kling-image-4.0", model: KLING_MODEL, credentials: { apiKey: "kling-test-key", region: "cn" },
    prompt: "mock prompt", aspectRatio: "1:1", outputFormat: "png", transparent: true, lowestTier: true, fetchImpl
  });
}

test("all documented Kling error codes become Chinese hints with the numeric code preserved", () => {
  const cases = [
    ["1000", /鉴权失败/], ["1001", /缺少 Authorization/], ["1002", /API Key 无效/],
    ["1003", /尚未生效/], ["1004", /已失效/], ["1100", /账户状态异常/],
    ["1101", /欠费/], ["1102", /资源包/], ["1103", /无权/],
    ["1200", /参数非法/], ["1201", /参数非法.*Key/], ["1202", /请求方法/], ["1203", /找不到请求的模型/],
    ["1300", /平台策略/], ["1301", /内容安全审核未通过/], ["1302", /请求过快/], ["1303", /并发或 QPS/],
    ["1304", /IP 白名单策略/], ["1305", /公网出口 IP.*白名单/],
    ["5000", /内部错误/], ["5001", /维护/], ["5002", /内部超时/]
  ];
  for (const [code, expected] of cases) {
    const result = describeKlingError({ code: Number(code), message: "Upstream English message." }, 400);
    assert.equal(result.known, true, `Kling ${code} must be mapped`);
    assert.equal(result.code, code);
    assert.match(result.message, expected, result.message);
    assert.ok(result.message.includes(`（错误码：${code}）`));
    assert.equal(result.message.includes("Upstream English message"), false);
  }

  const unknown = describeKlingError({ code: 999999, message: "Unexpected Kling detail." }, 400);
  assert.equal(unknown.known, false);
  assert.equal(unknown.message, "可灵返回：Unexpected Kling detail.（错误码：999999）");

  const statusOnly = describeKlingError({ message: "Unauthorized request" }, 401);
  assert.match(statusOnly.message, /可灵 API Key 无效或已失效/);
  assert.match(statusOnly.message, /HTTP 401/);

  const network = describeKlingError({ error: "fetch failed (ENOTFOUND)" }, 500, { transportError: "network" });
  assert.match(network.message, /无法连接可灵 API/);
  assert.match(network.message, /ENOTFOUND/);
  assert.equal(network.message.includes("HTTP 500"), false, "a transport failure must not masquerade as an upstream HTTP 500");
});

test("Kling submission handles HTTP errors, HTTP-200 business errors, transport failures and missing task ids", async () => {
  let result = await runKling(async () => jsonResponse({
    code: 1002, message: "Authorization value is invalid", request_id: "req-kling-submit-1"
  }, 401));
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
  assert.equal(result.stage, "submit");
  assert.equal(result.errorCode, "1002");
  assert.equal(result.requestId, "req-kling-submit-1");
  assert.match(result.data.error, /API Key 无效/);

  result = await runKling(async () => jsonResponse({
    code: 1301, message: "content security policy triggered", request_id: "req-kling-policy-1"
  }));
  assert.equal(result.ok, false);
  assert.equal(result.status, 400, "HTTP-200 business failures should map to the official HTTP status");
  assert.equal(result.errorCode, "1301");
  assert.equal(result.requestId, "req-kling-policy-1");
  assert.match(result.data.error, /内容安全审核未通过/);

  result = await runKling(async () => jsonResponse({ code: 0, message: "SUCCEED", data: {}, request_id: "req-kling-no-id" }));
  assert.equal(result.ok, false);
  assert.equal(result.status, 502);
  assert.match(result.data.error, /没有返回任务 ID/);
  assert.equal(result.requestId, "req-kling-no-id");

  result = await runKling(async () => {
    throw new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }) });
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 502);
  assert.match(result.data.error, /无法连接可灵 API/);
  assert.match(result.data.error, /ENOTFOUND/);
});

test("Kling poll business errors and failed tasks retain the task id and explain the cause", async () => {
  const statusUrl = "https://api-beijing.klingai.com/tasks?task_ids=kling-task-1";
  let result = await runKling(async (url) => {
    if (String(url) === KLING_ENDPOINT) return jsonResponse({
      code: 0, message: "SUCCEED", data: { id: "kling-task-1", status: "submitted" }
    });
    if (String(url) === statusUrl) return jsonResponse({
      code: 0, message: "SUCCEED", data: [{ id: "kling-task-1", status: "failed", message: "content security policy triggered" }]
    });
    throw new Error(`unexpected fetch ${url}`);
  });
  assert.equal(result.ok, false);
  assert.equal(result.stage, "result");
  assert.equal(result.status, 502);
  assert.equal(result.requestId, "kling-task-1");
  assert.match(result.data.error, /内容安全审核未通过/);
  assert.equal(result.data.error.includes("content security policy triggered"), false);

  const statusUrl2 = "https://api-beijing.klingai.com/tasks?task_ids=kling-task-2";
  result = await runKling(async (url) => {
    if (String(url) === KLING_ENDPOINT) return jsonResponse({
      code: 0, message: "SUCCEED", data: { id: "kling-task-2", status: "submitted" }
    });
    if (String(url) === statusUrl2) return jsonResponse({
      code: 1004, message: "Authorization token has expired", request_id: "req-kling-poll-expired"
    });
    throw new Error(`unexpected fetch ${url}`);
  });
  assert.equal(result.ok, false);
  assert.equal(result.stage, "status");
  assert.equal(result.status, 401);
  assert.equal(result.errorCode, "1004");
  assert.equal(result.requestId, "kling-task-2", "the task id should be kept for status checks");
  assert.match(result.data.error, /API Key 已失效/);
});
