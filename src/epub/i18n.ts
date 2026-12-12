import {
  currentUiLocale,
  languageName,
  serviceName,
  t as sharedT,
  type I18nKey,
  type UiLocale,
} from "../ui/shared/i18n";
import type { EpubErrorCode } from "./types";

const zhCN = {
  title: "翻译本地 EPUB 电子书",
  description: "在本地解析 EPUB 章节并输出双语对照或仅译文电子书，完整保留目录、样式与插图",
  chooseFile: "选择 EPUB 文件",
  changeFile: "更换文件",
  dropHint: "将 .epub 文件拖放到此处，或点击选择电子书",
  formatsHint: "支持未加密 EPUB 2 / EPUB 3（含横排外文书与日文竖排轻小说）",
  empty: "所有解析与打包均在浏览器本地完成，不会上传原书文件",
  modeLabel: "排版模式",
  modeDual: "双语对照",
  modeTranslation: "仅译文",
  translateAll: "开始翻译",
  resumeTranslate: "继续翻译",
  retranslateAll: "重新翻译",
  translating: "翻译中…",
  cancel: "取消",
  downloadBilingual: "下载双语 EPUB",
  downloadTranslation: "下载仅译文 EPUB",
  authorUnknown: "未知作者",
  langUnknown: "未知语言",
  chaptersCount: "{count} 章节",
  paragraphsCount: "{count} 段落",
  progressSummary: "已译 {done} / {total} 段（{percent}%）",
  chapterListTitle: "章节目录",
  chapterFallback: "第 {index} 章",
  chapterProgress: "{done}/{total}",
  chapterEmpty: "无可译段落",
  verticalBadge: "竖排",
  previewTitle: "章节预览",
  previewOriginal: "原文",
  previewTranslation: "译文",
  previewPending: "等待翻译…",
  previewEmptyChapter: "该章节不包含需要翻译的正文段落（可能为封面、插图或版权页）。",
  statusPending: "待翻译",
  statusTranslating: "翻译中",
  statusDone: "已完成",
  statusError: "出错",
  configFailed: "无法加载扩展配置，请刷新重试。",
  loadFailed: "无法读取该 EPUB 文件，请确认文件完整且为有效的 .epub 格式。",
  translateFailed: "翻译过程中发生错误，已完成段落已保留，可直接点击继续翻译。",
  errorInvalidEpub: "无效的 EPUB 文件：未能读取有效的 ZIP 结构。",
  errorDrmProtected:
    "该 EPUB 受 DRM 版权加密保护，无法直接解析和翻译。请使用无 DRM 版本的电子书。",
  errorMissingContainer: "无效的 EPUB 结构：缺少 META-INF/container.xml。",
  errorMissingOpf: "无效的 EPUB 结构：找不到 OPF 书籍描述文件。",
  errorNoChapters: "该 EPUB 中未找到可翻译的章节内容。",
} as const;

export type EpubI18nKey = keyof typeof zhCN;

const en: Record<EpubI18nKey, string> = {
  title: "Translate Local EPUB Ebook",
  description:
    "Parse EPUB chapters locally and export bilingual or translation-only ebooks while preserving TOC, styles, and images",
  chooseFile: "Choose EPUB",
  changeFile: "Change file",
  dropHint: "Drop an .epub file here, or click to select an ebook",
  formatsHint: "Supports DRM-free EPUB 2 / EPUB 3 (horizontal & Japanese vertical-rl)",
  empty: "All parsing and packaging run locally in your browser; your book is never uploaded",
  modeLabel: "Output mode",
  modeDual: "Bilingual",
  modeTranslation: "Translation only",
  translateAll: "Translate All",
  resumeTranslate: "Resume Translation",
  retranslateAll: "Retranslate All",
  translating: "Translating…",
  cancel: "Cancel",
  downloadBilingual: "Download Bilingual EPUB",
  downloadTranslation: "Download Translation-Only EPUB",
  authorUnknown: "Unknown author",
  langUnknown: "Unknown language",
  chaptersCount: "{count} chapters",
  paragraphsCount: "{count} paragraphs",
  progressSummary: "{done} / {total} paragraphs ({percent}%)",
  chapterListTitle: "Chapters",
  chapterFallback: "Chapter {index}",
  chapterProgress: "{done}/{total}",
  chapterEmpty: "No text blocks",
  verticalBadge: "Vertical",
  previewTitle: "Chapter Preview",
  previewOriginal: "Original",
  previewTranslation: "Translation",
  previewPending: "Pending translation…",
  previewEmptyChapter:
    "This chapter has no translatable body paragraphs (it may be a cover, illustration, or colophon).",
  statusPending: "Pending",
  statusTranslating: "Translating",
  statusDone: "Done",
  statusError: "Error",
  configFailed: "Failed to load extension configuration. Please refresh and try again.",
  loadFailed: "Could not read this EPUB file. Please verify it is a valid .epub archive.",
  translateFailed:
    "Translation encountered an error. Completed paragraphs are kept so you can resume.",
  errorInvalidEpub: "Invalid EPUB file: failed to read a valid ZIP archive.",
  errorDrmProtected:
    "This EPUB is protected by DRM encryption and cannot be translated. Please use a DRM-free copy.",
  errorMissingContainer: "Invalid EPUB structure: missing META-INF/container.xml.",
  errorMissingOpf: "Invalid EPUB structure: OPF package document not found.",
  errorNoChapters: "No translatable XHTML chapters were found in this EPUB.",
};

