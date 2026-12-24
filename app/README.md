# 本地 AI 精灵图生成器 · 支持 2D 游戏 Sprite Sheet / 动作帧 / 透明底导出 · 知更鸟影业

本地运行的精灵图站点：Node 本地服务负责调用生图模型与后处理，原生 JS 前端负责委托、预览、下载和浏览器本机保存。仅监听 `127.0.0.1`，无登录、无云存储；页面、字体、背景均为本地资源，只有点击生成后由服务端访问供应商。

## 启动

- 双击工作区根目录的 `start.bat`（优先使用 DSH 自带 Node；服务已运行则只打开页面）。
- 手动：`cd app` → `pnpm install` → `pnpm dev`（即 `node server.mjs`，Node ≥ 20）。
- 打开 <http://127.0.0.1:8787>；`PORT` 环境变量可改端口。
- 点右上角“生图引擎”打开模型管理，填写对应供应商 Key 后必须点“设为生图模型”才生效；缺 Key 点生成会自动打开对应页签。

## 三种委托与选项

- **单个委托**：一张图或一个自定义动作，画幅、尺寸和选项共用一套控件；可选 1 / 2 / 3 版试镜候选。
- **动作委托**：`attack` 攻击、`hit` 受击、`move` 移动、`idle` 待机。
- **多向移动委托**：`left` 向左、`up` 向上、`down` 向下、`up-left` 左上、`down-left` 左下。

批量模式只提交提示词非空的项；共享一张参考图，但每一项的提示词、画幅、尺寸和全部开关相互独立。批量中每项内部有紧凑的“动作参考”行（模板套用、参考库）。

| 选项 | 默认 | 规则 |
|---|---|---|
| 画幅 `grid` | `3x3` | `1x1`、`2x2`、`2x3`、`2x4`、`3x3`；`2x3`/`2x4` 为 2 行×3/4 列，上游分别按 `3:2`/`16:9` 请求 |
| 单帧尺寸 `frameSize` | `1x1` 为 1024，其余 256 | 整数 32–2048；最终每格严格为 `n×n`，整表为 `列数×n` × `行数×n`；手工改过的值切换画幅仍保留 |
| 首尾帧相同 `loopClosure` | 开 | 多格时由服务端把首格完整复制到末格；`1x1` 下自动关并禁用，改回其他画幅需重新勾选；闭环 N 格实际播放 N−1 个独立动作 |
| 输出格式 | PNG | 可选 JPEG；JPEG 自动关闭并禁用当前任务的透明底和锚点稳定，切回 PNG 恢复此前的透明选择 |
| 透明底 | 开 | 仅 PNG 有意义，由模型原生输出，不做本地抠图 |
| 低色帧动画 | 关 | 仅追加“整张不超过 30 色、统一色板”的提示词约束，不做本地减色 |
| 明暗与原图一致 | 关 | 需先有参考图；仅追加亮度、曝光、对比度、光位一致的提示词约束；移除参考图时全部任务自动取消 |
| 锚点稳定 `stabilizeMotion` | 页面开、API 默认关 | 仅透明 PNG 生效；按每格脚底落点和水平落点向中位数对齐；跳跃、翻滚、后跃、冲刺等有意位移必须关闭 |

玩家提示词保持原样，固定技术文案（布局、闭环、透明、禁文字、可选约束、姿态说明）追加在其前。`2×4` 的透明 PNG 单格等比缩放并补透明边；JPEG/不透明 PNG 居中裁方再缩放，不拉伸。

## 批量、候选与结果

- 批量提交由前端把所有非空任务按清单顺序逐项调用 `POST /api/generate`，每项使用提交时的模型、选项与参考图快照，独立计费、独立备份、独立入库；一项失败不影响后面的项。右侧页签可单独重试，重试沿用原任务快照。
- 单个委托选 2/3 版时顺序生成多版候选，每版都计费；候选只存在内存，刷新即丢。审片后“采用当前版”只保存当前版，“放弃本批候选”全不保存；候选待审时不能再次提交或点历史。批量无候选步骤。
- 当前批次 ≥2 项时右侧显示页签，切换页签同步切换画布、播放、FPS、胶片缩略图、规格、透明统计和下载内容；透明 PNG 自动切棋盘格。点击预览看整表，`Esc` 关闭。
- 下载只针对当前激活页签：整张精灵图，或全部格子的逐帧 ZIP（闭环时包含末格首格副本；默认 `3×3` 为 9 张）。批量文件名带动作/方向 key。

