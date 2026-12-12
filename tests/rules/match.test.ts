import { describe, expect, it } from "vitest";

import { generalRule } from "../../src/background/rules/defaults";
import {
  applySelectorCandidates,
  globToRegExp,
  isBlockedSiteUrl,
  matchRule,
  matchRuleInPage,
  mergeRules,
  validateRule,
} from "../../src/background/rules/match";
import type { Rule } from "../../src/shared/types";

describe("globToRegExp", () => {
  it("matches wildcard schemes, ports, and query strings", () => {
    const pattern = globToRegExp("*://example.com/path*");

    expect(pattern.test("https://example.com/path?q=translation#result")).toBe(
      true,
    );
    expect(pattern.test("http://example.com:8080/path/next")).toBe(true);
    expect(pattern.test("https://example.com/other/path")).toBe(false);
  });

  it("lets a leading hostname wildcard match the root and nested subdomains", () => {
    const pattern = globToRegExp("https://*.github.com/*");

    expect(pattern.test("https://github.com/openai/codex")).toBe(true);
    expect(pattern.test("https://gist.github.com/user/id")).toBe(true);
    expect(pattern.test("https://deep.docs.github.com/page")).toBe(true);
    expect(pattern.test("https://notgithub.com/page")).toBe(false);
  });

  it("escapes regex characters and anchors the whole URL", () => {
    const pattern = globToRegExp("https://example.com/a.b/*");

    expect(pattern.test("https://example.com/a.b/value")).toBe(true);
    expect(pattern.test("https://example.com/axb/value")).toBe(false);
    expect(pattern.test("prefix-https://example.com/a.b/value")).toBe(false);
  });

  it("caches compiled RegExp instances and matches bare origin globs despite URL trailing slash", () => {
    const first = globToRegExp("https://example.com");
    const second = globToRegExp("https://example.com");
    expect(first).toBe(second);
    expect(first.test("https://example.com/")).toBe(true);
    expect(first.test("https://example.com")).toBe(true);
    expect(first.test("https://example.com/path")).toBe(false);

    const matched = matchRule("https://example.com", [
      { id: "origin-only", matches: ["https://example.com"], theme: "paper" },
    ]);
    expect(matched.id).toBe("origin-only");
  });
});

