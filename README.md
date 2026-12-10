# 译 BYOK (`AzureTranslate BYOK v2`)

<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="译 BYOK" />
</p>

<p align="center">
  <strong>100% 开源净室重构的 BYOK 全场景双语翻译浏览器扩展</strong><br/>
  网页双语翻译 · RT-DETR 本地漫画/图片视觉精翻 · 视频双语字幕 &amp; Whisper ASR · PDF / 侧边栏 / 划词
</p>

<p align="center">
  <a href="docs/QUICKSTART.md">📖 快速上手教程</a> ·
  <a href="https://github.com/RAMU324E/AzureTranslate-BYOK-v2/releases">📦 下载免构建 Release ZIP</a> ·
  <a href="LICENSE">📄 MIT License</a>
</p>

---

## 为什么做 v2 净室版？

`AzureTranslate BYOK v2` 彻底脱离臃肿的第三方混淆闭源代码，以纯 TypeScript + Preact + Vite 8 + MV3 净室架构重建，所有配置与 API 密钥仅保存在本地浏览器，无账号体系、无会员弹窗、无远程遥测：

- **护眼极简蓝设计**：低眩光雾蓝浅色 / 深石板暗色双主题自适应，配套重绘蓝色 `译 BYOK` 图标、蓝色悬浮球与蓝色 `M` 整章漫画按钮。
- **御三家原生 + 全兼容接口**：开箱支持 **OpenAI 兼容**（含 DeepSeek / OpenRouter / Groq / Ollama 本地模型 / 任意中转）、**Anthropic Claude**、**Google Gemini**，以及免 Key 的 Google / 微软翻译；内置 `reasoningEffort`（思考深度：`default / none / minimal / low / medium / high / max`）控制。
- **本地 RT-DETR v4-s INT8 + 多模态漫画/图片视觉精翻**：
  - 本地 ONNX Runtime Web (WASM) 自动检出气泡与自由嵌字，支持超长韩国条漫 1:1.45 重叠滑窗防截断；
  - 视觉识图阶段同时支持 **OpenAI / Claude / Gemini** 三大格式，内置跨页角色记忆、术语表、轮廓感知擦除、椭圆黑边保护、直播弹幕/聊天列表自动横排；
  - 支持点击蓝色 `M` 按钮整章并发预加载（默认 10 并发，超长条漫自动降权至 4 路防 429）、任意网站右键「翻译图片 / 还原图片」、按住 `Alt` 瞬切原图对比、403/401 防盗链 Referer 动态自愈；
  - 支持 **一键清除最近 30 分钟漫画缓存**（Popup 底部与设置页均可触发）与 **自动脱敏调试日志中心**（可选通过 Native Host 写入本地 `debug.log`，2MB 自动轮转）。
- **视频双语字幕 + 按需 Whisper ASR**：
  - 内置 YouTube / Bilibili / Netflix / Disney+ / Twitch / Coursera / Udemy 等主流平台原生字幕捕获；
  - 针对无字幕 HTML5 `<video>` 站点提供悬浮「AI 字幕」按钮，按需唤醒本地 `native-asr`（0 常驻后台进程）调用 `ffmpeg` / `yt-dlp` + Groq/OpenAI Whisper 生成精准双语字幕，支持 `Alt+[` / `Alt+]` / `Alt+\` 实时调轴与 `Alt+Shift+D` 导出双语 `.srt`。
- **完整生产力套件**：现代 Reddit (Shreddit) / X (Twitter) / GitHub / Bluesky / GitLab / AO3 等站点深度适配、PDF 双语阅读导出、划词/悬停/输入框翻译、侧边栏 AI 对话与写作。

---

## 界面预览

| 基本设置（护眼浅色） | 漫画 / 图片与调试日志（护眼深色） |
| :---: | :---: |
| ![Options Basic Light](docs/images/options-basic-light.png) | ![Options Manga Dark](docs/images/options-manga-dark.png) |

| 弹窗（浅色） | 弹窗（深色） |
| :---: | :---: |
| ![Popup Light](docs/images/popup-light.png) | ![Popup Dark](docs/images/popup-dark.png) |

---

## 安装方式

### 方式一：直接下载 Release ZIP（推荐，无需编译）

1. 前往 [Releases](https://github.com/RAMU324E/AzureTranslate-BYOK-v2/releases) 下载 `AzureTranslate-BYOK-v2.0.0.zip` 并解压到本地固定目录。
2. 打开 Chrome / Edge 扩展管理页（`chrome://extensions` 或 `edge://extensions`），开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择解压后的 **`dist`** 目录即可。

### 方式二：从源码构建

需要 Node.js 20+ 与 pnpm（内置 `corepack`）：

```bash
git clone https://github.com/RAMU324E/AzureTranslate-BYOK-v2.git
cd AzureTranslate-BYOK-v2
corepack pnpm install
corepack pnpm build
```

构建产物输出至 `dist/`，在浏览器加载该目录即可。

---

## 常用配置入口

详细图文教程请直接阅读 **[快速上手教程（docs/QUICKSTART.md）](docs/QUICKSTART.md)**：

- **配置 AI API Key**：`设置 → 翻译服务`（支持 OpenAI 兼容 / DeepSeek / Claude / Gemini / OpenRouter / Groq / Ollama）
- **漫画字体、并发、自定义站点白名单、30 分钟清缓存、调试日志**：`设置 → 漫画 / 图片`
- **视频字幕样式 & Whisper ASR 配置**：`设置 → 视频 / 交互 → 字幕样式`
- **无字幕视频本地音频抽取注册**：双击运行 `native-asr/install-native-host.bat`

---

## 开发与验证

```bash
corepack pnpm typecheck   # TypeScript 严格类型检查
corepack pnpm test        # 全套 Vitest 单元测试（73 个测试文件 / 354+ 用例）
corepack pnpm build       # Vite 8 + CRXJS 生产构建
```

---

## 开源协议与致谢

- 本项目以 **[MIT License](LICENSE)** 开源发布，仅作非盈利技术学习与个人阅读辅助工具。
- 感谢开源基础架构 [open-immersive-translate](https://github.com/ymcwiki/open-immersive-translate) (MIT)、[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 及开源漫画文本检测模型社区。
