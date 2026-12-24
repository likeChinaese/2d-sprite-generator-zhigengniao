import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getGridPreset } from "./lib/api302.mjs";
import { generateSpriteSheet } from "./lib/generate.mjs";
import { publicCatalog } from "./lib/model-catalog.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, "public");
const GENERATED_DIR = path.join(__dirname, "generated");
const REFERENCE_LIBRARY_DIR = path.join(path.dirname(__dirname), "动作库资源");
export const HOST = "127.0.0.1";

// Reference images travel inline as base64 (20MB file -> ~26.7MB JSON), plus
// the prompt and metadata. This limit exists only on the local server.
const MAX_BODY_BYTES = 32 * 1024 * 1024;

const MIME_BY_EXT = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8"
};

const REFERENCE_SKELETON_INFO = {
  "64px_3h": {
    label: "64px 三头身",
    referenceNote: "参考:64px 三头身综合动作·战斗/跳跃/骑乘",
    cellWidth: 64,
    cellHeight: 64
  },
  "64px_chibi_2h": {
    label: "64px 二头身 Q 版",
    referenceNote: "参考:64px 二头身Q版奔跑动作",
    cellWidth: 64,
    cellHeight: 64
  },
  "64px_6h_f": {
    label: "64px 六头身女性",
    referenceNote: "参考:64px 六头身女性步行/奔跑",
    cellWidth: 64,
    cellHeight: 64
  },
  "64px_chibi_f": {
    label: "64px Q 版女性",
    referenceNote: "参考:64px Q版女性步行/奔跑",
    cellWidth: 64,
    cellHeight: 64
  },
  "64px_chibi_mini": {
    label: "64px 超迷你素体",
    referenceNote: "参考:64px 超迷你素体步行/奔跑",
    cellWidth: 64,
    cellHeight: 64
  },
  "256px_hd_chibi": {
    label: "256px 高清 Q 版",
    referenceNote: "参考:256px 高清Q版枪战与移动·手枪/步行/奔跑",
    cellWidth: 256,
    cellHeight: 256
  },
  "256px_hd_chibi_f": {
    label: "256px 高清 Q 版女性",
    referenceNote: "参考:256px 高清Q版女性步行/奔跑",
    cellWidth: 256,
    cellHeight: 256
  },
  "256px_hd_7h_f": {
    label: "256px 高清七头身女性",
    referenceNote: "参考:256px 高清七头身女性步行/奔跑",
    cellWidth: 256,
    cellHeight: 256
  }
};

export async function readReferenceLibrary(directory = REFERENCE_LIBRARY_DIR) {
  let catalog;
  try {
    catalog = JSON.parse(await readFile(path.join(directory, "catalog.json"), "utf-8"));
  } catch {
    return { available: false, totalActions: 0, skeletons: [] };
  }
  const skeletons = [];
  let totalActions = 0;
  for (const [id, bundle] of Object.entries(catalog || {})) {
    const info = REFERENCE_SKELETON_INFO[id] || { label: id, cellWidth: 64, cellHeight: 64 };
    const actions = [];
    const orderedKeys = [...(Array.isArray(bundle.order) ? bundle.order : []), ...Object.keys(bundle.actions || {})];
    for (const key of [...new Set(orderedKeys)]) {
      const action = bundle.actions?.[key];
      if (!action?.strip) continue;
      const frameCount = Math.max(1, Number(action.frame_count) || (Array.isArray(action.frames) ? action.frames.length : 1));
      const file = path.basename(action.strip);
      actions.push({
        key,
        label: action.label || key,
        frames: frameCount,
        fps: Number(action.fps) || 8,
        custom: action.custom === true,
        back: action.back === true,
        loop: action.loop === true,
        imageUrl: `/reference-library/${encodeURIComponent(id)}/${encodeURIComponent(key)}/${encodeURIComponent(file)}`
      });
    }
    totalActions += actions.length;
    skeletons.push({ id, ...info, actions });
  }
  return { available: true, totalActions, skeletons };
}

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(text);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const chunks = [];
    let totalBytes = 0;

    const fail = (statusCode, message) => {
      if (settled) return;
      settled = true;
      reject(new HttpError(statusCode, message));
    };

    req.on("data", (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        fail(413, "Payload too large");
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
      } catch {
        reject(new HttpError(400, "Invalid JSON"));
      }
    });
    req.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(new HttpError(400, error.message || "Failed to read request body"));
    });
  });
}