describe("mergeRules", () => {
  it("appends additional fields and overrides ordinary fields", () => {
    const base: Rule = {
      matches: ["<all_urls>"],
      selectors: ["main"],
      excludeSelectors: [".base"],
      injectedCss: [".base {}"],
      paragraphMinTextCount: 2,
    };

    const merged = mergeRules(
      base,
      {
        selectors: ["article"],
        additionalExcludeSelectors: [".first"],
        paragraphMinTextCount: 4,
      },
      {
        additionalExcludeSelectors: [".second"],
        injectedCss: [".override {}"],
      },
    );

    expect(merged).toMatchObject({
      matches: ["<all_urls>"],
      selectors: ["article"],
      excludeSelectors: [".base", ".first", ".second"],
      injectedCss: [".override {}"],
      paragraphMinTextCount: 4,
    });
    expect(merged.additionalExcludeSelectors).toBeUndefined();
    expect(base.excludeSelectors).toEqual([".base"]);
  });

  it("can append to an initially absent base field", () => {
    const merged = mergeRules(
      { matches: ["<all_urls>"] },
      { additionalShadowRootSelectors: ["custom-shell"] },
    );

    expect(merged.shadowRootSelectors).toEqual(["custom-shell"]);
  });

  it("applies ordinary overrides before additions regardless of key order", () => {
    const override: Partial<Rule> = {
      additionalExcludeSelectors: [".appended"],
      excludeSelectors: [".replacement"],
    };

    const merged = mergeRules(
      { matches: ["<all_urls>"], excludeSelectors: [".base"] },
      override,
    );

    expect(merged.excludeSelectors).toEqual([".replacement", ".appended"]);
  });

  it("shallow-merges object-valued fields", () => {
    type RuleWithMetadata = Rule & {
      metadata: Record<string, string>;
    };
    const base = {
      matches: ["<all_urls>"],
      metadata: { source: "base", keep: "yes" },
    } as RuleWithMetadata;
    const override = {
      metadata: { source: "user", added: "yes" },
    } as unknown as Partial<Rule>;

    const merged = mergeRules(base, override) as RuleWithMetadata;

    expect(merged.metadata).toEqual({
      source: "user",
      keep: "yes",
      added: "yes",
    });
    expect(merged.metadata).not.toBe(base.metadata);
  });

  it("removes tags case-insensitively and exact selectors via *Remove fields", () => {
    const base: Rule = {
      matches: ["<all_urls>"],
      excludeTags: ["PRE", "SCRIPT", "STYLE"],
      stayOriginalTags: ["CODE", "KBD", "math"],
      excludeSelectors: [".notranslate", "[translate='no']", "nav"],
    };

    const merged = mergeRules(base, {
      excludeTagsRemove: ["pre"],
      stayOriginalTagsRemove: ["code", "MATH"],
      excludeSelectorsRemove: [".notranslate", "[translate='no']"],
    });

    expect(merged.excludeTags).toEqual(["SCRIPT", "STYLE"]);
    expect(merged.stayOriginalTags).toEqual(["KBD"]);
    expect(merged.excludeSelectors).toEqual(["nav"]);
    expect(merged.excludeTagsRemove).toBeUndefined();
    expect(merged.stayOriginalTagsRemove).toBeUndefined();
    expect(merged.excludeSelectorsRemove).toBeUndefined();
    // Ensure base arrays are not mutated
    expect(base.excludeTags).toEqual(["PRE", "SCRIPT", "STYLE"]);
    expect(base.stayOriginalTags).toEqual(["CODE", "KBD", "math"]);
    expect(base.excludeSelectors).toEqual([
      ".notranslate",
      "[translate='no']",
      "nav",
    ]);
  });

  it("removes [translate='no' i] when excludeSelectorsRemove specifies [translate='no']", () => {
    const merged = mergeRules(generalRule, {
      excludeSelectorsRemove: [".notranslate", "[translate='no']"],
    });

    expect(merged.excludeSelectors).not.toContain(".notranslate");
    expect(merged.excludeSelectors).not.toContain("[translate='no' i]");
    expect(merged.excludeSelectors).not.toContain("[translate='no']");
    expect(generalRule.excludeSelectors).toContain("[translate='no' i]");
  });

  it("merges excludeSelectorsRegexes and globalAttributes cleanly without mutating base", () => {
    const base: Rule = {
      matches: ["<all_urls>"],
      excludeSelectorsRegexes: {
        "[data-testid='tweetText'] span": ["^[0-9a-zA-Z]{30,}$"],
      },
      globalAttributes: {
        "[class='notranslate app-holder']": { class: "app-holder" },
      },
    };

    const merged = mergeRules(base, {
      excludeSelectorsRegexes: {
        "[data-testid='tweetText'] span": ["^[0-9a-zA-Z]{30,}$", "^0x[a-f0-9]+$"],
        ".badge": ["^\\d+$"],
      },
      globalAttributes: {
        "[class='notranslate app-holder']": { translate: "yes" },
        header: { translate: "yes" },
      },
    });

    expect(merged.excludeSelectorsRegexes).toEqual({
      "[data-testid='tweetText'] span": ["^[0-9a-zA-Z]{30,}$", "^0x[a-f0-9]+$"],
      ".badge": ["^\\d+$"],
    });
    expect(merged.globalAttributes).toEqual({
      "[class='notranslate app-holder']": {
        class: "app-holder",
        translate: "yes",
      },
      header: { translate: "yes" },
    });
    expect(base.excludeSelectorsRegexes?.["[data-testid='tweetText'] span"]).toEqual([
      "^[0-9a-zA-Z]{30,}$",
    ]);
    expect(base.globalAttributes?.["[class='notranslate app-holder']"]).toEqual({
      class: "app-holder",
    });
  });
});

