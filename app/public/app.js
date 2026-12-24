import { buildZip } from "./zip.js";
import { analyzeSpriteMotion } from "./motion-qa.js";
import {
  atlasGodotTexturePath,
  buildAtlasDocument,
  buildAtlasTextFiles,
  computeFootAnchor,
  defaultAtlasAnimationName,
  defaultAtlasAssetName,
  isValidAtlasName
} from "./atlas-export.js";
import {
  listResults,
  putResult,
  getResultAsset,
  clearResults,
  persistedStorageGranted,
  requestPersistentStorage,
  isQuotaError
} from "./result-store.js";

const API_KEY_STORAGE_KEY = "302-api-key";
const MODEL_ACTIVE_STORAGE_KEY = "robin-active-image-model-v1";
const MODEL_PREFERENCES_STORAGE_KEY = "robin-model-preferences-v1";
const MODEL_CONFIGS_STORAGE_KEY = "robin-provider-configs-v1";
const MAX_REFERENCE_BYTES = 20 * 1024 * 1024;
const ALLOWED_REFERENCE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const CANVAS_SIZE = 640;
const DEFAULT_FRAME_SIZE = 256;
const SINGLE_FRAME_DEFAULT_SIZE = 1024;
const MIN_FRAME_SIZE = 32;
const MAX_FRAME_SIZE = 2048;

const GRID_LAYOUTS = {
  "1x1": { rows: 1, cols: 1, aspect: "1:1" },
  "2x2": { rows: 2, cols: 2, aspect: "1:1" },
  "2x3": { rows: 2, cols: 3, aspect: "3:2" },
  "2x4": { rows: 2, cols: 4, aspect: "16:9" },
  "3x3": { rows: 3, cols: 3, aspect: "1:1" }
};
const DEFAULT_GRID = "3x3";

const COMMISSION_TASKS = {
  actions: [
    { key: "attack", label: "攻击", placeholder: "描述攻击的起手、发力方向、收势与节奏…" },
    { key: "hit", label: "受击", placeholder: "描述受击时的受力方向、后仰幅度与回稳…" },
    { key: "move", label: "移动", placeholder: "描述移动的步态、身体摆动与循环节奏…" },
    { key: "idle", label: "待机", placeholder: "描述待机时的呼吸、发丝衣摆与细微动作…" }
  ],
  directions: [
    { key: "left", label: "向左移动", placeholder: "描述角色向左侧移动时的朝向、步态与节奏…" },
    { key: "up", label: "向上移动", placeholder: "描述角色向上方移动时的姿态与节奏…" },
    { key: "down", label: "向下移动", placeholder: "描述角色向下方移动时的姿态与节奏…" },
    { key: "up-left", label: "左上移动", placeholder: "描述角色向左上方移动时的朝向、步态与节奏…" },
    { key: "down-left", label: "左下移动", placeholder: "描述角色向左下方移动时的朝向、步态与节奏…" }
  ]
};

const RANDOM_SUBJECTS = [
  "baby dragon",
  "crystal fox",
  "tiny samurai cat",
  "sparkle unicorn",
  "bamboo panda warrior",
  "honey bee ranger",
  "jolly mushroom knight",
  "thunder puppy"
];

const TASK_STATUS_TEXT = {
  queued: "排队中",
  generating: "生成中",
  success: "已完成",
  error: "失败"
};

const el = {};
for (const id of [
  "promptInput", "singleFields", "batchArea",
  "taskCounter", "taskList", "modeTabs", "uploadRefButton", "refTicket", "refThumbImg",
  "refFileName", "replaceRefButton", "removeImageButton", "imageFileInput", "surpriseButton",
  "layoutGrid", "layoutCanvasNote", "loopOption", "formatOption", "transparentOption", "optionBar",
  "lowColorToggle", "lightingToggle", "optionHint", "optionScopeNote", "sharedStageOptions", "statusText",
  "frameSizeInput", "frameSizeEcho", "singleFrameSizeRow",
  "generateButton", "generateLabel", "generateTrail", "statusChip", "statusChipText",
  "resultTabs", "stageScreen", "previewCanvas", "emptyState", "loadingState", "loadingKicker", "loadingTitle",
  "loadingDescription", "errorState", "errorTitle", "errorMessage", "retryButton",
  "sceneCaption", "sceneCaptionTitle", "screenChips", "emptyGuide", "transport", "playToggle",
  "timelineNumbers", "timelineTrack", "timelineFill", "fpsInput", "fpsValue", "filmstrip",
  "filmstripCaption", "filmFrames", "downloadRow", "downloadSheetButton", "downloadSheetLabel",
  "downloadFramesButton", "downloadFramesLabel", "downloadFramesBadge", "specStrip", "specText",
  "qualityLine", "historyEmpty", "journalGrid", "sheetOverlay", "sheetClose", "sheetOverlayImg",
  "sheetOverlayBadge", "sheetOverlayTitle", "storageStatusText", "storageNotice",
  "clearSavedButton", "stabilizeToggle", "actionGuideSelect",
  "applyActionGuideButton", "actionGuideSummary",
  "guideStoryboard", "openReferenceLibraryButton", "candidateControls", "candidateCountGroup",
  "candidateBar", "adoptCandidateButton", "discardCandidatesButton", "motionQaPanel",
  "referenceOverlay", "referenceClose", "referenceSearchInput", "referenceSkeletonSelect",
  "referenceCount", "referenceGrid", "referencePreviewCanvas", "referencePreviewTitle",
  "referencePreviewMeta", "referencePoseButton", "singlePoseStatus"
  , "openModelManagerButton", "activeModelPill", "activeModelKeyState", "modelOverlay", "modelClose",
  "modelTabs", "modelFields", "modelList", "modelListCount", "modelProviderKicker",
  "modelProviderName", "modelProviderNote", "modelKeyLinkButton", "applyModelButton",
  "modelPanelHint"
  , "downloadAtlasButton", "atlasOverlay", "atlasClose", "atlasAssetName", "atlasAnimationName",
  "atlasFps", "atlasLoop", "atlasAnchorMode", "atlasResourcePathRow", "atlasResourcePath",
  "atlasPreviewCanvas", "atlasSummary", "atlasHint", "atlasDownloadButton"
]) {
  el[id] = document.getElementById(id);
}

const consolePanel = document.querySelector(".console");
const inputTools = document.querySelector(".input-tools");
const previewCtx = el.previewCanvas.getContext("2d");

const state = {
  mode: "single",
  prompts: {
    single: "",
    attack: "", hit: "", move: "", idle: "",
    left: "", up: "", down: "", "up-left": "", "down-left": ""
  },
  referenceImageDataUrl: "",
  referenceFileName: "",
  referenceReadSeq: 0,
  options: {
    grid: DEFAULT_GRID,
    frameSize: DEFAULT_FRAME_SIZE,
    frameSizeText: String(DEFAULT_FRAME_SIZE),
    frameSizeCustom: false,
    loopClosure: true,
    outputFormat: "png",
    transparent: true,
    lowColorFrames: false,
    matchReferenceLighting: false,
    stabilizeMotion: true
  },
  lastPngTransparent: true,
  taskOptions: Object.fromEntries(
    [...COMMISSION_TASKS.actions, ...COMMISSION_TASKS.directions].map((def) => [def.key, createTaskOptions()])
  ),
  busy: false,
  tasks: [],
  activeTabId: null,
  previousTasks: [],
  previousActiveTabId: null,
  resultSeq: 0,
  fps: 12,
  lastFocusedTaskKey: null,
  renderedResultUid: null,
  renderedActiveId: null,
  historyItems: [],
  candidateCount: 1,
  adoptingCandidate: false,
  actionGuides: null,
  taskGuideSelections: {},
  poseReferences: {},
  modelCatalog: null,
  activeModel: { providerId: "302", modelId: "nano-banana-3" },
  modelDraft: { providerId: "302", modelId: "nano-banana-3" },
  providerConfigs: {},
  modelSelections: {},
  modelDraftFields: {},
  modelApplying: false,
  referenceLibrary: null,
  referenceSelected: null,
  referenceTargetKey: null,
  referenceLoading: false,
  storage: {
    loading: true,
    available: true,
    persisted: false,
    persistedRequested: false,
    clearing: false,
    notice: ""
  }
};

const atlasSession = {
  taskId: null,
  engine: "godot",
  anchors: [],
  autoResourceDir: "",
  doc: null
};

const ATLAS_ENGINE_LABELS = {
  godot: "Godot 4.3+",
  cocos: "Cocos2d-x / Cocos Creator 3.8",
  json: "通用 JSON"
};

/* ── small helpers ───────────────────────────────────────── */

function createTaskOptions() {
  return {
    grid: DEFAULT_GRID,
    frameSize: DEFAULT_FRAME_SIZE,
    frameSizeText: String(DEFAULT_FRAME_SIZE),
    frameSizeCustom: false,
    loopClosure: true,
    outputFormat: "png",
    transparent: true,
    lowColorFrames: false,
    matchReferenceLighting: false,
    stabilizeMotion: true,
    lastPngTransparent: true
  };
}

function frameSizeTextFor(options) {
  return options.frameSizeText ?? String(options.frameSize ?? DEFAULT_FRAME_SIZE);
}

function defaultFrameSizeForGrid(grid) {
  return grid === "1x1" ? SINGLE_FRAME_DEFAULT_SIZE : DEFAULT_FRAME_SIZE;
}

function applyDefaultFrameSize(options) {
  if (!options || options.frameSizeCustom) return;
  const next = defaultFrameSizeForGrid(options.grid);
  options.frameSize = next;
  options.frameSizeText = String(next);
}

function parseFrameSize(value) {
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text)) return { ok: false, text };
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < MIN_FRAME_SIZE || parsed > MAX_FRAME_SIZE) return { ok: false, text };
  return { ok: true, value: parsed, text: String(parsed) };
}

function markFrameSizeInput(input, valid) {
  if (!input) return;
  input.classList.toggle("is-invalid", !valid);
  if (valid) input.removeAttribute("aria-invalid");
  else input.setAttribute("aria-invalid", "true");
}

function setVisible(node, visible) {
  if (!node) return;
  node.classList.toggle("hidden", !visible);
  if (visible) node.removeAttribute("hidden");
  else node.setAttribute("hidden", "");
}

function getGridKey() {
  return GRID_LAYOUTS[state.options.grid] ? state.options.grid : DEFAULT_GRID;
}

function getGridLayout(key = getGridKey()) {
  const resolvedKey = GRID_LAYOUTS[key] ? key : DEFAULT_GRID;
  const preset = GRID_LAYOUTS[resolvedKey];
  return { key: resolvedKey, rows: preset.rows, cols: preset.cols, aspect: preset.aspect, frames: preset.rows * preset.cols };
}

function getPlaybackOrder(layout, loopClosed) {
  if (layout.frames <= 1) return [0];
  const count = loopClosed ? layout.frames - 1 : layout.frames;
  return Array.from({ length: count }, (_, index) => index);
}

function getFrameRect(frameId, layout, imageWidth, imageHeight) {
  const frameW = Math.floor(imageWidth / layout.cols);
  const frameH = Math.floor(imageHeight / layout.rows);
  return {
    frameW,
    frameH,
    sx: (frameId % layout.cols) * frameW,
    sy: Math.floor(frameId / layout.cols) * frameH
  };
}

function getCurrentTaskDefs() {
  return state.mode === "single"
    ? [{ key: "single", label: "单个委托", placeholder: "" }]
    : COMMISSION_TASKS[state.mode];
}

function getActiveTask() {
  return state.tasks.find((task) => task.id === state.activeTabId) || null;
}

function formatTwo(value) {
  return String(value).padStart(2, "0");
}

function formatLabel(result) {
  if (result.format === "jpeg") return "JPEG";
  return result.metadata?.transparent ? "透明 PNG" : "PNG";
}

function autoGrowTextarea(textarea, minHeight, maxHeight) {
  textarea.style.height = "auto";
  const next = Math.max(minHeight, Math.min(maxHeight, textarea.scrollHeight));
  textarea.style.height = `${next}px`;
}

/* ── init & events ───────────────────────────────────────── */

async function init() {
  wireEvents();
  await loadModelCatalog();
  restoreModelState();
  syncActiveModelTopbar();
  updateReferenceUI();
  setMode("single", { silent: true });
  setBusy(false);
  renderTabs();
  updateStatusChip();
  refreshActivePanel();
  updateHistoryState();
  updateStorageUI();
  el.fpsValue.textContent = el.fpsInput.value;
  setStatus("就绪", "");
  startAnimationLoop();
  await hydrateFromStorage();
  await loadActionGuides();
  await refreshReferenceAvailability();
}

function wireEvents() {
  el.modeTabs.addEventListener("click", onModeClick);
  el.promptInput.addEventListener("input", onPromptInput);
  el.surpriseButton.addEventListener("click", onSurprise);
  el.generateButton.addEventListener("click", onGenerate);
  el.uploadRefButton.addEventListener("click", openFilePicker);
  el.replaceRefButton.addEventListener("click", openFilePicker);
  el.imageFileInput.addEventListener("change", onImageSelected);
  el.removeImageButton.addEventListener("click", onRemoveImage);
  el.layoutGrid.addEventListener("click", onLayoutClick);
  el.optionBar.addEventListener("click", onOptionClick);
  el.frameSizeInput.addEventListener("input", onSingleFrameSizeInput);
  el.taskList.addEventListener("input", onTaskFrameSizeInput);
  el.taskList.addEventListener("change", onTaskOptionChange);
  el.taskList.addEventListener("change", onTaskGuideChange);
  el.taskList.addEventListener("click", onTaskGuideClick);
  el.lowColorToggle.addEventListener("click", () => {
    if (state.busy) return;
    state.options.lowColorFrames = !state.options.lowColorFrames;
    updateOptionControls();
  });
  el.lightingToggle.addEventListener("click", () => {
    if (state.busy || !hasReference()) return;
    state.options.matchReferenceLighting = !state.options.matchReferenceLighting;
    updateOptionControls();
  });
  el.stabilizeToggle.addEventListener("click", () => {
    if (state.busy) return;
    state.options.stabilizeMotion = !state.options.stabilizeMotion;
    updateOptionControls();
  });
  el.playToggle.addEventListener("click", onTogglePlay);
  el.fpsInput.addEventListener("input", onFpsInput);
  el.previewCanvas.addEventListener("click", openSheetOverlay);
  el.downloadSheetButton.addEventListener("click", onDownloadSheet);
  el.downloadFramesButton.addEventListener("click", onDownloadFrames);
  el.downloadAtlasButton.addEventListener("click", openAtlasExport);
  el.atlasClose.addEventListener("click", closeAtlasExport);
  el.atlasOverlay.addEventListener("click", (event) => {
    if (event.target === el.atlasOverlay) closeAtlasExport();
  });
  el.atlasOverlay.addEventListener("input", onAtlasFieldChanged);
  el.atlasOverlay.addEventListener("change", onAtlasFieldChanged);
  el.atlasDownloadButton.addEventListener("click", onDownloadAtlas);
  el.retryButton.addEventListener("click", onRetry);
  el.resultTabs.addEventListener("click", onResultTabClick);
  el.filmFrames.addEventListener("click", onFilmFrameClick);
  el.sheetClose.addEventListener("click", closeSheetOverlay);
  el.sheetOverlay.addEventListener("click", (event) => {
    if (event.target === el.sheetOverlay) closeSheetOverlay();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!el.atlasOverlay.classList.contains("hidden")) closeAtlasExport();
    else if (!el.modelOverlay.classList.contains("hidden")) closeModelManager();
    else if (!el.sheetOverlay.classList.contains("hidden")) closeSheetOverlay();
    else if (!el.referenceOverlay.classList.contains("hidden")) closeReferenceLibrary();
  });
  el.openModelManagerButton.addEventListener("click", () => openModelManager());
  el.modelClose.addEventListener("click", closeModelManager);
  el.modelOverlay.addEventListener("click", (event) => {
    if (event.target === el.modelOverlay) closeModelManager();
  });
  el.modelTabs.addEventListener("click", onModelTabClick);
  el.modelList.addEventListener("change", onModelChoiceChange);
  el.modelFields.addEventListener("input", onModelFieldInput);
  el.modelFields.addEventListener("change", onModelFieldInput);
  el.modelFields.addEventListener("click", onModelFieldClick);
  el.modelKeyLinkButton.addEventListener("click", onModelKeyLinkClick);
  el.applyModelButton.addEventListener("click", onApplyModel);
  el.journalGrid.addEventListener("click", onHistoryClick);
  el.journalGrid.addEventListener("keydown", onHistoryKeydown);
  el.clearSavedButton.addEventListener("click", onClearSavedResults);
  el.actionGuideSelect.addEventListener("change", onActionGuideChange);
  el.applyActionGuideButton.addEventListener("click", onApplyActionGuide);
  el.openReferenceLibraryButton.addEventListener("click", () => {
    state.referenceTargetKey = null;
    openReferenceLibrary();
  });
  el.referenceClose.addEventListener("click", closeReferenceLibrary);
  el.referenceOverlay.addEventListener("click", (event) => {
    if (event.target === el.referenceOverlay) closeReferenceLibrary();
  });
  el.referenceSearchInput.addEventListener("input", renderReferenceLibrary);
  el.referenceSkeletonSelect.addEventListener("change", renderReferenceLibrary);
  el.referencePoseButton.addEventListener("click", onUseReferencePose);
  consolePanel.addEventListener("click", onRemovePoseReference);
  el.candidateCountGroup.addEventListener("click", onCandidateCountClick);
  el.adoptCandidateButton.addEventListener("click", onAdoptCandidate);
  el.discardCandidatesButton.addEventListener("click", onDiscardCandidates);
  window.addEventListener("pagehide", onPageHide);
}

/* ── API keys / provider & model state ───────────────────── */

function readStoredJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function getStoredApiKey() {
  try {
    return window.localStorage.getItem(API_KEY_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function rememberApiKey(value) {
  try {
    window.localStorage.setItem(API_KEY_STORAGE_KEY, value);
    return true;
  } catch {
    return false;
  }
}

function forgetApiKey() {
  try {
    window.localStorage.removeItem(API_KEY_STORAGE_KEY);
  } catch {
    // localStorage 不可用时保持输入框可继续使用。
  }
}

function catalogProviders() { return state.modelCatalog?.providers || []; }
function catalogModels() { return state.modelCatalog?.models || []; }
function providerDef(providerId) { return catalogProviders().find((provider) => provider.id === providerId) || null; }

function parseCustomModels(text) {
  return [...new Set(String(text || "").split(/[\n,，;；]+/).map((item) => item.trim()).filter(Boolean))];
}

function defaultConfigForProvider(provider, existing = {}) {
  const next = { ...(existing || {}) };
  for (const field of provider?.fields || []) {
    if (next[field.key] === undefined || next[field.key] === null) next[field.key] = field.defaultValue ?? "";
  }
  return next;
}

function providerConfigFor(providerId) {
  const provider = providerDef(providerId);
  const config = defaultConfigForProvider(provider, state.providerConfigs?.[providerId] || {});
  if (providerId === "302" && !config.apiKey) config.apiKey = getStoredApiKey();
  return config;
}

function modelsForProvider(providerId, overrideConfig = null) {
  if (providerId === "custom") {
    const config = overrideConfig || providerConfigFor("custom");
    return parseCustomModels(config.modelsText).map((id) => ({
      id, providerId: "custom", name: id, company: "OpenAI Images 兼容", rank: 0, elo: "自定义",
      tier: "custom", badges: ["自定义"], price: "由网关计费", priceTier: "custom",
      summary: "OpenAI Images 兼容协议：文生图走 /images/generations，参考图/姿态图走 /images/edits（多图用 image[]；是否支持取决于网关）。",
      capabilities: { reference: 2, poseReference: true }
    }));
  }
  return catalogModels().filter((model) => model.providerId === providerId);
}

function activeModelInfo(selection = state.activeModel) {
  const providerId = selection?.providerId || "302";
  const provider = providerDef(providerId) || catalogProviders()[0] || { id: "302", name: "302.ai", fields: [] };
  if (provider.id === "custom") {
    const modelId = selection?.modelId || parseCustomModels(providerConfigFor("custom").modelsText)[0] || "";
    return {
      providerId: "custom", provider, model: null, modelId, modelName: modelId || "自定义模型",
      capabilities: { reference: 2, poseReference: true }, isCustom: true
    };
  }
  let model = catalogModels().find((item) => item.providerId === provider.id && item.id === selection?.modelId);
  if (!model && provider.id === "302") model = catalogModels().find((item) => item.providerId === "302" && item.id === "nano-banana-3");
  if (!model) model = catalogModels().find((item) => item.providerId === provider.id);
  return {
    providerId: provider.id, provider, model, modelId: model?.id || selection?.modelId || "",
    modelName: model?.name || selection?.modelId || "未选模型", capabilities: model?.capabilities || { reference: 0, poseReference: false }
  };
}

function normalizeSelection(selection, configs = state.providerConfigs) {
  const fallback = state.modelCatalog?.defaultSelection || { providerId: "302", modelId: "nano-banana-3" };
  const candidate = selection && typeof selection === "object" ? selection : fallback;
  const provider = providerDef(candidate.providerId);
  if (!provider) return { ...fallback };
  if (provider.id === "custom") {
    const ids = parseCustomModels(defaultConfigForProvider(provider, configs?.custom || {}).modelsText);
    return { providerId: "custom", modelId: ids.includes(candidate.modelId) ? candidate.modelId : (ids[0] || "") };
  }
  const models = modelsForProvider(provider.id);
  return { providerId: provider.id, modelId: models.some((model) => model.id === candidate.modelId) ? candidate.modelId : (models[0]?.id || fallback.modelId) };
}

function restoreModelState() {
  if (!state.modelCatalog) state.modelCatalog = { providers: [], models: [], defaultSelection: { providerId: "302", modelId: "nano-banana-3" } };
  const saved = readStoredJson(MODEL_CONFIGS_STORAGE_KEY, {});
  state.providerConfigs = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  for (const provider of catalogProviders()) {
    state.providerConfigs[provider.id] = defaultConfigForProvider(provider, state.providerConfigs[provider.id] || {});
  }
  const legacy = getStoredApiKey();
  if (legacy) state.providerConfigs["302"].apiKey = legacy;
  const prefs = readStoredJson(MODEL_PREFERENCES_STORAGE_KEY, {});
  state.modelSelections = prefs && typeof prefs.selections === "object" && prefs.selections ? prefs.selections : {};
  state.activeModel = normalizeSelection(readStoredJson(MODEL_ACTIVE_STORAGE_KEY, null));
  state.modelDraft = { ...state.activeModel };
  state.modelDraftConfigs = Object.fromEntries(catalogProviders().map((provider) => [provider.id, defaultConfigForProvider(provider, state.providerConfigs[provider.id] || {})]));
}

function persistProviderConfigs() {
  for (const provider of catalogProviders()) {
    state.providerConfigs[provider.id] = defaultConfigForProvider(provider, state.providerConfigs[provider.id] || {});
  }
  const key302 = String(state.providerConfigs?.["302"]?.apiKey || "");
  if (key302) rememberApiKey(key302); else forgetApiKey();
  writeStoredJson(MODEL_CONFIGS_STORAGE_KEY, state.providerConfigs);
}

function rememberActiveSelection() {
  writeStoredJson(MODEL_ACTIVE_STORAGE_KEY, state.activeModel);
  writeStoredJson(MODEL_PREFERENCES_STORAGE_KEY, { selections: state.modelSelections });
}

function syncActiveModelTopbar() {
  const info = activeModelInfo();
  el.activeModelPill.textContent = `${info.provider.name} · ${info.modelName}`;
  const config = providerConfigFor(info.providerId);
  const hasKey = Boolean(String(config.apiKey || "").trim());
  if (el.activeModelKeyState) {
    el.activeModelKeyState.textContent = hasKey ? "Key 已配置" : "Key 未配置";
    el.activeModelKeyState.classList.toggle("is-ready", hasKey);
    el.activeModelKeyState.classList.toggle("is-missing", !hasKey);
  }
  el.openModelManagerButton.title = `当前生效：${info.provider.name} · ${info.modelName}；点击管理模型与供应商密钥`;
}

function primaryKeyFieldFor(providerId) {
  const provider = providerDef(providerId);
  const field = provider?.fields?.find((item) => item.key === "apiKey");
  return field?.label || "API Key";
}

/* ── model manager modal ─────────────────────────────────── */

async function loadModelCatalog() {
  try {
    const response = await fetch("./api/model-catalog", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.providers) || !Array.isArray(data.models)) throw new Error("invalid catalog");
    state.modelCatalog = data;
  } catch {
    // The rest of the page can still run with the original default model.
    state.modelCatalog = {
      providers: [{
        id: "302", name: "302.ai", note: "302.ai 直连", keyUrl: "https://302.ai/", keyLabel: "获取 302 Key ↗",
        fields: [{ key: "apiKey", label: "AppKey", type: "password", required: true, placeholder: "输入 302.ai API Key" }]
      }],
      models: [{
        id: "nano-banana-3", providerId: "302", name: "Nano Banana 3", company: "Google", rank: 1, elo: "—",
        tier: "main", badges: ["默认推荐"], price: "302：0.14 PTC/次", priceTier: "low",
        summary: "当前默认的双图参考生图模型。", capabilities: { reference: 1, poseReference: true }
      }],
      defaultSelection: { providerId: "302", modelId: "nano-banana-3" }
    };
  }
}

function draftModelFor(providerId) {
  if (providerId === state.activeModel.providerId) return state.activeModel.modelId;
  const models = modelsForProvider(providerId, state.modelDraftConfigs?.[providerId]);
  const remembered = state.modelSelections[providerId];
  return models.some((model) => model.id === remembered) ? remembered : (models[0]?.id || "");
}

function openModelManager({ providerId = "", modelId = "", error = "", focusField = "" } = {}) {
  if (state.busy) return;
  const active = activeModelInfo();
  const targetProviderId = providerDef(providerId) ? providerId : active.providerId;
  const targetModels = modelsForProvider(targetProviderId, state.modelDraftConfigs?.[targetProviderId]);
  const targetModelId = modelId && targetModels.some((model) => model.id === modelId)
    ? modelId
    : (targetProviderId === active.providerId ? active.modelId : draftModelFor(targetProviderId));
  state.modelDraft = { providerId: targetProviderId, modelId: targetModelId };
  state.modelDraftConfigs = {};
  for (const provider of catalogProviders()) {
    state.modelDraftConfigs[provider.id] = defaultConfigForProvider(provider, { ...providerConfigFor(provider.id) });
  }
  state.modelDraft.modelId = targetModelId && modelsForProvider(targetProviderId, state.modelDraftConfigs[targetProviderId]).some((model) => model.id === targetModelId)
    ? targetModelId
    : draftModelFor(targetProviderId);
  state.modelError = error;
  renderModelManager();
  setVisible(el.modelOverlay, true);
  document.body.style.overflow = "hidden";
  if (focusField) {
    requestAnimationFrame(() => {
      const field = document.getElementById(`modelField_${targetProviderId}_${focusField}`);
      if (field) field.focus();
    });
  } else {
    el.modelClose.focus();
  }
}

function closeModelManager() {
  setVisible(el.modelOverlay, false);
  state.modelError = "";
  state.modelApplying = false;
  if (el.sheetOverlay.classList.contains("hidden") && el.referenceOverlay.classList.contains("hidden")) {
    document.body.style.overflow = "";
  }
}

function renderModelTabs() {
  el.modelTabs.replaceChildren();
  catalogProviders().forEach((provider) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "model-tab";
    button.dataset.providerId = provider.id;
    button.setAttribute("role", "tab");
    const isSelected = provider.id === state.modelDraft.providerId;
    const isEffective = provider.id === state.activeModel.providerId;
    button.classList.toggle("is-selected", isSelected);
    button.classList.toggle("is-effective", isEffective);
    button.setAttribute("aria-selected", String(isSelected));
    button.tabIndex = isSelected ? 0 : -1;
    const name = document.createElement("strong");
    name.textContent = provider.name;
    const sub = document.createElement("small");
    const count = modelsForProvider(provider.id, state.modelDraftConfigs?.[provider.id]).length;
    sub.textContent = provider.id === "302" ? `Top 10 · ${count} 款` : provider.id === "custom" ? "OpenAI Images 兼容" : "官方直连";
    const badge = document.createElement("span");
    badge.className = "model-effective-badge";
    badge.textContent = "生效中";
    button.append(name, sub, badge);
    el.modelTabs.appendChild(button);
  });
}

function renderModelFields() {
  el.modelFields.replaceChildren();
  const provider = providerDef(state.modelDraft.providerId);
  if (!provider) return;
  const config = state.modelDraftConfigs[provider.id] || {};
  for (const field of provider.fields || []) {
    const label = document.createElement("label");
    label.className = "model-field";
    if (field.type === "textarea" || field.key === "baseUrl") label.classList.add("is-wide");
    const title = document.createElement("span");
    title.textContent = field.label;
    if (field.required) {
      const star = document.createElement("i");
      star.textContent = "*";
      title.appendChild(star);
    }
    let control;
    if (field.type === "select") {
      control = document.createElement("select");
      for (const option of field.options || []) control.append(new Option(option.label, option.value));
    } else if (field.type === "textarea") {
      control = document.createElement("textarea");
      control.rows = 2;
      control.spellcheck = false;
    } else {
      control = document.createElement("input");
      control.type = field.type === "password" ? "password" : field.type === "url" ? "url" : "text";
      control.autocomplete = field.type === "password" ? "new-password" : "off";
      control.spellcheck = false;
    }
    control.id = `modelField_${provider.id}_${field.key}`;
    control.dataset.modelField = field.key;
    control.dataset.modelProvider = provider.id;
    control.value = config[field.key] ?? field.defaultValue ?? "";
    if (field.placeholder) control.placeholder = field.placeholder;
    control.disabled = Boolean(state.modelApplying);
    label.append(title, control);
    if (field.help) {
      const help = document.createElement("small");
      help.textContent = field.help;
      label.appendChild(help);
    }
    el.modelFields.appendChild(label);
  }
  if ((provider.fields || []).some((field) => field.key === "apiKey")) {
    const row = document.createElement("div");
    row.className = "model-key-status-row";
    const status = document.createElement("span");
    status.className = "model-key-status-text";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "model-clear-key";
    clear.dataset.clearProviderKey = provider.id;
    clear.textContent = "清除该供应商 Key";
    row.append(status, clear);
    el.modelFields.appendChild(row);
    syncModelKeyStatus(provider.id);
  }
}

function syncModelKeyStatus(providerId) {
  if (providerId !== state.modelDraft.providerId) return;
  const config = state.modelDraftConfigs?.[providerId] || {};
  const hasKey = Boolean(String(config.apiKey || "").trim());
  const row = el.modelFields.querySelector(".model-key-status-row");
  if (!row) return;
  row.classList.toggle("is-saved", hasKey);
  const status = row.querySelector(".model-key-status-text");
  if (status) status.textContent = hasKey ? "Key 已保存到本机，不会写入结果或日志。" : "尚未填写 API Key；填写后才能设为生图模型。";
  const clear = row.querySelector(".model-clear-key");
  if (clear) clear.disabled = !hasKey || Boolean(state.modelApplying);
}

function renderModelList() {
  const provider = providerDef(state.modelDraft.providerId);
  if (!provider) return;
  const models = modelsForProvider(provider.id, state.modelDraftConfigs[provider.id]);
  if (!models.some((model) => model.id === state.modelDraft.modelId)) {
    state.modelDraft.modelId = models[0]?.id || "";
  }
  el.modelListCount.textContent = provider.id === "302" ? `${models.length} / 10 · 仅能力榜 Top 10` : `${models.length} 个可选`;
  el.modelList.replaceChildren();
  if (models.length === 0) {
    const empty = document.createElement("p");
    empty.className = "reference-empty";
    empty.textContent = provider.id === "custom" ? "先在上方填写模型 ID（每行一个），例如 gpt-image-1。" : "当前没有可选模型。";
    el.modelList.appendChild(empty);
    return;
  }
  const active = activeModelInfo();
  for (const model of models) {
    const label = document.createElement("label");
    label.className = "model-choice";
    label.dataset.modelChoice = model.id;
    const selected = model.id === state.modelDraft.modelId;
    const effective = provider.id === state.activeModel.providerId && model.id === state.activeModel.modelId;
    label.classList.toggle("is-selected", selected);
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "modelChoice";
    input.value = model.id;
    input.checked = selected;
    input.disabled = Boolean(state.modelApplying);
    const mark = document.createElement("span");
    mark.className = "model-choice-mark";
    mark.setAttribute("aria-hidden", "true");
    const body = document.createElement("span");
    body.className = "model-choice-body";
    const top = document.createElement("span");
    top.className = "model-choice-top";
    const strong = document.createElement("strong");
    strong.textContent = model.name;
    const company = document.createElement("em");
    company.textContent = model.company;
    top.append(strong, company);
    for (const text of [...(model.badges || []), ...(effective ? ["当前生效"] : [])]) {
      const badge = document.createElement("span");
      badge.className = "model-badge";
      if (model.tier === "main" && /推荐|高性价比|主推|最新/.test(text)) badge.classList.add("is-hot");
      if (/高成本|旗舰/.test(text) || model.priceTier === "high") badge.classList.add("is-warn");
      if (text === "当前生效") badge.classList.add("is-hot");
      badge.textContent = text;
      top.appendChild(badge);
    }
    const summary = document.createElement("small");
    summary.textContent = model.summary || "";
    body.append(top, summary);
    const side = document.createElement("span");
    side.className = "model-choice-side";
    const elo = document.createElement("b");
    elo.textContent = model.elo || "—";
    const price = document.createElement("small");
    price.textContent = model.price || "";
    side.append(elo, price);
    label.append(input, mark, body, side);
    el.modelList.appendChild(label);
  }
}

function updateModelHint(message = "", type = "") {
  if (message) {
    el.modelPanelHint.textContent = message;
    el.modelPanelHint.classList.toggle("is-error", type === "error");
    el.modelPanelHint.classList.toggle("is-success", type === "success");
    return;
  }
  const active = activeModelInfo();
  const provider = providerDef(state.modelDraft.providerId);
  const models = modelsForProvider(state.modelDraft.providerId, state.modelDraftConfigs[state.modelDraft.providerId]);
  const draft = models.find((model) => model.id === state.modelDraft.modelId);
  state.modelError = "";
  el.modelPanelHint.classList.remove("is-error", "is-success");
  if (!draft) {
    el.modelPanelHint.textContent = provider?.id === "custom" ? "填写模型 ID 后，选择要设为生图的模型。" : "请选择一个模型。";
  } else if (provider.id !== active.providerId) {
    el.modelPanelHint.textContent = `当前生效仍是 ${active.provider.name} · ${active.modelName}；点“设为生图模型”后才会切换。`;
  } else if (draft.id !== active.modelId) {
    el.modelPanelHint.textContent = `当前生效：${active.modelName}；将切换为 ${draft.name}。`;
  } else {
    el.modelPanelHint.textContent = `当前生效：${active.provider.name} · ${active.modelName}。`;
  }
}

function renderModelPanel() {
  const provider = providerDef(state.modelDraft.providerId);
  if (!provider) return;
  const index = catalogProviders().findIndex((item) => item.id === provider.id) + 1;
  el.modelProviderKicker.textContent = `PROVIDER ${String(index).padStart(2, "0")} / ${String(catalogProviders().length).padStart(2, "0")}`;
  el.modelProviderName.textContent = provider.name;
  el.modelProviderNote.textContent = provider.note || "";
  el.modelKeyLinkButton.textContent = provider.keyLabel || "获取key链接 ↗";
  setVisible(el.modelKeyLinkButton, Boolean(provider.keyUrl));
  renderModelFields();
  renderModelList();
  updateModelHint(state.modelError || "", state.modelError ? "error" : "");
}

function renderModelManager() {
  renderModelTabs();
  renderModelPanel();
}

function onModelTabClick(event) {
  const button = event.target.closest("[data-provider-id]");
  if (!button || state.modelApplying) return;
  const providerId = button.dataset.providerId;
  if (!providerDef(providerId)) return;
  state.modelDraft.providerId = providerId;
  state.modelDraft.modelId = draftModelFor(providerId);
  state.modelError = "";
  renderModelManager();
}

function onModelChoiceChange(event) {
  const input = event.target.closest('input[name="modelChoice"]');
  if (!input || state.modelApplying) return;
  state.modelDraft.modelId = input.value;
  state.modelError = "";
  renderModelList();
  updateModelHint();
}

function onModelFieldInput(event) {
  const control = event.target.closest("[data-model-field]");
  if (!control) return;
  // Use the provider that actually owns the control. A delayed change event
  // from a previous tab or a removed password field must not write its value
  // into whichever provider happens to be open now.
  const providerId = control.dataset.modelProvider;
  const provider = providerDef(providerId);
  if (!provider || state.modelApplying || providerId !== state.modelDraft.providerId || !el.modelFields.contains(control)) return;
  const key = control.dataset.modelField;
  const value = control.type === "checkbox" ? control.checked : control.value;
  state.modelDraftConfigs[providerId] = { ...providerConfigFor(providerId), ...(state.modelDraftConfigs[providerId] || {}), [key]: value };
  state.providerConfigs[providerId] = defaultConfigForProvider(provider, { ...state.modelDraftConfigs[providerId] });
  persistProviderConfigs();
  if (providerId === state.activeModel.providerId) syncActiveModelTopbar();
  if (key === "apiKey") {
    syncModelKeyStatus(providerId);
  }
  state.modelError = "";
  if (providerId === "custom" && key === "modelsText") {
    const models = modelsForProvider("custom", state.modelDraftConfigs[providerId]);
    if (!models.some((model) => model.id === state.modelDraft.modelId)) state.modelDraft.modelId = models[0]?.id || "";
    renderModelList();
    updateModelHint();
  } else {
    updateModelHint();
  }
}

function onModelFieldClick(event) {
  const button = event.target.closest("[data-clear-provider-key]");
  if (!button || button.disabled || state.modelApplying) return;
  const providerId = button.dataset.clearProviderKey;
  const provider = providerDef(providerId);
  if (!provider || providerId !== state.modelDraft.providerId) return;
  // Clear the existing control in place. Re-rendering the whole form replaces
  // the password input, which lets the browser's password manager autofill the
  // saved key again; the resulting input event then writes the old key back.
  state.modelDraftConfigs[providerId] = defaultConfigForProvider(provider, { ...(state.modelDraftConfigs[providerId] || {}), apiKey: "" });
  state.providerConfigs[providerId] = defaultConfigForProvider(provider, { ...(state.providerConfigs[providerId] || {}), apiKey: "" });
  persistProviderConfigs();
  const keyInput = el.modelFields.querySelector('[data-model-field="apiKey"]');
  if (keyInput) keyInput.value = "";
  syncModelKeyStatus(providerId);
  if (providerId === state.activeModel.providerId) syncActiveModelTopbar();
  updateModelHint(`已清除 ${provider.name} 的 API Key；请重新填写后再生成。`, "success");
}

function validateModelDraft() {
  const providerId = state.modelDraft.providerId;
  const provider = providerDef(providerId);
  if (!provider) return "供应商不存在。";
  const config = state.modelDraftConfigs[providerId] || {};
  for (const field of provider.fields || []) {
    if (field.required && field.type !== "textarea" && !String(config[field.key] || "").trim()) {
      return `请填写「${field.label}」。`;
    }
  }
  const models = modelsForProvider(providerId, config);
  if (providerId === "custom") {
    if (models.length === 0) return "请至少填写一个模型 ID。";
    try {
      const parsed = new URL(String(config.baseUrl || "").trim());
      if (!["http:", "https:"].includes(parsed.protocol)) return "Base URL 只支持 http/https。";
    } catch {
      return "Base URL 格式无效，例如 https://api.openai.com/v1。";
    }
  }
  if (providerId === "kling" && !["cn", "sg"].includes(config.region || "cn")) return "请选择可灵接入地域。";
  if (!models.some((model) => model.id === state.modelDraft.modelId)) return "请选择一个可选模型。";
  return "";
}

function onModelKeyLinkClick() {
  const provider = providerDef(state.modelDraft.providerId);
  if (!provider?.keyUrl) return;
  window.open(provider.keyUrl, "_blank", "noopener,noreferrer");
}

function onApplyModel() {
  if (state.modelApplying || state.busy) return;
  state.modelApplying = true;
  const error = validateModelDraft();
  if (error) {
    state.modelApplying = false;
    state.modelError = error;
    updateModelHint(error, "error");
    const provider = providerDef(state.modelDraft.providerId);
    const config = state.modelDraftConfigs[state.modelDraft.providerId] || {};
    const missingField = (provider?.fields || []).find((field) => field.required && field.type !== "textarea" && !String(config[field.key] || "").trim());
    const firstInvalid = missingField
      ? document.getElementById(`modelField_${provider.id}_${missingField.key}`)
      : el.modelFields.querySelector("input:not([type=hidden]), select, textarea");
    firstInvalid?.focus();
    return;
  }
  const providerId = state.modelDraft.providerId;
  const provider = providerDef(providerId);
  const model = modelsForProvider(providerId, state.modelDraftConfigs[providerId]).find((item) => item.id === state.modelDraft.modelId);
  try {
    state.providerConfigs[providerId] = defaultConfigForProvider(provider, { ...state.modelDraftConfigs[providerId] });
    persistProviderConfigs();
    state.modelSelections[providerId] = state.modelDraft.modelId;
    state.activeModel = { providerId, modelId: state.modelDraft.modelId };
    rememberActiveSelection();
  } finally {
    state.modelApplying = false;
  }
  syncActiveModelTopbar();
  updateOptionControls();
  updateCandidateUI();
  updatePoseReferenceUI();
  closeModelManager();
  setStatus(`已切换生图模型为 ${provider.name} · ${model?.name || state.modelDraft.modelId}；只影响后续新提交。`, "success");
}

/* ── status / controls ───────────────────────────────────── */

function setStatus(message, mode = "") {
  const text = el.statusText.querySelector("span");
  text.textContent = message;
  el.statusText.classList.remove("is-success", "is-error", "is-running");
  if (mode) el.statusText.classList.add(`is-${mode}`);
}

function updateGenerateUI() {
  if (state.busy) {
    el.generateLabel.textContent = "正在织梦 · 请稍候";
    el.generateTrail.textContent = "PLEASE WAIT";
    return;
  }
  if (state.mode === "single") {
    if (state.candidateCount > 1) {
      el.generateLabel.textContent = `试镜 · 生成 ${state.candidateCount} 版候选`;
      el.generateTrail.textContent = `GENERATE ${state.candidateCount} →`;
    } else {
      el.generateLabel.textContent = "启幕 · 生成精灵图";
      el.generateTrail.textContent = "GENERATE →";
    }
    return;
  }
  const count = COMMISSION_TASKS[state.mode].filter((def) => (state.prompts[def.key] || "").trim()).length;
  el.generateLabel.textContent = count > 0
    ? `一键提交 · 批量生成 ${count} 项`
    : "一键提交 · 批量生成";
  el.generateTrail.textContent = count > 0 ? `SUBMIT ${count} →` : "SUBMIT →";
}

function updateTaskCounter() {
  const defs = COMMISSION_TASKS[state.mode];
  if (!defs) return;
  const count = defs.filter((def) => (state.prompts[def.key] || "").trim()).length;
  el.taskCounter.textContent = `已填写 ${count} / ${defs.length} · 空白项跳过`;
}

function updateOptionScopeNote() {
  el.optionScopeNote.textContent = state.mode === "single" ? "五项提示词选项" : "整批共用 · 五项提示词选项";
}

function setBusy(busy) {
  state.busy = busy;
  el.generateButton.disabled = busy;
  el.modeTabs.querySelectorAll("button").forEach((button) => { button.disabled = busy; });
  el.promptInput.disabled = busy;
  el.taskList.querySelectorAll("textarea").forEach((textarea) => { textarea.disabled = busy; });
  el.uploadRefButton.disabled = busy;
  el.replaceRefButton.disabled = busy;
  el.removeImageButton.disabled = busy;
  el.surpriseButton.disabled = busy;
  el.openModelManagerButton.disabled = busy;
  el.layoutGrid.querySelectorAll("button").forEach((button) => { button.disabled = busy; });
  const active = getActiveTask();
  if (active && active.status === "error") el.retryButton.disabled = busy;
  updateOptionControls();
  updateGenerateUI();
  updateStorageUI();
  updateCandidateUI();
}

function updateOptionControls() {
  const busy = state.busy;
  const layout = getGridLayout();
  const single = layout.frames === 1;
  const jpeg = state.options.outputFormat === "jpeg";
  const hasRef = hasReference();
  const active = activeModelInfo();
  const canRef = (active.capabilities.reference || 0) > 0;
  if (el.frameSizeInput) el.frameSizeInput.disabled = busy;
  el.uploadRefButton.disabled = busy || !canRef;
  el.replaceRefButton.disabled = busy || !canRef;
  el.layoutCanvasNote.textContent = `2K · ${layout.aspect} 请求画布`;

  el.layoutGrid.querySelectorAll("button[data-grid]").forEach((button) => {
    const active = button.dataset.grid === state.options.grid;
    button.classList.toggle("is-selected", active);
    button.setAttribute("aria-pressed", String(active));
    button.disabled = busy;
  });

  el.optionBar.querySelectorAll("button[data-loop]").forEach((button) => {
    const active = (button.dataset.loop === "true") === state.options.loopClosure;
    button.classList.toggle("is-on", active);
    button.setAttribute("aria-pressed", String(active));
    button.disabled = busy || single;
  });
  el.optionBar.querySelectorAll("button[data-format]").forEach((button) => {
    const active = button.dataset.format === state.options.outputFormat;
    button.classList.toggle("is-on", active);
    button.setAttribute("aria-pressed", String(active));
    button.disabled = busy;
  });
  el.optionBar.querySelectorAll("button[data-transparent]").forEach((button) => {
    const active = (button.dataset.transparent === "true") === state.options.transparent;
    button.classList.toggle("is-on", active);
    button.setAttribute("aria-pressed", String(active));
    button.disabled = busy || jpeg;
  });

  el.loopOption.classList.toggle("is-disabled", single);
  el.transparentOption.classList.toggle("is-disabled", jpeg);
  el.lowColorToggle.setAttribute("aria-pressed", String(state.options.lowColorFrames));
  el.lowColorToggle.disabled = busy;
  el.lowColorToggle.title = "选中后在提示词中追加：整张成片统一限制为不超过 30 色";
  el.lightingToggle.setAttribute("aria-pressed", String(state.options.matchReferenceLighting));
  el.lightingToggle.disabled = busy || !hasRef;
  el.lightingToggle.title = hasRef
    ? "选中后在提示词中追加：明暗、亮度与光向保持与参考图一致"
    : "请先上传参考图，再开启明暗一致";
  el.stabilizeToggle.setAttribute("aria-pressed", String(state.options.stabilizeMotion));
  el.stabilizeToggle.disabled = busy || jpeg || !state.options.transparent;
  el.stabilizeToggle.title = jpeg || !state.options.transparent
    ? "锚点稳定需要透明 PNG 的 alpha 通道；当前格式不适用"
    : "按透明轮廓的脚底落点与水平中位点对齐各帧；跳跃、翻滚或主动位移动作请关闭";

  let hint;
  let warn = false;
  if (hasRef && !canRef) {
    hint = `${active.modelName} 当前不支持参考图；请移除参考图或切换支持参考图的模型后再生成。`;
    warn = true;
  } else if (jpeg) {
    hint = "JPEG 无透明通道，透明底已关闭。";
    warn = true;
  } else if (!hasRef) {
    hint = canRef
      ? `当前模型：${active.modelName}；透明底由模型原生输出，上传参考图后可开启明暗一致。`
      : `当前模型：${active.modelName}；当前不支持参考图与双图姿态。`;
  } else {
    hint = "已选约束将追加到发送给 AI 的技术提示词，玩家原文保持不改写。";
  }
  el.optionHint.textContent = `✧ ${hint}`;
  el.optionHint.classList.toggle("is-warn", warn);
  updateOptionScopeNote();
  syncAllTaskControls();
}

/* ── modes & prompt drafts ───────────────────────────────── */

function onModeClick(event) {
  const button = event.target.closest("button[data-mode]");
  if (!button || button.disabled || state.busy) return;
  setMode(button.dataset.mode);
}

function setMode(mode, { silent = false } = {}) {
  if (!["single", "actions", "directions"].includes(mode)) return;
  if (state.busy && !silent) return;
  state.mode = mode;
  el.modeTabs.querySelectorAll("button[data-mode]").forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });
  consolePanel.classList.toggle("is-batch", mode !== "single");
  // Batch modes: the shared reference ticket sits above the enlarged brief list.
  // Single mode: reference stays below the prompt field, unchanged from before.
  consolePanel.insertBefore(inputTools, el.batchArea);
  setVisible(el.singleFields, mode === "single");
  setVisible(el.batchArea, mode !== "single");
  setVisible(el.sharedStageOptions, mode === "single");
  setVisible(el.singleFrameSizeRow, mode === "single");
  if (mode === "single") {
    el.promptInput.value = state.prompts.single;
    syncSingleFrameSizeControl();
    requestAnimationFrame(() => autoGrowTextarea(el.promptInput, 67, 170));
  } else {
    renderTaskList();
  }
  updateTaskCounter();
  updateOptionScopeNote();
  updateOptionControls();
  updateGenerateUI();
  updateCandidateUI();
  updatePoseReferenceUI();
  if (!silent) setStatus("就绪", "");
}

