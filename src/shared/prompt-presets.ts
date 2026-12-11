import type { GlossaryEntry } from "./types";

export type PromptPresetId =
  | "auto"
  | "general"
  | "tech"
  | "academic"
  | "social"
  | "fiction"
  | "acg"
  | "news";

export type ConcretePromptPresetId = Exclude<PromptPresetId, "auto">;

export interface PromptPresetMeta {
  id: ConcretePromptPresetId;
  label: string;
  shortLabel: string;
  description: string;
  styleGuide: string;
}

export const PROMPT_PRESETS: readonly PromptPresetMeta[] = [
  {
    id: "general",
    label: "通用流畅",
    shortLabel: "通用流畅",
    description: "自然地道、忠实原意，适合日常网页与综合阅读",
    styleGuide:
      "Use clear, natural, idiomatic phrasing suited for everyday web reading. Prioritize readability and faithful meaning over literal word-for-word translation while preserving the original tone and structure.",
  },
  {
    id: "tech",
    label: "技术 / 开发",
    shortLabel: "技术开发",
    description: "适合文档、GitHub 与技术博客，保留代码标识与开发术语",
    styleGuide:
      "Technical and software engineering style. Be concise, precise, and clear. Keep code identifiers, CLI flags, API/method names, file paths, library/package/product names, and established CS terms (e.g., Token, PR, Hook, Middleware, Container, Runtime) untranslated or in standard target-language developer usage.",
  },
  {
    id: "academic",
    label: "学术论文",
    shortLabel: "学术论文",
    description: "适合 arXiv、期刊与科研文献，行文严谨并保留公式与引文",
    styleGuide:
      "Formal academic and scientific style. Use precise, standard domain terminology and objective scholarly prose. Preserve mathematical equations, variables, citations, statistical notations, and standard abbreviations accurately without altering their meaning.",
  },
  {
    id: "social",
    label: "社媒 / 论坛",
    shortLabel: "社媒论坛",
    description: "适合 X、Reddit、HN 等社区，还原口语语气、热梗与反讽",
    styleGuide:
      "Natural conversational social-media and forum style. Capture colloquial tone, slang, humor, irony, and internet memes idiomatically rather than translating stiffly. Preserve @handles, #hashtags, cashtags, URLs, emojis, and crypto addresses or hashes intact.",
  },
  {
    id: "fiction",
    label: "小说 / 同人",
    shortLabel: "小说同人",
    description: "适合 AO3、轻小说与连载作品，保留文风、对白节奏与情感张力",
    styleGuide:
      "Literary fiction and fanfiction style. Prioritize narrative flow, imagery, character voice, dialogue rhythm, and emotional nuance. Avoid stiff machine-translation phrasing; adapt idioms and cadence naturally to preserve atmosphere and characterization.",
  },
  {
    id: "acg",
    label: "ACG / 游戏",
    shortLabel: "ACG游戏",
    description: "适合 Steam、Pixiv 与二次元社区，贴合动画、漫画与游戏用语",
    styleGuide:
      "Anime, manga, light novel, and gaming style. Use idiomatic ACG and gaming terminology for skills, quests, stats, items, builds, and character archetypes. Render common Japanese and English game/ACG terms naturally rather than overly literally.",
  },
  {
    id: "news",
    label: "新闻 / 财经",
    shortLabel: "新闻财经",
    description: "适合外媒新闻与财经报道，客观简练并精准还原机构名与数据",
    styleGuide:
      "Objective, concise journalistic and financial reporting style. Keep headlines and leads sharp and neutral. Translate organization names, official titles, market tickers, currencies, dates, and financial figures with strict accuracy.",
  },
] as const;

const PRESET_MAP: ReadonlyMap<ConcretePromptPresetId, PromptPresetMeta> =
  new Map(PROMPT_PRESETS.map((preset) => [preset.id, preset]));