describe("matchRule", () => {
  it("merges every matching rule in builtin then user order", () => {
    const userRules: Rule[] = [
      {
        id: "github-user-base",
        matches: ["*://github.com/*"],
        selectors: [".user-prose"],
        additionalExcludeSelectors: [".user-chrome"],
        theme: "highlight",
      },
      {
        id: "github-user-page",
        matches: ["*://github.com/openai/*"],
        additionalExcludeSelectors: [".second-exclusion"],
        theme: "paper",
      },
    ];

    const matched = matchRule(
      "https://github.com/openai/codex/issues/1?tab=comments",
      userRules,
    );

    expect(matched.id).toBe("github-user-page");
    expect(matched.selectors).toEqual([".user-prose"]);
    expect(matched.excludeSelectors).toContain(".diff-table");
    expect(matched.excludeSelectors).toContain(".user-chrome");
    expect(matched.excludeSelectors).toContain(".second-exclusion");
    expect(matched.theme).toBe("paper");
  });

  it("honors excludeMatches", () => {
    const rules: Rule[] = [
      {
        id: "docs-only",
        matches: ["*://example.com/*"],
        excludeMatches: ["*://example.com/admin/*"],
        theme: "grey",
      },
    ];

    expect(matchRule("https://example.com/docs", rules).id).toBe("docs-only");
    expect(matchRule("https://example.com/admin/users", rules).id).toBe(
      "general",
    );
  });

  it("requires selectorMatches to be confirmed by the caller", () => {
    const rules: Rule[] = [
      {
        id: "article-layout",
        matches: ["*://example.com/*"],
        selectorMatches: ["article", ".story"],
        selectors: ["article"],
      },
    ];

    expect(matchRule("https://example.com/post", rules).id).toBe("general");
    expect(
      matchRule("https://example.com/post", rules, {
        hasSelector: (selector) => selector === ".story",
      }).id,
    ).toBe("article-layout");
  });

  it("provides a document-backed selector matcher for content scripts", () => {
    document.body.innerHTML = "<main><article>Story</article></main>";
    const rules: Rule[] = [
      {
        id: "article-layout",
        matches: ["*://example.com/*"],
        selectorMatches: ["article"],
        selectors: ["article"],
      },
    ];

    expect(
      matchRuleInPage("https://example.com/post", rules, document).id,
    ).toBe("article-layout");
  });

  it("merges remote rules after built-ins and before user rules", () => {
    const remoteRules: Rule[] = [
      {
        id: "remote-github",
        matches: ["*://github.com/*"],
        selectors: [".remote-prose"],
        theme: "grey",
      },
    ];
    const userRules: Rule[] = [
      {
        id: "user-github",
        matches: ["*://github.com/*"],
        additionalExcludeSelectors: [".user-control"],
        theme: "paper",
      },
    ];

    const remoteOnly = matchRule("https://github.com/openai/codex", [], {
      remoteRules,
      baseOverrides: { theme: "highlight" },
    });
    expect(remoteOnly.id).toBe("remote-github");
    expect(remoteOnly.selectors).toEqual([".remote-prose"]);
    expect(remoteOnly.theme).toBe("grey");

    const withUser = matchRule("https://github.com/openai/codex", userRules, {
      remoteRules,
    });
    expect(withUser.id).toBe("user-github");
    expect(withUser.theme).toBe("paper");
    expect(withUser.excludeSelectors).toContain(".user-control");
  });

  it("activates builtin selectorMatches rules in content DOM via applySelectorCandidates", () => {
    document.body.innerHTML = '<div id="mastodon"><p>Toot content</p></div>';
    const backgroundRule = matchRule("https://mastodon.social/@user/1");
    expect(backgroundRule.id).toBe("general");

    const resolved = applySelectorCandidates(backgroundRule, document);
    expect(resolved.id).toBe("ported-mastodon");

    document.body.innerHTML = "<main><p>Plain site</p></main>";
    const plainResolved = applySelectorCandidates(backgroundRule, document);
    expect(plainResolved.id).toBe("general");
  });

  it("preserves exact builtin < remote < user precedence with zero duplicate additional* entries in applySelectorCandidates", () => {
    document.body.innerHTML = '<div id="mastodon"><p>Toot content</p></div>';
    const remoteRules: Rule[] = [
      {
        id: "remote-selector",
        matches: ["*://mastodon.social/*"],
        selectorMatches: ["div#mastodon"],
        additionalExcludeSelectors: [".remote-sel-excl"],
        theme: "grey",
      },
      {
        id: "remote-plain",
        matches: ["*://mastodon.social/*"],
        additionalExcludeSelectors: [".remote-plain-excl"],
      },
    ];
    const userRules: Rule[] = [
      {
        id: "user-plain",
        matches: ["*://mastodon.social/*"],
        additionalExcludeSelectors: [".user-plain-excl"],
        theme: "paper",
      },
      {
        id: "user-selector",
        matches: ["*://mastodon.social/*"],
        selectorMatches: ["div#mastodon"],
        additionalExcludeSelectors: [".user-sel-excl"],
      },
    ];

    const bgRule = matchRule("https://mastodon.social/@user/1", userRules, {
      remoteRules,
      baseOverrides: { theme: "underline" },
    });
    const resolved = applySelectorCandidates(bgRule, document);
    const direct = matchRule("https://mastodon.social/@user/1", userRules, {
      remoteRules,
      baseOverrides: { theme: "underline" },
      hasSelector: (sel) => document.querySelector(sel) !== null,
    });

    expect(resolved).toEqual(direct);
    expect(resolved.id).toBe("user-selector");
    expect(resolved.theme).toBe("paper");
    // Ensure additionalExcludeSelectors were never double-merged
    expect(
      resolved.excludeSelectors?.filter((s) => s === ".user-plain-excl"),
    ).toHaveLength(1);
    expect(
      resolved.excludeSelectors?.filter((s) => s === ".remote-plain-excl"),
    ).toHaveLength(1);
  });
});