function makeTaskCheckbox(text, dataset = {}, title = "") {
  const label = document.createElement("label");
  label.className = "check-chip";
  if (title) label.title = title;
  const input = document.createElement("input");
  input.type = "checkbox";
  for (const [key, value] of Object.entries(dataset)) input.dataset[key] = value;
  if (dataset.optGrid !== undefined) input.value = dataset.optGrid;
  if (dataset.optFormat !== undefined) input.value = dataset.optFormat;
  const tick = document.createElement("span");
  tick.className = "tick";
  tick.setAttribute("aria-hidden", "true");
  const copy = document.createElement("span");
  copy.className = "check-text";
  copy.textContent = text;
  label.append(input, tick, copy);
  return label;
}

function makeOptionDivider() {
  const divider = document.createElement("span");
  divider.className = "opt-divider";
  divider.setAttribute("aria-hidden", "true");
  return divider;
}

function updateSingleFrameSizeState() {
  const input = el.frameSizeInput;
  if (!input) return { ok: false, text: "" };
  const result = parseFrameSize(input.value);
  state.options.frameSizeText = input.value;
  if (result.ok) state.options.frameSize = result.value;
  markFrameSizeInput(input, result.ok || input.value === "");
  if (el.frameSizeEcho) el.frameSizeEcho.textContent = result.ok ? String(result.value) : "—";
  return result;
}

function syncSingleFrameSizeControl() {
  if (!el.frameSizeInput) return;
  const text = frameSizeTextFor(state.options);
  el.frameSizeInput.value = text;
  el.frameSizeInput.disabled = state.busy;
  const result = parseFrameSize(text);
  markFrameSizeInput(el.frameSizeInput, result.ok || text === "");
  if (el.frameSizeEcho) el.frameSizeEcho.textContent = result.ok ? String(result.value) : "—";
}

function onSingleFrameSizeInput() {
  state.options.frameSizeCustom = true;
  updateSingleFrameSizeState();
}

function updateTaskFrameSizeState(key) {
  const card = el.taskList.querySelector(`.task-card[data-prompt-key="${key}"]`);
  const config = state.taskOptions[key];
  if (!card || !config) return { ok: false, text: "" };
  const input = card.querySelector("input[data-opt-size]");
  if (!input) return { ok: false, text: "" };
  const result = parseFrameSize(input.value);
  config.frameSizeText = input.value;
  if (result.ok) config.frameSize = result.value;
  markFrameSizeInput(input, result.ok || input.value === "");
  const echo = card.querySelector(`[data-size-echo="${key}"]`);
  if (echo) echo.textContent = result.ok ? String(result.value) : "—";
  return result;
}

function onTaskFrameSizeInput(event) {
  const input = event.target.closest("input[data-opt-size]");
  if (!input) return;
  const card = input.closest(".task-card");
  if (!card) return;
  const config = state.taskOptions[card.dataset.promptKey];
  if (config) config.frameSizeCustom = true;
  updateTaskFrameSizeState(card.dataset.promptKey);
}

function renderTaskList() {
  el.taskList.replaceChildren();
  if (state.mode === "single") return;
  const defs = COMMISSION_TASKS[state.mode];
  defs.forEach((def, index) => {
    const card = document.createElement("div");
    card.className = "task-card";
    card.dataset.promptKey = def.key;

    const head = document.createElement("div");
    head.className = "task-card-head";
    const order = document.createElement("span");
    order.className = "task-index";
    order.textContent = formatTwo(index + 1);
    const title = document.createElement("h3");
    title.className = "task-title";
    title.textContent = def.label;
    const taskState = document.createElement("span");
    taskState.className = "task-state";
    head.append(order, title, taskState);

    const textarea = document.createElement("textarea");
    textarea.className = "task-prompt";
    textarea.rows = 1;
    textarea.placeholder = def.placeholder;
    textarea.spellcheck = false;
    textarea.dataset.promptKey = def.key;
    textarea.setAttribute("aria-label", `${def.label} 提示词`);
    textarea.value = state.prompts[def.key] || "";

    const filled = Boolean(textarea.value.trim());
    card.classList.toggle("is-filled", filled);
    taskState.textContent = filled ? "已填写" : "待填写";

    textarea.addEventListener("input", () => {
      state.prompts[def.key] = textarea.value;
      const hasValue = Boolean(textarea.value.trim());
      card.classList.toggle("is-filled", hasValue);
      taskState.textContent = hasValue ? "已填写" : "待填写";
      autoGrowTextarea(textarea, 43, 170);
      updateTaskCounter();
      updateGenerateUI();
    });
    textarea.addEventListener("focus", () => { state.lastFocusedTaskKey = def.key; });

    const guideRow = document.createElement("div");
    guideRow.className = "task-guide-row";
    const guideLabel = document.createElement("span");
    guideLabel.className = "opt-group-label";
    guideLabel.textContent = "动作参考";
    const guideSelect = document.createElement("select");
    guideSelect.className = "task-guide-select";
    guideSelect.dataset.guideFor = def.key;
    guideSelect.setAttribute("aria-label", `${def.label} 动作参考`);
    const guideApply = document.createElement("button");
    guideApply.type = "button";
    guideApply.className = "task-guide-apply";
    guideApply.dataset.guideFor = def.key;
    guideApply.textContent = "套用";
    const guideLibrary = document.createElement("button");
    guideLibrary.type = "button";
    guideLibrary.className = "task-guide-library";
    guideLibrary.dataset.guideFor = def.key;
    guideLibrary.textContent = "参考库 ↗";
    guideLibrary.title = "打开参考动作库，查看姿态与节奏";
    guideRow.append(guideLabel, guideSelect, guideApply, guideLibrary);
    const guideHint = document.createElement("p");
    guideHint.className = "task-guide-hint";
    guideHint.dataset.guideHint = def.key;
    const poseStatus = document.createElement("div");
    poseStatus.className = "task-pose-status pose-attachment hidden";
    poseStatus.dataset.poseStatus = def.key;
    populateTaskGuideSelect(guideSelect, def.key);

    const options = document.createElement("div");
    options.className = "task-options";
    options.setAttribute("role", "group");
    options.setAttribute("aria-label", `${def.label} 独立选项`);

    const rowOne = document.createElement("div");
    rowOne.className = "task-option-row";
    const gridLabel = document.createElement("span");
    gridLabel.className = "opt-group-label";
    gridLabel.textContent = "画幅";
    rowOne.appendChild(gridLabel);
    for (const [value, text, title] of [
      ["1x1", "1×1 单图", "1×1 单图 · 1 帧"],
      ["2x2", "2×2 四宫格", "2×2 四宫格 · 4 格"],
      ["2x3", "2×3 六格横幅", "2×3 六格 · 6 帧（2 行×3 列）"],
      ["2x4", "2×4 八格横幅", "2×4 八格 · 8 帧（2 行×4 列）"],
      ["3x3", "3×3 九宫格", "3×3 九宫格 · 9 格"]
    ]) {
      rowOne.appendChild(makeTaskCheckbox(text, { optGrid: value }, title));
    }
    rowOne.appendChild(makeOptionDivider());
    rowOne.appendChild(makeTaskCheckbox(
      "首尾帧相同",
      { optBool: "loopClosure" },
      "勾选后末格复制首格，循环播放；1×1 不可用"
    ));

    const rowTwo = document.createElement("div");
    rowTwo.className = "task-option-row";
    const formatLabel = document.createElement("span");
    formatLabel.className = "opt-group-label";
    formatLabel.textContent = "格式";
    rowTwo.appendChild(formatLabel);
    rowTwo.appendChild(makeTaskCheckbox("PNG", { optFormat: "png" }, "PNG，可保留透明通道"));
    rowTwo.appendChild(makeTaskCheckbox("JPEG", { optFormat: "jpeg" }, "JPEG 无透明通道，会关闭这一项的透明底"));
    rowTwo.appendChild(makeOptionDivider());
    rowTwo.appendChild(makeTaskCheckbox(
      "透明底",
      { optBool: "transparent" },
      "透明底由 Nano Banana 3 原生输出；JPEG 下不可用"
    ));
    rowTwo.appendChild(makeTaskCheckbox(
      "低色帧动画 ≤30 色",
      { optBool: "lowColorFrames" },
      "勾选后追加提示词：整张成片不超过 30 种颜色，所有帧共用统一色板"
    ));
    rowTwo.appendChild(makeTaskCheckbox(
      "明暗与原图一致",
      { optBool: "matchReferenceLighting" },
      "亮度、曝光、对比度与光向保持与参考图一致；需先上传参考图"
    ));
    rowTwo.appendChild(makeOptionDivider());
    rowTwo.appendChild(makeTaskCheckbox(
      "锚点稳定",
      { optBool: "stabilizeMotion" },
      "按透明脚底落点对齐各帧；需要透明 PNG，跳跃/翻滚/主动位移动作请关闭"
    ));

    const sizeRow = document.createElement("div");
    sizeRow.className = "task-option-row task-size-row";
    const sizeLabel = document.createElement("span");
    sizeLabel.className = "opt-group-label";
    sizeLabel.textContent = "单帧尺寸";
    const sizeInput = document.createElement("input");
    sizeInput.type = "number";
    sizeInput.className = "frame-size-input task-frame-size-input";
    sizeInput.dataset.optSize = "frameSize";
    sizeInput.min = String(MIN_FRAME_SIZE);
    sizeInput.max = String(MAX_FRAME_SIZE);
    sizeInput.step = "1";
    sizeInput.inputMode = "numeric";
    sizeInput.autocomplete = "off";
    sizeInput.value = frameSizeTextFor(state.taskOptions[def.key]);
    sizeInput.setAttribute("aria-label", `${def.label} 单帧画布边长 n`);
    sizeInput.title = `最终每格严格为 n×n 像素；1×1 默认 ${SINGLE_FRAME_DEFAULT_SIZE}，其他画幅默认 ${DEFAULT_FRAME_SIZE}，范围 ${MIN_FRAME_SIZE}–${MAX_FRAME_SIZE}`;
    const sizeUnit = document.createElement("span");
    sizeUnit.className = "frame-size-unit";
    const sizeEcho = document.createElement("span");
    sizeEcho.dataset.sizeEcho = def.key;
    const initialSize = parseFrameSize(sizeInput.value);
    sizeEcho.textContent = initialSize.ok ? String(initialSize.value) : "—";
    sizeUnit.append(document.createTextNode("× "), sizeEcho, document.createTextNode(" px"));
    sizeRow.append(sizeLabel, sizeInput, sizeUnit);

    options.append(rowOne, rowTwo, sizeRow);
    card.append(head, textarea, guideRow, guideHint, poseStatus, options);
    el.taskList.appendChild(card);
    updateTaskGuideHint(def.key);
    updatePoseReferenceUI();
    syncTaskCardControls(card, def.key);
    requestAnimationFrame(() => autoGrowTextarea(textarea, 43, 170));
  });
  updateTaskCounter();
  updateGenerateUI();
}

function syncAllTaskControls() {
  el.taskList.querySelectorAll(".task-card").forEach((card) => {
    syncTaskCardControls(card, card.dataset.promptKey);
  });
}

function syncTaskCardControls(card, key) {
  const config = state.taskOptions[key];
  if (!card || !config) return;
  const busy = state.busy;
  const hasRef = hasReference();
  const sizeInput = card.querySelector("input[data-opt-size]");
  if (sizeInput) {
    const text = frameSizeTextFor(config);
    sizeInput.value = text;
    sizeInput.disabled = busy;
    const parsed = parseFrameSize(text);
    markFrameSizeInput(sizeInput, parsed.ok || text === "");
    const echo = card.querySelector(`[data-size-echo="${key}"]`);
    if (echo) echo.textContent = parsed.ok ? String(parsed.value) : "—";
  }

  card.querySelectorAll("input[data-opt-grid]").forEach((input) => {
    input.checked = input.value === config.grid;
    input.disabled = busy;
  });
  card.querySelectorAll("input[data-opt-format]").forEach((input) => {
    input.checked = input.value === config.outputFormat;
    input.disabled = busy;
  });

  const loop = card.querySelector('input[data-opt-bool="loopClosure"]');
  if (loop) {
    loop.checked = config.loopClosure;
    loop.disabled = busy || config.grid === "1x1";
  }
  const transparent = card.querySelector('input[data-opt-bool="transparent"]');
  if (transparent) {
    transparent.checked = config.transparent;
    transparent.disabled = busy || config.outputFormat === "jpeg";
  }
  const lowColor = card.querySelector('input[data-opt-bool="lowColorFrames"]');
  if (lowColor) {
    lowColor.checked = config.lowColorFrames;
    lowColor.disabled = busy;
  }
  const lighting = card.querySelector('input[data-opt-bool="matchReferenceLighting"]');
  if (lighting) {
    lighting.checked = config.matchReferenceLighting;
    lighting.disabled = busy || !hasRef;
    const label = lighting.closest("label");
    if (label) {
      label.title = hasRef
        ? "亮度、曝光、对比度与光向保持与参考图一致"
        : "请先在上方上传参考图，再为这一项开启明暗一致";
    }
  }
  const stabilize = card.querySelector('input[data-opt-bool="stabilizeMotion"]');
  if (stabilize) {
    stabilize.checked = config.stabilizeMotion;
    stabilize.disabled = busy || config.outputFormat === "jpeg" || !config.transparent;
    const label = stabilize.closest("label");
    if (label) {
      label.title = stabilize.disabled
        ? "锚点稳定需要透明 PNG 的 alpha 通道；当前格式不适用"
        : "按脚底落点对齐各帧；跳跃、翻滚或主动位移动作请关闭";
    }
  }
  card.querySelectorAll(".check-chip input").forEach((input) => {
    const label = input.closest(".check-chip");
    if (label) label.classList.toggle("is-disabled", input.disabled);
  });
}

