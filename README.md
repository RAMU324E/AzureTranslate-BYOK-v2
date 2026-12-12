# 译 BYOK (`byok-translate`)

<p align="center">
  <strong>简体中文</strong> · <a href="README_EN.md">English</a>
</p>

<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="译 BYOK" />
</p>

<p align="center">
  <strong>开源 BYOK 双语翻译浏览器扩展</strong><br/>
  本地 RT-DETR 漫画/图片翻译 · 网页与 arXiv 论文双语 · 视频双语字幕 &amp; 按需 Whisper ASR · 划词 / 输入框 / PDF
</p>

<p align="center">
  <a href="docs/QUICKSTART.md">📖 快速上手教程</a> ·
  <a href="https://github.com/RAMU324E/byok-translate/releases">📦 下载免构建 Release ZIP</a> ·
  <a href="LICENSE">📄 MIT License</a>
</p>

<p align="center">
  <img src="docs/images/manga-demo-showcase.jpg" alt="译 BYOK 漫画与彩色图文视觉精翻效果全景（日漫竖排 · Pixiv 图文混排 · 韩漫条漫）" />
</p>

---

## 漫画翻译效果对比

> 本地 ONNX Runtime Web（`RT-DETR v4-s INT8`）气泡与无框字检出 + BYOK 多模态模型翻译，保持原图横排/竖排方向、轮廓感知擦除与跨页角色记忆。

### 示例一：横竖混排地名框与多气泡竖排
![漫画翻译对比 - 示例一](docs/images/demo-manga-compare.png)

### 示例二：高反差战斗分镜、呐喊气泡与旁白框
![漫画翻译对比 - 示例二](docs/images/demo-manga-compare-2.png)

---

## 其他场景效果一览

| arXiv 论文双语 & 一键 HTML/PDF 入口 | GitHub 技术文档双语（保留代码块） |
| :---: | :---: |
| ![arXiv 双语效果](docs/images/demo-arxiv-bilingual.png) | ![GitHub 双语效果](docs/images/demo-github-bilingual.png) |

| YouTube 双语字幕 & 按需 AI 字幕 | 流式划词词典（音标 + 双语例句 + 朗读） |
| :---: | :---: |
| ![YouTube 双语字幕](docs/images/demo-youtube-subtitles.png) | ![流式划词词典](docs/images/demo-selection-dict.png) |

---

## 核心特性

`byok-translate`（译 BYOK）以纯 TypeScript + Preact + Vite 8 + MV3 净室架构构建，所有配置与 API 密钥仅保存在本地浏览器，无账号体系、无会员弹窗、无远程遥测：

> **实测说明**：本仓库的浏览器端到端与漫画翻译实测均基于 **DeepSeek**（`OpenAI 兼容` 协议）完成；**OpenAI Responses / Claude / Gemini** 按各厂商最新官方 API 规范实现（含推理/思考强度控制与跨页前缀 / Ephemeral 提示词缓存），并由自动化协议单测覆盖。

- **本地 RT-DETR v4-s INT8 + 多模态漫画 / 图片翻译**：
  - 本地 ONNX Runtime Web (WASM) 检出气泡与无框嵌字，支持长条漫 1:1.45 重叠滑窗切片；
  - 识图支持 **OpenAI 兼容 / OpenAI Responses / Claude / Gemini**，内置跨页角色记忆、漫画术语表、主色分析、轮廓感知纯色擦除与无框浮空字四边边缘融合擦除；
  - 内置 **429 个漫画站点与 154 组站点专用选择器**，自动跳过首页封面网格与懒加载还原；支持贴边 `M` 按钮或 `Alt+M` 整章并发预加载（默认 10 并发，超长条漫自动降权至 4 路防限流）、任意网页图片右键「翻译图片 / 还原图片」、悬停按住 `Alt` 瞬切原图对比与 403/401 防盗链 Referer 动态自愈；
  - 支持 **一键清除最近 30 分钟双端缓存**（Popup 底部与设置页均可触发）与 **自动脱敏调试日志中心**（可选通过 Native Host 写入本地 `debug.log`，2MB 自动轮转）。
- **三大厂四种原生协议 + 无限自定义接口（BYOK）**：
  - 精简无冗余服务入口：原生支持 **OpenAI 兼容（`/chat/completions`）**、**OpenAI Responses 推理格式（`/v1/responses`）**、**Claude (Anthropic)**、**Gemini (Google)**，以及免 Key 的 **Google / 微软翻译**；
  - 支持无限 `+ 新建自定义配置`（可选协议类型），DeepSeek / OpenRouter / Groq / Ollama / 任意中转站直接填写即可；
  - 内置 `reasoningEffort` 翻译思考强度控制（`default / none / minimal / low / medium / high / max`）。
