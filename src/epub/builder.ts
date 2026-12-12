import { buildZipBlob, type ZipEntryInput } from "../shared/zip";
import { rewriteChapterXhtml } from "./translator";
import type { EpubBook, EpubTranslationMode } from "./types";

export const EPUB_MIME_TYPE = "application/epub+zip";

const textEncoder = new TextEncoder();
const MIMETYPE_BYTES = textEncoder.encode(EPUB_MIME_TYPE);

/**
 * Assemble standards-compliant EPUB ZIP entries:
 * - Entry #0 is ALWAYS uncompressed `mimetype` ("application/epub+zip").
 * - Untouched assets (images, fonts, CSS, OPF, NCX, NAV, cover, etc.) are preserved byte-for-byte.
 * - Only spine chapters with translated paragraphs are replaced with strictly valid rewritten XHTML.
 */
export function buildTranslatedEpubEntries(
  book: EpubBook,
  mode: EpubTranslationMode,
  targetLang: string,
): ZipEntryInput[] {
  const replacedChapters = new Map<string, Uint8Array>();

  for (const chapter of book.chapters) {
    const hasTranslations = chapter.paragraphs.some((p) =>
      Boolean(p.translation?.trim()),
    );
    if (!hasTranslations) continue;

    const xhtml = rewriteChapterXhtml(chapter, mode, targetLang);
    replacedChapters.set(chapter.path, textEncoder.encode(xhtml));
  }

  const entries: ZipEntryInput[] = [
    {
      name: "mimetype",
      bytes: MIMETYPE_BYTES,
    },
  ];

  const emitted = new Set<string>(["mimetype"]);

  for (const name of book.entryOrder) {
    if (name.toLowerCase() === "mimetype" || emitted.has(name)) continue;
    emitted.add(name);
    const replacement = replacedChapters.get(name);
    if (replacement) {
      entries.push({ name, bytes: replacement });
      continue;
    }
    const original = book.entries.get(name);
    if (original) {
      entries.push({ name, bytes: original });
    }
  }

  return entries;
}

/** Package a translated EPUB book as an `application/epub+zip` Blob (Store mode, `mimetype` entry #0). */
export function buildTranslatedEpub(
  book: EpubBook,
  mode: EpubTranslationMode,
  targetLang: string,
): Blob {
  const entries = buildTranslatedEpubEntries(book, mode, targetLang);
  return buildZipBlob(entries, { mimeType: EPUB_MIME_TYPE });
}

export function translatedEpubFilename(
  originalFileName: string,
  mode: EpubTranslationMode,
  targetLang: string,
): string {
  const base = originalFileName.replace(/\.epub$/i, "") || "book";
  const suffix = mode === "dual" ? "bilingual" : "translated";
  const langTag =
    targetLang && targetLang !== "auto" ? `.${targetLang}` : "";
  return `${base}${langTag}.${suffix}.epub`;
}