function onTaskOptionChange(event) {
  const input = event.target.closest("input[data-opt-grid], input[data-opt-format], input[data-opt-bool]");
  if (!input) return;
  const card = input.closest(".task-card");
  if (!card) return;
  const key = card.dataset.promptKey;
  const config = state.taskOptions[key];
  if (!config) return;
  if (state.busy) {
    syncTaskCardControls(card, key);
    return;
  }

  if (input.dataset.optGrid !== undefined) {
    // Checkbox styling, single-choice behavior: the selected layout cannot be
    // unchecked into an empty state.
    if (!input.checked) {
      syncTaskCardControls(card, key);
      return;
    }
    config.grid = input.value;
    if (config.grid === "1x1") config.loopClosure = false;
    applyDefaultFrameSize(config);
  } else if (input.dataset.optFormat !== undefined) {
    if (!input.checked) {
      syncTaskCardControls(card, key);
      return;
    }
    const nextFormat = input.value;
    if (nextFormat === "jpeg") {
      if (config.outputFormat === "png") config.lastPngTransparent = config.transparent;
      config.outputFormat = "jpeg";
      config.transparent = false;
    } else {
      config.outputFormat = "png";
      config.transparent = config.lastPngTransparent !== false;
    }
  } else {
    const field = input.dataset.optBool;
    if (field === "loopClosure") {
      config.loopClosure = config.grid === "1x1" ? false : input.checked;
    } else if (field === "transparent") {
      if (config.outputFormat === "jpeg") {
        config.transparent = false;
      } else {
        config.transparent = input.checked;
        config.lastPngTransparent = config.transparent;
      }
    } else if (field === "lowColorFrames") {
      config.lowColorFrames = input.checked;
    } else if (field === "matchReferenceLighting") {
      config.matchReferenceLighting = hasReference() ? input.checked : false;
    } else if (field === "stabilizeMotion") {
      config.stabilizeMotion = input.checked && config.outputFormat !== "jpeg" && config.transparent;
    }
  }
  syncTaskCardControls(card, key);
}

function onPromptInput() {
  state.prompts.single = el.promptInput.value;
  autoGrowTextarea(el.promptInput, 67, 170);
  updateGenerateUI();
}

function onSurprise() {
  if (state.busy) return;
  const value = RANDOM_SUBJECTS[Math.floor(Math.random() * RANDOM_SUBJECTS.length)];
  if (state.mode === "single") {
    el.promptInput.value = value;
    el.promptInput.dispatchEvent(new Event("input", { bubbles: true }));
    el.promptInput.focus();
    el.promptInput.setSelectionRange(value.length, value.length);
  } else {
    const defs = COMMISSION_TASKS[state.mode];
    const knownKey = defs.some((def) => def.key === state.lastFocusedTaskKey) ? state.lastFocusedTaskKey : null;
    const targetKey = knownKey
      || defs.find((def) => !(state.prompts[def.key] || "").trim())?.key
      || defs[0].key;
    const target = el.taskList.querySelector(`textarea[data-prompt-key="${targetKey}"]`);
    if (!target) return;
    target.value = value;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    target.focus();
    target.setSelectionRange(value.length, value.length);
  }
  setStatus("灵感已填入，可继续修改。", "");
}

/* ── reference image ─────────────────────────────────────── */

function hasReference() {
  return Boolean(state.referenceImageDataUrl);
}

function updateReferenceUI() {
  const hasRef = hasReference();
  setVisible(el.refTicket, hasRef);
  setVisible(el.uploadRefButton, !hasRef);
  if (hasRef) {
    el.refThumbImg.src = state.referenceImageDataUrl;
    el.refFileName.textContent = state.referenceFileName || "参考图";
    el.refTicket.title = state.referenceFileName || "参考图";
  } else {
    el.refThumbImg.removeAttribute("src");
    el.refFileName.textContent = "";
    el.refTicket.removeAttribute("title");
  }
}

function openFilePicker() {
  if (state.busy) return;
  el.imageFileInput.click();
}

async function onImageSelected() {
  const file = el.imageFileInput.files?.[0];
  el.imageFileInput.value = "";
  if (!file) return;
  const active = activeModelInfo();
  if ((active.capabilities.reference || 0) < 1) {
    setStatus(`${active.modelName} 当前不支持参考图，请切换支持参考图的模型后再上传。`, "error");
    return;
  }
  if (!ALLOWED_REFERENCE_TYPES.has(file.type)) {
    setStatus("参考图仅支持 PNG / JPG / WebP。", "error");
    return;
  }
  if (file.size > MAX_REFERENCE_BYTES) {
    setStatus(`参考图不能超过 ${MAX_REFERENCE_BYTES / 1024 / 1024} MB。`, "error");
    return;
  }
  const readSeq = ++state.referenceReadSeq;
  setStatus("正在读取参考图…", "");
  try {
    const dataUrl = await fileToDataUrl(file);
    if (readSeq !== state.referenceReadSeq) return;
    state.referenceImageDataUrl = dataUrl;
    state.referenceFileName = file.name;
    updateReferenceUI();
    updateOptionControls();
    setStatus("参考图已就绪；生成时随请求内嵌发送，不会单独上传。", "success");
  } catch (error) {
    if (readSeq === state.referenceReadSeq) setStatus(`读取参考图失败：${error.message}`, "error");
  }
}

function onRemoveImage() {
  if (state.busy) return;
  state.referenceReadSeq += 1;
  state.referenceImageDataUrl = "";
  state.referenceFileName = "";
  if (state.options.matchReferenceLighting) state.options.matchReferenceLighting = false;
  for (const config of Object.values(state.taskOptions)) config.matchReferenceLighting = false;
  state.poseReferences = {};
  updateReferenceUI();
  updateOptionControls();
  updatePoseReferenceUI();
  setStatus("已移除角色参考图，同时清空已附加的姿态参考图。", "");
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("File read failed"));
    reader.readAsDataURL(file);
  });
}

/* ── five shared prompt options ──────────────────────────── */

function onLayoutClick(event) {
  const button = event.target.closest("button[data-grid]");
  if (!button || button.disabled || state.busy) return;
  if (!GRID_LAYOUTS[button.dataset.grid]) return;
  state.options.grid = button.dataset.grid;
  applyDefaultFrameSize(state.options);
  updateOptionControls();
  syncSingleFrameSizeControl();
}

function onOptionClick(event) {
  const button = event.target.closest("button");
  if (!button || button.disabled || state.busy) return;
  if (button.dataset.loop !== undefined) {
    if (getGridLayout().frames === 1) return;
    state.options.loopClosure = button.dataset.loop === "true";
  } else if (button.dataset.format !== undefined) {
    setFormatOption(button.dataset.format);
    return;
  } else if (button.dataset.transparent !== undefined) {
    if (state.options.outputFormat === "jpeg") return;
    state.options.transparent = button.dataset.transparent === "true";
    state.lastPngTransparent = state.options.transparent;
  }
  updateOptionControls();
}

function setFormatOption(value) {
  if (value === "jpeg") {
    if (state.options.outputFormat === "png") state.lastPngTransparent = state.options.transparent;
    state.options.outputFormat = "jpeg";
    state.options.transparent = false;
  } else {
    state.options.outputFormat = "png";
    state.options.transparent = state.lastPngTransparent;
  }
  updateOptionControls();
}

/* ── submit / queue / task execution ─────────────────────── */

function collectDrafts() {
  if (state.mode === "single") {
    const prompt = el.promptInput.value;
    state.prompts.single = prompt;
    if (!prompt.trim()) {
      return { error: "请先写下你的演出构想。", focus: el.promptInput };
    }
    const frameSizeResult = parseFrameSize(el.frameSizeInput?.value ?? "");
    updateSingleFrameSizeState();
    if (!frameSizeResult.ok) {
      return {
        error: `单帧尺寸 n 必须是 ${MIN_FRAME_SIZE}–${MAX_FRAME_SIZE} 的整数（单位 px）。`,
        focus: el.frameSizeInput
      };
    }
    return {
      tasks: [{
        key: "single",
        label: "单个委托",
        prompt,
        poseReference: state.poseReferences.single || null,
        config: {
          grid: state.options.grid,
          frameSize: frameSizeResult.value,
          loopClosure: state.options.loopClosure,
          outputFormat: state.options.outputFormat,
          transparent: state.options.transparent,
          lowColorFrames: state.options.lowColorFrames,
          matchReferenceLighting: state.options.matchReferenceLighting,
          stabilizeMotion: state.options.stabilizeMotion
        }
      }]
    };
  }

  const defs = COMMISSION_TASKS[state.mode];
  for (const def of defs) {
    const textarea = el.taskList.querySelector(`textarea[data-prompt-key="${def.key}"]`);
    if (textarea) state.prompts[def.key] = textarea.value;
  }
  const chosen = defs
    .filter((def) => (state.prompts[def.key] || "").trim())
    .map((def) => ({
      key: def.key,
      label: def.label,
      prompt: state.prompts[def.key],
      poseReference: state.poseReferences[def.key] || null,
      config: { ...state.taskOptions[def.key] }
    }));
  if (chosen.length === 0) {
    const first = el.taskList.querySelector("textarea");
    return { error: "请至少填写一项委托的提示词；空白项会自动跳过。", focus: first };
  }
  for (const task of chosen) {
    const card = el.taskList.querySelector(`.task-card[data-prompt-key="${task.key}"]`);
    const frameSizeInput = card?.querySelector("input[data-opt-size]");
    const frameSizeResult = parseFrameSize(frameSizeInput?.value ?? "");
    updateTaskFrameSizeState(task.key);
    if (!frameSizeResult.ok) {
      return {
        error: `「${task.label}」的单帧尺寸 n 必须是 ${MIN_FRAME_SIZE}–${MAX_FRAME_SIZE} 的整数（单位 px）。`,
        focus: frameSizeInput
      };
    }
    task.config.frameSize = frameSizeResult.value;
  }
  return { tasks: chosen };
}

async function onGenerate() {
  if (state.busy) return;
  if (state.tasks.some((task) => task.reviewCandidate)) {
    setStatus("当前有多版候选待审，请先点击“采用当前版”或“放弃本批候选”。", "error");
    return;
  }
  const engine = activeModelInfo();
  const providerConfig = providerConfigFor(engine.providerId);
  const apiKey = String(providerConfig.apiKey || "").trim();
  if (!apiKey) {
    const message = `尚未配置 ${engine.provider.name} 的 ${primaryKeyFieldFor(engine.providerId)}。请填写后点击“设为生图模型”。`;
    setStatus(message, "error");
    openModelManager({ error: message, focusField: "apiKey" });
    return;
  }
  if (engine.providerId === "custom") {
    const customError = (() => {
      try {
        const parsed = new URL(String(providerConfig.baseUrl || "").trim());
        if (!["http:", "https:"].includes(parsed.protocol)) return "自定义 Base URL 只支持 http/https。";
      } catch {
        return "自定义供应商缺少有效的 Base URL，请点顶部“生图引擎”补全配置。";
      }
      if (!parseCustomModels(providerConfig.modelsText).includes(engine.modelId)) return "自定义模型列表里没有当前选中的模型，请重新选择。";
      return "";
    })();
    if (customError) {
      setStatus(customError, "error");
      const baseUrlMissing = !String(providerConfig.baseUrl || "").trim();
      const modelsMissing = parseCustomModels(providerConfig.modelsText).length === 0;
      openModelManager({
        error: customError,
        focusField: baseUrlMissing ? "baseUrl" : modelsMissing ? "modelsText" : ""
      });
      return;
    }
  }
  const collected = collectDrafts();
  if (collected.error) {
    setStatus(collected.error, "error");
    collected.focus?.focus();
    return;
  }
  if (collected.tasks.some((task) => task.poseReference) && !state.referenceImageDataUrl) {
    setStatus("姿态参考图必须配合第一张角色参考图使用；请先上传角色立绘。", "error");
    return;
  }
  if (state.referenceImageDataUrl && (engine.capabilities.reference || 0) < 1) {
    setStatus(`${engine.modelName} 当前不支持参考图；请移除参考图或切换模型。`, "error");
    return;
  }
  if (collected.tasks.some((task) => task.poseReference) && engine.capabilities.poseReference !== true) {
    setStatus(`${engine.modelName} 当前不支持姿态参考图；请移除姿态图或切换模型。`, "error");
    return;
  }

  const batchId = makeId("batch");
  const referenceImageDataUrl = state.referenceImageDataUrl || "";
  const candidateMode = state.mode === "single" && state.candidateCount > 1;
  const sourceDrafts = candidateMode
    ? Array.from({ length: state.candidateCount }, (_, index) => ({
      ...collected.tasks[0],
      label: `候选 ${index + 1}`,
      reviewCandidate: true
    }))
    : collected.tasks;
  const newTasks = [];
  for (const [index, draft] of sourceDrafts.entries()) {
    const config = draft.config;
    let poseReferenceDataUrl = "";
    if (draft.poseReference) {
      try {
        poseReferenceDataUrl = await buildPoseGuideSheet(draft.poseReference, config);
      } catch (error) {
        setStatus(`姿态参考图处理失败：${error.message || String(error)}`, "error");
        return;
      }
    }
    newTasks.push({
      id: `${batchId}-${index}-${draft.key}`,
      batchId,
      index,
      key: draft.key,
      label: draft.label,
      prompt: draft.prompt,
      reviewCandidate: Boolean(draft.reviewCandidate),
      poseReference: draft.poseReference || null,
      grid: config.grid,
      status: "queued",
      error: "",
      request: {
        providerId: engine.providerId,
        providerName: engine.provider.name,
        modelId: engine.modelId,
        modelName: engine.modelName,
        grid: config.grid,
        frameSize: config.frameSize,
        loopClosure: config.loopClosure,
        outputFormat: config.outputFormat,
        transparent: config.transparent,
        lowColorFrames: config.lowColorFrames,
        matchReferenceLighting: config.matchReferenceLighting,
        stabilizeMotion: config.stabilizeMotion,
        poseReferenceDataUrl,
        referenceImageDataUrl
      },
      result: null
    });
  }

  const previousTasks = state.tasks;
  state.previousTasks = previousTasks;
  state.previousActiveTabId = state.activeTabId;
  state.tasks = newTasks;
  state.activeTabId = newTasks[0].id;
  state.renderedResultUid = null;
  state.renderedActiveId = null;
  setBusy(true);
  renderTabs();
  updateStatusChip();
  refreshActivePanel();
  setStatus(
    newTasks.length === 1 ? "已提交委托，准备开始生成…" : `已一键提交 ${newTasks.length} 项委托，准备批量生成…`,
    "running"
  );

  let succeeded = 0;
  let lastError = "";
  let rolledBack = false;
  try {
    for (let index = 0; index < newTasks.length; index += 1) {
      const task = newTasks[index];
      task.status = "generating";
      task.startedAt = Date.now();
      renderTabs();
      updateStatusChip();
      if (getActiveTask()?.id === task.id) refreshActivePanel();
      setStatus(
        newTasks.length === 1
          ? "正在生成精灵图，请保持页面开启…"
          : `正在生成「${task.label}」 ${index + 1} / ${newTasks.length}…`,
        "running"
      );
      const ok = await executeTaskRequest(task, apiKey);
      if (ok) succeeded += 1;
      else lastError = task.error;
      renderTabs();
      updateStatusChip();
      if (getActiveTask()?.id === task.id) refreshActivePanel();
    }

    if (succeeded === 0 && previousTasks.length > 0 && newTasks.length === 1) {
      // Same safety rule as the original single-result flow: a failed new run
      // must not destroy the previous preview.
      state.tasks = previousTasks;
      state.activeTabId = previousTasks.some((task) => task.id === state.previousActiveTabId)
        ? state.previousActiveTabId
        : previousTasks[0]?.id || null;
      rolledBack = true;
    } else {
      revokeTaskUrls(previousTasks);
    }
    state.previousTasks = [];
    state.previousActiveTabId = null;
    state.renderedResultUid = null;
    state.renderedActiveId = null;
    setBusy(false);
    renderTabs();
    updateStatusChip();
    refreshActivePanel();

    if (rolledBack) {
      setStatus(`本次生成失败：${lastError || "未知错误"}（已保留上一份成片）`, "error");
    } else if (newTasks.length > 1) {
      if (succeeded === newTasks.length) {
        setStatus(`全部完成：${succeeded} 项成片已生成，可在右侧切换页签查看与下载。`, "success");
      } else if (succeeded > 0) {
        setStatus(`批量完成：成功 ${succeeded} 项，失败 ${newTasks.length - succeeded} 项；失败项可切换页签重试。`, "error");
      } else {
        setStatus(`本批 ${newTasks.length} 项均生成失败，可切换失败页签查看原因并重试。`, "error");
      }
    } else {
      const task = newTasks[0];
      if (succeeded > 0 && task.result) {
        setStatus(`完成！${formatLabel(task.result)} 已生成，可下载。`, "success");
      } else {
        setStatus(`生成失败：${task.error || lastError || "未知错误"}`, "error");
      }
    }
    if (succeeded > 0) {
      const unsaved = newTasks.filter((task) => task.result && !task.reviewCandidate && !task.result.persisted);
      if (unsaved.length > 0) {
        const detail = unsaved[0].result.persistenceError || "浏览器本机保存失败";
        setStorageNotice(`本次 ${unsaved.length} 项成片已成功生成，但没有保存到浏览器：${detail}。当前页面仍可预览和下载，刷新后会消失。`);
        setStatus(`成片已生成，但有 ${unsaved.length} 项未能保存到浏览器；请立即下载，刷新后会消失。`, "error");
      } else {
        setStorageNotice("");
        updateStorageUI();
      }
    }
    if (newTasks.some((task) => task.reviewCandidate) && newTasks.some((task) => task.status === "success")) {
      setStatus(`候选已生成：${succeeded} 版可审。尚未写入历史；请切换页签查看、质检，再点“采用当前版”或“放弃本批候选”。`, "success");
    }
  } catch (error) {
    state.busy = false;
    setBusy(false);
    renderTabs();
    updateStatusChip();
    refreshActivePanel();
    setStatus(`生成流程中断：${error.message || String(error)}`, "error");
  }
}

function encodeProviderConfig(config) {
  try {
    return btoa(unescape(encodeURIComponent(JSON.stringify({ apiKey: config.apiKey || "", region: config.region || "", baseUrl: config.baseUrl || "" }))));
  } catch {
    return "";
  }
}

async function executeTaskRequest(task, apiKey) {
  try {
    const snapshot = task.request;
    const providerId = snapshot.providerId || "302";
    const engineConfig = providerConfigFor(providerId);
    if (apiKey && providerId === (state.activeModel?.providerId || "302")) engineConfig.apiKey = apiKey;
    const payload = {
      provider: providerId,
      model: snapshot.modelId || "nano-banana-3",
      prompt: task.prompt,
      grid: snapshot.grid,
      frameSize: snapshot.frameSize ?? null,
      loopClosure: snapshot.loopClosure,
      outputFormat: snapshot.outputFormat,
      transparent: snapshot.transparent,
      lowColorFrames: snapshot.lowColorFrames,
      matchReferenceLighting: snapshot.matchReferenceLighting,
      stabilizeMotion: snapshot.stabilizeMotion
    };
    if (snapshot.referenceImageDataUrl) payload.referenceImageDataUrl = snapshot.referenceImageDataUrl;
    if (snapshot.poseReferenceDataUrl) payload.poseReferenceDataUrl = snapshot.poseReferenceDataUrl;

    const headers = { "Content-Type": "application/json" };
    if (providerId === "302") headers["x-302-key"] = String(engineConfig.apiKey || "");
    else headers["x-provider-config"] = encodeProviderConfig(engineConfig);
    const data = await callJson("/api/generate", {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });
    if (!data || typeof data.finalImageBase64 !== "string" || !data.finalImageBase64) {
      throw new Error("服务端没有返回最终图片数据。");
    }

    const resultLayout = getGridLayout(snapshot.grid);
    const resultMime = data.finalMime || "image/png";
    const resultFormat = data.metadata?.format || (resultMime === "image/jpeg" ? "jpeg" : "png");
    const resultLoopClosed = Boolean(data.metadata?.loopClosed);
    const loaded = await decodeFinalSheet(data.finalImageBase64, resultMime, resultLayout, resultLoopClosed);
    const previousUrl = task.result?.finalSheetUrl;
    if (previousUrl) URL.revokeObjectURL(previousUrl);

    const recordId = makeId("result");
    task.result = {
      uid: ++state.resultSeq,
      recordId,
      promptOriginal: typeof data.promptOriginal === "string" ? data.promptOriginal : task.prompt,
      metadata: data.metadata || null,
      image: loaded.image,
      finalSheetBlob: loaded.blob,
      finalSheetUrl: loaded.url,
      format: resultFormat,
      mime: resultMime,
      loopClosed: resultLoopClosed,
      fileName: data.fileName || `sprite-${resultLayout.key}.${resultFormat === "jpeg" ? "jpg" : "png"}`,
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
      playIndex: 0,
      playing: true,
      lastTick: 0,
      completedAt: Date.now(),
      candidatePending: Boolean(task.reviewCandidate),
      persisted: false,
      storedRecord: null,
      persistenceError: ""
    };
    task.status = "success";
    task.error = "";
    task.completedAt = task.result.completedAt;
    if (task.reviewCandidate) {
      task.result.persisted = false;
      task.result.candidatePending = true;
    } else {
      await persistTaskResult(task);
      addHistory(task);
    }
    return true;
  } catch (error) {
    task.status = "error";
    task.error = error.message || String(error);
    return false;
  }
}