## 引擎 Atlas 导出

结果区的“Atlas 包 · 引擎导出”打开导出面板，把当前激活页签的成片打成 ZIP：

- `<资源名>/<资源名>.png`：成片原图（不重新编码）；
- `<资源名>/<资源名>.atlas.json`：规范化 Atlas，固定包含帧坐标、逐帧时长、FPS、逐帧锚点与循环信息；
- `<资源名>/<资源名>.tres`（Godot 4.3+）或 `<资源名>/<资源名>.plist`（Cocos2d-x 4.x / Cocos Creator 3.8），或仅 JSON；
- `README.txt`：字段约定、对应引擎的接入步骤与限制。

面板可改资源名（ASCII 字母/数字/`_`/`-`）、动画名、导出 FPS（1–60）、循环播放、锚点模式和 Godot 资源目录（默认 `res://sprites/<资源名>`）。FPS 默认取当前预览的 FPS 值；锚点默认按透明像素脚底检测，JPEG、无 alpha 或空帧回退到底边中心，也可选择统一底边中心或画面中心。面板提供首帧与锚点位置预览，历史记录恢复的成片同样可导出。

**闭环与帧数**：`metadata.loopClosed` 且总格数 > 1 时，服务端复制到末格的首帧副本不会进入动画帧列表（`3×3` 导出 8 帧），这与预览播放序列 `getPlaybackOrder()` 一致；PNG 仍是完整 9 格。导出面板的 `loop` 可单独关闭，但不会把复制格加回播放列表。现有整图下载和逐帧 ZIP 的行为不变（逐帧 ZIP 闭环仍是 9 张）。

**规范化 JSON `robin.atlas` v1**：

- 顶层：`schema`、`version`、`image`（file/width/height/format/hasAlpha）、`anchorSpace: "normalized-top-left"`、`source`（rows/cols/loopClosure）、`frames`、`animations`。
- `frames[<name>]`：`rect {x,y,w,h}`（像素，原点图集左上）、`sourceSize`、`trimmed`、`anchor {x,y}`（单帧内归一化，原点左上、y 向下；脚底触地点，不是 Sprite 的绘制原点）。
- `animations[<name>]`：`fps`、`loop`、`loopMode: "forward"`、`totalDurationMs`、`frames: [{frame, durationMs}]`。`durationMs` 是权威帧时长；当前产品只有统一 FPS，所以各帧相等。
- 不写提示词、供应商、模型、API Key 或时间戳，包内容只由成片与导出参数决定。

**引擎映射**：

- **Godot 4.3+**：`.tres` 是 `SpriteFrames`，每帧 `AtlasTexture.region` 对应 `rect`；`speed = fps`，帧 `duration` 为相对权重（统一帧率时为 `1.0`）。直接赋给 `AnimatedSprite2D.sprite_frames` 并播放动画名。**SpriteFrames 没有 pivot 字段**：逐帧锚点只存在 `.atlas.json`；统一锚点做法见包内 README（`centered = false`、`offset = Vector2(-anchor.x*frameW, -anchor.y*frameH)`）。关闭锚点稳定且逐帧锚点差异大时，需要自定义加载器按 JSON 设置 pivot。
- **Cocos2d-x 4.x / Cocos Creator 3.8**：共用 TexturePacker 风格 `.plist`（format 3，贴图同目录）。帧 key 为 `<动画名>_NN.png`（如 `idle_01.png`）；`anchor` 由顶左归一化换算成 Cocos 的左下原点 `{x, 1-y}`。Creator 3.8 导入 plist+png 后为 `SpriteAtlas`；Cocos2d-x 用 `SpriteFrameCache::addSpriteFramesWithFile`。**plist 不承载 FPS 与 loop**：用 `.atlas.json` 的 `fps`/`loop`，README 提供 `Animation::setDelayPerUnit(1/fps)` / `setLoops` 片段；Creator 的 AnimationClip 需按包内说明新建，暂不生成 Creator 内部 `.anim`。
- Godot 资源目录可改；导出的 `.tres` `ext_resource path` 是 `<目录>/<资源名>.png`，把资源目录放到该路径即可。Cocos plist 使用同目录相对贴图名，无需填路径。
- 包内不包含第三方动作库或其他外部素材。
- 验证情况：Godot 4.8 无界面模式已实测加载 `.tres`，读出 `SpriteFrames`、8 帧、`speed=12.0`、`loop=true`、`duration=1.0` 与正确 `AtlasTexture.region`；Cocos plist 经 `plistlib` 解析并与 JSON 的矩形/锚点逐帧核对。Cocos Creator 3.8 / Cocos2d-x 4.x 编辑器实机导入与 Creator `AnimationClip` 尚未在本机验证。

