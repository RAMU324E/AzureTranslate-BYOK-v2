# BYOK Translate (`byok-translate`)

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <img src="public/icons/icon-128.png" width="96" height="96" alt="BYOK Translate" />
</p>

<p align="center">
  <strong>100% open-source, clean-room BYOK bilingual translation browser extension</strong><br/>
  Bilingual Web Pages · Local RT-DETR Manga &amp; Image Vision Translation · Video &amp; Live Meeting Subtitles + Whisper ASR · arXiv / PDF / Side Panel / Streaming Selection
</p>

<p align="center">
  <a href="docs/QUICKSTART.md">📖 Quickstart Guide (ZH)</a> ·
  <a href="https://github.com/RAMU324E/byok-translate/releases">📦 Download Prebuilt Release ZIP</a> ·
  <a href="LICENSE">📄 MIT License</a>
</p>

---

## Core Features

`byok-translate` (BYOK Translate) is built from scratch with TypeScript + Preact + Vite 8 + Manifest V3. All settings and API keys stay strictly inside your local browser storage — no accounts, no paywall popups, and no remote telemetry:

- **Warm Paper & Warm Charcoal Dual Themes**: Low-glare light and dark themes (Light / Dark / System) paired with a minimal two-tone extension icon, edge-docked floating dock (bilingual web toggle + `M` manga chapter button), native Chrome `_locales` support (Chinese & English), and clean top-level context menus.
- **Big-3 Native Protocols + Unlimited Custom Endpoints (BYOK)**:
  - Streamlined provider setup with native support for **OpenAI Compatible (`/chat/completions`)**, **OpenAI Responses (`/v1/responses`)**, **Claude (Anthropic)**, and **Gemini (Google)**, plus zero-key **Google / Microsoft** fallback translators.
  - Add unlimited `+ Custom Provider` entries with selectable protocol types — connect DeepSeek, OpenRouter, Groq, Ollama, or any compatible proxy in seconds.
  - Built-in `reasoningEffort` control (`default / none / minimal / low / medium / high / max`) for reasoning models.
- **Smart Domain Prompt Presets & Glossaries**:
  - 7 built-in translation presets (General, Technical, Academic, Social, Fiction, ACG, News) with **Smart Auto** switching based on site domain and page context.
  - One-click built-in glossaries (`AI / Dev` and `ACG / Light Novel`) plus full JSON config import/export.
- **Local RT-DETR v4-s INT8 + Multimodal Manga & Image Visual Translation**:
  - Local ONNX Runtime Web (WASM) detects speech bubbles and borderless floating text, with 1:1.45 overlapping sliding-window slicing for ultra-long vertical webtoons.
  - Vision translation supports **OpenAI Compatible / OpenAI Responses / Claude / Gemini**, featuring cross-page character memory, manga glossaries, dominant-color quantization, contour-aware bubble erasure, and 4-edge bilinear blending for borderless text.
  - Built-in support for **429 manga sites** with cover-grid filtering and lazy-load protection; press the edge `M` button or `Alt+M` to batch-translate a whole chapter concurrently (default 10x concurrency, auto-throttled to 4x on long vertical strips), right-click any image for **Translate / Restore image**, hold `Alt` to peek at the original image, and auto-recover from 403/401 hotlink blocks via dynamic session DNR `Referer` rules.
  - Includes **one-click 30-minute dual-cache purge** (accessible from both Popup and Options) and a **sanitized Debug Log Center** (optional local rotating `debug.log` via Native Host).
- **Video Subtitles, Live Meeting Captions & On-Demand Whisper ASR**:
  - Early `document_start` injection with built-in adapters for **200 video subtitle sites** (YouTube, Bilibili, Netflix, Disney+, Twitch, Crunchyroll, Coursera, Udemy, and more), plus **live meeting bilingual captions** (Google Meet, Zoom, Microsoft Teams, etc.), supporting WebVTT / SRT / ASS / TTML / JSON3 / XML.
  - Automatically displays a floating **AI Subtitles** button on captionless HTML5 `<video>` and embedded iframe players, waking a local zero-daemon `native-asr` helper (`ffmpeg` / `yt-dlp` + Groq/OpenAI Whisper) strictly on demand.
  - Lossless real-time subtitle offset tuning (`Alt+[` / `Alt+]` / `Alt+\`) without re-calling the LLM, and one-key bilingual `.srt` export (`Alt+Shift+D`, UTF-8 BOM).
- **Complete Reading & Productivity Suite**:
  - **659 built-in web site adaptation rules** (Reddit, X, GitHub, Bluesky, GitLab, AO3, Hacker News, BBC, etc.).
  - **arXiv Paper Helper** for one-click bilingual abstract and HTML paper reading with inline math (`<math>`) preservation.
  - Bilingual PDF reader & export, local subtitle file translator, **streaming selection translation**, hover translation, active input box translation, side panel AI chat, and AI writing assistant.

---

## Screenshots

| Basic Options (Warm Paper Light) | Manga / Image & Debug Logs (Warm Charcoal Dark) |
| :---: | :---: |
| ![Options Basic Light](docs/images/options-basic-light.png) | ![Options Manga Dark](docs/images/options-manga-dark.png) |

| Popup (Light) | Popup (Dark) |
| :---: | :---: |
| ![Popup Light](docs/images/popup-light.png) | ![Popup Dark](docs/images/popup-dark.png) |

---

## Installation

### Option 1: Download Prebuilt Release ZIP (Recommended)

1. Download the latest `byok-translate-*.zip` from [Releases](https://github.com/RAMU324E/byok-translate/releases) and extract it to a permanent folder.
2. Open your browser's extension page (`chrome://extensions` or `edge://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder.

### Option 2: Build from Source

Requires Node.js 20+ and pnpm (via `corepack`):

```bash
git clone https://github.com/RAMU324E/byok-translate.git
cd byok-translate
corepack pnpm install
corepack pnpm build
```

Load the generated `dist/` directory as an unpacked extension in Chrome or Edge.

---

## Keyboard Shortcuts

Default shortcuts (customizable at `chrome://extensions/shortcuts`):

| Shortcut | Action |
| :--- | :--- |
| `Alt+A` | Toggle page translation |
| `Alt+W` | Toggle whole-page translation |
| `Alt+T` | Toggle bilingual / translation-only |
| `Alt+M` | Toggle manga chapter translation |
| *(Unbound)* | Translate active input box / Open translation side panel / Toggle direct hover translation / Open AI writing assistant |

---

## Configuration Overview

- **Languages, Theme, Presets & Styles**: `Options → Basic`
- **AI API Keys & Protocols**: `Options → Services` (OpenAI Compatible / OpenAI Responses / Claude / Gemini / Custom Providers)
- **Manga Fonts, Concurrency, Site Rules, 30-Min Cache Purge & Debug Logs**: `Options → Manga / Image`
- **Video Subtitles & Whisper ASR**: `Options → Video Subtitles`
- **Selection, Input Box, PDF & Side Panel**: `Options → Interaction & Tools`
- **Local Audio Extraction for Captionless Videos**: Run `native-asr/install-native-host.bat`

---

## Development & Verification

```bash
corepack pnpm typecheck   # Strict TypeScript check
corepack pnpm test        # Vitest unit test suite
corepack pnpm build       # Vite 8 + CRXJS production build
```

---

## License & Acknowledgments

- Released under the **[MIT License](LICENSE)** for non-commercial technical learning and personal reading assistance.
- Thanks to the open-source MIT browser translation ecosystem, [ONNX Runtime Web](https://github.com/microsoft/onnxruntime), and the open-source manga text detection model community.