async function onRetry() {
  if (state.busy) return;
  const task = getActiveTask();
  if (!task || task.status !== "error") return;
  const providerId = task.request?.providerId || "302";
  const provider = providerDef(providerId);
  const config = providerConfigFor(providerId);
  const apiKey = String(config.apiKey || "").trim();
  if (!apiKey) {
    const message = `该任务使用的 ${provider?.name || providerId} 尚未配置 ${primaryKeyFieldFor(providerId)}。请在“生图模型”中补全后重试。`;
    setStatus(message, "error");
    openModelManager({ providerId, modelId: task.request?.modelId || "", error: message, focusField: "apiKey" });
    return;
  }
  setBusy(true);
  task.status = "generating";
  task.error = "";
  task.startedAt = Date.now();
  renderTabs();
  updateStatusChip();
  refreshActivePanel();
  setStatus(`正在重试「${task.label}」，请保持页面开启…`, "running");
  try {
    const ok = await executeTaskRequest(task, apiKey);
    state.busy = false;
    setBusy(false);
    renderTabs();
    updateStatusChip();
    refreshActivePanel();
    if (ok && task.reviewCandidate) setStatus(`「${task.label}」重试成功，仍是待审候选；尚未写入历史。`, "success");
    else if (ok) setStatus(`「${task.label}」重试成功，成片已生成。`, "success");
    else setStatus(`「${task.label}」仍然失败：${task.error}`, "error");
    if (ok && task.result && !task.reviewCandidate && !task.result.persisted) {
      setStorageNotice(`「${task.label}」已生成但没有保存到浏览器：${task.result.persistenceError}。请立即下载，刷新后会消失。`);
      setStatus(`「${task.label}」重试成功，但未能保存到浏览器；请立即下载。`, "error");
    } else if (ok) {
      setStorageNotice("");
      updateStorageUI();
    }
  } catch (error) {
    state.busy = false;
    task.status = "error";
    task.error = error.message || String(error);
    setBusy(false);
    renderTabs();
    updateStatusChip();
    refreshActivePanel();
    setStatus(`重试失败：${task.error}`, "error");
  }
}

/* ── tabs / header chip ──────────────────────────────────── */

function getDoneChipText(task) {
  const layout = getGridLayout(task.grid);
  if (layout.frames === 1) return "已成片 · 单帧";
  if (task.result?.loopClosed) return `已成片 · ${layout.frames} 格 / ${layout.frames - 1} 帧循环`;
  return `已成片 · ${layout.frames} 帧序列`;
}

function updateStatusChip() {
  let variant = "is-idle";
  let text = "等待首映";
  const tasks = state.tasks;
  if (tasks.length === 1) {
    const task = tasks[0];
    if (task.status === "success") {
      variant = "";
      text = getDoneChipText(task);
    } else if (task.status === "error") {
      variant = "is-error";
      text = "生成失败";
    } else {
      variant = "is-running";
      text = "生成中…";
    }
  } else if (tasks.length > 1) {
    const success = tasks.filter((task) => task.status === "success").length;
    const failed = tasks.filter((task) => task.status === "error").length;
    const pending = tasks.filter((task) => task.status === "queued" || task.status === "generating").length;
    if (pending > 0) {
      variant = "is-running";
      text = `批量生成中 ${success + failed} / ${tasks.length}`;
    } else if (success === tasks.length) {
      variant = "";
      text = `已成片 · ${tasks.length} 项`;
    } else if (success === 0) {
      variant = "is-error";
      text = `${tasks.length} 项生成失败`;
    } else {
      variant = "is-partial";
      text = `完成 ${success} / ${tasks.length} · ${failed} 项失败`;
    }
  }
  el.statusChip.className = `status-chip${variant ? ` ${variant}` : ""}`;
  el.statusChipText.textContent = text;
}

function renderTabs() {
  const multiple = state.tasks.length > 1;
  setVisible(el.resultTabs, multiple);
  el.resultTabs.replaceChildren();
  if (!multiple) return;
  for (const task of state.tasks) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `result-tab state-${task.status}${task.id === state.activeTabId ? " is-active" : ""}`;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(task.id === state.activeTabId));
    button.dataset.taskId = task.id;
    button.title = `${task.label} · ${TASK_STATUS_TEXT[task.status] || "等待中"}`;

    const label = document.createElement("span");
    label.textContent = task.label;
    const dot = document.createElement("i");
    dot.className = "result-tab-dot";
    dot.setAttribute("aria-hidden", "true");
    button.append(label, dot);
    el.resultTabs.appendChild(button);
  }
}

function onResultTabClick(event) {
  const button = event.target.closest("button[data-task-id]");
  if (!button) return;
  setActiveTab(button.dataset.taskId);
}

function setActiveTab(taskId) {
  if (taskId === state.activeTabId) return;
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) return;
  state.activeTabId = taskId;
  if (task.status === "success" && task.result) task.result.lastTick = performance.now();
  renderTabs();
  refreshActivePanel();
}

/* ── preview panel ───────────────────────────────────────── */

function refreshActivePanel() {
  updateCandidateUI();
  const task = getActiveTask();
  const result = task?.status === "success" ? task.result : null;
  const activeLayout = task ? getGridLayout(task.grid) : null;
  const transparentPng = Boolean(result && result.format === "png" && result.metadata?.transparent);
  el.stageScreen.classList.toggle("is-transparent-png", transparentPng);

  setVisible(el.emptyState, !task);
  setVisible(el.loadingState, Boolean(task && (task.status === "queued" || task.status === "generating")));
  setVisible(el.errorState, Boolean(task && task.status === "error"));
  setVisible(el.emptyGuide, !task);
  setVisible(el.sceneCaption, Boolean(result));
  setVisible(el.screenChips, Boolean(result));
  setVisible(el.previewCanvas, Boolean(result));
  setVisible(el.transport, Boolean(result));
  setVisible(el.filmstrip, Boolean(result && activeLayout.frames > 1));
  setVisible(el.downloadRow, Boolean(result));
  setVisible(el.specStrip, Boolean(result));

  if (!task) {
    updateMotionQaPanel(null);
    previewCtx.clearRect(0, 0, el.previewCanvas.width, el.previewCanvas.height);
    state.renderedResultUid = null;
    state.renderedActiveId = null;
    el.screenChips.replaceChildren();
    return;
  }

  if (task.status === "queued" || task.status === "generating") {
    updateMotionQaPanel(null);
    previewCtx.clearRect(0, 0, el.previewCanvas.width, el.previewCanvas.height);
    state.renderedResultUid = null;
    state.renderedActiveId = null;
    const index = state.tasks.findIndex((item) => item.id === task.id) + 1;
    el.loadingKicker.textContent = task.status === "queued" ? "WAITING IN THE WINGS" : "WORKING THE NIGHT SHIFT";
    el.loadingTitle.textContent = task.status === "queued"
      ? `「${task.label}」正在排队…`
      : `正在为「${task.label}」织梦…`;
    let description = task.status === "queued"
      ? "轮到这一项后会自动开始，无需再次点击。"
      : "预计 1–6 分钟，请保持页面开启。";
    if (state.tasks.length > 1) description += ` 第 ${index} / ${state.tasks.length} 项。`;
    el.loadingDescription.textContent = description;
    return;
  }

  if (task.status === "error") {
    updateMotionQaPanel(null);
    previewCtx.clearRect(0, 0, el.previewCanvas.width, el.previewCanvas.height);
    state.renderedResultUid = null;
    state.renderedActiveId = null;
    el.errorTitle.textContent = `「${task.label}」这一幕没能拍成`;
    el.errorMessage.textContent = task.error || "未知错误";
    el.retryButton.disabled = state.busy;
    el.retryButton.title = state.busy ? "当前批次结束后可重试" : "只重新生成这一项";
    return;
  }

  // success
  const layout = getGridLayout(task.grid);
  el.sceneCaptionTitle.textContent = task.label;
  renderScreenChips(task);
  const needRebuild = state.renderedResultUid !== result.uid || state.renderedActiveId !== task.id;
  if (needRebuild) {
    buildTimelineTicks(task);
    if (layout.frames > 1) buildFilmstrip(task);
    else el.filmFrames.replaceChildren();
    state.renderedResultUid = result.uid;
    state.renderedActiveId = task.id;
  }
  updatePlayButtonState(task);
  updateTransportControls(task);
  updateResultSpec(task);
  updateMotionQaPanel(task);
  updateDownloadControls(task);
  drawActiveFrame();
}

function renderScreenChips(task) {
  el.screenChips.replaceChildren();
  const result = task.result;
  const meta = result.metadata || {};
  const layout = getGridLayout(task.grid);
  const chips = [
    result.format === "jpeg" ? "JPEG" : meta.transparent ? "透明 PNG" : "PNG",
    meta.frameSize ? `${layout.key.replace("x", "×")} · 单帧 ${meta.frameSize}×${meta.frameSize}` : `${layout.key.replace("x", "×")} · 2K`
  ];
  if (meta.lowColorFrames) chips.push("低色 ≤30 色");
  if (meta.matchReferenceLighting) chips.push("明暗随原图");
  if (meta.poseReferenceUsed) chips.push("姿态图引导");
  chips.push(`${meta.providerName || task.request?.providerName || "302.ai"} · ${meta.modelName || task.request?.modelName || "Nano Banana 3"}`);
  for (const text of chips) {
    const span = document.createElement("span");
    span.textContent = text;
    el.screenChips.appendChild(span);
  }
}

function buildTimelineTicks(task) {
  el.timelineTrack.querySelectorAll(".tick").forEach((tick) => tick.remove());
  const order = getPlaybackOrder(getGridLayout(task.grid), task.result.loopClosed);
  order.forEach(() => {
    const tick = document.createElement("span");
    tick.className = "tick";
    el.timelineTrack.appendChild(tick);
  });
}

function buildFilmstrip(task) {
  const result = task.result;
  const layout = getGridLayout(task.grid);
  const order = getPlaybackOrder(layout, result.loopClosed);
  el.filmstripCaption.textContent = result.loopClosed ? `${order.length} 帧循环` : `${order.length} 帧序列`;
  el.filmFrames.replaceChildren();
  order.forEach((frameId, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `film-frame${index === result.playIndex ? " is-current" : ""}`;
    button.dataset.frameIndex = String(index);
    button.title = `查看第 ${index + 1} 帧`;
    const image = document.createElement("img");
    image.alt = "";
    image.src = makeFrameThumbnail(result.image, layout, frameId, 112);
    const label = document.createElement("span");
    label.textContent = formatTwo(index + 1);
    button.append(image, label);
    el.filmFrames.appendChild(button);
  });
}

function onFilmFrameClick(event) {
  const button = event.target.closest("button[data-frame-index]");
  if (!button) return;
  const task = getActiveTask();
  const result = task?.result;
  if (!task || task.status !== "success" || !result) return;
  const order = getPlaybackOrder(getGridLayout(task.grid), result.loopClosed);
  const index = Number.parseInt(button.dataset.frameIndex, 10);
  if (!Number.isInteger(index) || index < 0 || index >= order.length) return;
  result.playIndex = index;
  result.playing = false;
  result.lastTick = performance.now();
  updatePlayButtonState(task);
  drawActiveFrame();
}

function updatePlayButtonState(task) {
  const result = task?.result;
  const layout = getGridLayout(task?.grid || getGridKey());
  const single = !result || layout.frames <= 1;
  el.playToggle.disabled = single;
  el.fpsInput.disabled = single;
  el.playToggle.classList.toggle("is-paused", single || !result.playing);
  el.playToggle.setAttribute("aria-label", single ? "单帧预览" : result.playing ? "暂停" : "播放");
}

function updateTransportControls(task) {
  const layout = getGridLayout(task.grid);
  el.timelineTrack.style.opacity = layout.frames <= 1 ? "0.45" : "1";
  el.fpsInput.value = String(state.fps ?? 12);
  el.fpsValue.textContent = el.fpsInput.value;
}

function updateResultSpec(task) {
  const result = task.result;
  const meta = result.metadata || {};
  const layout = getGridLayout(task.grid);
  const format = result.format === "jpeg" ? "JPEG" : meta.transparent ? "透明 PNG" : "PNG";
  let frameText;
  if (layout.frames === 1) frameText = "单帧";
  else if (meta.loopClosed) frameText = `${layout.frames} 格（末格 = 第 1 格）`;
  else frameText = `${layout.frames} 格（无闭环）`;
  const width = meta.width || result.image.width;
  const height = meta.height || result.image.height;
  const frameSizeText = meta.frameSize ? ` · 单帧 ${meta.frameSize} × ${meta.frameSize} px` : "";
  el.specText.textContent = `${layout.rows} 行 × ${layout.cols} 列 · ${frameText} · ${format} · ${width} × ${height} px${frameSizeText}`;

  el.qualityLine.replaceChildren();
  const title = document.createElement("span");
  title.className = "quality-title";
  title.textContent = "QUALITY";
  el.qualityLine.appendChild(title);

  if (meta.alphaAvailable !== false && typeof meta.transparentRatio === "number") {
    const pct = (value) => `${(Number(value || 0) * 100).toFixed(1)}%`;
    const stats = [
      ["q-blue", `全透明 ${pct(meta.transparentRatio)}`],
      ["q-violet", `半透明 ${pct(meta.semiTransparentRatio)}`],
      ["q-gold", `实心 ${pct(meta.opaqueRatio)}`]
    ];
    for (const [dotClass, text] of stats) {
      const span = document.createElement("span");
      const dot = document.createElement("i");
      dot.className = dotClass;
      span.append(dot, document.createTextNode(text));
      el.qualityLine.appendChild(span);
    }
  } else {
    const span = document.createElement("span");
    span.textContent = result.format === "jpeg" ? "输出格式：JPEG（无透明通道）" : "暂无透明统计";
    el.qualityLine.appendChild(span);
  }

  if (result.warnings.length > 0) {
    const warning = document.createElement("div");
    warning.className = "warning-text";
    warning.textContent = `质量提示：${result.warnings.join(" | ")}`;
    el.qualityLine.appendChild(warning);
  } else {
    const noWarning = document.createElement("span");
    noWarning.className = "no-warning";
    const icon = document.createElement("i");
    icon.textContent = "✓";
    noWarning.append(icon, document.createTextNode("无质量警告"));
    el.qualityLine.appendChild(noWarning);
  }
}

/* ── canvas preview & playback ───────────────────────────── */

function drawActiveFrame() {
  const task = getActiveTask();
  if (!task || task.status !== "success" || !task.result) return;
  const result = task.result;
  const layout = getGridLayout(task.grid);
  const order = getPlaybackOrder(layout, result.loopClosed);
  const index = ((result.playIndex % order.length) + order.length) % order.length;
  result.playIndex = index;
  const frameId = order[index];
  const { frameW, frameH, sx, sy } = getFrameRect(frameId, layout, result.image.width, result.image.height);
  const ctx = previewCtx;
  ctx.clearRect(0, 0, el.previewCanvas.width, el.previewCanvas.height);
  const maxW = CANVAS_SIZE * 0.94;
  const maxH = CANVAS_SIZE * 0.95;
  const scale = Math.min(maxW / frameW, maxH / frameH);
  const dw = Math.max(1, Math.floor(frameW * scale));
  const dh = Math.max(1, Math.floor(frameH * scale));
  const dx = Math.floor((el.previewCanvas.width - dw) / 2);
  const dy = Math.floor((el.previewCanvas.height - dh) / 2);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(result.image, sx, sy, frameW, frameH, dx, dy, dw, dh);

  el.timelineNumbers.textContent = `${formatTwo(index + 1)} / ${formatTwo(order.length)}`;
  el.timelineFill.style.width = order.length <= 1 ? "0%" : `${(index / (order.length - 1)) * 100}%`;
  el.timelineTrack.querySelectorAll(".tick").forEach((tick, tickIndex) => {
    tick.classList.toggle("active", tickIndex === index);
    if (tickIndex === index) tick.classList.add("active");
  });
  el.filmFrames.querySelectorAll(".film-frame").forEach((button, buttonIndex) => {
    button.classList.toggle("is-current", buttonIndex === index);
  });
}

function makeFrameThumbnail(image, layout, frameId, size) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const { frameW, frameH, sx, sy } = getFrameRect(frameId, layout, image.width, image.height);
  const scale = Math.min((size - 8) / frameW, (size - 8) / frameH);
  const dw = Math.max(1, Math.floor(frameW * scale));
  const dh = Math.max(1, Math.floor(frameH * scale));
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(image, sx, sy, frameW, frameH, Math.floor((size - dw) / 2), Math.floor((size - dh) / 2), dw, dh);
  return canvas.toDataURL("image/png");
}

function onTogglePlay() {
  const task = getActiveTask();
  const result = task?.result;
  if (!task || task.status !== "success" || !result) return;
  const layout = getGridLayout(task.grid);
  if (layout.frames === 1) return;
  result.playing = !result.playing;
  result.lastTick = performance.now();
  updatePlayButtonState(task);
}

function onFpsInput() {
  state.fps = Number.parseInt(el.fpsInput.value, 10) || 12;
  el.fpsValue.textContent = el.fpsInput.value;
  const task = getActiveTask();
  if (task?.result) task.result.lastTick = performance.now();
}