const zhTW: Record<EpubI18nKey, string> = {
  title: "翻譯本機 EPUB 電子書",
  description: "於本機解析 EPUB 章節並輸出雙語對照或僅譯文電子書，完整保留目錄、樣式與插圖",
  chooseFile: "選擇 EPUB 檔案",
  changeFile: "更換檔案",
  dropHint: "將 .epub 檔案拖放到此處，或點擊選擇電子書",
  formatsHint: "支援無加密 EPUB 2 / EPUB 3（含橫排外文書與日文直排輕小說）",
  empty: "所有解析與封裝皆在瀏覽器本機完成，不會上傳原書檔案",
  modeLabel: "排版模式",
  modeDual: "雙語對照",
  modeTranslation: "僅譯文",
  translateAll: "開始翻譯",
  resumeTranslate: "繼續翻譯",
  retranslateAll: "重新翻譯",
  translating: "翻譯中…",
  cancel: "取消",
  downloadBilingual: "下載雙語 EPUB",
  downloadTranslation: "下載僅譯文 EPUB",
  authorUnknown: "未知作者",
  langUnknown: "未知語言",
  chaptersCount: "{count} 章節",
  paragraphsCount: "{count} 段落",
  progressSummary: "已譯 {done} / {total} 段（{percent}%）",
  chapterListTitle: "章節目錄",
  chapterFallback: "第 {index} 章",
  chapterProgress: "{done}/{total}",
  chapterEmpty: "無可譯段落",
  verticalBadge: "直排",
  previewTitle: "章節預覽",
  previewOriginal: "原文",
  previewTranslation: "譯文",
  previewPending: "等待翻譯…",
  previewEmptyChapter: "此章節不包含需要翻譯的正文段落（可能為封面、插圖或版權頁）。",
  statusPending: "待翻譯",
  statusTranslating: "翻譯中",
  statusDone: "已完成",
  statusError: "錯誤",
  configFailed: "無法載入擴充功能設定，請重新整理後重試。",
  loadFailed: "無法讀取該 EPUB 檔案，請確認檔案完整且為有效的 .epub 格式。",
  translateFailed: "翻譯過程中發生錯誤，已完成段落已保留，可直接點擊繼續翻譯。",
  errorInvalidEpub: "無效的 EPUB 檔案：無法讀取有效的 ZIP 結構。",
  errorDrmProtected:
    "此 EPUB 受 DRM 版權加密保護，無法直接解析與翻譯。請使用無 DRM 版本的電子書。",
  errorMissingContainer: "無效的 EPUB 結構：缺少 META-INF/container.xml。",
  errorMissingOpf: "無效的 EPUB 結構：找不到 OPF 書籍描述檔。",
  errorNoChapters: "此 EPUB 中找不到可翻譯的章節內容。",
};