const DOMAIN_PRESET_RULES: ReadonlyArray<{
  preset: ConcretePromptPresetId;
  domains: readonly string[];
}> = [
  {
    preset: "social",
    domains: [
      "x.com",
      "twitter.com",
      "reddit.com",
      "bsky.app",
      "threads.net",
      "threads.com",
      "mastodon.social",
      "mstdn.jp",
      "pawoo.net",
      "discord.com",
      "discordapp.com",
      "news.ycombinator.com",
      "dcinside.com",
      "5ch.net",
      "2ch.sc",
      "lobste.rs",
      "producthunt.com",
      "lemmy.world",
      "tumblr.com",
      "quora.com",
      "ptt.cc",
    ],
  },
  {
    preset: "academic",
    domains: [
      "arxiv.org",
      "openreview.net",
      "nature.com",
      "science.org",
      "sciencemag.org",
      "ieee.org",
      "acm.org",
      "pubmed.ncbi.nlm.nih.gov",
      "ncbi.nlm.nih.gov",
      "springer.com",
      "sciencedirect.com",
      "elsevier.com",
      "scholar.google.com",
      "semanticscholar.org",
      "biorxiv.org",
      "medrxiv.org",
      "ssrn.com",
      "wiley.com",
      "tandfonline.com",
      "oup.com",
      "cambridge.org",
      "pnas.org",
      "cell.com",
      "thelancet.com",
      "nejm.org",
      "aclanthology.org",
      "neurips.cc",
      "icml.cc",
      "iclr.cc",
      "jmlr.org",
      "researchgate.net",
      "jstor.org",
      "frontiersin.org",
      "mdpi.com",
      "plos.org",
    ],
  },
  {
    preset: "fiction",
    domains: [
      "archiveofourown.org",
      "fanfiction.net",
      "syosetu.com",
      "syosetu.org",
      "kakuyomu.jp",
      "royalroad.com",
      "wattpad.com",
      "goodreads.com",
      "novelupdates.com",
      "webnovel.com",
      "scribblehub.com",
      "spacebattles.com",
      "sufficientvelocity.com",
      "questionablequesting.com",
      "alphapolis.co.jp",
      "fictionpress.com",
      "fimfiction.net",
      "wuxiaworld.com",
    ],
  },
  {
    preset: "acg",
    domains: [
      "pixiv.net",
      "store.steampowered.com",
      "steamcommunity.com",
      "steampowered.com",
      "nexusmods.com",
      "fandom.com",
      "wikia.com",
      "myanimelist.net",
      "anilist.co",
      "bgm.tv",
      "bangumi.tv",
      "chii.in",
      "vndb.org",
      "famitsu.com",
      "ign.com",
      "gematsu.com",
      "itch.io",
      "4gamer.net",
      "gamewith.jp",
      "game8.jp",
      "wiki.gg",
      "mangadex.org",
      "dlsite.com",
      "booth.pm",
      "animenewsnetwork.com",
      "crunchyroll.com",
      "pcgamer.com",
      "eurogamer.net",
      "gamespot.com",
      "kotaku.com",
      "polygon.com",
      "nicovideo.jp",
    ],
  },
  {
    preset: "news",
    domains: [
      "reuters.com",
      "bloomberg.com",
      "ft.com",
      "wsj.com",
      "nytimes.com",
      "bbc.com",
      "bbc.co.uk",
      "theguardian.com",
      "economist.com",
      "nhk.or.jp",
      "nikkei.com",
      "cnbc.com",
      "techcrunch.com",
      "theverge.com",
      "arstechnica.com",
      "wired.com",
      "apnews.com",
      "washingtonpost.com",
      "cnn.com",
      "forbes.com",
      "businessinsider.com",
      "marketwatch.com",
      "barrons.com",
      "seekingalpha.com",
      "asahi.com",
      "mainichi.jp",
      "yomiuri.co.jp",
      "kyodonews.net",
      "japantimes.co.jp",
      "aljazeera.com",
      "dw.com",
      "france24.com",
      "politico.com",
      "theatlantic.com",
      "newyorker.com",
      "axios.com",
      "venturebeat.com",
      "engadget.com",
    ],
  },
  {
    preset: "tech",
    domains: [
      "github.com",
      "github.io",
      "gitlab.com",
      "bitbucket.org",
      "codeberg.org",
      "stackoverflow.com",
      "stackexchange.com",
      "serverfault.com",
      "superuser.com",
      "askubuntu.com",
      "developer.mozilla.org",
      "mdn.mozilla.org",
      "huggingface.co",
      "kaggle.com",
      "npmjs.com",
      "pypi.org",
      "crates.io",
      "pkg.go.dev",
      "rubygems.org",
      "packagist.org",
      "vercel.com",
      "cloudflare.com",
      "kubernetes.io",
      "docker.com",
      "aws.amazon.com",
      "cloud.google.com",
      "learn.microsoft.com",
      "nodejs.org",
      "python.org",
      "typescriptlang.org",
      "reactjs.org",
      "react.dev",
      "vuejs.org",
      "nextjs.org",
      "vitejs.dev",
      "rust-lang.org",
      "go.dev",
      "dev.to",
      "hashnode.dev",
      "readthedocs.io",
      "readthedocs.org",
      "gitbook.io",
      "archlinux.org",
      "openai.com",
      "anthropic.com",
    ],
  },
];

