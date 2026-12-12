import fontkit from "@pdf-lib/fontkit";
import notoSansScUrl from "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2?url";
import { degrees, PDFDocument, rgb, type PDFFont } from "pdf-lib";

import type { PositionedPdfParagraph } from "./types";

export interface ExportPdfParagraph extends PositionedPdfParagraph {
  translation: string;
}

export async function loadBundledPdfFont(): Promise<Uint8Array> {
  const response = await fetch(notoSansScUrl);
  if (!response.ok) throw new Error("Bundled PDF font could not be loaded");
  return new Uint8Array(await response.arrayBuffer());
}

/** Draw translated text on a copy of the source PDF. */
export async function exportBilingualPdf(
  original: Uint8Array,
  paragraphs: readonly ExportPdfParagraph[],
  fontBytes: Uint8Array | Promise<Uint8Array> = loadBundledPdfFont(),
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(original.slice(), {
    ignoreEncryption: true,
  });
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await fontBytes, { subset: true });
  const supported = new Set(font.getCharacterSet());

  for (const paragraph of paragraphs) {
    const page = pdf.getPage(paragraph.pageNumber - 1);
    if (!page || !paragraph.translation.trim()) continue;
    const cropBox = page.getCropBox();
    const rawAngle = page.getRotation().angle;
    const rotationAngle = ((rawAngle % 360) + 360) % 360;
    const isQuarterTurn = rotationAngle === 90 || rotationAngle === 270;
    const visualWidth = isQuarterTurn ? cropBox.height : cropBox.width;
    const visualHeight = isQuarterTurn ? cropBox.width : cropBox.height;
    const scaleX = visualWidth / paragraph.viewportWidth;
    const scaleY = visualHeight / paragraph.viewportHeight;
    const fontSize = clamp(paragraph.fontSize * scaleY * 0.78, 6, 11);
    const lineHeight = fontSize * 1.25;
    const vx = clamp(paragraph.bbox.x * scaleX, 4, visualWidth - 4);
    const maxWidth = Math.max(
      36,
      Math.min(paragraph.bbox.width * scaleX, visualWidth - vx - 4),
    );
    const sourceBottom = (paragraph.bbox.y + paragraph.bbox.height) * scaleY;
    let vy = visualHeight - sourceBottom - lineHeight;
    const safeText = replaceUnsupportedCharacters(
      paragraph.translation,
      supported,
    );
    const wrappedLines = wrapPdfText(safeText, font, fontSize, maxWidth);
    const visibleLines: string[] = [];
    for (const line of wrappedLines) {
      if (vy - visibleLines.length * lineHeight < 4) break;
      visibleLines.push(line);
    }
    if (!visibleLines.length) continue;

    const toPagePoint = (x: number, y: number): { x: number; y: number } => {
      if (rotationAngle === 90) {
        return { x: cropBox.x + cropBox.width - y, y: cropBox.y + x };
      }
      if (rotationAngle === 180) {
        return {
          x: cropBox.x + cropBox.width - x,
          y: cropBox.y + cropBox.height - y,
        };
      }
      if (rotationAngle === 270) {
        return { x: cropBox.x + y, y: cropBox.y + cropBox.height - x };
      }
      return { x: cropBox.x + x, y: cropBox.y + y };
    };
    const rotate = degrees(rotationAngle);

    const padX = 2;
    const padY = fontSize * 0.22;
    const measuredWidth = Math.max(
      ...visibleLines.map((line) => font.widthOfTextAtSize(line, fontSize)),
      0,
    );
    const pillWidth = Math.min(
      visualWidth - Math.max(2, vx - padX) - 2,
      Math.max(measuredWidth + padX * 2, Math.min(maxWidth, 24)),
    );
    const bottomBaseline = vy - (visibleLines.length - 1) * lineHeight;
    const pillVx = Math.max(2, vx - padX);
    const pillVy = Math.max(2, bottomBaseline - padY);
    const pillHeight =
      (visibleLines.length - 1) * lineHeight + fontSize + padY * 2;
    const pillOrigin = toPagePoint(pillVx, pillVy);

    page.drawRectangle({
      x: pillOrigin.x,
      y: pillOrigin.y,
      width: Math.max(4, pillWidth),
      height: Math.max(4, pillHeight),
      rotate,
      color: rgb(0.985, 0.988, 0.996),
      opacity: 0.92,
    });

    for (const line of visibleLines) {
      const origin = toPagePoint(vx, vy);
      page.drawText(line, {
        x: origin.x,
        y: origin.y,
        size: fontSize,
        font,
        rotate,
        color: rgb(0.12, 0.34, 0.66),
        opacity: 0.96,
      });
      vy -= lineHeight;
    }
  }

  return pdf.save();
}

export function replaceUnsupportedCharacters(
  text: string,
  supported: ReadonlySet<number>,
): string {
  const replacement = supported.has("□".codePointAt(0) ?? 0) ? "□" : "?";
  return Array.from(text, (character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && supported.has(codePoint)
      ? character
      : replacement;
  }).join("");
}

export function wrapPdfText(
  text: string,
  font: Pick<PDFFont, "widthOfTextAtSize">,
  fontSize: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const sourceLine of text.split(/\r?\n/u)) {
    let line = "";
    for (const character of sourceLine) {
      const candidate = line + character;
      if (line && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
        lines.push(line.trimEnd());
        line = character.trimStart();
      } else {
        line = candidate;
      }
    }
    if (line || !sourceLine) lines.push(line.trimEnd());
  }
  return lines;
}

export function downloadPdf(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes.slice().buffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