// The API key is supplied per request by the local page. There is no
// environment-variable fallback and no key is read from disk.
function getApiKey(req) {
  const value = req.headers["x-302-key"];
  return typeof value === "string" ? value.trim() : "";
}

function getProviderConfig(req) {
  const raw = req.headers["x-provider-config"];
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(Buffer.from(raw.trim(), "base64").toString("utf-8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return {
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "",
      region: typeof parsed.region === "string" ? parsed.region.trim() : "",
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl.trim() : ""
    };
  } catch {
    return {};
  }
}

async function handleGenerate(req, res, { generatedDir }) {
  let body;
  try {
    body = await parseJsonBody(req);
  } catch (error) {
    sendJson(res, error.statusCode || 400, { error: error.message });
    return;
  }
  if (!isPlainObject(body)) {
    sendJson(res, 400, { error: "Request body must be a JSON object" });
    return;
  }

  const providerId = typeof body.provider === "string" && body.provider.trim() ? body.provider.trim() : "302";
  if (!["302", "seedream", "kling", "custom"].includes(providerId)) {
    sendJson(res, 400, { error: "未知的生图供应商。" });
    return;
  }
  let providerConfig = getProviderConfig(req);
  let apiKey = "";
  if (providerId === "302") {
    apiKey = getApiKey(req) || providerConfig.apiKey;
    if (!apiKey) {
      sendJson(res, 401, { error: "Missing 302.ai API key in x-302-key header" });
      return;
    }
  } else {
    if (!providerConfig.apiKey) {
      sendJson(res, 401, { error: "Missing provider configuration in x-provider-config header" });
      return;
    }
    if (providerId === "custom" && !providerConfig.baseUrl) {
      sendJson(res, 400, { error: "自定义供应商需要 Base URL。" });
      return;
    }
  }

  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const grid = getGridPreset(body.grid);
    const safeGrid = grid ? grid.key : "sprite";
    const rawFormat = String(body.outputFormat || "png").toLowerCase();
    const rawExt = rawFormat === "jpeg" || rawFormat === "jpg" ? "jpg" : "png";
    let rawBackup = "";

    const result = await generateSpriteSheet({
      apiKey,
      provider: providerId,
      modelId: body.model,
      providerConfig,
      lowestTier: body.lowestTier,
      prompt: body.prompt,
      gridKey: body.grid,
      referenceImageDataUrl: body.referenceImageDataUrl,
      poseReferenceDataUrl: body.poseReferenceDataUrl,
      loopClosure: body.loopClosure,
      outputFormat: body.outputFormat,
      transparent: body.transparent,
      lowColorFrames: body.lowColorFrames,
      matchReferenceLighting: body.matchReferenceLighting,
      stabilizeMotion: body.stabilizeMotion,
      frameSize: body.frameSize,
      onRawBuffer: async (buffer) => {
        await mkdir(generatedDir, { recursive: true });
        const fileName = `raw-${stamp}-${safeGrid}.${rawExt}`;
        await writeFile(path.join(generatedDir, fileName), buffer);
        rawBackup = fileName;
      }
    });

    // Only report a raw backup after the write actually succeeded.
    if (rawBackup) result.body.rawBackup = rawBackup;

    // Persist the final image locally before returning it. This is a local backup
    // only; nothing is uploaded back to 302.ai.
    if (result.status === 200 && typeof result.body?.finalImageBase64 === "string") {
      try {
        await mkdir(generatedDir, { recursive: true });
        const fileName = path.basename(result.body.fileName || `sprite-${Date.now()}.png`);
        await writeFile(path.join(generatedDir, fileName), Buffer.from(result.body.finalImageBase64, "base64"));
        result.body.localBackup = fileName;
      } catch (error) {
        result.body.warnings = [...(result.body.warnings || []), `本地备份保存失败：${error.message}`];
      }
    }

    sendJson(res, result.status, result.body);
  } catch (error) {
    console.error("[generate]", error?.message || error);
    sendJson(res, 500, { error: error?.message || "Sprite generation failed" });
  }
}