const DOCS_TECH_EXCLUDED_HOSTS = new Set(["docs.google.com"]);

function normalizeHostname(hostname: string): string {
  return hostname
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split(/[/?#]/, 1)[0]!
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "")
    .replace(/^www\./, "");
}

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function getPromptPresetMeta(
  id: ConcretePromptPresetId,
): PromptPresetMeta {
  return PRESET_MAP.get(id) ?? PROMPT_PRESETS[0]!;
}

export function resolvePromptPreset(
  setting: PromptPresetId | undefined,
  hostname?: string,
): ConcretePromptPresetId {
  if (setting && setting !== "auto" && PRESET_MAP.has(setting)) {
    return setting;
  }
  if (!hostname) return "general";
  const host = normalizeHostname(hostname);
  if (!host) return "general";

  for (const rule of DOMAIN_PRESET_RULES) {
    if (rule.domains.some((domain) => matchesDomain(host, domain))) {
      return rule.preset;
    }
  }

  if (
    !DOCS_TECH_EXCLUDED_HOSTS.has(host) &&
    /^(?:docs|doc|developer|developers)\./.test(host)
  ) {
    return "tech";
  }

  return "general";
}

export interface StarterGlossaryPack {
  id: string;
  label: string;
  description: string;
  entries: readonly GlossaryEntry[];
}

export const STARTER_GLOSSARY_PACKS: readonly StarterGlossaryPack[] = [
  {
    id: "ai-dev",
    label: "AI / 开发常用不翻词",
    description: "保留常见 AI 与工程英文缩写，并统一微调、上下文窗口等高频术语",
    entries: [
      { k: "LLM", v: "LLM" },
      { k: "Agent", v: "Agent" },
      { k: "Token", v: "Token" },
      { k: "Prompt", v: "Prompt" },
      { k: "Transformer", v: "Transformer" },
      { k: "RAG", v: "RAG" },
      { k: "API", v: "API" },
      { k: "SDK", v: "SDK" },
      { k: "CLI", v: "CLI" },
      { k: "PR", v: "PR" },
      { k: "Docker", v: "Docker" },
      { k: "Kubernetes", v: "Kubernetes" },
      { k: "TypeScript", v: "TypeScript" },
      { k: "WebAssembly", v: "WebAssembly" },
      { k: "Fine-tuning", v: "微调" },
      { k: "Context Window", v: "上下文窗口" },
    ],
  },
  {
    id: "acg-common",
    label: "ACG / 轻小说常用模板",
    description: "覆盖动画、漫画、轻小说与游戏常见词条，减少生硬直译",
    entries: [
      { k: "先輩", v: "前辈" },
      { k: "後輩", v: "后辈" },
      { k: "生徒会", v: "学生会" },
      { k: "ギルド", v: "公会" },
      { k: "異世界", v: "异世界" },
      { k: "勇者", v: "勇者" },
      { k: "魔王", v: "魔王" },
      { k: "ダンジョン", v: "地下城" },
      { k: "スキル", v: "技能" },
      { k: "ステータス", v: "属性面板" },
      { k: "ガチャ", v: "抽卡" },
      { k: "攻略", v: "攻略" },
    ],
  },
] as const;