describe("validateRule", () => {
  it("accepts a valid object or JSON string", () => {
    const rule = {
      id: "example",
      matches: ["*://example.com/*"],
      translationMode: "dual",
      paragraphMinTextCount: 2,
    };

    expect(validateRule(rule)).toEqual({ ok: true, errors: [] });
    expect(validateRule(JSON.stringify(rule))).toEqual({
      ok: true,
      errors: [],
    });
  });

  it("rejects malformed JSON and invalid rule fields", () => {
    expect(validateRule('{"matches": [}').ok).toBe(false);

    const invalid = validateRule({
      matches: "*://example.com/*",
      translationMode: "translated",
      paragraphMinTextCount: -1,
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining("matches"),
        expect.stringContaining("translationMode"),
        expect.stringContaining("paragraphMinTextCount"),
      ]),
    );
  });

  it("rejects missing, empty, and unknown editor input", () => {
    expect(validateRule({ id: "missing-matches" }).ok).toBe(false);
    expect(validateRule({ matches: [] }).ok).toBe(false);
    expect(
      validateRule({ matches: ["*://example.com/*"], typo: true }).ok,
    ).toBe(false);
  });

  it("validates new rule-engine fields", () => {
    expect(
      validateRule({
        id: "extended",
        matches: ["*://example.com/*"],
        excludeTagsRemove: ["PRE"],
        stayOriginalTagsRemove: ["CODE"],
        excludeSelectorsRemove: [".notranslate"],
        excludeSelectorsRegexes: { "p span": ["^[A-Z0-9]{20,}$"] },
        globalAttributes: { ".notranslate": { class: "" } },
        urlChangeDelay: 1500,
      }),
    ).toEqual({ ok: true, errors: [] });

    expect(
      validateRule({
        matches: ["*://example.com/*"],
        urlChangeDelay: -10,
      }).ok,
    ).toBe(false);
  });

  it("enforces the safe allowlist on globalAttributes keys", () => {
    expect(
      validateRule({
        matches: ["*://example.com/*"],
        globalAttributes: {
          ".target": {
            class: "visible",
            translate: "yes",
            style: "display:block;",
            label: "",
            dir: "ltr",
            lang: "en",
          },
        },
      }),
    ).toEqual({ ok: true, errors: [] });

    for (const dangerousAttr of [
      "onclick",
      "onerror",
      "ONERROR",
      "href",
      "src",
      "srcdoc",
    ]) {
      const result = validateRule({
        matches: ["*://example.com/*"],
        globalAttributes: {
          body: { [dangerousAttr]: "alert(1)" },
        },
      });
      expect(result.ok, `should reject ${dangerousAttr}`).toBe(false);
    }
  });
});

