// Public model/provider catalog plus server-only adapter hints.
// UI receives everything except the `adapter` object.

export const PROVIDERS = Object.freeze([
  {
    id: "302",
    name: "302.ai",
    note: "一个 302 Key，调用榜单 Top 10 与现有 Nano Banana 3 直连。",
    keyUrl: "https://302.ai/",
    keyLabel: "获取 302 Key ↗",
    fields: [
      { key: "apiKey", label: "AppKey", type: "password", required: true, placeholder: "输入 302.ai API Key", help: "只保存在本机浏览器；生成时通过请求头发送，不写日志、不进结果库。" }
    ]
  },
  {
    id: "seedream",
    name: "Seedream",
    note: "字节跳动 Seedream 5.5 官方直连（火山方舟）。",
    keyUrl: "https://ark.volcengine.com/region:cn-beijing/apiKey",
    keyLabel: "获取方舟 Key ↗",
    fields: [
      { key: "apiKey", label: "方舟 API Key", type: "password", required: true, placeholder: "火山方舟 API Key", help: "官方直连：https://ark.cn-beijing.volces.com/api/v3，仅需一个 API Key。" }
    ]
  },
  {
    id: "kling",
    name: "可灵",
    note: "可灵 Kling Image 4.0 官方直连；参考图/姿态图路径未经过真实测试。",
    keyUrl: "https://klingai.com/dev/api-key",
    keyLabel: "获取可灵 Key ↗",
    fields: [
      { key: "region", label: "接入地域", type: "select", required: true, options: [{ value: "cn", label: "北京（api-beijing.klingai.com）" }, { value: "sg", label: "新加坡（api-singapore.klingai.com）" }], defaultValue: "cn", help: "官方 4.0 新接口使用单个 KLING_API_KEY；提交后异步轮询 /tasks。" },
      { key: "apiKey", label: "KLING API Key", type: "password", required: true, placeholder: "可灵 API Key", help: "参考图/姿态图会作为 refer_image 随请求发送；该路径未经过真实测试。" }
    ]
  },
  {
    id: "custom",
    name: "自定义",
    note: "OpenAI Images 兼容协议：文生图走 /images/generations，参考图/姿态图走 /images/edits；参考图路径未经过真实测试。",
    keyUrl: "https://platform.openai.com/api-keys",
    keyLabel: "查看 OpenAI Key ↗",
    fields: [
      { key: "baseUrl", label: "Base URL", type: "url", required: true, placeholder: "https://api.openai.com/v1", help: "兼容 OpenAI Images 的服务地址，需包含 /v1；不要填写 /images/generations。" },
      { key: "apiKey", label: "API Key", type: "password", required: true, placeholder: "兼容网关的 API Key" },
      { key: "modelsText", label: "模型 ID（每行一个）", type: "textarea", required: true, placeholder: "gpt-image-1", defaultValue: "gpt-image-1", help: "文生图走 /images/generations；参考图/姿态图走 /images/edits，多图用 image[] 字段（兼容网关可能不实现）。参考图路径未经过真实测试。" }
    ]
  }
]);

