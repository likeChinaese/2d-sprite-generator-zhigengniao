# 第三方软件与素材声明

最后核对日期：2026-12-25

本文件记录仓库中第三方字体、依赖与素材的来源、版权和许可状态。根目录的
[MIT License](LICENSE) 仅适用于本项目作者创作的源代码和文档，以及本项目有权
按 MIT 授权的原创内容；第三方内容仍适用其各自许可证。本声明是归属和状态记录，
本身不授予任何额外权利。

## 字体

`app/public/fonts/` 中的 5 个字体文件均按
[SIL Open Font License 1.1](licenses/OFL-1.1.txt) 分发。下列版权信息取自字体
元数据及/或上游 `OFL.txt`；字体名称和未修改的原文件保持原有署名。

- **Cinzel** — `cinzel-500.ttf`、`cinzel-600.ttf`
  - 版权：Copyright 2020 The Cinzel Project Authors (https://github.com/NDISCOVER/Cinzel)
  - 上游：https://github.com/google/fonts/tree/main/ofl/cinzel
  - 许可证：SIL OFL 1.1
- **Noto Sans SC** — `noto-sans-sc-vf.ttf`
  - 版权：© 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'
  - 上游：https://github.com/google/fonts/tree/main/ofl/notosanssc
  - 许可证：SIL OFL 1.1
- **Noto Serif SC** — `noto-serif-sc-vf.ttf`
  - 版权：字体元数据为 © 2017-2023 Adobe (http://www.adobe.com/)；上游 `OFL.txt` 另列 Copyright 2012 Google Inc. All Rights Reserved.
  - 上游：https://github.com/google/fonts/tree/main/ofl/notoserifsc
  - 许可证：SIL OFL 1.1
- **Poiret One** — `poiret-one.ttf`
  - 版权：字体元数据为 Copyright (c) 2011, Denis Masharov (denis.masharov@gmail.com)；上游 `OFL.txt` 为 Copyright 2011 The Poiret One Project Authors (https://github.com/alexeiva/poiretone)
  - 上游：https://github.com/google/fonts/tree/main/ofl/poiretone
  - 许可证：SIL OFL 1.1

如后续修改字体文件，请重新核对 OFL 1.1 中关于修改版本和保留字体名称的要求。

## Node.js 依赖

这些软件包不随 Git 仓库分发，由 `pnpm install` 按 `app/pnpm-lock.yaml` 从软件包
仓库获取；安装后的每个软件包保留其自带的许可证文件。以下列出直接依赖：

| 软件包 | 锁定版本 | 许可证 | 上游 |
| --- | --- | --- | --- |
| `jpeg-js` | 0.4.4 | BSD-3-Clause | https://github.com/eugeneware/jpeg-js |
| `pngjs` | 7.0.0 | MIT | https://github.com/pngjs/pngjs |
| `puppeteer-core`（仅开发/测试） | 26.3.0 | Apache-2.0 | https://github.com/puppeteer/puppeteer |

`app/pnpm-lock.yaml` 还解析了若干传递依赖，其许可证包括 MIT、ISC、BSD-3-Clause
和 Apache-2.0。若以后发布包含这些依赖代码的安装包或二进制包，应一并附上相应
许可证全文及必要的版权声明。公开的 Release 懒人包仅随附运行必需的 `jpeg-js` 与
`pngjs`，并保留这两个软件包各自的许可证和版权文件；不包含开发/测试依赖。

## 米哈游官方素材

- `app/public/assets/background-reference.png` 是首页主视觉使用的官方立绘，由项目作者提供。
  - 权利归属：© 米哈游版权所有。《崩坏：星穹铁道》素材的权利归米哈游所有，其他内容的相关权利、利益均归各自所有者享有。
  - 使用说明：项目作者说明该图为《崩坏：星穹铁道》官方立绘，按米哈游同人衍生作品创作指引用于非商业同人展示；这不代表米哈游的商业授权、赞助、认可或与本项目的关联。
  - 授权边界：该图片不适用项目的 MIT License，不得将其作为项目原创素材或按 MIT 再授权。若使用方式不再符合适用地区的最新官方指引，请移除该图片。
- 官方指引参考：[《崩坏：星穹铁道》同人衍生作品创作指引（HoYoverse 中文页）](https://hsr.hoyoverse.com/zh-cn/news/125457)。各地区适用版本可能不同，请以官方最新公告为准。
- 页面底部保留了指引要求的版权标识和法律声明；修改页面时请继续保留。

## 项目原创测试素材

- `app/tests/fixtures/` 下的 5 张图片：`512x512立绘.png`、`robin-idle-sheet.png`、`robin-idle-1x1.png`、`robin-idle-2x2.png`、`robin-idle-2x2.jpg`。
  - 项目作者确认：这些图片均由项目作者使用 AI 生成，仅作为自动化测试夹具使用。
  - 它们不是米哈游官方素材，也不属于未确认来源的第三方素材；按项目的 [MIT License](LICENSE) 随公开仓库分发。

## 未纳入公开仓库的第三方素材

以下素材仅保留在本地工作目录中，**不进入公开 Git 仓库，也不作为 Release
附件发布**。它们不在本项目 MIT 许可的授权范围内；在确认权利或获得许可前，
不应将其作为开源素材公开再分发：

- `动作库资源/` —— 该目录的 `README.md` 说明其来自
  [hunmer/sprite-action-library](https://github.com/hunmer/sprite-action-library)
  （关联项目 [hunmer/sprite-action-studio](https://github.com/hunmer/sprite-action-studio)）。
  核对时上游仓库未声明许可证。公开仓库使用 `.gitignore` 排除该目录，不随仓库
  或懒人包分发；应用在缺少它时按“参考库不可用”正常降级。Windows 用户可通过
  `拉取动作库资源.bat` 从上游公开仓库下载到本地使用，该脚本不改变上游的许可
  状态，也不构成再分发授权。请先取得许可，再决定是否单独分发这些素材。
- 根目录旧版 ZIP 懒人包包含上述动作库资源，因此同样暂不公开；待取得许可或
  重新制作不含该资源的懒人包后再发布。公开的 Release 懒人包从公开源码和
  运行依赖重新制作，不包含该动作库资源。
