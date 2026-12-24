import test from "node:test";
import assert from "node:assert/strict";
import { describeArkError, arkErrorHint } from "../lib/ark-errors.mjs";

test("Ark error codes become actionable Chinese hints without misclassifying unknown errors", () => {
  const cases = [
    {
      code: "OutputImageSensitiveContentDetected.PolicyViolation",
      expected: [/版权限制/, /生成的图片/, /调整提示词或参考图/]
    },
    {
      code: "InputImageSensitiveContentDetected.PolicyViolation",
      expected: [/版权限制/, /参考图/, /更换参考图/]
    },
    {
      code: "InputTextSensitiveContentDetected.PolicyViolation",
      expected: [/版权限制/, /提示词/, /修改提示词/]
    },
    {
      code: "OutputImageSensitiveContentDetected",
      expected: [/内容审核未通过/, /敏感内容/]
    },
    {
      code: "InputImageSensitiveContentDetected.PrivacyInformation",
      expected: [/隐私审核未通过/, /真人/]
    },
    {
      code: "OutputImageRiskDetection",
      expected: [/风险识别未通过/, /敏感内容/]
    },
    {
      code: "ModelNotOpen",
      expected: [/尚未开通/, /开通管理/, /开通对应模型/]
    },
    {
      code: "InvalidEndpointOrModel.NotFound",
      expected: [/找不到该模型或推理接入点/, /无权访问/, /模型 ID/]
    },
    {
      code: "AuthenticationError",
      expected: [/API Key/, /无效/]
    },
    {
      code: "AccessDenied",
      expected: [/无权访问/, /项目授权/]
    },
    {
      code: "AccountOverdueError",
      expected: [/欠费/, /充值/]
    },
    {
      code: "QuotaExceeded",
      expected: [/额度不足/, /免费试用额度/]
    },
    {
      code: "RateLimitExceeded.EndpointRPMExceeded",
      expected: [/请求过于频繁/, /稍后重试/]
    },
    {
      code: "InvalidParameter.Size",
      expected: [/请求参数无效/, /尺寸/]
    },
    {
      code: "InternalServiceError",
      expected: [/服务内部异常/, /稍后重试/]
    }
  ];

  for (const { code, expected } of cases) {
    const result = describeArkError({
      error: { code, message: `Upstream English message for ${code}. Request ID: req-${code.length}abcdef.`, type: "BadRequest" }
    }, 400);
    assert.equal(result.known, true, `${code} must be classified by code`);
    assert.equal(result.code, code);
    for (const pattern of expected) assert.match(result.message, pattern, `${code}: ${result.message}`);
    assert.ok(result.message.includes(`（错误码：${code}）`), `${code} must remain visible`);
    assert.equal(result.message.includes("Upstream English message"), false, `${code} should not fall back to English`);
    assert.match(result.requestId, /^req-/);
  }

  const copyright = describeArkError({
    error: {
      code: "OutputImageSensitiveContentDetected.PolicyViolation",
      message: "The request failed because the output image may be related to copyright restrictions. Request ID: 20261225-abcdef-1234."
    }
  }, 400);
  assert.equal(copyright.requestId, "20261225-abcdef-1234");
  assert.equal(copyright.rawMessage.includes("copyright restrictions"), true, "raw upstream message stays available for diagnostics");

  const unknown = describeArkError({ error: { code: "BrandNewError.Code", message: "A new upstream failure." } }, 400);
  assert.equal(unknown.known, false);
  assert.equal(unknown.message, "A new upstream failure.（错误码：BrandNewError.Code）");
  assert.equal(arkErrorHint("BrandNewError.Code", 400), "");

  const timeout = describeArkError({ error: "Request timeout" }, 408);
  assert.match(timeout.message, /请求火山方舟超时/);
  assert.match(timeout.message, /HTTP 408/);

  const perImage = describeArkError({
    data: [{ error: { code: "OutputImageSensitiveContentDetected.PolicyViolation", message: "copyright" } }]
  }, 200);
  assert.match(perImage.message, /版权限制/);
  assert.equal(perImage.code, "OutputImageSensitiveContentDetected.PolicyViolation");
});