## 动作辅助

- **动作模板 14 个**（`public/action-guides.json`，项目自建）：攻击、重击、轻受击、重受击、格挡、步行、奔跑、待机、施法、跳跃、后跃、挥手、倒地、拾取。含逐格相位和语义色块提示；套用只写提示词并调整画幅/闭环/锚点，不调用模型。单个委托在“动作导演台”操作，批量在每张卡的“动作参考”行操作。
- **参考动作库**：从 `../动作库资源/catalog.json` 读取上游 [hunmer/sprite-action-library](https://github.com/hunmer/sprite-action-library)，可搜索、按骨架筛选、逐帧预览。该目录不随公开仓库分发；Windows 可运行根目录的 `拉取动作库资源.bat` 从上游获取，未安装时参考库显示不可用，其他功能不受影响（见[第三方声明](../THIRD_PARTY_NOTICES.md)）。唯一动作按钮 `#referencePoseButton`“用此姿态图”：把选中动作整理成与当前任务画幅/闭环一致的透明姿态板（每个姿态格 256px），作为第二张图 `poseReferenceDataUrl` 发送，后端按 `[角色参考, 姿态参考]` 调编辑端点，并在固定提示词中限定图二只提供姿势与相位。必须先上传第一张角色参考图；多帧任务不能选 1 帧动作。参考库不会自动追加提示词文字，也不复制素体画风。
- **自动质检** `public/motion-qa.js` 是确定性规则：空帧、重复/卡顿帧（含闭环回绕）、脚底基线漂移、脚底落点与包围盒中心漂移、身高波动、平均亮度波动、贴格边。结果写入 `metadata.motionQa`；JPEG 或无透明通道时几何检查不可用并标注。它不判断角色一致性、动作方向、腿是否交替或画面好看，这些必须人工/多模态复核。
- **锚点稳定**在原始裁格分辨率执行，逐格按 alpha 轮廓底部 6% 带计算脚底 y 与水平落点，向所有帧中位数平移（上限约 5% 格宽，且防裁切），之后才做尺寸归一化和闭环复制；报告在 `metadata.motionStabilization`。

## 模型与供应商

顶部 `#openModelManagerButton` 打开模型管理弹窗，默认定位到当前生效供应商页签；四个页签为 `302.ai / Seedream / 可灵 / 自定义`。生成中不能打开或切换模型；提交时把 `providerId/providerName/modelId/modelName` 写入任务快照，此后切换只影响后续新任务，失败重试仍用原模型。

| 供应商 | Key 与请求 | 模型 / 能力 |
|---|---|---|
| 302.ai | `x-302-key`；同步或排队轮询 | 能力榜 Top10 全部支持参考图和姿态图：`nano-banana-3`（默认）与 `seedream-5.5` 走各自直连编辑路径；其余 8 个走 Wavespeed `/edit`：`gpt-image-2.6-sunburst`、`mai-image-2.7`、`flux-3.1-fast`、`kling-image-4.0`、`grok-imagine-image-2.0`、`muse-image`、`qwen-image-3.0-pro`、`minimax-h3-image` |
| Seedream | `x-provider-config`（Base64 JSON：`apiKey` 等）；火山方舟官方接口 | 仅 `seedream-5.5`；支持 1–2 张参考图、原生透明背景；同步返回 |
| 可灵 | `x-provider-config`（`apiKey`、`region: cn/sg`）；官方新接口异步轮询 `/tasks` | 仅 `kling-image-4.0`；应用最多发送 2 张参考图（角色+姿态），以 `contents[].type="refer_image"` + 原始 Base64 发送；**参考/姿态路径未经过真实测试**；官方不保证透明 |
| 自定义 | `x-provider-config`（`apiKey`、`baseUrl`）；OpenAI Images 兼容协议 | 模型 ID 由用户填写；文生图 `/images/generations`；参考图/姿态图走 `/images/edits`，单图用 `image`、双图用重复的 `image[]`；**参考/姿态路径未经过真实测试**，取决于兼容网关 |

- 能力声明 `reference` / `poseReference` 不满足时，服务端在外呼前返回 400，不会静默丢图。当前目录内 302 Top10、Seedream、可灵与自定义均已开放这两个能力（可灵/自定义路径未实测）。
- `GET /api/model-catalog` 返回供应商字段和模型元数据，不含密钥与 `adapter` 端点。适配器在 `lib/model-catalog.mjs` / `lib/providers.mjs`。
- Seedream 官方失败按方舟的 `error.code` 映射中文提示：版权/内容审核、模型未开通、模型无权限、API Key 无效、欠费、额度不足、限流、参数错误和服务异常等。提示会保留方舟错误码和可提取的 Request ID；无法识别的错误码回退上游原文，不凭英文文案猜测分类。失败响应附带 `errorCode`，不会把审核拦截或未开通当成成片。
- 302.ai 的失败按结构化 `code/type`、明确的上游文案和 HTTP 状态分层映射中文提示：API Key 无效、余额或可用额度不足、每日消费限额、限流、内容/版权审核、参数错误、模型不可用、超时和服务异常。覆盖提交、排队任务失败、轮询、Seedream 302 与参考图上传；提示保留错误码或任务 ID，无法判断时回退上游原文。
- 可灵官方失败按业务码映射中文提示：覆盖公开错误码表中的鉴权、账户异常/欠费/资源包、参数、平台策略/内容安全、限流/并发、IP 白名单和内部错误；HTTP 200 但业务码非 0 的响应也按失败处理。提交、轮询与失败任务会保留业务码、`request_id` 或任务 ID；未知业务码显示中文前缀、原业务码和上游原文。
- 自定义网关按 OpenAI 风格 `error.code/type`、扁平 `{code,message}`、HTTP 状态及网络异常给出中文提示，并始终保留经过清洗的上游信息。会提示 Base URL、`/images/generations` 或 `/images/edits` 兼容性、参考图 `image/image[]` 支持问题；HTML 错误页/登录页会去掉标签和脚本，回显的 API Key 或 Bearer Token 会脱敏后显示。
- Key 只保存在本机 `localStorage`：`robin-provider-configs-v1`（各供应商配置）、`robin-active-image-model-v1`、`robin-model-preferences-v1`；302 Key 继续镜像旧键 `302-api-key`。密钥不进 IndexedDB、任务、历史、导出或日志。
- 验证情况：302 Top10 文生图、302 的 8 个 Wavespeed 参考/姿态编辑路径，以及 Seedream 官方直连与 `frameSize` 已做过真实调用验证；可灵官方与自定义的参考/姿态路径未经过真实调用，仅做 mock 合同测试。真实调用的记录和成片只留在本机，不随仓库发布。

## 浏览器本机保存

- `public/result-store.js` 使用 IndexedDB（库名 `robin-pictures-dream-atelier`，`results` + `assets` 两个 store）保存成功成片的最终 Blob、缩略图、提示词、配置、元数据、警告、完成时间和批次分组；单条记录采用白名单字段并保存 SHA-256，读取时校验大小和哈希。失败/排队任务和候选不入库。
- 每次成功且非候选的成片立即入库；历史不设上限。刷新、重开浏览器或重启本地服务后，历史和最近一批页签自动恢复。
- 存储不足或 IndexedDB 不可用不会推翻已生成结果：当前页面仍可预览下载，同时提示“刷新后会消失”，不会留下半写记录。
- “清除浏览器保存结果”只清 IndexedDB 并清空对应预览，不删除 `app/generated/` 的磁盘备份；磁盘备份也不会自动回填历史。历史只在同浏览器、同用户配置、同源可见，换端口、换浏览器或无痕窗口不共享。

## 本地接口

- `GET /health`
- `POST /api/generate`
- `GET /api/model-catalog`
- `GET /api/reference-library`（库不存在时返回 `available:false`）
- `GET /reference-library/<骨架>/<动作>/<文件>.png`（目录受限、只读）
- 其余 `/api/*` 返回 404；其他路径为 `public/` 静态文件。

`POST /api/generate` 主要字段（布尔选项均可选）：

```json
{
  "prompt": "玩家原始提示词",
  "provider": "302",
  "model": "nano-banana-3",
  "grid": "3x3",
  "frameSize": 256,
  "loopClosure": true,
  "outputFormat": "png",
  "transparent": true,
  "lowColorFrames": false,
  "matchReferenceLighting": false,
  "stabilizeMotion": true,
  "lowestTier": false,
  "poseReferenceDataUrl": "data:image/png;base64,...",
  "referenceImageDataUrl": "data:image/png;base64,..."
}
```

- `provider`：`302`（默认）/`seedream`/`kling`/`custom`。302 使用 `x-302-key`；其他使用 `x-provider-config`（白名单字段 `apiKey/region/baseUrl`）。`model` 须匹配 `lib/model-catalog.mjs` 中的适配器；自定义模型 ID 任意。
- `grid`：仅 `1x1/2x2/2x3/2x4/3x3`。`frameSize`：可传整数 32–2048，页面默认显式发送；不传或 `null` 保持模型原生单格尺寸，非法值外呼前 400。
- `loopClosure` 默认 `true`（`1x1` 不复制）；`outputFormat` 为 `png`/`jpeg`，JPEG 必须配 `transparent:false`；`transparent` 默认 `true`。
- `lowColorFrames`、`matchReferenceLighting` 默认 `false`，均为提示词约束；后者为 true 时必须带参考图。`stabilizeMotion` API 默认 `false`，仅透明 PNG 生效；非布尔值返回 400。
- `referenceImageDataUrl`、`poseReferenceDataUrl`：PNG/JPEG/WebP data URL，单张 ≤20MB；姿态图必须同时有角色参考图。302 的 8 个 Wavespeed 模型带图时会先经 `POST https://api.302ai.cn/302/upload-file` 上传获得 URL，再请求对应 `/edit`；可灵官方以原始 Base64 的 `refer_image` 发送；自定义以 multipart `image` / 重复 `image[]` 发送。`lowestTier:true` 仅供最低价合同测试。
- 成功响应：`finalImageBase64` + `finalMime`、`fileName`、`promptOriginal`、`promptUsed`、`warnings`、`metadata`（含 provider/model、`lowColorFrames`、`matchReferenceLighting`、`stabilizeMotion`、`motionStabilization`、`poseReferenceUsed`、`frameSize`、`sourceCellWidth/sourceCellHeight`、`frameResampling`、`motionQa` 等）、`rawBackup`、`localBackup`。PNG 另有透明度统计字段。
- 没有服务端批量接口；批量由前端拆成多次请求。`server.mjs` 先把原图写入 `app/generated/raw-*`，再把最终图写入 `sprite-*`。

## 工程结构

```text
app/
├── server.mjs                 本地 HTTP 服务、路由、静态文件、备份
├── lib/
│   ├── api302.mjs             302 请求/轮询、画幅与宽高比、提示词拼装
│   ├── generate.mjs           单次生成编排、校验、警告、元数据
│   ├── providers.mjs          四供应商适配器、能力门禁、错误文本
│   ├── model-catalog.mjs      供应商字段、302 Top10、官方直连模型
│   └── sprite-image.mjs       解码、裁格、缩放、闭环、透明统计、重编码
├── public/
│   ├── index.html / styles.css
│   ├── app.js                 页面状态、批量队列、预览、下载、历史、模型管理
│   ├── atlas-export.js        规范化 Atlas、Godot .tres、Cocos .plist、锚点与 README 构建（纯函数）
│   ├── result-store.js        IndexedDB 存取、哈希校验、持久存储申请
│   ├── motion-qa.js           自动质检与锚点稳定（前后端共用）
│   ├── action-guides.json     14 个动作模板
│   └── zip.js / assets/ / fonts/
├── tests/                     Node 单测 + 无头 Chrome 冒烟（mock，不耗额度）
├── generated/                 运行后产生的本地备份
└── package.json / pnpm-lock.yaml
```

## 测试

- `node tests/run.mjs` 或 `pnpm test`：当前 **91 个 Node 用例**，不访问真实供应商、不消耗额度。覆盖布局与提示词、五项提示词选项、裁格/闭环/透明、frameSize 归一化、姿态双图、参考库全量读取（上游动作数量变化时仍兼容；未安装可选动作库时验证安全降级）、供应商合同（含 8 个 Wavespeed `/edit` 的参数白名单与上传缓存、可灵 `refer_image`、自定义 `image[]`）、Seedream 官方、302.ai、可灵官方与自定义网关常见错误的中文提示与诊断信息保留、生成链路、本地服务路由、IndexedDB 记录白名单与配额错误。
- 浏览器冒烟（需本机 Chrome 与已安装依赖，全部用本地 mock）：`pnpm test:ui`（交互与批量）、`pnpm test:persistence`（IndexedDB 全链路，端口 8790）、`pnpm test:assist`（模板/参考库/候选/QA，8792）、`pnpm test:frame-size`（单帧尺寸，8798）、`pnpm test:models`（模型管理/密钥隔离，8799）、`pnpm test:atlas`（Atlas 三格式下载与历史恢复导出，8796）。
- 真实生成不进入自动测试，以免消耗额度；实测记录、请求摘要和成片不随仓库发布。

## 已知边界

- 真实生成需要供应商额度，一次约 1–6 分钟；批量串行，总耗时约为各项之和，页面需保持开启。失败不会自动重试提交。
- “低色 ≤30 色”“明暗与原图一致”是提示词要求，模型不保证逐像素遵守；当前不做本地量化。`frameSize` 重采样可能引入少量中间色；n 大于模型原始单格只会放大，不增加细节。
- 锚点稳定会抹平有意的位移，跳跃、翻滚、后跃、冲刺必须关闭；自动质检只覆盖几何/重复/亮度等客观信号。
- 闭环关闭时模型仍可能自行生成相似的末格；服务端不复制。透明 PNG 的“透明底”也依赖模型输出，若结果无 alpha 只会告警。
- 302 的 8 个 Wavespeed 编辑端点需要公网图片 URL：服务端会先用 `POST https://api.302ai.cn/302/upload-file` 上传每张不同的参考图（按 302 规则计费），拿到 URL 后在当前进程内按 Key + 图片缓存复用。上传后的图片位于 302 托管地址，请勿上传未获授权公开的内容。
- 各 `/edit` 端点的可选参数不同：如 MAI 不接收 `resolution`、Grok 不接收 `aspect_ratio`、Qwen 不接收 `output_format`，适配器已按各自文档白名单发送。Grok 编辑不传画幅时输出比例由输入图/默认值决定，最终仍由本地裁格到目标布局。
- 可灵与自定义的参考图/姿态图路径只做了 mock 合同测试，未进行真实调用；双图兼容性、透明度与自定义网关对 `image[]` 的支持以实际为准。
- 可灵官方文档要求参考图宽高均 ≥300px；应用为 `1x1` 生成的姿态板固定 256×256，可能不满足这一限制（该组合尚未实测）。
- 火山方舟错误中文提示依据其公开错误码映射；覆盖常见错误，新增或冷门错误码会显示上游原文与错误码。审核拦截、未开通和欠费等失败不会自动重试。
- 302.ai 是聚合服务，上游错误格式不完全统一；结构化错误码优先，其次才使用明确的上游文案和 HTTP 状态推断，仍无法判断时显示原文。常见提示不代替供应商控制台的账户、Key 权限与用量检查。
- 可灵错误提示依据其官方公开业务码表；任务失败如果只有文字说明，会尽量翻译明确的内容安全/欠费/限流原因，否则显示中文前缀和原文。自定义网关兼容性差异很大，提示是尽力分类；网关原文会保留并脱敏，不能保证识别所有自定义错误码。
- 浏览器本机保存受同源、浏览器配额与清理策略限制；API Key 只存在 `localStorage`（用户勾选保存时）。`app/generated/` 的磁盘备份不能代替交付文件。

## 许可证

- 本项目作者原创的源代码和文档采用 [MIT License](../LICENSE)。
- `public/fonts/` 下的字体归各自作者所有，按 SIL Open Font License 1.1 授权。完整条款见 [licenses/OFL-1.1.txt](../licenses/OFL-1.1.txt)，版权信息和依赖许可证见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。
- Node.js 依赖保持各自的许可证，其中直接依赖包括 `jpeg-js`（BSD-3-Clause）、`pngjs`（MIT）和仅用于开发/测试的 `puppeteer-core`（Apache-2.0）。
- `public/assets/background-reference.png` 是《崩坏：星穹铁道》官方立绘，© 米哈游版权所有，素材权利归米哈游所有。该图不适用 MIT License，不作开源素材再授权；项目按米哈游同人创作指引用于非商业同人展示，页面底部保留版权标识和权利声明。该指引不代表米哈游对本项目的授权、赞助或认可，请以适用地区官方最新版本为准。
- `tests/fixtures/` 中的 5 张图片均为项目作者用 AI 生成、仅用于自动化测试的原创夹具，不是米哈游官方素材，按项目 MIT License 随仓库分发。
- `../动作库资源/` 不随公开仓库分发，也不在 MIT 授权范围内；如另行取得授权后再按第三方声明处理。