function startAnimationLoop() {
  const tick = (timestamp) => {
    const task = getActiveTask();
    const result = task?.status === "success" ? task.result : null;
    if (result && result.playing) {
      const layout = getGridLayout(task.grid);
      if (layout.frames > 1) {
        const fps = Number.parseInt(el.fpsInput.value, 10) || 12;
        const interval = 1000 / Math.max(1, fps);
        if (!result.lastTick) result.lastTick = timestamp;
        if (timestamp - result.lastTick >= interval) {
          result.lastTick = timestamp;
          const order = getPlaybackOrder(layout, result.loopClosed);
          result.playIndex = (result.playIndex + 1) % order.length;
          drawActiveFrame();
        }
      }
    }
    window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
}

/* ── downloads ───────────────────────────────────────────── */

function updateDownloadControls(task) {
  const result = task?.result;
  const hasResult = Boolean(result);
  el.downloadSheetButton.disabled = !hasResult;
  el.downloadFramesButton.disabled = !hasResult;
  el.downloadAtlasButton.disabled = !hasResult;
  if (!hasResult) return;
  const layout = getGridLayout(task.grid);
  const isJpeg = result.format === "jpeg";
  const format = isJpeg ? "JPEG" : "PNG";
  el.downloadSheetLabel.textContent = `下载精灵图 · ${format}`;
  el.downloadFramesLabel.textContent = `逐帧 ${format} · ZIP`;
  el.downloadFramesBadge.textContent = `${layout.frames} 张`;
}

function downloadPrefix(task) {
  return task.key === "single" ? "sprite" : `sprite-${task.key}`;
}

function sheetDownloadName(task) {
  const result = task.result;
  if (task.key === "single") return result.fileName;
  const base = result.fileName.replace(/^sprite-/, "");
  return `sprite-${task.key}-${base}`;
}

function triggerDownload(objectUrl, filename) {
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

async function onDownloadSheet() {
  const task = getActiveTask();
  const result = task?.result;
  if (!task || task.status !== "success" || !result) {
    setStatus("当前页签暂无成片可下载。", "error");
    return;
  }
  triggerDownload(result.finalSheetUrl, sheetDownloadName(task));
  setStatus(`已下载「${task.label}」精灵图 ${task.result.format === "jpeg" ? "JPEG" : "PNG"}。`, "success");
}

async function buildFrameFiles(task) {
  const result = task.result;
  const image = result.image;
  const layout = getGridLayout(task.grid);
  const mime = result.mime;
  const ext = mime === "image/jpeg" ? "jpg" : "png";
  const files = [];
  const prefix = downloadPrefix(task);
  for (let index = 0; index < layout.frames; index += 1) {
    const { frameW, frameH, sx, sy } = getFrameRect(index, layout, image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = frameW;
    canvas.height = frameH;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    if (mime !== "image/jpeg") ctx.clearRect(0, 0, frameW, frameH);
    else {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, frameW, frameH);
    }
    ctx.drawImage(image, sx, sy, frameW, frameH, 0, 0, frameW, frameH);
    const blob = await canvasToBlob(canvas, mime);
    files.push({
      name: `${prefix}-${layout.key}-frame-${formatTwo(index + 1)}.${ext}`,
      data: new Uint8Array(await blob.arrayBuffer())
    });
  }
  return files;
}

async function onDownloadFrames() {
  const task = getActiveTask();
  const result = task?.result;
  if (!task || task.status !== "success" || !result) {
    setStatus("当前页签暂无可用的动画帧。", "error");
    return;
  }
  const layout = getGridLayout(task.grid);
  const format = result.format === "jpeg" ? "JPEG" : "PNG";
  setStatus(`正在切分并打包「${task.label}」的 ${format} 帧…`, "");
  try {
    const files = await buildFrameFiles(task);
    const zipBlob = buildZip(files);
    const zipUrl = URL.createObjectURL(zipBlob);
    triggerDownload(zipUrl, `${downloadPrefix(task)}-${layout.key}-frames-${result.format === "jpeg" ? "jpg" : "png"}.zip`);
    window.setTimeout(() => URL.revokeObjectURL(zipUrl), 30000);
    setStatus(`已下载「${task.label}」${files.length} 张 ${format}（ZIP）。`, "success");
  } catch (error) {
    setStatus(`逐帧导出失败：${error.message}`, "error");
  }
}

/* ── engine atlas export ─────────────────────────────────── */

function getAtlasTask() {
  const task = getActiveTask();
  return task && task.status === "success" && task.result ? task : null;
}

function getSelectedAtlasEngine() {
  const checked = el.atlasOverlay.querySelector('input[name="atlasEngine"]:checked');
  return checked && checked.value in ATLAS_ENGINE_LABELS ? checked.value : "godot";
}

function setAtlasFieldInvalid(input, invalid) {
  input.classList.toggle("is-invalid", Boolean(invalid));
  if (invalid) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

// The export uses the same alpha thresholds as motion-qa.js, but reads each
// final cell from the displayed image so restored/old results also work.
function collectAtlasAnchors(task) {
  const layout = getGridLayout(task.grid);
  const image = task.result.image;
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  const frameW = Math.floor(sourceWidth / layout.cols);
  const frameH = Math.floor(sourceHeight / layout.rows);
  if (frameW < 1 || frameH < 1) return [];
  const canvas = document.createElement("canvas");
  canvas.width = frameW;
  canvas.height = frameH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const anchors = [];
  for (let index = 0; index < layout.frames; index += 1) {
    const sx = (index % layout.cols) * frameW;
    const sy = Math.floor(index / layout.cols) * frameH;
    ctx.clearRect(0, 0, frameW, frameH);
    ctx.drawImage(image, sx, sy, frameW, frameH, 0, 0, frameW, frameH);
    try {
      anchors.push(computeFootAnchor(ctx.getImageData(0, 0, frameW, frameH).data, frameW, frameH));
    } catch {
      anchors.push(null);
    }
  }
  return anchors;
}

function openAtlasExport() {
  const task = getAtlasTask();
  if (!task) {
    setStatus("当前页签暂无可导出的成片。", "error");
    return;
  }
  const layout = getGridLayout(task.grid);
  const fps = Math.min(60, Math.max(1, Number.parseInt(el.fpsInput.value, 10) || state.fps || 12));
  const assetName = defaultAtlasAssetName(task.key, layout.key);
  atlasSession.taskId = task.id;
  atlasSession.doc = null;
  atlasSession.anchors = collectAtlasAnchors(task);
  atlasSession.autoResourceDir = `res://sprites/${assetName}`;
  for (const radio of el.atlasOverlay.querySelectorAll('input[name="atlasEngine"]')) {
    radio.checked = radio.value === atlasSession.engine;
  }
  el.atlasAssetName.value = assetName;
  el.atlasAnimationName.value = defaultAtlasAnimationName(task.key);
  el.atlasFps.value = String(fps);
  el.atlasLoop.checked = Boolean(task.result.loopClosed && layout.frames > 1);
  el.atlasLoop.disabled = layout.frames <= 1;
  el.atlasAnchorMode.value = "auto";
  el.atlasResourcePath.value = atlasSession.autoResourceDir;
  el.atlasOverlay.classList.remove("hidden");
  updateAtlasDialog();
  el.atlasAssetName.focus();
  el.atlasAssetName.select();
}

function closeAtlasExport() {
  el.atlasOverlay.classList.add("hidden");
  atlasSession.taskId = null;
  atlasSession.doc = null;
  atlasSession.anchors = [];
}

function onAtlasFieldChanged(event) {
  const target = event.target;
  if (target?.name === "atlasEngine") atlasSession.engine = target.value;
  if (target === el.atlasAssetName) {
    const oldAuto = atlasSession.autoResourceDir;
    const nextAsset = el.atlasAssetName.value.trim();
    const nextAuto = `res://sprites/${nextAsset}`;
    if (!el.atlasResourcePath.value.trim() || el.atlasResourcePath.value.trim() === oldAuto) {
      el.atlasResourcePath.value = nextAuto;
    }
    atlasSession.autoResourceDir = nextAuto;
  }
  updateAtlasDialog();
}

function buildCurrentAtlasDocument() {
  const task = getAtlasTask();
  if (!task) return { inputs: null, error: "当前没有可导出的成片。" };
  const layout = getGridLayout(task.grid);
  const image = task.result.image;
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const assetName = el.atlasAssetName.value.trim();
  const animationName = el.atlasAnimationName.value.trim();
  const fps = Number(el.atlasFps.value);
  const engine = getSelectedAtlasEngine();
  const anchorMode = el.atlasAnchorMode.value;
  const loopClosure = Boolean(task.result.loopClosed && layout.frames > 1);
  const inputs = {
    task,
    layout,
    assetName,
    animationName,
    fps,
    engine,
    anchorMode,
    loopClosure,
    assetValid: isValidAtlasName(assetName),
    animationValid: isValidAtlasName(animationName),
    fpsValid: Number.isInteger(fps) && fps >= 1 && fps <= 60
  };
  let error = "";
  if (!inputs.assetValid) error = "资源名需以字母或数字开头，只能使用字母、数字、_、-（最多 48 个字符）。";
  else if (!inputs.animationValid) error = "动画名需以字母或数字开头，只能使用字母、数字、_、-（最多 48 个字符）。";
  else if (!inputs.fpsValid) error = "导出 FPS 必须是 1–60 的整数。";
  if (error) return { inputs, error };
  const extension = task.result.format === "jpeg" ? "jpg" : "png";
  const hasAlpha = task.result.format === "png" && task.result.metadata?.alphaAvailable !== false;
  let atlasDoc;
  try {
    atlasDoc = buildAtlasDocument({
      layout: { rows: layout.rows, cols: layout.cols },
      image: {
        file: `${assetName}.${extension}`,
        width,
        height,
        format: task.result.format === "jpeg" ? "jpeg" : "png",
        hasAlpha
      },
      animationName,
      fps,
      loop: el.atlasLoop.checked,
      loopClosure,
      anchorMode,
      frameAnchors: atlasSession.anchors
    });
  } catch (buildError) {
    return { inputs, error: buildError.message || String(buildError) };
  }
  let resourceError = "";
  if (engine === "godot") {
    const resourceDir = el.atlasResourcePath.value.trim();
    if (!resourceDir) resourceError = "Godot 资源目录不能为空。";
    else {
      try {
        atlasGodotTexturePath(atlasDoc, resourceDir);
      } catch (pathError) {
        resourceError = pathError.message || String(pathError);
      }
    }
  }
  return { inputs, doc: atlasDoc, resourceError };
}

function drawAtlasPreview(task, atlasDoc) {
  const canvas = el.atlasPreviewCanvas;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!atlasDoc) return;
  const firstName = Object.keys(atlasDoc.frames)[0];
  const frame = atlasDoc.frames[firstName];
  if (!frame) return;
  const image = task.result.image;
  const size = Math.min(canvas.width, canvas.height) - 28;
  const offset = Math.floor((canvas.width - size) / 2);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, frame.rect.x, frame.rect.y, frame.rect.w, frame.rect.h, offset, offset, size, size);
  ctx.strokeStyle = "rgba(244, 214, 155, 0.35)";
  ctx.lineWidth = 1;
  ctx.strokeRect(offset + 0.5, offset + 0.5, size - 1, size - 1);
  const anchorX = offset + frame.anchor.x * size;
  const anchorY = offset + frame.anchor.y * size;
  ctx.strokeStyle = "#f3c57b";
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(anchorX - 7, anchorY);
  ctx.lineTo(anchorX + 7, anchorY);
  ctx.moveTo(anchorX, anchorY - 7);
  ctx.lineTo(anchorX, anchorY + 7);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(anchorX, anchorY, 4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#f3c57b";
  ctx.beginPath();
  ctx.arc(anchorX, anchorY, 1.6, 0, Math.PI * 2);
  ctx.fill();
}

function updateAtlasDialog() {
  const built = buildCurrentAtlasDocument();
  const inputs = built.inputs;
  const engine = inputs?.engine || getSelectedAtlasEngine();
  setVisible(el.atlasResourcePathRow, engine === "godot");
  if (inputs) {
    setAtlasFieldInvalid(el.atlasAssetName, !inputs.assetValid);
    setAtlasFieldInvalid(el.atlasAnimationName, !inputs.animationValid);
    setAtlasFieldInvalid(el.atlasFps, !inputs.fpsValid);
  }
  setAtlasFieldInvalid(el.atlasResourcePath, engine === "godot" && Boolean(built.resourceError));
  const task = inputs?.task || getAtlasTask();
  const error = built.error || built.resourceError || "";
  if (!built.doc || !task) {
    atlasSession.doc = null;
    el.atlasSummary.textContent = "";
    el.atlasHint.className = "atlas-hint is-error";
    el.atlasHint.textContent = error || "当前没有可导出的成片。";
    el.atlasDownloadButton.disabled = true;
    drawAtlasPreview(task, null);
    return;
  }
  const atlasDoc = built.doc;
  atlasSession.doc = atlasDoc;
  const [animationName, animation] = Object.entries(atlasDoc.animations)[0];
  const gridFrames = inputs.layout.frames;
  const exportedFrames = animation.frames.length;
  const skipped = gridFrames - exportedFrames;
  const detected = inputs.anchorMode === "auto"
    ? atlasSession.anchors.slice(0, exportedFrames).filter(Boolean).length
    : exportedFrames;
  const fallbackAnchors = inputs.anchorMode === "auto" ? exportedFrames - detected : 0;
  const anchorLabel = inputs.anchorMode === "auto"
    ? `脚底中心（自动识别 ${detected}/${exportedFrames} 帧）`
    : inputs.anchorMode === "bottom" ? "底边中心 (0.5, 1.0)" : "画面中心 (0.5, 0.5)";
  el.atlasSummary.textContent = [
    `${inputs.layout.rows} 行 × ${inputs.layout.cols} 列 · ${skipped > 0 ? `图集 ${gridFrames} 格 → 动画 ${exportedFrames} 帧（末格首帧副本已排除）` : `动画 ${exportedFrames} 帧`}`,
    `${animation.fps} FPS · ${animation.frames[0].durationMs} ms/帧 · 总长 ${animation.totalDurationMs} ms`,
    `动画名 ${animationName} · 锚点 ${anchorLabel}`
  ].join("\n");
  const hints = [];
  let hintClass = "is-ok";
  if (error) {
    hints.push(error);
    hintClass = "is-error";
  }
  if (inputs.anchorMode === "auto" && fallbackAnchors > 0) {
    hints.push(`有 ${fallbackAnchors} 帧无法识别脚底（JPEG、无透明通道或空帧），已回退为底边中心。`);
    if (hintClass !== "is-error") hintClass = "is-warn";
  }
  if (inputs.loopClosure) {
    hints.push(`闭环末格是第 1 帧副本，未进入动画帧列表；PNG 仍保留全部 ${gridFrames} 格。`);
  }
  if (engine === "godot") hints.push("Godot SpriteFrames 不含逐帧 pivot；锚点写入 atlas.json，README 提供统一锚点接法。");
  else if (engine === "cocos") hints.push("Cocos plist 不承载 FPS 与 loop；它们保留在 atlas.json 与 README 接入说明中。");
  el.atlasHint.className = `atlas-hint ${hintClass}`;
  el.atlasHint.textContent = hints.join("\n");
  el.atlasDownloadButton.disabled = Boolean(error);
  drawAtlasPreview(task, atlasDoc);
}

async function onDownloadAtlas() {
  const task = getAtlasTask();
  if (!task) {
    setStatus("当前页签暂无可导出的成片。", "error");
    return;
  }
  const built = buildCurrentAtlasDocument();
  if (!built.doc || built.error || built.resourceError) {
    updateAtlasDialog();
    return;
  }
  const engine = built.inputs.engine;
  try {
    const textFiles = buildAtlasTextFiles(built.doc, {
      engine,
      godotResourceDir: el.atlasResourcePath.value.trim()
    });
    if (!task.result.finalSheetBlob) throw new Error("成片原图数据不可用。");
    const pngBytes = new Uint8Array(await task.result.finalSheetBlob.arrayBuffer());
    const encoder = new TextEncoder();
    const files = [{ name: `${built.inputs.assetName}/${built.doc.image.file}`, data: pngBytes }];
    for (const file of textFiles) {
      files.push({ name: `${built.inputs.assetName}/${file.name}`, data: encoder.encode(file.text) });
    }
    const zipBlob = buildZip(files);
    const zipUrl = URL.createObjectURL(zipBlob);
    triggerDownload(zipUrl, `${built.inputs.assetName}-atlas-${engine}.zip`);
    window.setTimeout(() => URL.revokeObjectURL(zipUrl), 30000);
    setStatus(`已下载「${task.label}」Atlas 包（${ATLAS_ENGINE_LABELS[engine]}）。`, "success");
  } catch (error) {
    setStatus(`Atlas 导出失败：${error.message || String(error)}`, "error");
    el.atlasHint.className = "atlas-hint is-error";
    el.atlasHint.textContent = `Atlas 导出失败：${error.message || String(error)}`;
  }
}

function canvasToBlob(canvas, mime = "image/png") {
  const type = mime === "image/jpeg" ? "image/jpeg" : "image/png";
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error(type === "image/jpeg" ? "JPEG 导出失败" : "PNG 导出失败"));
    }, type, type === "image/jpeg" ? 0.92 : undefined);
  });
}

/* ── action director: guides, quality gate, candidates ───── */

const SEMANTIC_SLOTS = {
  "1x1": ["画面中心"],
  "2x2": ["左上", "右上", "左下", "右下"],
  "2x3": ["左上", "上中", "右上", "左下", "下中", "右下"],
  "2x4": ["左上", "上中左", "上中右", "右上", "左下", "下中左", "下中右", "右下"],
  "3x3": ["左上", "上中", "右上", "左中", "正中", "右中", "左下", "下中", "右下"]
};
let referenceTimer = null;
let referenceRenderSeq = 0;

function gridLabel(key) {
  return {
    "1x1": "1×1 单张图",
    "2x2": "2×2 四格动作表",
    "2x3": "2×3 六格动作表",
    "2x4": "2×4 八格动作表",
    "3x3": "3×3 九格动作表"
  }[key] || "动作表";
}

function buildGuidePrompt(guide) {
  const layout = getGridLayout(guide.grid);
  const phases = guide.phases.slice(0, layout.frames);
  const lines = [];
  if (layout.frames === 1) {
    lines.push("以参考图为唯一角色依据，保持同一角色、服装、武器、画风、比例与光照；制作一张完整全身角色图。");
  } else {
    lines.push(`以参考图为唯一角色依据，保持同一角色、服装、武器、画风、比例与光照；制作一张${gridLabel(guide.grid)}。`);
    lines.push("严格按从左到右、从上到下的顺序阅读各格，固定镜头与全身比例。");
  }
  lines.push(`动作主题：${guide.label}。${guide.summary}`);
  phases.forEach((phase, index) => {
    const suffix = layout.frames === 1 ? "" : `（${SEMANTIC_SLOTS[guide.grid][index]}）`;
    lines.push(`第 ${index + 1} 格${suffix}— ${phase.name}：${phase.pose}`);
  });
  if (guide.loopClosure && layout.frames > 1) {
    const last = layout.frames;
    lines.push(`第 ${last} 格（${SEMANTIC_SLOTS[guide.grid][last - 1]}）必须与第 1 格完全相同：同一姿态、朝向、大小和落点；只让前 ${last - 1} 格承担动作变化。`);
  } else if (layout.frames > 1) {
    lines.push("每一格都是不同的动作相位，最后一格不要复制第 1 格。");
  }
  lines.push("角色和武器完整留在各自格内，不压格线、不被边缘裁切；背景透明、无文字、无数字、无水印、无地面阴影、无额外人物。");
  if (!guide.loopClosure) lines.push("本动作不循环：重点检查最后一格仍是独立且合理的收势或结束姿态。");
  return lines.join("\n");
}

