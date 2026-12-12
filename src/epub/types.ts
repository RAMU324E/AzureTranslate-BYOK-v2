export type EpubTranslationMode = "dual" | "translation";

export type EpubErrorCode =
  | "INVALID_EPUB"
  | "DRM_PROTECTED"
  | "MISSING_CONTAINER"
  | "MISSING_OPF"
  | "NO_CHAPTERS";

export class EpubError extends Error {
  readonly code: EpubErrorCode;

  constructor(code: EpubErrorCode, message: string) {
    super(message);
    this.name = "EpubError";
    this.code = code;
  }
}

export interface EpubMetadata {
  title: string;
  creator: string;
  language: string;
  identifier?: string;
  publisher?: string;
  opfPath: string;
  opfDir: string;
  pageProgressionDirection?: "ltr" | "rtl" | "default";
}

export interface EpubManifestItem {
  id: string;
  href: string;
  path: string;
  mediaType: string;
  properties?: string;
}

export interface EpubParagraph {
  id: string;
  index: number;
  tagName: string;
  text: string;
  translation?: string;
}

export type EpubChapterStatus = "pending" | "translating" | "done" | "error";

export interface EpubChapter {
  index: number;
  id: string;
  href: string;
  path: string;
  mediaType: string;
  title: string;
  originalXml: string;
  wasHtmlFallback: boolean;
  isVertical: boolean;
  paragraphs: EpubParagraph[];
  status: EpubChapterStatus;
  error?: string;
}

export interface EpubBook {
  fileName: string;
  fileSize: number;
  metadata: EpubMetadata;
  entries: Map<string, Uint8Array>;
  entryOrder: string[];
  manifest: Map<string, EpubManifestItem>;
  chapters: EpubChapter[];
  totalParagraphs: number;
}

export interface EpubTranslateProgress {
  chapterIndex: number;
  totalChapters: number;
  completedParagraphs: number;
  totalParagraphs: number;
  chapter: EpubChapter;
}