// 302.ai 页签唯一允许的 Top 10，按上一轮能力榜排序。
// source: Artificial Analysis AA-Image-T2I v2.1, 2026-12-24; 302 price snapshots.
export const MODELS = Object.freeze([
  {
    id: "gpt-image-2.6-sunburst", providerId: "302", name: "GPT Image 2.6 Sunburst", company: "OpenAI", rank: 1,
    elo: "1265 ±13", tier: "flagship", badges: ["旗舰", "高成本"], price: "Wavespeed low+1K 约 $0.027/张", priceTier: "high",
    summary: "当前综合第一；旗舰质感、多轮局部编辑、材质与排版强，批量成本高。",
    capabilities: { reference: 2, poseReference: true },
    adapter: {
      kind: "wavespeed",
      endpoint: "https://api.302.ai/ws/api/v3/openai/gpt-image-2.6-sunburst/text-to-image",
      editEndpoint: "https://api.302.ai/ws/api/v3/openai/gpt-image-2.6-sunburst/edit",
      editParams: ["aspect_ratio", "resolution", "quality", "output_format"],
      resolution: "1k", lowest: { quality: "low" }, quality: "medium", output_format: "png"
    }
  },
  {
    id: "nano-banana-3", providerId: "302", name: "Nano Banana 3", company: "Google", rank: 2,
    elo: "1214 ±13", tier: "main", badges: ["最新上架", "默认推荐", "高性价比"], price: "302：0.14 PTC/次（1K/2K）", priceTier: "low",
    summary: "最新上架、综合最均衡；多模态编辑与角色一致性强，继续支持角色图＋姿态图双图。",
    capabilities: { reference: 1, poseReference: true },
    adapter: { kind: "nano-banana-direct" }
  },
  {
    id: "mai-image-2.7", providerId: "302", name: "MAI-Image 2.7", company: "Microsoft AI", rank: 3,
    elo: "1206 ±12", tier: "main", badges: ["主推", "高性价比", "编辑强"], price: "Wavespeed 1K 约 $0.07/张（Flash 约 $0.025）", priceTier: "low",
    summary: "AA 编辑榜第一；写实、排版与编辑保持突出，价格明显低于 OpenAI。",
    capabilities: { reference: 2, poseReference: true },
    adapter: {
      kind: "wavespeed",
      endpoint: "https://api.302.ai/ws/api/v3/microsoft/mai-image-2.7/text-to-image",
      editEndpoint: "https://api.302.ai/ws/api/v3/microsoft/mai-image-2.7/edit",
      editParams: [],
      resolution: "1k", lowest: {}
    }
  },
  {
    id: "flux-3.1-fast", providerId: "302", name: "FLUX 3.1 Image（Fast）", company: "Black Forest Labs", rank: 4,
    elo: "1185 ±12", tier: "main", badges: ["主推", "高性价比", "设计文字"], price: "Wavespeed Fast 1K 约 $0.015/张", priceTier: "low",
    summary: "提示词遵循、多语言文字、复杂设计与多参考图强；Fast 档更适合批量。",
    capabilities: { reference: 2, poseReference: true },
    adapter: {
      kind: "wavespeed",
      endpoint: "https://api.302.ai/ws/api/v3/black-forest-labs/flux-3.1-image/text-to-image",
      editEndpoint: "https://api.302.ai/ws/api/v3/black-forest-labs/flux-3.1-image/edit",
      editParams: ["aspect_ratio", "resolution", "mode", "output_format"],
      resolution: "1k", lowest: { mode: "fast" }, mode: "quality", output_format: "png"
    }
  },
  {
    id: "kling-image-4.0", providerId: "302", name: "Kling Image 4.0", company: "可灵 · 快手", rank: 5,
    elo: "1178 ±11", tier: "flagship", badges: ["角色一致", "4K"], price: "Wavespeed 2K 约 $0.063/张", priceTier: "mid",
    summary: "4K 细节、主体参考与角色一致性；官方另有“可灵”直连页签。",
    capabilities: { reference: 2, poseReference: true },
    adapter: {
      kind: "wavespeed",
      endpoint: "https://api.302.ai/ws/api/v3/kwaivgi/kling-image-v4.0/text-to-image",
      editEndpoint: "https://api.302.ai/ws/api/v3/kwaivgi/kling-image-v4.0/edit",
      editParams: ["aspect_ratio", "resolution", "num_images", "output_format"],
      resolution: "2k", lowest: {}, num_images: 1, output_format: "png"
    }
  },
  {
    id: "grok-imagine-image-2.0", providerId: "302", name: "Grok Imagine Image 2.0", company: "xAI", rank: 6,
    elo: "1166 ±11", tier: "flagship", badges: ["写实创意"], price: "Wavespeed 1K+low 约 $0.04/张", priceTier: "mid",
    summary: "写实、创意与风格表现力强；中等偏贵。",
    capabilities: { reference: 2, poseReference: true },
    adapter: {
      kind: "wavespeed",
      endpoint: "https://api.302.ai/ws/api/v3/x-ai/grok-imagine-image-v2.0/text-to-image",
      editEndpoint: "https://api.302.ai/ws/api/v3/x-ai/grok-imagine-image-v2.0/edit",
      editParams: ["resolution", "quality"],
      resolution: "2k", lowest: { resolution: "1k", quality: "low" }, quality: "medium"
    }
  },
  {
    id: "seedream-5.5", providerId: "302", name: "Seedream 5.5", company: "字节跳动", rank: 7,
    elo: "1134 ±11", tier: "main", badges: ["主推", "高性价比", "中文"], price: "302 直连约 $0.02/次（2K）", priceTier: "low",
    summary: "中文语义、多图融合、原生 RGBA、主体一致性与小字改善；302 直连。",
    capabilities: { reference: 2, poseReference: true },
    adapter: { kind: "seedream-302", endpoint: "https://api.302.ai/doubao/images/generations", upstreamModel: "doubao-seedream-5-5-261028" }
  },
  {
    id: "muse-image", providerId: "302", name: "Muse Image", company: "Meta", rank: 8,
    elo: "1127 ±10", tier: "special", badges: ["低价", "艺术风格"], price: "Wavespeed 约 $0.01/张", priceTier: "low",
    summary: "艺术风格与多图编辑；302 当前清单是 Muse Image（不是 Muse Image 2）。",
    capabilities: { reference: 2, poseReference: true },
    adapter: {
      kind: "wavespeed",
      endpoint: "https://api.302.ai/ws/api/v3/meta/muse-image/text-to-image",
      editEndpoint: "https://api.302.ai/ws/api/v3/meta/muse-image/edit",
      editParams: ["aspect_ratio", "output_format"],
      output_format: "png", lowest: {}
    }
  },
  {
    id: "qwen-image-3.0-pro", providerId: "302", name: "Qwen-Image 3.0 Pro", company: "阿里 · Qwen", rank: 9,
    elo: "1091", tier: "special", badges: ["中文排版"], price: "Wavespeed 1K 约 $0.04/张", priceTier: "mid",
    summary: "中文文字渲染、海报排版、电商视觉、多风格。",
    capabilities: { reference: 2, poseReference: true },
    adapter: {
      kind: "wavespeed",
      endpoint: "https://api.302.ai/ws/api/v3/alibaba/qwen-image-3.0-pro/text-to-image",
      editEndpoint: "https://api.302.ai/ws/api/v3/alibaba/qwen-image-3.0-pro/edit",
      editParams: ["aspect_ratio", "resolution"],
      resolution: "1k", lowest: {}
    }
  },
  {
    id: "minimax-h3-image", providerId: "302", name: "MiniMax H3-Image", company: "MiniMax", rank: 10,
    elo: "1065 ±14", tier: "main", badges: ["主推", "高性价比", "4K 商业"], price: "Wavespeed 1K 约 $0.026/张", priceTier: "low",
    summary: "4K 商业摄影、包装文字、主体一致性与细节；低成本适合批量。",
    capabilities: { reference: 2, poseReference: true },
    adapter: {
      kind: "wavespeed",
      endpoint: "https://api.302.ai/ws/api/v3/minimax/h3-image/text-to-image",
      editEndpoint: "https://api.302.ai/ws/api/v3/minimax/h3-image/edit",
      editParams: ["aspect_ratio", "resolution", "output_format"],
      resolution: "1k", lowest: {}, output_format: "png"
    }
  },
  {
    id: "seedream-5.5", providerId: "seedream", name: "Seedream 5.5", company: "字节跳动 · 火山方舟", rank: 0,
    elo: "官方直连", tier: "main", badges: ["官方直连", "最新"], price: "官方最低约 ¥0.13/张（1K）", priceTier: "low",
    summary: "火山方舟官方 API，一个 API Key；支持文生图、多参考图、原生透明背景。",
    capabilities: { reference: 2, poseReference: true },
    adapter: { kind: "seedream-official", endpoint: "https://ark.cn-beijing.volces.com/api/v3/images/generations", upstreamModel: "doubao-seedream-5-5-261028" }
  },
  {
    id: "kling-image-4.0", providerId: "kling", name: "Kling Image 4.0", company: "可灵 · 快手", rank: 0,
    elo: "官方直连", tier: "main", badges: ["官方直连", "新接口"], price: "官方 2K：约 ¥0.40/张", priceTier: "mid",
    summary: "可灵 4.0 官方新接口；单个 KLING_API_KEY，异步 /tasks 轮询；支持 refer_image 参考图（未实测）。",
    capabilities: { reference: 2, poseReference: true },
    adapter: { kind: "kling-official" }
  }
]);

export const PROVIDER_LIST = PROVIDERS;
export const MODEL_LIST = MODELS;

export function getProvider(providerId) {
  return PROVIDERS.find((item) => item.id === providerId) || null;
}

export function getModel(providerId, modelId) {
  if (providerId === "custom") return null;
  return MODELS.find((item) => item.providerId === providerId && item.id === modelId) || null;
}

export function getDefaultSelection() {
  return { providerId: "302", modelId: "nano-banana-3" };
}

export function publicCatalog() {
  return {
    providers: PROVIDERS.map((provider) => ({
      ...provider,
      fields: provider.fields.map((field) => ({ ...field }))
    })),
    models: MODELS.map(({ adapter, ...model }) => ({ ...model, capabilities: { ...model.capabilities } })),
    defaultSelection: getDefaultSelection()
  };
}

export const TOP10_302_MODEL_IDS = Object.freeze(MODELS.filter((m) => m.providerId === "302").map((m) => m.id));
