import { describe, expect, it } from "vitest";

import { detectLang, isSameLang, normalizeLang } from "./lang";

describe("shared lang detection and normalization", () => {
  it("classifies Kanji-heavy Japanese titles as ja at >= 3% kana threshold", () => {
    // 1 kana out of 25 script chars = 4% >= 3%
    const kanjiHeavyJapanese = "進撃の巨人最終決戦完全版特典映像収録決定記念";
    expect(detectLang(kanjiHeavyJapanese)).toBe("ja");

    // 1 kana out of 40 script chars = 2.5% < 3% -> falls through to zh-CN
    const belowThreshold =
      "進撃の巨人最終決戦完全版特典映像収録決定記念限定版豪華装丁公式設定資料集";
    expect(detectLang(belowThreshold)).toBe("zh-CN");
  });

  it("preserves zh-Latn normalization to auto", () => {
    expect(normalizeLang("zh-Latn")).toBe("auto");
    expect(normalizeLang("zh-Latn-pinyin")).toBe("auto");
    expect(normalizeLang("zh_Latn")).toBe("auto");
    expect(normalizeLang("und")).toBe("auto");
    expect(normalizeLang("zh-Hans")).toBe("zh-CN");
    expect(normalizeLang("zh-Hant")).toBe("zh-TW");
  });

  it("respects configured directional Chinese pairs in isSameLang", () => {
    expect(isSameLang("zh-CN", "zh-TW")).toBe(true);
    expect(
      isSameLang("zh-CN", "zh-TW", [{ from: "zh-CN", to: "zh-TW" }]),
    ).toBe(false);
    expect(
      isSameLang("zh-TW", "zh-CN", [{ from: "zh-CN", to: "zh-TW" }]),
    ).toBe(true);
  });
});
