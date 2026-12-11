# 译 BYOK (`byok-translate`)

<p align="center">
  <strong>简体中文</strong> · <a href="README_EN.md">English</a>
</p>

<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="译 BYOK" />
</p>

<p align="center">
  <strong>100% 开源净室重构的 BYOK 全场景双语翻译浏览器扩展</strong><br/>
  网页双语翻译 · RT-DETR 本地漫画/图片视觉精翻 · 视频双语字幕 &amp; Whisper ASR · PDF / 侧边栏 / 划词
</p>

<p align="center">
  <a href="docs/QUICKSTART.md">📖 快速上手教程</a> ·
  <a href="https://github.com/RAMU324E/byok-translate/releases">📦 下载免构建 Release ZIP</a> ·
  <a href="LICENSE">📄 MIT License</a>
</p>

---

## 核心特性

`byok-translate`（译 BYOK）以纯 TypeScript + Preact + Vite 8 + MV3 净室架构构建，所有配置与 API 密钥仅保存在本地浏览器，无账号体系、无会员弹窗、无远程遥测：

- **赤陶暖纸 / 暖炭双主题**：柔和低眩光的书页浅色与暖炭深色主题（支持浅色 / 深色 / 跟随系统），配套极简双色块 `译 BYOK` 图标、右侧贴边悬浮栏（双色块网页翻译 + `M` 漫画翻译）与直达一级右键菜单。
- **三大厂四种原生协议 + 全兼容接口**：
  - 精简无冗余服务入口：原生支持 **OpenAI 兼容（`/chat/completions`）**、**OpenAI Responses 推理格式（`/v1/responses`）**、**Claude (Anthropic)**、**Gemini (Google)**，以及免 Key 的 **Google / 微软翻译**；
  - 支持无限 `+ 新建自定义配置`（可选协议类型），DeepSeek / OpenRouter / Groq / Ollama / 任意中转直接填写兼容地址即可；
  - 内置 `reasoningEffort` 翻译思考强度控制（`default / none / minimal / low / medium / high / max`）。
- **智能场景专家预设 & 术语表**：
  - 内置 7 套翻译专家预设（通用、技术、学术、社媒、小说、ACG、资讯），默认 **智能自动** 按当前域名与页面语境自动切换风格；
  - 术语表支持一键导入 `AI / 开发常用词库` 与 `ACG / 轻小说常用词库`，并支持配置 JSON 一键导入导出。
- **本地 RT-DETR v4-s INT8 + 多模态漫画 / 图片视觉精翻**：
  - 本地 ONNX Runtime Web (WASM) 自动检出气泡与无框自由嵌字，支持超长韩国条漫 1:1.45 重叠滑窗防截断；
  - 视觉识图阶段同时支持 **OpenAI 兼容 / OpenAI Responses / Claude / Gemini**，内置跨页角色记忆、术语表、量化主色分析、轮廓感知纯色气泡擦除与无框浮空字四边双线性边缘融合擦除（告别生硬灰贴片与原字重影）；
  - 内置 **429 个漫画站点与专用选择器**，自动过滤首页封面网格与懒加载属性防还原；支持右侧贴边 `M` 按钮或 `Alt+M` 快捷键整章并发预加载（默认 10 并发，超长条漫自动降权至 4 路防限流）、任意网站右键「翻译图片 / 还原图片」、按住 `Alt` 瞬切原图对比与 403/401 防盗链 Referer 动态自愈；
  - 支持 **一键清除最近 30 分钟双端缓存**（Popup 底部与设置页均可触发）与 **自动脱敏调试日志中心**（可选通过 Native Host 写入本地 `debug.log`，2MB 自动轮转）。
