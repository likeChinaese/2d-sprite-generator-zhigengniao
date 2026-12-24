import {
  buildSpritePrompt,
  getGridPreset,
  getSpriteAspectRatio,
  normalizeReferenceDataUrl
} from "./api302.mjs";
import { getDefaultSelection, getModel, getProvider } from "./model-catalog.mjs";
import { providerErrorText, runProviderGeneration, validateCredentials } from "./providers.mjs";
import {
  finalizeSpriteSheet,
  detectImageFormat,
  FRAME_SIZE_MIN,
  FRAME_SIZE_MAX
} from "./sprite-image.mjs";

const MIN_TRANSPARENT_RATIO = 0.03;
const HIGH_SEMI_TRANSPARENT_RATIO = 0.35;
const OUTPUT_FORMATS = new Set(["png", "jpeg"]);

function failure(status, error, extra = {}) {
  return { status, body: { error, ...extra } };
}

function readBoolean(value, fallback) {
  if (value === undefined || value === null) return fallback;
  return typeof value === "boolean" ? value : null;
}

async function downloadBuffer(url, label) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 120000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error.name === "AbortError" ? new Error(`${label}下载超时`) : new Error(`${label}下载失败：${error.message}`);
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    } finally {
      clearTimeout(timeoutId);
    }
  }
  throw lastError;
}

/**
 * Generate one sprite sheet locally through the selected provider/model. There
 * is no Removebg/transparent post-processing service in this pipeline.
 *
 * Options:
 * - loopClosure: add loop requirements to the prompt and copy cell 1 to the
 *   last cell for multi-frame layouts.
 * - outputFormat: "png" or "jpeg" (passed to 302 and used for local encoding).
 * - transparent: add native-transparency prompt requirements (PNG only).
 *
 * The player's prompt is never passed through an LLM rewrite; it is appended
 * verbatim after the fixed technical requirements.
 */