async function serveStatic(req, res, urlObject, publicDir) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendText(res, 405, "Method not allowed");
    return;
  }

  const publicRoot = path.resolve(publicDir);
  const requestPath = urlObject.pathname === "/" ? "/index.html" : urlObject.pathname;
  const relative = path.normalize(requestPath).replace(/^[\\/]+/, "");
  const filePath = path.resolve(publicRoot, relative);
  if (filePath !== publicRoot && !filePath.startsWith(publicRoot + path.sep)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  try {
    const file = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_BY_EXT[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
      "Content-Length": file.length
    });
    if (req.method === "HEAD") res.end();
    else res.end(file);
  } catch {
    sendText(res, 404, "Not found");
  }
}

/**
 * Create the local HTTP server without binding a port. Exported so tests can
 * start it on an ephemeral port with an isolated generated/ directory.
 */
export function createAppServer({
  publicDir = PUBLIC_DIR,
  generatedDir = GENERATED_DIR,
  referenceLibraryDir = REFERENCE_LIBRARY_DIR
} = {}) {
  return createServer(async (req, res) => {
    try {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Frame-Options", "DENY");

      let urlObject;
      try {
        // Use a fixed local origin. The Host header is untrusted input and must
        // not be fed into new URL() (a malformed value used to crash the process).
        urlObject = new URL(req.url || "/", "http://127.0.0.1");
      } catch {
        sendJson(res, 400, { error: "Invalid request URL" });
        return;
      }

      const pathname = urlObject.pathname;
      if (pathname === "/health") {
        if (req.method !== "GET") {
          sendJson(res, 405, { error: "Method not allowed" });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (pathname === "/api/generate") {
        if (req.method !== "POST") {
          sendJson(res, 405, { error: "Method not allowed" });
          return;
        }
        await handleGenerate(req, res, { generatedDir });
        return;
      }
      if (pathname === "/api/reference-library") {
        if (req.method !== "GET") {
          sendJson(res, 405, { error: "Method not allowed" });
          return;
        }
        sendJson(res, 200, await readReferenceLibrary(referenceLibraryDir));
        return;
      }
      if (pathname === "/api/model-catalog") {
        if (req.method !== "GET") {
          sendJson(res, 405, { error: "Method not allowed" });
          return;
        }
        sendJson(res, 200, publicCatalog());
        return;
      }
      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: "Not found" });
        return;
      }
      if (pathname.startsWith("/reference-library/")) {
        if (req.method !== "GET" && req.method !== "HEAD") {
          sendText(res, 405, "Method not allowed");
          return;
        }
        let relative;
        try {
          relative = decodeURIComponent(pathname.slice("/reference-library/".length));
        } catch {
          sendText(res, 400, "Invalid path");
          return;
        }
        if (!relative.toLowerCase().endsWith(".png")) {
          sendText(res, 404, "Not found");
          return;
        }
        const libraryRoot = path.resolve(referenceLibraryDir);
        const filePath = path.resolve(libraryRoot, relative);
        if (filePath !== libraryRoot && !filePath.startsWith(libraryRoot + path.sep)) {
          sendText(res, 403, "Forbidden");
          return;
        }
        try {
          const file = await readFile(filePath);
          res.writeHead(200, {
            "Content-Type": "image/png",
            "Cache-Control": "no-store",
            "Content-Length": file.length
          });
          if (req.method === "HEAD") res.end();
          else res.end(file);
        } catch {
          sendText(res, 404, "Not found");
        }
        return;
      }

      await serveStatic(req, res, urlObject, publicDir);
    } catch (error) {
      console.error("[server]", error?.message || error);
      if (!res.headersSent) sendJson(res, 500, { error: "Internal server error" });
      else res.destroy();
    }
  });
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]).toLowerCase() === __filename.toLowerCase();
}

if (isMainModule()) {
  const port = Number.parseInt(process.env.PORT || "8787", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("Invalid PORT");
    process.exit(1);
  }

  // Last-resort logging so an unexpected rejection cannot silently kill the
  // local server. Request handlers already catch their own errors.
  process.on("unhandledRejection", (error) => {
    console.error("[unhandledRejection]", error);
  });

  const server = createAppServer();
  server.listen(port, HOST, () => {
    console.log(`Robin Pictures · Sprite Animation Generator running on http://${HOST}:${port}`);
  });
}