- **赤陶暖纸 / 暖炭双主题 & 全界面中英一键切换**：
  - 低眩光暖纸浅色与暖炭深色主题（浅色 / 深色 / 跟随系统），配套极简双色块图标、右侧贴边悬浮栏与直达一级右键菜单；
  - 完整接入 Chrome 原生 `_locales`（默认简体中文，英文浏览器自动切英文），并在设置页顶部提供 **一键 `中 / EN` 切换**（覆盖 Popup、设置全 9 页、侧边栏、PDF 阅读器、本地字幕工具页与页面浮层）。
- **视频双语字幕、实时会议字幕 + 按需 Whisper ASR**：
  - `document_start` 早注入 + YouTube 初始已开 CC 自动探测，内置 **200 个视频站字幕适配器**（YouTube / Netflix / Disney+ / Twitch / Crunchyroll / Coursera / Udemy / 巴哈姆特动画疯等），并支持实时会议双语字幕（Google Meet / Zoom / Teams 等），完整兼容 WebVTT / SRT / ASS / TTML / JSON3 / XML；
  - 外语无字幕 HTML5 `<video>` 与内嵌 iframe 播放器按需展示悬浮「AI 字幕」按钮，唤醒本地 `native-asr`（0 常驻后台进程）调用 `ffmpeg` / `yt-dlp` + Groq/OpenAI Whisper 生成双语字幕；**国内中文视频站（B 站等）与「从不翻译此站」默认不打扰，绝不乱贴浮标**；
  - `Alt+[` / `Alt+]` / `Alt+\` 无损实时调轴（不重调 LLM），`Alt+Shift+D` 导出带 UTF-8 BOM 双语 `.srt`。
- **完整阅读与生产力套件**：
  - 内置 **659 条网页站点适配规则**（Reddit / X / GitHub / BBC / Bluesky / GitLab / AO3 / Hacker News 等）与 7 套 **智能自动切换** 专家预设；
  - **arXiv 论文助手**（摘要页一键打开双语 HTML 与双语 PDF，完整保留公式）、本地 PDF 双语阅读与导出、本地字幕文件翻译；
  - **流式划词翻译与词典**（1–3 秒首字流式输出 + 原语种双语例句 + 原生语音朗读 + 复制反馈）、**输入框默认自动中↔英互译**（连按三空格或 `//zh 文本` 回车，默认关闭常驻浮条防打扰）、侧边栏 AI 对话与 AI 写作。

---

## 界面预览

| 基本设置（暖纸浅色 · `中 / EN` 切换） | 漫画 / 图片设置（暖炭深色） |
| :---: | :---: |
| ![Options Basic Light](docs/images/options-basic-light.png) | ![Options Manga Dark](docs/images/options-manga-dark.png) |

| 弹窗（浅色） | 弹窗（深色） |
| :---: | :---: |
| ![Popup Light](docs/images/popup-light.png) | ![Popup Dark](docs/images/popup-dark.png) |

### 安卓手机实机预览（Edge Canary + `.crx`）

| 手机实机漫画翻译（本地 RT-DETR + DeepSeek） | 手机端底部控制弹窗 |
| :---: | :---: |
| <img src="docs/images/demo-mobile-manga.png" width="300" alt="安卓手机实机漫画翻译效果" /> | <img src="docs/images/demo-mobile-popup.png" width="300" alt="安卓手机端底部弹窗抽屉" /> |

---

## 快速开始

> 完整图文版见 **[docs/QUICKSTART.md](docs/QUICKSTART.md)**。

### 1. 安装扩展（桌面 Chrome / Edge & 安卓手机 / 平板）

