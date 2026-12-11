import {
  currentUiLocale,
  languageName,
  serviceName,
  t,
  type I18nKey,
  type UiLocale,
} from "../ui/shared/i18n";

export type SubtitleFileI18nKey =
  | "title"
  | "description"
  | "chooseFile"
  | "changeFile"
  | "dropHint"
  | "formatsHint"
  | "cueStats"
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
  values: Record<string, string | number> = {},
): string {
  return t(`subtitleFile.${key}` as I18nKey, values, locale);
}

export function subtitleSharedLabel(
  key: I18nKey,
  locale: UiLocale = detectSubtitleFileLocale(),
): string {
  return t(key, {}, locale);
}

export function subtitleServiceName(
  id: string,
  locale: UiLocale = detectSubtitleFileLocale(),
): string {
  return serviceName(id, locale);
}

export function subtitleLanguageName(
  code: string,
  locale: UiLocale = detectSubtitleFileLocale(),
): string {
  return languageName(code, locale);
}
