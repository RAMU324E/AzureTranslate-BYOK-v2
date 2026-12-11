import {
  currentUiLocale,
  t,
  type I18nKey,
  type UiLocale,
} from "../ui/shared/i18n";

export type SubtitleFileI18nKey =
  | "title"
  | "description"
  | "chooseFile"
  | "translate"
  | "translating"
  | "downloadBilingual"
  | "downloadTranslation"
  | "time"
  | "source"
  | "translation"
  | "empty"
  | "noCues"
  | "loadFailed"
  | "configFailed"
  | "translateFailed";

export function detectSubtitleFileLocale(): UiLocale {
  return currentUiLocale();
}

export function subtitleFileText(
  key: SubtitleFileI18nKey,
  locale: UiLocale = detectSubtitleFileLocale(),
): string {
  return t(`subtitleFile.${key}` as I18nKey, {}, locale);
}