- **视频双语字幕、实时会议字幕 + 按需 Whisper ASR**：
  - `document_start` 早注入防漏抓，内置 **200 个视频站字幕适配器**（YouTube / Bilibili / Netflix / Disney+ / Twitch / Crunchyroll / Coursera / Udemy / 巴哈姆特动画疯等），并支持实时会议双语字幕（Google Meet / Zoom / Teams 等），完整兼容 WebVTT / SRT / ASS / TTML / JSON3 / XML；
  - 无字幕 HTML5 `<video>` 与内嵌 iframe 播放器自动展示悬浮「AI 字幕」按钮，按需唤醒本地 `native-asr`（0 常驻后台进程）调用 `ffmpeg` / `yt-dlp` + Groq/OpenAI Whisper 生成双语字幕；
  - `Alt+[` / `Alt+]` / `Alt+\` 无损实时调轴（不重调 LLM，原生字幕与 ASR 均可用），`Alt+Shift+D` 导出带 UTF-8 BOM 双语 `.srt`。
- **完整阅读与生产力套件**：内置 **659 条网页站点适配规则**（Reddit / X / GitHub / Bluesky / GitLab / AO3 / Hacker News 等）、**arXiv 论文助手**（摘要页与 HTML 论文一键双语阅读与公式保留）、PDF 双语阅读与导出、本地字幕文件翻译、**流式划词翻译** / 悬停 / 输入框翻译、侧边栏 AI 对话与 AI 写作。

---

## 界面预览

| 基本设置（暖纸浅色） | 漫画 / 图片与调试日志（暖炭深色） |
| :---: | :---: |
| ![Options Basic Light](docs/images/options-basic-light.png) | ![Options Manga Dark](docs/images/options-manga-dark.png) |

| 弹窗（浅色） | 弹窗（深色） |
| :---: | :---: |
| ![Popup Light](docs/images/popup-light.png) | ![Popup Dark](docs/images/popup-dark.png) |

---

## 安装方式

### 方式一：直接下载 Release ZIP（推荐，无需编译）

1. 前往 [Releases](https://github.com/RAMU324E/byok-translate/releases) 下载 `byok-translate-v0.1.0.zip` 并解压到本地固定目录。
2. 打开 Chrome / Edge 扩展管理页（`chrome://extensions` 或 `edge://extensions`），开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择解压后的目录即可。

### 方式二：从源码构建

需要 Node.js 20+ 与 pnpm（内置 `corepack`）：

```bash
git clone https://github.com/RAMU324E/byok-translate.git
cd byok-translate
corepack pnpm install
corepack pnpm build
```

构建产物输出至 `dist/`，在浏览器加载该目录即可。

---

## 常用配置入口

详细图文教程请阅读 **[快速上手教程（docs/QUICKSTART.md）](docs/QUICKSTART.md)**：

- **语言、主题、专家预设与译文样式**：`设置 → 基本`
- **配置 AI API Key & 协议格式**：`设置 → 翻译服务`（OpenAI 兼容 / OpenAI Responses / Claude / Gemini / 自定义配置）
- **漫画字体、并发、站点白名单、30 分钟清缓存、调试日志**：`设置 → 漫画 / 图片`
- **视频字幕样式 & Whisper ASR 配置**：`设置 → 视频字幕`
- **划词、输入框、PDF 与侧边栏**：`设置 → 交互与工具`
- **无字幕视频本地音频抽取注册**：双击运行 `native-asr/install-native-host.bat`

---

## 开发与验证

```bash
corepack pnpm typecheck   # TypeScript 严格类型检查
corepack pnpm test        # 全套 Vitest 单元测试（85 个测试文件 / 466 项用例）
corepack pnpm build       # Vite 8 + CRXJS 生产构建
```

---

## 开源协议与致谢

- 本项目以 **[MIT License](LICENSE)** 开源发布，仅作非盈利技术学习与个人阅读辅助工具。
- 感谢开源基础架构 [open-immersive-translate](https://github.com/ymcwiki/open-immersive-translate) (MIT)、[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 及开源漫画文本检测模型社区。
