// Browser-local persistence for finished sprites. Only the final sheet Blob and
// display metadata are stored here; API keys and request headers never enter.

const DB_NAME = "robin-pictures-dream-atelier";
const DB_VERSION = 1;
const RESULT_STORE = "results";
const ASSET_STORE = "assets";
let databasePromise = null;

function requireIndexedDb() {
  if (typeof indexedDB === "undefined") {
    const error = new Error("此浏览器不支持 IndexedDB 本机保存");
    error.code = "STORAGE_UNAVAILABLE";
    throw error;
  }
}

function storageError(error, fallback = "浏览器本机保存失败") {
  const wrapped = new Error(error?.message || fallback);
  wrapped.name = error?.name || "StorageError";
  wrapped.code = error?.name === "QuotaExceededError" ? "QUOTA_EXCEEDED" : (error?.code || "STORAGE_ERROR");
  return wrapped;
}

export function isQuotaError(error) {
  return error?.code === "QUOTA_EXCEEDED" || error?.name === "QuotaExceededError";
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(storageError(request.error));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(storageError(transaction.error));
    transaction.onabort = () => reject(storageError(transaction.error || new Error("浏览器取消了本机保存")));
  });
}

export function openDatabase() {
  requireIndexedDb();
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(storageError(error, "无法打开浏览器本机保存"));
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(RESULT_STORE)) {
        const results = database.createObjectStore(RESULT_STORE, { keyPath: "id" });
        results.createIndex("completedAt", "completedAt");
        results.createIndex("batchId", "batchId");
      }
      if (!database.objectStoreNames.contains(ASSET_STORE)) {
        database.createObjectStore(ASSET_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () => reject(storageError(request.error, "无法打开浏览器本机保存"));
    request.onblocked = () => reject(storageError(new Error("浏览器本机保存正被其他页面占用，请关闭旧页面后重试"), "浏览器本机保存被占用"));
  }).catch((error) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

export async function sha256Blob(blob) {
  if (!globalThis.crypto?.subtle) return "";
  const digest = await globalThis.crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function cleanConfig(config) {
  const value = config && typeof config === "object" ? config : {};
  return {
    providerId: ["302", "seedream", "kling", "custom"].includes(value.providerId) ? value.providerId : "302",
    providerName: typeof value.providerName === "string" ? value.providerName.slice(0, 80) : "302.ai",
    modelId: typeof value.modelId === "string" ? value.modelId.slice(0, 120) : "nano-banana-3",
    modelName: typeof value.modelName === "string" ? value.modelName.slice(0, 160) : "Nano Banana 3",
    grid: String(value.grid || "3x3"),
    frameSize: Number.isInteger(value.frameSize) && value.frameSize >= 32 && value.frameSize <= 2048 ? value.frameSize : null,
    loopClosure: value.loopClosure !== false,
    outputFormat: String(value.outputFormat || "png").toLowerCase() === "jpeg" ? "jpeg" : "png",
    transparent: value.transparent !== false,
    lowColorFrames: value.lowColorFrames === true,
    matchReferenceLighting: value.matchReferenceLighting === true,
    stabilizeMotion: value.stabilizeMotion === true
  };
}

function cleanJson(value, fallback) {
  if (value === undefined || value === null) return fallback;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return fallback;
  }
}

// Build an explicit allow-listed record. Unknown fields are dropped so a key,
// header, object URL or other transient request data can never be persisted.
export function normalizeRecord(record, { size = 0, sha256 = "", savedAt = Date.now() } = {}) {
  if (!record || typeof record.id !== "string" || !record.id) throw new Error("Stored result is missing an id");
  if (typeof record.batchId !== "string" || !record.batchId) throw new Error("Stored result is missing a batch id");
  if (!["png", "jpeg"].includes(record.format)) throw new Error("Stored result has an unsupported format");
  const metadata = cleanJson(record.metadata, {});
  const clean = {
    id: record.id,
    batchId: record.batchId,
    taskId: String(record.taskId || record.id),
    index: Number.isInteger(record.index) ? record.index : 0,
    key: String(record.key || "single"),
    label: String(record.label || "单个委托"),
    prompt: typeof record.prompt === "string" ? record.prompt : "",
    config: cleanConfig(record.config),
    promptOriginal: typeof record.promptOriginal === "string" ? record.promptOriginal : (typeof record.prompt === "string" ? record.prompt : ""),
    fileName: String(record.fileName || `sprite-${record.format === "jpeg" ? "jpg" : "png"}`),
    format: record.format,
    mime: record.format === "jpeg" ? "image/jpeg" : "image/png",
    loopClosed: record.loopClosed === true,
    warnings: Array.isArray(record.warnings) ? record.warnings.map(String) : [],
    metadata,
    completedAt: Number.isFinite(Number(record.completedAt)) ? Number(record.completedAt) : savedAt,
    savedAt: Number.isFinite(Number(savedAt)) ? Number(savedAt) : Date.now(),
    size: Number.isFinite(Number(size)) ? Number(size) : 0,
    sha256: typeof sha256 === "string" ? sha256 : "",
    thumbnailDataUrl: typeof record.thumbnailDataUrl === "string" && record.thumbnailDataUrl.startsWith("data:image/") ? record.thumbnailDataUrl : "",
    source: record.source === "seed" ? "seed" : "generated"
  };
  return clean;
}

export async function putResult(record, blob) {
  if (!(blob instanceof Blob) || blob.size === 0) throw new Error("要保存的成片为空");
  const database = await openDatabase();
  const sha256 = await sha256Blob(blob);
  const clean = normalizeRecord(record, { size: blob.size, sha256 });
  await new Promise((resolve, reject) => {
    let transaction;
    try {
      transaction = database.transaction([RESULT_STORE, ASSET_STORE], "readwrite");
      transaction.objectStore(RESULT_STORE).put(clean);
      transaction.objectStore(ASSET_STORE).put({ id: clean.id, blob });
    } catch (error) {
      try { transaction?.abort(); } catch {}
      reject(storageError(error));
      return;
    }
    transactionDone(transaction).then(resolve, reject);
  });
  return clean;
}

export async function listResults() {
  const database = await openDatabase();
  const transaction = database.transaction(RESULT_STORE, "readonly");
  const done = transactionDone(transaction);
  const rows = await requestToPromise(transaction.objectStore(RESULT_STORE).getAll());
  await done;
  return rows.sort((left, right) => {
    const byTime = Number(right.completedAt || 0) - Number(left.completedAt || 0);
    if (byTime !== 0) return byTime;
    return Number(left.index || 0) - Number(right.index || 0);
  });
}

export async function getResultAsset(id) {
  const database = await openDatabase();
  const transaction = database.transaction([RESULT_STORE, ASSET_STORE], "readonly");
  const done = transactionDone(transaction);
  const recordPromise = requestToPromise(transaction.objectStore(RESULT_STORE).get(id));
  const assetPromise = requestToPromise(transaction.objectStore(ASSET_STORE).get(id));
  const [record, asset] = await Promise.all([recordPromise, assetPromise]);
  await done;
  if (!record || !(asset?.blob instanceof Blob)) {
    const error = new Error("浏览器中找不到这条成片数据");
    error.code = "CORRUPT_RESULT";
    throw error;
  }
  if (asset.blob.size !== record.size) {
    const error = new Error("浏览器中的成片大小与保存记录不一致");
    error.code = "CORRUPT_RESULT";
    throw error;
  }
  if (record.sha256) {
    const actual = await sha256Blob(asset.blob);
    if (actual !== record.sha256) {
      const error = new Error("浏览器中的成片校验失败，数据可能已损坏");
      error.code = "CORRUPT_RESULT";
      throw error;
    }
  }
  return asset.blob;
}

export async function deleteResult(id) {
  const database = await openDatabase();
  const transaction = database.transaction([RESULT_STORE, ASSET_STORE], "readwrite");
  transaction.objectStore(RESULT_STORE).delete(id);
  transaction.objectStore(ASSET_STORE).delete(id);
  await transactionDone(transaction);
}

export async function clearResults() {
  const database = await openDatabase();
  const transaction = database.transaction([RESULT_STORE, ASSET_STORE], "readwrite");
  transaction.objectStore(RESULT_STORE).clear();
  transaction.objectStore(ASSET_STORE).clear();
  await transactionDone(transaction);
}

export async function persistedStorageGranted() {
  if (!globalThis.navigator?.storage?.persisted) return false;
  try {
    return await globalThis.navigator.storage.persisted();
  } catch {
    return false;
  }
}

export async function requestPersistentStorage() {
  if (!globalThis.navigator?.storage?.persist) return false;
  try {
    if (await globalThis.navigator.storage.persisted()) return true;
    return await globalThis.navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function storageEstimate() {
  if (!globalThis.navigator?.storage?.estimate) return null;
  try {
    return await globalThis.navigator.storage.estimate();
  } catch {
    return null;
  }
}
