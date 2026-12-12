import { describe, expect, it } from "vitest";

import { generalRule } from "../../src/background/rules/defaults";
import { validateRule } from "../../src/background/rules/match";

describe("generalRule", () => {
  it("provides a complete, valid extraction baseline", () => {
    expect(validateRule(generalRule)).toEqual({ ok: true, errors: [] });
    expect(generalRule.matches).toEqual(["<all_urls>"]);
    expect(generalRule.excludeTags).toContain("SCRIPT");
    expect(generalRule.excludeTags).not.toContain("MATH");
    expect(generalRule.excludeTags).not.toContain("KBD");
    expect(generalRule.stayOriginalTags).toContain("CODE");
    expect(generalRule.stayOriginalTags).toContain("KBD");
    expect(generalRule.stayOriginalTags).toContain("math");
    expect(generalRule.excludeSelectors).toEqual(
      expect.arrayContaining([
        ".notranslate",
        "[translate='no']",
        '[contenteditable]:not([contenteditable="false"])',
        "nav",
        "[role='navigation']",
        ".prism-code",
        ".material-icons",
        "span[class^='material-symbols-']",
        ".social-share",
        "#monica-content-root",
      ]),
    );
    expect(generalRule.extraBlockSelectors).toEqual(
      expect.arrayContaining([
        "turbo-frame",
        "readme-toc",
        "#hs_cos_wrapper_post_body",
        "option",
        "label",
        "button",
        "[class*='menu-button']",
      ]),
    );
    expect(generalRule.extraBlockSelectors).not.toContain("br");
    expect(generalRule.extraInlineSelectors).toEqual(
      expect.arrayContaining([
        "p a span",
        "article a span",
        "p > span a span",
        "a[data-testid='Link'] span",
      ]),
    );
    expect(generalRule.atomicBlockSelectors).toEqual(
      expect.arrayContaining(["relin-hc", "x-p", "app-keyword-content"]),
    );
    expect(generalRule.mutationExcludeSelectors).toEqual(
      expect.arrayContaining([
        "[data-imt]",
        "span.highlighter--highlighted",
        "mark",
        "pre",
        "pre code",
        ".uacc-clickable",
      ]),
    );
    expect(generalRule.translationMode).toBe("dual");
  });
});