const ja: Record<EpubI18nKey, string> = {
  title: "ローカル EPUB 電子書籍翻訳",
  description:
    "EPUB の章をローカルで解析し、目次・スタイル・挿絵を保持したまま対訳または訳文のみの電子書籍を出力します",
  chooseFile: "EPUB ファイルを選択",
  changeFile: "ファイルを変更",
  dropHint: ".epub ファイルをここにドロップ、またはクリックして選択",
  formatsHint: "DRM フリーの EPUB 2 / EPUB 3 に対応（横書き・日本語縦書き対応）",
  empty: "解析と再パッケージはすべてブラウザ内で完結し、書籍ファイルはアップロードされません",
  modeLabel: "出力モード",
  modeDual: "対訳（原文＋訳文）",
  modeTranslation: "訳文のみ",
  translateAll: "一括翻訳",
  resumeTranslate: "翻訳を再開",
  retranslateAll: "すべて再翻訳",
  translating: "翻訳中…",
  cancel: "キャンセル",
  downloadBilingual: "対訳 EPUB をダウンロード",
  downloadTranslation: "訳文のみ EPUB をダウンロード",
  authorUnknown: "著者不明",
  langUnknown: "言語不明",
  chaptersCount: "{count} 章",
  paragraphsCount: "{count} 段落",
  progressSummary: "{done} / {total} 段落を翻訳済み（{percent}%）",
  chapterListTitle: "章一覧",
  chapterFallback: "第 {index} 章",
  chapterProgress: "{done}/{total}",
  chapterEmpty: "翻訳対象なし",
  verticalBadge: "縦書き",
  previewTitle: "章プレビュー",
  previewOriginal: "原文",
  previewTranslation: "訳文",
  previewPending: "翻訳待ち…",
  previewEmptyChapter:
    "この章には翻訳対象の本文段落がありません（表紙・挿絵・奥付などの可能性があります）。",
  statusPending: "未翻訳",
  statusTranslating: "翻訳中",
  statusDone: "完了",
  statusError: "エラー",
  configFailed: "拡張機能の設定を読み込めませんでした。ページを再読み込みしてください。",
  loadFailed: "EPUB ファイルを読み込めませんでした。有効な .epub ファイルか確認してください。",
  translateFailed:
    "翻訳中にエラーが発生しました。翻訳済みの段落は保持されているため、そのまま再開できます。",
  errorInvalidEpub: "無効な EPUB ファイルです：有効な ZIP 構造を読み取れませんでした。",
  errorDrmProtected:
    "この EPUB は DRM 暗号化で保護されているため翻訳できません。DRM フリーのファイルをご使用ください。",
  errorMissingContainer: "無効な EPUB 構造です：META-INF/container.xml が見つかりません。",
  errorMissingOpf: "無効な EPUB 構造です：OPF パッケージファイルが見つかりません。",
  errorNoChapters: "この EPUB 内に翻訳可能な XHTML の章が見つかりませんでした。",
};

const TABLES: Record<UiLocale, Record<EpubI18nKey, string>> = {
  "zh-CN": zhCN,
  en,
  "zh-TW": zhTW,
  ja,
};

export function detectEpubLocale(): UiLocale {
  return currentUiLocale();
}

export function epubText(
  key: EpubI18nKey,
  locale: UiLocale = detectEpubLocale(),
  values: Record<string, string | number> = {},
): string {
  const template = TABLES[locale]?.[key] ?? en[key];
  return Object.entries(values).reduce(
    (msg, [name, value]) => msg.replaceAll(`{${name}}`, String(value)),
    template,
  );
}

export function epubErrorText(
  code: EpubErrorCode,
  locale: UiLocale = detectEpubLocale(),
): string {
  switch (code) {
    case "DRM_PROTECTED":
      return epubText("errorDrmProtected", locale);
    case "MISSING_CONTAINER":
      return epubText("errorMissingContainer", locale);
    case "MISSING_OPF":
      return epubText("errorMissingOpf", locale);
    case "NO_CHAPTERS":
      return epubText("errorNoChapters", locale);
    case "INVALID_EPUB":
    default:
      return epubText("errorInvalidEpub", locale);
  }
}

export function epubSharedLabel(
  key: I18nKey,
  locale: UiLocale = detectEpubLocale(),
): string {
  return sharedT(key, {}, locale);
}

export function epubServiceName(
  id: string,
  locale: UiLocale = detectEpubLocale(),
): string {
  return serviceName(id, locale);
}

export function epubLanguageName(
  code: string,
  locale: UiLocale = detectEpubLocale(),
): string {
  return languageName(code, locale);
}