export async function generateSpriteSheet({
  apiKey,
  provider,
  model: modelOption,
  modelId: modelIdOption,
  providerConfig,
  lowestTier: lowestTierOption,
  prompt,
  gridKey,
  referenceImageDataUrl,
  poseReferenceDataUrl,
  loopClosure: loopClosureOption,
  outputFormat: outputFormatOption,
  transparent: transparentOption,
  lowColorFrames: lowColorFramesOption,
  matchReferenceLighting: matchReferenceLightingOption,
  stabilizeMotion: stabilizeMotionOption,
  frameSize: frameSizeOption,
  onRawBuffer
}) {
  const providerId = typeof provider === "string" && provider.trim() ? provider.trim() : "302";
  const defaults = getDefaultSelection();
  const providerFallbackModel = { seedream: "seedream-5.5", kling: "kling-image-4.0" }[providerId];
  const modelId = String(modelIdOption || modelOption || (providerId === "302" ? defaults.modelId : providerFallbackModel) || "").trim();
  const model = getModel(providerId, modelId);
  const providerInfo = getProvider(providerId);
  if (!providerInfo) return failure(400, "未知的生图供应商。");
  if (providerId !== "custom" && !model) return failure(400, `未知的模型：${providerId} / ${modelId || "(空)"}。`);
  const credentials = {
    ...(providerConfig && typeof providerConfig === "object" ? providerConfig : {}),
    ...(typeof apiKey === "string" && apiKey.trim() ? { apiKey: apiKey.trim() } : {})
  };
  const credentialError = validateCredentials(providerId, modelId, credentials);
  if (credentialError) return failure(401, credentialError);
  const lowestTier = readBoolean(lowestTierOption, false);
  if (lowestTier === null) return failure(400, "lowestTier must be a boolean");
  if (typeof prompt !== "string" || prompt.trim() === "") {
    return failure(400, "Prompt is required");
  }
  const grid = getGridPreset(gridKey);
  if (!grid) {
    return failure(400, "Unsupported grid. Use 1x1, 2x2, 2x3, 2x4 or 3x3.");
  }

  const rawFormat = typeof outputFormatOption === "string"
    ? outputFormatOption.trim().toLowerCase()
    : outputFormatOption === undefined ? "png" : outputFormatOption;
  const format = rawFormat === "jpg" ? "jpeg" : rawFormat;
  if (!OUTPUT_FORMATS.has(format)) {
    return failure(400, "Unsupported output format. Use png or jpeg.");
  }
  const loopClosure = readBoolean(loopClosureOption, true);
  if (loopClosure === null) return failure(400, "loopClosure must be a boolean");
  const transparent = readBoolean(transparentOption, true);
  if (transparent === null) return failure(400, "transparent must be a boolean");
  const lowColorFrames = readBoolean(lowColorFramesOption, false);
  if (lowColorFrames === null) return failure(400, "lowColorFrames must be a boolean");
  const matchReferenceLighting = readBoolean(matchReferenceLightingOption, false);
  if (matchReferenceLighting === null) return failure(400, "matchReferenceLighting must be a boolean");
  const stabilizeMotion = readBoolean(stabilizeMotionOption, false);
  if (stabilizeMotion === null) return failure(400, "stabilizeMotion must be a boolean");
  const frameSize = frameSizeOption === undefined || frameSizeOption === null ? null : frameSizeOption;
  if (frameSize !== null && (!Number.isInteger(frameSize) || frameSize < FRAME_SIZE_MIN || frameSize > FRAME_SIZE_MAX)) {
    return failure(400, `frameSize must be an integer between ${FRAME_SIZE_MIN} and ${FRAME_SIZE_MAX}`);
  }
  if (format === "jpeg" && transparent) {
    return failure(400, "JPEG does not support transparency. Use PNG or turn off the transparent option.");
  }

  let inlineReference = "";
  if (referenceImageDataUrl !== undefined && referenceImageDataUrl !== null && referenceImageDataUrl !== "") {
    const normalized = normalizeReferenceDataUrl(referenceImageDataUrl);
    if (!normalized.ok) return failure(400, normalized.error);
    inlineReference = normalized.dataUrl;
  }
  if (matchReferenceLighting && !inlineReference) {
    return failure(400, "matchReferenceLighting requires a reference image.");
  }
  const supportsReference = providerId === "custom" || (model?.capabilities?.reference || 0) > 0;
  if (inlineReference && !supportsReference) {
    return failure(400, `${model?.name || providerInfo.name} 当前不支持参考图；请移除参考图或切换模型。`);
  }
  const supportsPose = providerId === "custom" || model?.capabilities?.poseReference === true;
  let inlinePoseReference = "";
  if (poseReferenceDataUrl !== undefined && poseReferenceDataUrl !== null && poseReferenceDataUrl !== "") {
    if (!inlineReference) return failure(400, "poseReferenceDataUrl requires referenceImageDataUrl.");
    const normalizedPose = normalizeReferenceDataUrl(poseReferenceDataUrl);
    if (!normalizedPose.ok) return failure(400, `Pose reference: ${normalizedPose.error}`);
    inlinePoseReference = normalizedPose.dataUrl;
  }
  if (inlinePoseReference && !supportsPose) {
    return failure(400, `${model?.name || providerInfo.name} 当前不支持姿态参考图；请移除姿态图或切换模型。`);
  }

  const promptOriginal = prompt;
  const spritePrompt = buildSpritePrompt(promptOriginal, grid, {
    loopClosure,
    outputFormat: format,
    transparent,
    lowColorFrames,
    matchReferenceLighting,
    hasPoseReference: Boolean(inlinePoseReference)
  });
  const warnings = [];
  const aspectRatio = getSpriteAspectRatio(grid.key);
  const providerCall = await runProviderGeneration({
    providerId,
    modelId,
    model,
    credentials,
    prompt: spritePrompt,
    aspectRatio,
    referenceDataUrl: inlineReference,
    poseReferenceDataUrl: inlinePoseReference,
    transparent,
    outputFormat: format,
    lowestTier,
    fetchImpl: globalThis.fetch
  });
  if (!providerCall.ok) {
    const extra = { warnings };
    if (providerCall.stage) extra.stage = providerCall.stage;
    if (providerCall.requestId) extra.requestId = providerCall.requestId;
    if (providerCall.errorCode) extra.errorCode = providerCall.errorCode;
    return failure(providerCall.status, providerErrorText(providerCall, "Sprite generation failed"), extra);
  }

  const rawSpriteUrl = providerCall.imageUrl || "";
  let rawSheetBuffer = Buffer.isBuffer(providerCall.rawBuffer) ? providerCall.rawBuffer : null;
  if (!rawSheetBuffer) {
    if (!rawSpriteUrl) {
      return failure(502, "No image URL in sprite result", { warnings });
    }
    try {
      rawSheetBuffer = await downloadBuffer(rawSpriteUrl, "生成精灵表");
    } catch (error) {
      return failure(502, error.message, { warnings, stage: "download", requestId: providerCall.requestId });
    }
  }
  if (!detectImageFormat(rawSheetBuffer)) {
    return failure(502, "生成结果不是 PNG/JPEG 图片", { warnings });
  }

  // Back up the raw generated sheet before local post-processing.
  if (typeof onRawBuffer === "function") {
    try {
      await onRawBuffer(rawSheetBuffer);
    } catch (error) {
      warnings.push(`原始精灵表本地备份失败：${error.message}`);
    }
  }

  let finalized;
  try {
    finalized = finalizeSpriteSheet(rawSheetBuffer, grid.rows, grid.cols, {
      loopClosure,
      outputFormat: format,
      stabilizeMotion,
      transparent,
      frameSize
    });
  } catch (error) {
    return failure(502, `图片后处理失败：${error.message}`, { warnings, stage: "finalize", requestId: providerCall.requestId });
  }

  if (finalized.frameResampling?.upscaled) {
    warnings.push(`单帧尺寸 ${frameSize}px 大于模型原始单格 ${finalized.frameResampling.sourceCellWidth}×${finalized.frameResampling.sourceCellHeight}px，本次为放大，不会增加画面细节。`);
  }

  if (format === "png" && transparent) {
    if (finalized.transparentPixels === 0) {
      warnings.push("已勾选透明底，但模型返回的图片没有透明像素；本次结果仍为不透明图，可重试或检查提示词。");
    } else {
      if (finalized.emptyTransparencyCells > 0) {
        warnings.push(`透明检查：有 ${finalized.emptyTransparencyCells} 个格子没有完全透明像素，请检查透明底效果。`);
      }
      if (finalized.transparentRatio < MIN_TRANSPARENT_RATIO) {
        warnings.push(`透明检查：全透明像素仅占 ${(finalized.transparentRatio * 100).toFixed(1)}%，背景可能没有去干净。`);
      }
      if (finalized.semiTransparentRatio > HIGH_SEMI_TRANSPARENT_RATIO) {
        warnings.push(`透明检查：半透明像素占 ${(finalized.semiTransparentRatio * 100).toFixed(1)}%，边缘可能有残留。`);
      }
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const extension = format === "jpeg" ? "jpg" : "png";
  const fileName = `sprite-${grid.key}-${stamp}.${extension}`;
  const metadata = {
    grid: grid.key,
    rows: grid.rows,
    cols: grid.cols,
    frames: grid.frames,
    width: finalized.width,
    height: finalized.height,
    cellWidth: finalized.cellWidth,
    cellHeight: finalized.cellHeight,
    sourceCellWidth: finalized.frameResampling.sourceCellWidth,
    sourceCellHeight: finalized.frameResampling.sourceCellHeight,
    frameSize: finalized.frameSize,
    frameResampling: finalized.frameResampling,
    resolution: "2K",
    format: finalized.format,
    mime: finalized.mime,
    transparent: finalized.alphaAvailable ? finalized.transparentPixels > 0 : false,
    loopClosed: finalized.loopClosed,
    alphaAvailable: finalized.alphaAvailable,
    lowColorFrames,
    matchReferenceLighting,
    providerId,
    providerName: providerInfo.name,
    modelId,
    modelName: model?.name || modelId,
    lowestTier,
    poseReferenceUsed: Boolean(inlinePoseReference),
    stabilizeMotion,
    motionStabilization: finalized.motionStabilization,
    motionQa: finalized.motionQa
  };
  if (finalized.alphaAvailable) {
    Object.assign(metadata, {
      transparentPixels: finalized.transparentPixels,
      semiTransparentPixels: finalized.semiTransparentPixels,
      opaquePixels: finalized.opaquePixels,
      transparentRatio: finalized.transparentRatio,
      semiTransparentRatio: finalized.semiTransparentRatio,
      opaqueRatio: finalized.opaqueRatio,
      cellTransparentPixels: finalized.cellTransparentPixels
    });
  }

  return {
    status: 200,
    body: {
      promptOriginal,
      promptUsed: spritePrompt,
      finalImageBase64: finalized.buffer.toString("base64"),
      finalMime: finalized.mime,
      fileName,
      rawSpriteUrl,
      warnings,
      metadata
    }
  };
}