**桌面端（Chrome / Edge）**：
1. 前往 [Releases](https://github.com/RAMU324E/byok-translate/releases) 下载 `byok-translate-v0.2.3.zip` 并解压到本地固定目录（之后不要删除该目录）。
2. 打开 `chrome://extensions`（Edge 打开 `edge://extensions`），开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择解压后的目录即可。

**安卓手机 / 平板（通用触屏适配）**：
- **Edge Canary（推荐）**：从 [Releases](https://github.com/RAMU324E/byok-translate/releases) 下载 `byok-translate-v0.2.3.crx` → 打开 Edge Canary 的 `设置 → 关于 Microsoft Edge` 连点版本号解锁 **开发人员选项** → 进入 `开发人员选项 → Extension install by crx` 选中 `.crx` 文件点确认即可。
- **Mises / Lemur 等支持扩展的安卓浏览器**：直接在扩展管理页选择 `byok-translate-v0.2.3.zip` 或 `.crx` 离线加载。
- 触屏操作：单击悬浮球翻译、**长按悬浮球**展开快捷菜单、已翻漫画图**双击**切换原图对比、弹窗点 **文本** 自动在新标签页打开文本快译；手机/平板运行时会自动收敛漫画并发（手机上限 3、平板上限 5）防爆内存，且可从电脑端导出配置 JSON 一键导入。

如需从源码构建（Node.js 20+ / pnpm）：

```bash
git clone https://github.com/RAMU324E/byok-translate.git
cd byok-translate
corepack pnpm install
corepack pnpm pack:release   # 构建 dist/ 并生成 .zip 与签名 .crx
```

构建产物输出至 `dist/`，在浏览器加载该目录即可。

### 2. 配置自己的 API Key

1. 点击工具栏 **`译 BYOK`** 图标 → 右上角齿轮 → 左侧 **翻译服务**。
2. 选择协议（DeepSeek / OpenRouter / 中转站直接选 **OpenAI 兼容**，也支持 **OpenAI Responses / Claude / Gemini** 或新建自定义配置），打开 **启用** 开关，填入 **API Key**、**接口地址** 和 **模型名**。
3. 选支持视觉的多模态模型可同时用于网页和漫画；**翻译思考强度** 默认推荐 `medium`，追求速度可选 `low` 或 `none`；网页并发数与 RPS 可在卡片下方 **高级参数** 中调整。
4. 点 **测试连接** 通过后，点 **设为默认网页服务** / **设为漫画视觉模型** 即可。

### 3. 日常使用（网页 / 漫画 / 视频）

- **网页双语**：点右侧悬浮球或按 `Alt+A`（主内容）/ `Alt+W`（整页），按 `Alt+T` 切换双语 / 仅译文；选中文字可流式查词翻译，输入框连按三空格或 `//zh 文本` 回车可自动中↔英互译。
- **漫画 / 图片**：打开漫画章节页点右侧 **`M`** 按钮或按 `Alt+M` 整章并发翻译；任意网页图片 **右键 → 翻译图片 / 还原图片**；悬停按住 `Alt` 瞬切原图；翻错了可在 Popup 底部点 **清30分缓存** 重翻；自建或小众漫画站可在 **设置 → 漫画 / 图片 → 站点白名单** 每行填域名（支持 `*.example.com`、`-排除域名`）。
- **视频字幕**：YouTube / Netflix 等 200 个站点自动显示双语字幕；无字幕外语视频可双击运行 `native-asr/install-native-host.bat` 并在 **设置 → 视频字幕** 填入 Groq / OpenAI Whisper Key，播放时点右上角 **AI 字幕** 按需转录（`Alt+[` / `Alt+]` 调轴，`Alt+Shift+D` 导出双语 `.srt`）。

---

## 默认快捷键

精简后的 8 条中文快捷键（均可在 `chrome://extensions/shortcuts` 自定义）：

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt+A` | 翻译 / 还原当前页面 |
| `Alt+W` | 翻译 / 还原整个页面 |
| `Alt+T` | 切换双语 / 仅译文 |
| `Alt+M` | 翻译 / 还原当前漫画章节 |
| *（按需自定义）* | 翻译当前输入框 / 打开侧边栏翻译 / 切换鼠标悬停直接翻译 / 打开 AI 写作助手 |

---

## 常用配置入口

详细图文教程请阅读 **[快速上手教程（docs/QUICKSTART.md）](docs/QUICKSTART.md)**：

- **语言、主题、专家预设与译文样式**：`设置 → 基本`（右上角可一键 `中 / EN` 切换界面语言）
- **配置 AI API Key、协议、网页并发与 RPS**：`设置 → 翻译服务`（OpenAI 兼容 / OpenAI Responses / Claude / Gemini / 自定义配置，高级参数内可调并发与 RPS）
- **漫画字体、并发、站点白名单、30 分钟清缓存、调试日志**：`设置 → 漫画 / 图片`
- **视频字幕样式 & Whisper ASR 配置**：`设置 → 视频字幕`
- **划词、输入框、PDF 与侧边栏**：`设置 → 交互与工具`
- **无字幕视频本地音频抽取注册**：双击运行 `native-asr/install-native-host.bat`

---

## 开发与验证

```bash
corepack pnpm typecheck   # TypeScript 严格类型检查
corepack pnpm test        # 全套 Vitest 单元测试
corepack pnpm build       # Vite 8 + CRXJS 生产构建
```

---

## 开源协议与致谢

- 本项目以 **[MIT License](LICENSE)** 开源发布，仅作非盈利技术学习与个人阅读辅助工具。
- 感谢开源基础架构 [open-immersive-translate](https://github.com/ymcwiki/open-immersive-translate) (MIT)、[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 及开源漫画文本检测模型社区。