async function loadActionGuides() {
  try {
    const response = await fetch("./action-guides.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.guides) || data.guides.length === 0) throw new Error("empty guide library");
    state.actionGuides = data;
    el.actionGuideSelect.replaceChildren(new Option("选择动作模板，查看相位与色块提示…", ""));
    for (const guide of data.guides) {
      el.actionGuideSelect.add(new Option(`${guide.label} · ${guide.summary}`, guide.id));
    }
    el.actionGuideSelect.disabled = false;
    el.applyActionGuideButton.disabled = true;
    renderGuideStoryboard();
    refreshTaskGuideControls();
  } catch {
    state.actionGuides = null;
    el.actionGuideSelect.replaceChildren(new Option("动作模板暂不可用", ""));
    el.actionGuideSelect.disabled = true;
    el.applyActionGuideButton.disabled = true;
  }
}

function currentGuide() {
  return state.actionGuides?.guides?.find((guide) => guide.id === el.actionGuideSelect.value) || null;
}

function recommendedGuideForTask(taskKey) {
  return {
    attack: "attack_light",
    hit: "hit_light",
    move: "move_walk",
    idle: "idle_breath",
    left: "move_walk"
  }[taskKey] || "";
}

function populateTaskGuideSelect(select, taskKey) {
  const guides = state.actionGuides?.guides || [];
  const recommendedId = recommendedGuideForTask(taskKey);
  select.replaceChildren(new Option(guides.length ? "选择动作参考…" : "动作模板暂不可用", ""));
  const ordered = [...guides].sort((left, right) => Number(right.id === recommendedId) - Number(left.id === recommendedId));
  for (const guide of ordered) {
    select.add(new Option(`${guide.id === recommendedId ? "推荐 · " : ""}${guide.label}`, guide.id));
  }
  select.value = state.taskGuideSelections[taskKey] || "";
  if (select.value !== (state.taskGuideSelections[taskKey] || "")) select.value = "";
}

function updateTaskGuideHint(taskKey) {
  const hint = el.taskList.querySelector(`[data-guide-hint="${taskKey}"]`);
  if (!hint) return;
  const guide = state.actionGuides?.guides?.find((item) => item.id === state.taskGuideSelections[taskKey]);
  if (!guide) {
    hint.textContent = "为这张卡选一个动作参考；点“套用”只会填提示词和选项，不会生成。";
    return;
  }
  hint.textContent = `${guide.summary} 相位：${guide.phases.map((phase) => phase.name).join(" → ")}`;
}

function refreshTaskGuideControls() {
  el.taskList.querySelectorAll(".task-card").forEach((card) => {
    const key = card.dataset.promptKey;
    const select = card.querySelector(".task-guide-select");
    if (!select) return;
    if (select.options.length <= 1) populateTaskGuideSelect(select, key);
    select.value = state.taskGuideSelections[key] || "";
    updateTaskGuideHint(key);
  });
  updateCandidateUI();
}

function onTaskGuideChange(event) {
  const select = event.target.closest(".task-guide-select");
  if (!select) return;
  const card = select.closest(".task-card");
  if (!card) return;
  const key = card.dataset.promptKey;
  state.taskGuideSelections[key] = select.value;
  updateTaskGuideHint(key);
  updateCandidateUI();
}

function applyGuideToTask(taskKey, guide) {
  const config = state.taskOptions[taskKey];
  if (!config) return;
  config.grid = guide.grid;
  applyDefaultFrameSize(config);
  config.loopClosure = guide.grid === "1x1" ? false : Boolean(guide.loopClosure);
  config.stabilizeMotion = Boolean(guide.stabilizeMotion);
  state.taskGuideSelections[taskKey] = guide.id;
  writePromptToTarget(taskKey, buildGuidePrompt(guide));
  const card = el.taskList.querySelector(`.task-card[data-prompt-key="${taskKey}"]`);
  if (card) {
    const select = card.querySelector(".task-guide-select");
    if (select) select.value = guide.id;
    syncTaskCardControls(card, taskKey);
    updateTaskGuideHint(taskKey);
  }
  updateCandidateUI();
}

function onTaskGuideClick(event) {
  const button = event.target.closest(".task-guide-apply, .task-guide-library");
  if (!button || button.disabled || state.busy) return;
  const card = button.closest(".task-card");
  if (!card) return;
  const key = card.dataset.promptKey;
  if (button.classList.contains("task-guide-library")) {
    if (!state.referenceLibrary?.available) return;
    state.referenceTargetKey = key;
    openReferenceLibrary();
    return;
  }
  const guide = state.actionGuides?.guides?.find((item) => item.id === state.taskGuideSelections[key]);
  if (!guide) {
    setStatus(`请先为「${COMMISSION_TASKS[state.mode].find((def) => def.key === key)?.label || key}」选择动作参考。`, "error");
    return;
  }
  applyGuideToTask(key, guide);
  setStatus(`已把动作参考「${guide.label}」套用到「${COMMISSION_TASKS[state.mode].find((def) => def.key === key)?.label || key}」；可继续编辑。`, "success");
}

function onActionGuideChange() {
  renderGuideStoryboard();
  el.applyActionGuideButton.disabled = Boolean(state.busy || !currentGuide());
}

function renderGuideStoryboard() {
  const guide = currentGuide();
  el.guideStoryboard.replaceChildren();
  if (!guide) {
    el.actionGuideSummary.textContent = "选一个动作模板，查看逐格相位和语义色块提示；点击“套用模板”只会填入提示词与选项，不会自动生成。";
    return;
  }
  const layout = getGridLayout(guide.grid);
  el.actionGuideSummary.textContent = `${guide.label} · ${guide.summary} 推荐：${gridLabel(guide.grid)}，锚点稳定${guide.stabilizeMotion ? "开启" : "关闭"}。`;
  const legend = state.actionGuides.legend || {};
  guide.phases.slice(0, layout.frames).forEach((phase, index) => {
    const card = document.createElement("div");
    card.className = "guide-phase";
    const top = document.createElement("div");
    top.className = "guide-phase-top";
    const num = document.createElement("span");
    num.className = "guide-phase-index";
    num.textContent = formatTwo(index + 1);
    const name = document.createElement("strong");
    name.textContent = phase.name;
    const slot = document.createElement("small");
    slot.textContent = guide.grid === "1x1" ? "单图" : SEMANTIC_SLOTS[guide.grid][index];
    top.append(num, name, slot);
    const pose = document.createElement("p");
    pose.textContent = phase.pose;
    const chips = document.createElement("div");
    chips.className = "guide-part-chips";
    [...new Set(phase.parts)].forEach((part) => {
      const info = legend[part];
      if (!info) return;
      const chip = document.createElement("span");
      chip.className = "guide-part-chip";
      const dot = document.createElement("i");
      dot.style.backgroundColor = info.color;
      chip.append(dot, document.createTextNode(info.label));
      chips.appendChild(chip);
    });
    card.append(top, pose, chips);
    el.guideStoryboard.appendChild(card);
  });
}

function pickGuideTargetKey(category) {
  if (state.mode === "single") return "single";
  const defs = COMMISSION_TASKS[state.mode];
  if (state.mode === "actions" && ["attack", "hit", "move", "idle"].includes(category)) return category;
  if (state.lastFocusedTaskKey && defs.some((def) => def.key === state.lastFocusedTaskKey)) return state.lastFocusedTaskKey;
  return defs[0].key;
}

function writePromptToTarget(targetKey, text, { append = false } = {}) {
  const next = append && state.prompts[targetKey]?.trim()
    ? `${state.prompts[targetKey].trim()}\n\n${text}`
    : text;
  state.prompts[targetKey] = next;
  if (state.mode === "single") {
    el.promptInput.value = next;
    autoGrowTextarea(el.promptInput, 67, 170);
  } else {
    const textarea = el.taskList.querySelector(`textarea[data-prompt-key="${targetKey}"]`);
    if (textarea) {
      textarea.value = next;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  updateTaskCounter();
  updateGenerateUI();
}

function onApplyActionGuide() {
  if (state.busy) return;
  const guide = currentGuide();
  if (!guide) return;
  const prompt = buildGuidePrompt(guide);
  if (state.mode === "single") {
    state.options.grid = guide.grid;
    applyDefaultFrameSize(state.options);
    state.options.loopClosure = guide.grid === "1x1" ? false : Boolean(guide.loopClosure);
    state.options.stabilizeMotion = Boolean(guide.stabilizeMotion);
    writePromptToTarget("single", prompt);
    updateOptionControls();
    syncSingleFrameSizeControl();
    setStatus(`已套用动作模板「${guide.label}」；请检查提示词与选项后再生成。`, "success");
    return;
  }
  const targetKey = pickGuideTargetKey(guide.category);
  applyGuideToTask(targetKey, guide);
  setStatus(`已把模板「${guide.label}」套用到「${COMMISSION_TASKS[state.mode].find((def) => def.key === targetKey)?.label || targetKey}」；可继续编辑。`, "success");
}

function updateCandidateUI() {
  const hasCandidates = state.tasks.some((task) => task.reviewCandidate);
  if (el.candidateBar) setVisible(el.candidateBar, hasCandidates);
  if (el.candidateControls) {
    el.candidateControls.classList.toggle("is-disabled", state.busy || state.mode !== "single");
    el.candidateCountGroup.querySelectorAll("button[data-candidate-count]").forEach((button) => {
      const active = Number(button.dataset.candidateCount) === state.candidateCount;
      button.classList.toggle("is-on", active);
      button.setAttribute("aria-pressed", String(active));
      button.disabled = Boolean(state.busy || state.mode !== "single");
    });
    const disabledReason = state.mode === "single" ? "" : "试镜候选仅用于单个委托";
    el.candidateControls.title = disabledReason;
  }
  if (el.candidateBar) {
    const active = getActiveTask();
    const adopt = el.adoptCandidateButton;
    adopt.disabled = Boolean(state.busy || state.adoptingCandidate || !active?.reviewCandidate || active.status !== "success" || !active.result);
    el.discardCandidatesButton.disabled = Boolean(state.busy || state.adoptingCandidate);
    adopt.textContent = state.adoptingCandidate ? "正在保存…" : "采用当前版";
  }
  if (el.actionGuideSelect) el.actionGuideSelect.disabled = Boolean(state.busy || !state.actionGuides);
  if (el.applyActionGuideButton) el.applyActionGuideButton.disabled = Boolean(state.busy || !currentGuide());
  if (el.openReferenceLibraryButton) el.openReferenceLibraryButton.disabled = Boolean(state.busy || !state.referenceLibrary?.available);
  el.taskList.querySelectorAll(".task-card").forEach((card) => {
    const key = card.dataset.promptKey;
    const select = card.querySelector(".task-guide-select");
    const apply = card.querySelector(".task-guide-apply");
    const library = card.querySelector(".task-guide-library");
    if (select) select.disabled = Boolean(state.busy || !state.actionGuides);
    if (apply) apply.disabled = Boolean(state.busy || !state.actionGuides || !state.taskGuideSelections[key]);
    if (library) {
      const available = Boolean(state.referenceLibrary?.available);
      setVisible(library, available);
      library.disabled = Boolean(state.busy || !available);
    }
  });
}

function onCandidateCountClick(event) {
  const button = event.target.closest("button[data-candidate-count]");
  if (!button || button.disabled || state.busy || state.mode !== "single") return;
  state.candidateCount = Number(button.dataset.candidateCount);
  updateGenerateUI();
  updateCandidateUI();
  setStatus(`已选 ${state.candidateCount} 版候选：点击一次将依次生成，选采用后才写入历史。`, "");
}

async function onAdoptCandidate() {
  if (state.busy || state.adoptingCandidate) return;
  const task = getActiveTask();
  if (!task?.reviewCandidate || task.status !== "success" || !task.result) return;
  state.adoptingCandidate = true;
  updateCandidateUI();
  try {
    const record = await persistTaskResult(task);
    if (!record) {
      setStatus(`采用失败：${task.result.persistenceError || "浏览器本机保存失败"}。候选仍在当前页，可先下载。`, "error");
      return;
    }
    const adoptedLabel = task.label;
    const others = state.tasks.filter((item) => item !== task);
    revokeTaskUrls(others);
    task.reviewCandidate = false;
    task.result.candidatePending = false;
    state.tasks = [task];
    state.activeTabId = task.id;
    state.renderedResultUid = null;
    state.renderedActiveId = null;
    addHistory(task);
    renderTabs();
    updateStatusChip();
    refreshActivePanel();
    updateCandidateUI();
    setStatus(`已采用「${adoptedLabel}」并写入浏览器历史；其它候选没有入库。`, "success");
  } finally {
    state.adoptingCandidate = false;
    updateCandidateUI();
  }
}

function onDiscardCandidates() {
  if (state.busy || state.adoptingCandidate) return;
  const candidates = state.tasks.filter((task) => task.reviewCandidate);
  if (candidates.length === 0) return;
  revokeTaskUrls(candidates);
  state.tasks = [];
  state.activeTabId = null;
  state.renderedResultUid = null;
  state.renderedActiveId = null;
  renderTabs();
  updateStatusChip();
  refreshActivePanel();
  updateCandidateUI();
  setStatus("已放弃本批候选，没有写入浏览器历史。", "");
}

function analyzeImageForMotion(task) {
  const result = task?.result;
  if (!result?.image) return null;
  const width = result.image.naturalWidth || result.image.width;
  const height = result.image.naturalHeight || result.image.height;
  const layout = getGridLayout(task.grid);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(result.image, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  return analyzeSpriteMotion({
    data: pixels,
    width,
    height,
    rows: layout.rows,
    cols: layout.cols,
    loopClosed: Boolean(result.loopClosed),
    alphaAvailable: result.format === "png" && result.metadata?.alphaAvailable !== false
  });
}

function updateMotionQaPanel(task) {
  if (!el.motionQaPanel) return;
  const layout = task ? getGridLayout(task.grid) : null;
  if (!task || task.status !== "success" || !task.result || layout.frames <= 1) {
    setVisible(el.motionQaPanel, false);
    el.motionQaPanel.replaceChildren();
    return;
  }
  const result = task.result;
  let qa = result.metadata?.motionQa;
  if (!qa) {
    if (!result.motionQaPromise) {
      result.motionQaPromise = Promise.resolve().then(() => {
        const computed = analyzeImageForMotion(task);
        if (computed) {
          result.metadata = { ...(result.metadata || {}), motionQa: computed };
          if (getActiveTask() === task) updateMotionQaPanel(task);
        }
        return computed;
      }).catch(() => null);
    }
    el.motionQaPanel.className = "motion-qa verdict-loading";
    el.motionQaPanel.textContent = "MOTION QA · 正在检查逐帧锚点、重复帧和亮度…";
    setVisible(el.motionQaPanel, true);
    return;
  }
  const verdictText = { pass: "自动质检 · 通过", warn: "自动质检 · 需人工复审", fail: "自动质检 · 未通过" }[qa.verdict] || "自动质检";
  el.motionQaPanel.className = `motion-qa verdict-${qa.verdict}`;
  el.motionQaPanel.replaceChildren();
  const head = document.createElement("div");
  head.className = "motion-qa-head";
  const title = document.createElement("span");
  title.textContent = "MOTION QA";
  const badge = document.createElement("strong");
  badge.textContent = verdictText;
  head.append(title, badge);
  el.motionQaPanel.appendChild(head);

  const metrics = document.createElement("div");
  metrics.className = "motion-qa-metrics";
  const addMetric = (label, value) => {
    const span = document.createElement("span");
    const em = document.createElement("em");
    em.textContent = label;
    span.append(em, document.createTextNode(value));
    metrics.appendChild(span);
  };
  addMetric("独立帧", `${qa.uniqueFrames} / ${qa.frames} 格`);
  if (qa.drift) {
    addMetric("脚底漂移", `${qa.drift.footY}px`);
    addMetric("落点漂移", `${qa.drift.footCenterX.toFixed(1)}px`);
    addMetric("身高波动", `${qa.drift.height}px`);
  } else {
    addMetric("几何检查", "需透明 PNG");
  }
  if (qa.brightness) addMetric("亮度波动", `${qa.brightness.delta.toFixed(1)}`);
  el.motionQaPanel.appendChild(metrics);
  const issues = qa.issues || [];
  if (issues.length > 0) {
    const list = document.createElement("ul");
    list.className = "motion-qa-issues";
    for (const issue of issues) {
      const li = document.createElement("li");
      li.className = `qa-issue is-${issue.severity}`;
      li.textContent = issue.message;
      list.appendChild(li);
    }
    el.motionQaPanel.appendChild(list);
  }
  setVisible(el.motionQaPanel, true);
}

async function refreshReferenceAvailability() {
  try {
    const response = await fetch("/api/reference-library", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    state.referenceLibrary = data?.available ? data : null;
  } catch {
    state.referenceLibrary = null;
  }
  setVisible(el.openReferenceLibraryButton, Boolean(state.referenceLibrary?.available));
  updateCandidateUI();
}

function getReferenceActions() {
  const result = [];
  for (const skeleton of state.referenceLibrary?.skeletons || []) {
    for (const action of skeleton.actions) {
      result.push({
        ...action,
        skeletonId: skeleton.id,
        skeletonLabel: skeleton.label,
        skeletonReferenceNote: skeleton.referenceNote || "",
        cellWidth: skeleton.cellWidth,
        cellHeight: skeleton.cellHeight
      });
    }
  }
  return result;
}

function drawReferenceFrame(canvas, image, action, frameIndex, size) {
  const ctx = canvas.getContext("2d");
  const px = Math.max(8, Math.round(size / 12));
  ctx.clearRect(0, 0, size, size);
  for (let y = 0; y < size; y += px) {
    for (let x = 0; x < size; x += px) {
      ctx.fillStyle = ((x / px + y / px) % 2 === 0) ? "rgba(205,205,214,0.16)" : "rgba(18,20,48,0.46)";
      ctx.fillRect(x, y, px, px);
    }
  }
  const scale = Math.min((size - 8) / action.cellWidth, (size - 8) / action.cellHeight);
  const w = Math.max(1, Math.round(action.cellWidth * scale));
  const h = Math.max(1, Math.round(action.cellHeight * scale));
  ctx.imageSmoothingEnabled = action.cellWidth >= 128;
  const sx = (frameIndex % action.frames) * action.cellWidth;
  ctx.drawImage(image, sx, 0, action.cellWidth, action.cellHeight, Math.round((size - w) / 2), Math.round((size - h) / 2), w, h);
}

function renderReferenceSkeletonOptions() {
  const current = el.referenceSkeletonSelect.value;
  el.referenceSkeletonSelect.replaceChildren(new Option("全部骨架", ""));
  for (const skeleton of state.referenceLibrary?.skeletons || []) {
    el.referenceSkeletonSelect.add(new Option(`${skeleton.referenceNote || skeleton.label}（${skeleton.actions.length}）`, skeleton.id));
  }
  if ([...el.referenceSkeletonSelect.options].some((option) => option.value === current)) el.referenceSkeletonSelect.value = current;
}

function renderReferenceLibrary() {
  const token = ++referenceRenderSeq;
  const actions = getReferenceActions();
  const skeleton = el.referenceSkeletonSelect.value;
  const query = el.referenceSearchInput.value.trim().toLowerCase();
  const filtered = actions.filter((action) => {
    if (skeleton && action.skeletonId !== skeleton) return false;
    if (!query) return true;
    return `${action.label} ${action.key} ${action.skeletonId} ${action.skeletonLabel} ${action.skeletonReferenceNote || ""}`.toLowerCase().includes(query);
  });
  el.referenceCount.textContent = `${filtered.length} / ${actions.length} 个动作`;
  el.referenceGrid.replaceChildren();
  if (filtered.length === 0) {
    const empty = document.createElement("p");
    empty.className = "reference-empty";
    empty.textContent = "没有匹配的动作。换一个关键词或骨架搜索。";
    el.referenceGrid.appendChild(empty);
    return;
  }
  for (const action of filtered) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "reference-card";
    card.dataset.referenceId = `${action.skeletonId}/${action.key}`;
    card.title = `${action.label} · ${action.frames} 帧 · ${action.fps} FPS`;
    const canvas = document.createElement("canvas");
    canvas.width = 88;
    canvas.height = 88;
    canvas.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = action.label;
    const meta = document.createElement("small");
    meta.textContent = `${action.frames} 帧 · ${action.fps} FPS · ${action.skeletonId}`;
    card.append(canvas, label, meta);
    card.addEventListener("click", () => { void selectReferenceAction(action, card); });
    el.referenceGrid.appendChild(card);
    loadImage(action.imageUrl).then((image) => {
      if (token !== referenceRenderSeq) return;
      drawReferenceFrame(canvas, image, action, 0, 88);
    }).catch(() => { card.classList.add("is-broken"); });
  }
}

async function selectReferenceAction(action, card) {
  if (referenceTimer) {
    window.clearInterval(referenceTimer);
    referenceTimer = null;
  }
  el.referenceGrid.querySelectorAll(".reference-card.is-active").forEach((node) => node.classList.remove("is-active"));
  card?.classList.add("is-active");
  state.referenceSelected = action;
  el.referencePreviewTitle.textContent = action.label;
  el.referencePreviewMeta.textContent = `${action.skeletonReferenceNote || action.skeletonLabel} · ${action.frames} 帧 · ${action.fps} FPS · ID：${action.key}`;
  const poseAllowed = activeModelInfo().capabilities.poseReference === true;
  el.referencePoseButton.disabled = !poseAllowed;
  el.referencePoseButton.title = poseAllowed ? "" : "当前模型不支持第二张姿态图，请切换支持姿态图的模型。";
  try {
    const image = await loadImage(action.imageUrl);
    const frameMs = Math.max(40, Math.round(1000 / Math.max(1, action.fps)));
    let frame = 0;
    const paint = () => drawReferenceFrame(el.referencePreviewCanvas, image, action, frame, 256);
    paint();
    referenceTimer = window.setInterval(() => {
      frame = (frame + 1) % action.frames;
      paint();
    }, frameMs);
  } catch {
    el.referencePreviewMeta.textContent = "该动作图条读取失败。";
  }
}

function openReferenceLibrary() {
  if (!state.referenceLibrary?.available) return;
  state.referenceSelected = null;
  el.referencePoseButton.disabled = true;
  el.referencePreviewTitle.textContent = "选择左侧动作";
  el.referencePreviewMeta.textContent = "点击任意动作查看逐帧播放。";
  renderReferenceSkeletonOptions();
  renderReferenceLibrary();
  setVisible(el.referenceOverlay, true);
  document.body.style.overflow = "hidden";
  el.referenceClose.focus();
}

function closeReferenceLibrary() {
  if (referenceTimer) {
    window.clearInterval(referenceTimer);
    referenceTimer = null;
  }
  setVisible(el.referenceOverlay, false);
  state.referenceTargetKey = null;
  if (el.sheetOverlay.classList.contains("hidden")) document.body.style.overflow = "";
}

function referenceTargetKeyFor(action) {
  if (state.mode === "single") return "single";
  const requestedKey = state.referenceTargetKey;
  if (requestedKey && COMMISSION_TASKS[state.mode]?.some((def) => def.key === requestedKey)) return requestedKey;
  return pickGuideTargetKey(action.key.includes("walk") || action.key.includes("run") ? "move" : action.key.includes("attack") ? "attack" : action.key.includes("hurt") ? "hit" : action.key.includes("idle") ? "idle" : "");
}

function poseTargetLabel(key) {
  if (key === "single") return "单个委托";
  return COMMISSION_TASKS[state.mode]?.find((def) => def.key === key)?.label || key;
}

function fillPoseAttachment(node, key) {
  if (!node) return;
  const pose = state.poseReferences[key];
  if (!pose) {
    node.replaceChildren();
    setVisible(node, false);
    return;
  }
  setVisible(node, true);
  node.replaceChildren();
  const badge = document.createElement("span");
  badge.className = "pose-attachment-badge";
  badge.textContent = "姿态图";
  const copy = document.createElement("span");
  copy.className = "pose-attachment-copy";
  copy.textContent = `已附加「${pose.label}」· ${pose.frames} 帧 · 将作为第二张图发送（只参考姿势）`;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "pose-remove";
  remove.dataset.poseRemove = key;
  remove.textContent = "移除";
  node.append(badge, copy, remove);
}

function updatePoseReferenceUI() {
  if (el.singlePoseStatus) {
    fillPoseAttachment(el.singlePoseStatus, "single");
    el.singlePoseStatus.classList.toggle("single-pose-status", true);
  }
  el.taskList.querySelectorAll(".task-pose-status").forEach((node) => {
    fillPoseAttachment(node, node.dataset.poseStatus);
  });
}

function onRemovePoseReference(event) {
  const button = event.target.closest(".pose-remove");
  if (!button || button.disabled || state.busy) return;
  const key = button.dataset.poseRemove;
  const removed = state.poseReferences[key];
  if (!removed) return;
  delete state.poseReferences[key];
  updatePoseReferenceUI();
  setStatus(`已移除${poseTargetLabel(key)}的姿态参考图；之后生成只发送角色参考图。`, "");
}

function poseConfigForTarget(key) {
  return key === "single" ? state.options : state.taskOptions[key];
}

async function buildPoseGuideSheet(pose, config) {
  const layout = getGridLayout(config.grid);
  if (layout.frames > 1 && pose.frames < 2) {
    throw new Error("姿态参考只有 1 帧，不能驱动多帧动作；请选择至少 2 帧的参考动作，或改用 1×1 单图。");
  }
  const image = await loadImage(pose.dataUrl);
  const poseCell = 256;
  const canvas = document.createElement("canvas");
  canvas.width = layout.cols * poseCell;
  canvas.height = layout.rows * poseCell;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = pose.cellWidth >= 256;
  const loopClosed = Boolean(config.loopClosure && layout.frames > 1);
  const uniqueCount = loopClosed ? layout.frames - 1 : layout.frames;
  for (let index = 0; index < layout.frames; index += 1) {
    let sourceIndex;
    if (layout.frames === 1) sourceIndex = Math.floor((pose.frames - 1) / 2);
    else if (loopClosed && index === layout.frames - 1) sourceIndex = 0;
    else sourceIndex = uniqueCount > 1 ? Math.min(pose.frames - 1, Math.floor(index * pose.frames / uniqueCount)) : 0;
    const col = index % layout.cols;
    const row = Math.floor(index / layout.cols);
    ctx.drawImage(
      image,
      (sourceIndex % pose.frames) * pose.cellWidth,
      0,
      pose.cellWidth,
      pose.cellHeight,
      col * poseCell,
      row * poseCell,
      poseCell,
      poseCell
    );
  }
  return canvas.toDataURL("image/png");
}

async function onUseReferencePose() {
  const action = state.referenceSelected;
  if (!action || state.busy) return;
  const active = activeModelInfo();
  if (active.capabilities.poseReference !== true) {
    el.referencePreviewMeta.textContent = `当前模型 ${active.modelName} 不支持第二张姿态图，请切换支持姿态图的模型。`;
    setStatus(`当前模型 ${active.modelName} 不支持姿态参考图。`, "error");
    return;
  }
  if (!state.referenceImageDataUrl) {
    el.referencePreviewMeta.textContent = "请先关闭窗口、在“参考图”处上传角色立绘，再把动作库图片附为姿态参考。";
    setStatus("使用姿态参考图前，请先上传角色参考图。", "error");
    return;
  }
  const targetKey = referenceTargetKeyFor(action);
  const layout = getGridLayout(poseConfigForTarget(targetKey).grid);
  if (layout.frames > 1 && action.frames < 2) {
    el.referencePreviewMeta.textContent = `「${action.label}」只有 ${action.frames} 帧，不能驱动 ${layout.frames} 格动作。请选多帧动作参考，或把目标画幅改为 1×1。`;
    setStatus(`姿态参考图不能是单帧动作（目标 ${layout.frames} 格）。`, "error");
    return;
  }
  el.referencePoseButton.disabled = true;
  try {
    const response = await fetch(action.imageUrl, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const dataUrl = await fileToDataUrl(await response.blob());
    state.poseReferences[targetKey] = {
      dataUrl,
      label: action.label,
      actionKey: action.key,
      skeletonId: action.skeletonId,
      frames: action.frames,
      fps: action.fps,
      cellWidth: action.cellWidth,
      cellHeight: action.cellHeight,
      imageUrl: action.imageUrl
    };
    closeReferenceLibrary();
    updatePoseReferenceUI();
    const closure = layout.frames > 1 ? (poseConfigForTarget(targetKey).loopClosure ? "闭合首尾" : "不闭合") : "单图";
    setStatus(`已把「${action.label}」附加为${poseTargetLabel(targetKey)}的姿态参考图：生成时会整理成 ${layout.cols}×${layout.rows}、${layout.frames} 格（${closure}）作为第二张图发送；角色外观仍由第一张角色参考图决定。`, "success");
  } catch (error) {
    el.referencePoseButton.disabled = false;
    setStatus(`读取姿态参考图失败：${error.message}`, "error");
  }
}

/* ── browser-local persistence / dream journal ───────────── */

function makeId(prefix) {
  const uuid = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${uuid}`;
}

function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
}

function persistenceErrorMessage(error) {
  if (isQuotaError(error) || error?.code === "QUOTA_EXCEEDED") return "浏览器本机存储空间不足";
  if (error?.code === "STORAGE_UNAVAILABLE") return "此浏览器不支持本机结果保存";
  return error?.message || "浏览器本机保存失败";
}

function setStorageNotice(message) {
  state.storage.notice = message || "";
  updateStorageUI();
}

function updateStorageUI() {
  const savedItems = state.historyItems.filter((item) => item.persisted && item.record);
  const totalBytes = savedItems.reduce((sum, item) => sum + Number(item.record.size || 0), 0);
  let text;
  if (state.storage.loading) {
    text = "正在读取浏览器本机保存…";
  } else if (!state.storage.available) {
    text = "浏览器本机保存不可用；当前结果只保留到关闭页面。";
  } else if (savedItems.length === 0) {
    text = "浏览器本机尚未保存成片；新结果会自动保存在这里。";
  } else {
    const mode = state.storage.persisted ? "持久存储已启用" : "普通本地存储";
    text = `浏览器本机已保存 ${savedItems.length} 项 · ${formatBytes(totalBytes)} · ${mode}`;
  }
  if (el.storageStatusText) el.storageStatusText.textContent = text;
  if (el.clearSavedButton) {
    el.clearSavedButton.disabled = Boolean(state.busy || state.storage.clearing || savedItems.length === 0 || !state.storage.available);
  }
  if (el.storageNotice) {
    el.storageNotice.textContent = state.storage.notice || "";
    setVisible(el.storageNotice, Boolean(state.storage.notice));
  }
}

function updateHistoryState() {
  const hasHistory = el.journalGrid.children.length > 0;
  setVisible(el.historyEmpty, !hasHistory);
  setVisible(el.journalGrid, hasHistory);
}

function renderHistory() {
  const tones = ["tone-violet", "tone-rose", "tone-teal"];
  el.journalGrid.replaceChildren();
  state.historyItems.forEach((item, index) => {
    const record = item.record || item.task?.result?.storedRecord || null;
    const result = record || item.task?.result;
    if (!result) return;
    const label = record?.label || item.task?.label || "成片";
    const promptText = record?.prompt ?? item.task?.prompt ?? "";
    const gridKey = record?.config?.grid || item.task?.grid || "3x3";
    const layout = getGridLayout(gridKey);
    const format = record?.format || item.task?.result?.format || "png";
    const metadata = record?.metadata || item.task?.result?.metadata || {};
    const sceneNumber = index + 1;
    const card = document.createElement("article");
    const isCurrent = state.tasks.some((task) => task.result?.recordId === item.id);
    card.className = `journal-card${item.persisted ? " is-stored" : ""}${isCurrent ? " is-current" : ""}`;
    card.dataset.resultId = item.id;
    card.dataset.persisted = String(Boolean(item.persisted));
    if (item.persisted) {
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-label", `查看浏览器已保存的${label}成片`);
      card.title = "点击把这组成片恢复到预览区";
    }

    const thumb = document.createElement("div");
    thumb.className = `journal-thumb ${tones[(sceneNumber - 1) % tones.length]}`;
    const img = document.createElement("img");
    img.alt = `${label}成片缩略图`;
    const thumbnail = record?.thumbnailDataUrl || (item.task ? makeFrameThumbnail(item.task.result.image, layout, 0, 124) : "");
    if (thumbnail) img.src = thumbnail;
    else img.hidden = true;
    thumb.appendChild(img);

    const copy = document.createElement("div");
    copy.className = "journal-copy";
    const top = document.createElement("div");
    top.className = "journal-top";
    const scene = document.createElement("span");
    scene.textContent = `SCENE ${formatTwo(sceneNumber)}`;
    const rule = document.createElement("i");
    const time = document.createElement("span");
    const completed = new Date(result.completedAt || Date.now());
    time.textContent = `${formatTwo(completed.getHours())}:${formatTwo(completed.getMinutes())}`;
    top.append(scene, rule, time);

    const title = document.createElement("h3");
    title.textContent = label;
    const prompt = document.createElement("p");
    prompt.textContent = promptText;

    const meta = document.createElement("div");
    meta.className = "journal-meta";
    const shape = document.createElement("span");
    shape.textContent = `${layout.rows}×${layout.cols} · ${metadata.frames || layout.frames} 格`;
    const tag = document.createElement("span");
    const isJpeg = format === "jpeg";
    tag.className = isJpeg ? "tag-jpg" : "tag-png";
    tag.textContent = isJpeg ? "JPEG" : metadata.transparent ? "透明 PNG" : "PNG";
    meta.append(shape, tag);
    copy.append(top, title, prompt, meta);
    card.append(thumb, copy);
    el.journalGrid.appendChild(card);
  });
  updateHistoryState();
}

function addHistory(task) {
  const result = task.result;
  if (!result) return;
  const record = result.storedRecord || null;
  const id = record?.id || result.recordId || `session-${result.uid}`;
  const previousIndex = state.historyItems.findIndex((item) => item.id === id);
  const previous = previousIndex >= 0 ? state.historyItems[previousIndex] : null;
  state.historyItems = state.historyItems.filter((item) => item.id !== id);
  state.historyItems.unshift({ id, record, task, persisted: Boolean(record) });
  if (record && previous && !previous.persisted) {
    state.historyItems = state.historyItems.filter((item) => item.id !== `session-${previous.task?.result?.uid}`);
  }
  renderHistory();
  updateStorageUI();
}

function buildStoredRecord(task) {
  const result = task.result;
  const layout = getGridLayout(task.grid);
  return {
    id: result.recordId,
    batchId: String(task.batchId),
    taskId: task.id,
    index: task.index,
    key: task.key,
    label: task.label,
    prompt: task.prompt,
    config: {
      providerId: task.request.providerId || "302",
      providerName: task.request.providerName || "302.ai",
      modelId: task.request.modelId || "nano-banana-3",
      modelName: task.request.modelName || "Nano Banana 3",
      grid: task.request.grid,
      frameSize: task.request.frameSize ?? null,
      loopClosure: task.request.loopClosure,
      outputFormat: task.request.outputFormat,
      transparent: task.request.transparent,
      lowColorFrames: task.request.lowColorFrames,
      matchReferenceLighting: task.request.matchReferenceLighting,
      stabilizeMotion: task.request.stabilizeMotion
    },
    promptOriginal: result.promptOriginal,
    fileName: result.fileName,
    format: result.format,
    mime: result.mime,
    loopClosed: result.loopClosed,
    warnings: result.warnings,
    metadata: result.metadata,
    completedAt: result.completedAt,
    thumbnailDataUrl: makeFrameThumbnail(result.image, layout, 0, 124),
    source: "generated"
  };
}

async function persistTaskResult(task) {
  if (!task.result) return null;
  try {
    const record = await putResult(buildStoredRecord(task), task.result.finalSheetBlob);
    task.result.storedRecord = record;
    task.result.recordId = record.id;
    task.result.persisted = true;
    task.result.persistenceError = "";
    state.storage.available = true;
    if (!state.storage.persistedRequested) {
      state.storage.persistedRequested = true;
      state.storage.persisted = await requestPersistentStorage();
    }
    updateStorageUI();
    return record;
  } catch (error) {
    const message = persistenceErrorMessage(error);
    task.result.persisted = false;
    task.result.storedRecord = null;
    task.result.persistenceError = message;
    if (error?.code === "STORAGE_UNAVAILABLE") state.storage.available = false;
    setStorageNotice(`成片已生成，但浏览器本机保存失败：${message}。当前页面仍可预览和下载，刷新后会消失。`);
    return null;
  }
}

function taskFromStoredRecord(record, blob, finalSheetUrl, image) {
  const config = record.config || {};
  const completedAt = Number(record.completedAt || Date.now());
  return {
    id: record.taskId || record.id,
    batchId: record.batchId,
    index: record.index,
    key: record.key,
    label: record.label,
    prompt: record.prompt,
    grid: config.grid,
    status: "success",
    error: "",
    request: {
      providerId: config.providerId || "302",
      providerName: config.providerName || "302.ai",
      modelId: config.modelId || "nano-banana-3",
      modelName: config.modelName || "Nano Banana 3",
      grid: config.grid,
      frameSize: config.frameSize ?? null,
      loopClosure: config.loopClosure,
      outputFormat: config.outputFormat,
      transparent: config.transparent,
      lowColorFrames: config.lowColorFrames,
      matchReferenceLighting: config.matchReferenceLighting,
      stabilizeMotion: config.stabilizeMotion,
      referenceImageDataUrl: ""
    },
    result: {
      uid: ++state.resultSeq,
      recordId: record.id,
      promptOriginal: record.promptOriginal || record.prompt,
      metadata: record.metadata || {},
      image,
      finalSheetBlob: blob,
      finalSheetUrl,
      format: record.format,
      mime: record.mime,
      loopClosed: Boolean(record.loopClosed),
      fileName: record.fileName,
      warnings: Array.isArray(record.warnings) ? record.warnings : [],
      playIndex: 0,
      playing: true,
      lastTick: 0,
      completedAt,
      persisted: true,
      storedRecord: record,
      persistenceError: ""
    },
    completedAt
  };
}

async function loadTasksFromRecords(records) {
  const tasks = [];
  const errors = [];
  for (const record of [...records].sort((a, b) => Number(a.index || 0) - Number(b.index || 0))) {
    let objectUrl = "";
    try {
      const blob = await getResultAsset(record.id);
      objectUrl = URL.createObjectURL(blob);
      const image = await loadImage(objectUrl);
      tasks.push(taskFromStoredRecord(record, blob, objectUrl, image));
    } catch (error) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      errors.push({ label: record.label, message: error.message || String(error) });
    }
  }
  return { tasks, errors };
}

async function showStoredBatch(records, preferredId, { announce = true } = {}) {
  if (state.busy || records.length === 0) return false;
  const { tasks, errors } = await loadTasksFromRecords(records);
  if (tasks.length === 0) {
    const detail = errors[0]?.message || "浏览器保存的数据不可用";
    setStorageNotice(`浏览器中的保存结果无法读取：${detail}`);
    if (announce) setStatus(`读取浏览器保存结果失败：${detail}`, "error");
    return false;
  }
  revokeTaskUrls(state.tasks);
  revokeTaskUrls(state.previousTasks);
  state.previousTasks = [];
  state.previousActiveTabId = null;
  state.tasks = tasks;
  state.activeTabId = tasks.find((task) => task.id === preferredId)?.id || tasks[0].id;
  state.renderedResultUid = null;
  state.renderedActiveId = null;
  renderTabs();
  updateStatusChip();
  refreshActivePanel();
  renderHistory();
  updateStorageUI();
  if (errors.length > 0) {
    setStorageNotice(`有 ${errors.length} 项浏览器保存结果读取失败：${errors[0].message}`);
  } else if (state.storage.notice.startsWith("读取浏览器") || state.storage.notice.startsWith("浏览器中的保存结果")) {
    setStorageNotice("");
  }
  if (announce) {
    const activeTask = getActiveTask();
    setStatus(`已从浏览器本机恢复「${activeTask?.label || "成片"}」所在的一组 ${tasks.length} 项成片，可继续预览和下载。`, errors.length ? "error" : "success");
  }
  return true;
}

async function showStoredBatchById(resultId) {
  if (state.busy) return;
  const item = state.historyItems.find((entry) => entry.id === resultId && entry.persisted && entry.record);
  if (!item) return;
  const batch = state.historyItems
    .filter((entry) => entry.persisted && entry.record?.batchId === item.record.batchId)
    .map((entry) => entry.record);
  setStatus("正在从浏览器本机读取成片…", "");
  const ok = await showStoredBatch(batch, item.record.taskId || item.record.id);
  if (!ok) setStatus("读取浏览器本机保存失败。", "error");
}

function onHistoryClick(event) {
  const card = event.target.closest(".journal-card.is-stored");
  if (!card || state.busy) return;
  if (state.tasks.some((task) => task.reviewCandidate)) {
    setStatus("当前有多版候选待审，请先采用或放弃，再恢复历史成片。", "error");
    return;
  }
  void showStoredBatchById(card.dataset.resultId);
}

function onHistoryKeydown(event) {
  if (event.key !== "Enter" && event.key !== " ") return;
  const card = event.target.closest(".journal-card.is-stored");
  if (!card) return;
  event.preventDefault();
  if (!state.busy) onHistoryClick(event);
}

async function hydrateFromStorage() {
  state.storage.loading = true;
  updateStorageUI();
  try {
    const records = await listResults();
    state.storage.available = true;
    const sessionOnly = state.historyItems.filter((item) => !item.persisted);
    state.historyItems = [
      ...records.map((record) => ({ id: record.id, persisted: true, record })),
      ...sessionOnly
    ];
    state.storage.persisted = await persistedStorageGranted();
    if (records.length > 0) {
      const newest = records[0];
      const batch = records.filter((record) => record.batchId === newest.batchId);
      const ok = await showStoredBatch(batch, newest.taskId || newest.id, { announce: false });
      if (ok) setStatus(`已从浏览器本机恢复 ${state.tasks.length} 项成片，可继续预览、下载或重新生成。`, "success");
    }
  } catch (error) {
    state.storage.available = false;
    state.storage.notice = `读取浏览器本机保存失败：${persistenceErrorMessage(error)}`;
  } finally {
    state.storage.loading = false;
    renderHistory();
    updateStorageUI();
  }
}

async function onClearSavedResults() {
  if (state.busy || state.storage.clearing) return;
  const savedCount = state.historyItems.filter((item) => item.persisted).length;
  if (savedCount === 0) return;
  const confirmed = window.confirm(
    `确定清除浏览器中保存的 ${savedCount} 项成片吗？\n\n这只会删除浏览器本机保存，不会删除工作区磁盘里的文件；清除后刷新也不会再自动恢复。`
  );
  if (!confirmed) return;
  state.storage.clearing = true;
  updateStorageUI();
  try {
    await clearResults();
    state.historyItems = state.historyItems.filter((item) => !item.persisted);
    const showingPersisted = state.tasks.some((task) => task.result?.persisted);
    if (showingPersisted) {
      revokeTaskUrls(state.tasks);
      state.tasks = [];
      state.activeTabId = null;
      state.renderedResultUid = null;
      state.renderedActiveId = null;
      renderTabs();
      updateStatusChip();
      refreshActivePanel();
    }
    state.storage.persisted = false;
    state.storage.persistedRequested = false;
    state.storage.notice = "";
    renderHistory();
    updateStorageUI();
    setStatus("已清除浏览器中保存的成片；工作区磁盘文件不受影响。", "success");
  } catch (error) {
    setStorageNotice(`清除浏览器保存结果失败：${persistenceErrorMessage(error)}`);
    setStatus("清除浏览器保存结果失败，请稍后重试。", "error");
  } finally {
    state.storage.clearing = false;
    updateStorageUI();
  }
}

/* ── full sprite-sheet overlay ───────────────────────────── */

function openSheetOverlay() {
  const task = getActiveTask();
  const result = task?.result;
  if (!task || task.status !== "success" || !result) return;
  const layout = getGridLayout(task.grid);
  el.sheetOverlayImg.src = result.finalSheetUrl;
  el.sheetOverlayImg.alt = `${task.label}整张精灵图`;
  el.sheetOverlayBadge.textContent = `${task.label} · ${layout.key.replace("x", "×")} · ${layout.frames} 格`;
  el.sheetOverlayTitle.textContent = task.prompt;
  setVisible(el.sheetOverlay, true);
  document.body.style.overflow = "hidden";
  el.sheetClose.focus();
}

function closeSheetOverlay() {
  setVisible(el.sheetOverlay, false);
  document.body.style.overflow = "";
  el.sheetOverlayImg.removeAttribute("src");
}

/* ── network / image decoding ────────────────────────────── */

async function callJson(url, options = {}) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    let message =
      (typeof payload.error === "string" && payload.error) ||
      (typeof payload.raw === "string" && payload.raw) ||
      `Request failed (${response.status})`;
    if (payload.requestId) message += `（任务 ID: ${payload.requestId}）`;
    const error = new Error(message);
    error.status = response.status;
    error.requestId = payload.requestId || "";
    error.errorCode = payload.errorCode || "";
    throw error;
  }
  return payload;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Image loading failed"));
    image.src = src;
  });
}

async function enforcePlaybackLayout(image, layout, loopClosed, mime) {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const cellW = Math.floor(width / layout.cols);
  const cellH = Math.floor(height / layout.rows);
  if (cellW < 1 || cellH < 1) throw new Error("服务端返回的图片尺寸小于网格尺寸。");

  const canvas = document.createElement("canvas");
  canvas.width = cellW * layout.cols;
  canvas.height = cellH * layout.rows;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);

  if (loopClosed && layout.frames > 1) {
    const lastX = (layout.cols - 1) * cellW;
    const lastY = (layout.rows - 1) * cellH;
    ctx.clearRect(lastX, lastY, cellW, cellH);
    ctx.drawImage(canvas, 0, 0, cellW, cellH, lastX, lastY, cellW, cellH);
  }
  return canvasToBlob(canvas, mime);
}

async function decodeFinalSheet(base64, mime, layout, loopClosed) {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const sourceUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
  try {
    const sourceImage = await loadImage(sourceUrl);
    const finalBlob = await enforcePlaybackLayout(sourceImage, layout, loopClosed, mime);
    const finalUrl = URL.createObjectURL(finalBlob);
    try {
      const finalImage = await loadImage(finalUrl);
      return { blob: finalBlob, url: finalUrl, image: finalImage };
    } catch (error) {
      URL.revokeObjectURL(finalUrl);
      throw error;
    }
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

/* ── cleanup ─────────────────────────────────────────────── */

function revokeTaskUrls(tasks) {
  for (const task of tasks) {
    if (task.result?.finalSheetUrl) {
      URL.revokeObjectURL(task.result.finalSheetUrl);
      task.result.finalSheetUrl = "";
    }
  }
}

function onPageHide(event) {
  if (event.persisted) return;
  revokeTaskUrls(state.tasks);
  revokeTaskUrls(state.previousTasks);
}

window.__robinReady = init().catch((error) => {
  state.storage.loading = false;
  state.storage.available = false;
  state.storage.notice = `初始化浏览器本机保存失败：${error.message || String(error)}`;
  updateStorageUI();
  setStatus("页面已就绪，但浏览器本机保存初始化失败；当前结果只在本次页面有效。", "error");
});