describe("isBlockedSiteUrl", () => {
  it("blocks known translator web UIs", () => {
    expect(isBlockedSiteUrl("https://translate.google.com/?sl=en&tl=zh-CN")).toBe(
      true,
    );
    expect(isBlockedSiteUrl("https://translate.google.co.jp/")).toBe(true);
    expect(isBlockedSiteUrl("https://translate.google.cn/")).toBe(true);
    expect(isBlockedSiteUrl("https://translate.google.com.hk/")).toBe(true);
    expect(isBlockedSiteUrl("https://www.deepl.com/translator")).toBe(true);
    expect(isBlockedSiteUrl("https://www.deepl.com/en/translator#en/zh/hi")).toBe(
      true,
    );
    expect(
      isBlockedSiteUrl("https://www.deepl.com/zh-hans/translator#en/zh/hi"),
    ).toBe(true);
    expect(isBlockedSiteUrl("https://fanyi.baidu.com/")).toBe(true);
    expect(isBlockedSiteUrl("https://fanyi.youdao.com/index.html")).toBe(true);
  });

  it("blocks sensitive banking and payment checkout portals", () => {
    expect(isBlockedSiteUrl("https://www.chase.com/personal/banking")).toBe(true);
    expect(isBlockedSiteUrl("https://secure.bankofamerica.com/login")).toBe(true);
    expect(isBlockedSiteUrl("https://www.wellsfargo.com/")).toBe(true);
    expect(isBlockedSiteUrl("https://www.citi.com/credit-cards")).toBe(true);
    expect(isBlockedSiteUrl("https://www.hsbc.co.uk/security/")).toBe(true);
    expect(isBlockedSiteUrl("https://mybank.icbc.com.cn/icbc/newperbank/")).toBe(
      true,
    );
    expect(isBlockedSiteUrl("https://www.cmbchina.com/")).toBe(true);
    expect(isBlockedSiteUrl("https://www.paypal.com/checkoutnow?token=abc")).toBe(
      true,
    );
  });

  it("does not block normal sites, localhost, non-checkout pages, or lookalikes", () => {
    expect(isBlockedSiteUrl("https://example.com/article")).toBe(false);
    expect(isBlockedSiteUrl("http://localhost:3000/")).toBe(false);
    expect(isBlockedSiteUrl("https://www.deepl.com/docs-api")).toBe(false);
    expect(isBlockedSiteUrl("https://www.paypal.com/us/home")).toBe(false);
    expect(isBlockedSiteUrl("https://notchase.com/")).toBe(false);
    expect(isBlockedSiteUrl("https://translate.google.com.example.com/")).toBe(
      false,
    );
    expect(isBlockedSiteUrl("not-a-valid-url")).toBe(false);
  });
});
