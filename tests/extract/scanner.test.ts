import { beforeEach, describe, expect, it } from "vitest";

import { decode } from "../../src/content/extract/placeholder";
import {
  extractParagraphs,
  extractTitle,
  scanParagraphs,
} from "../../src/content/extract/scanner";
import { generalRule } from "../../src/background/rules/defaults";
import { mergeRules } from "../../src/background/rules/match";
import type { Rule } from "../../src/shared/types";

function rule(overrides: Partial<Rule> = {}): Rule {
  return {
    ...generalRule,
    isTranslateTitle: false,
    ...overrides,
  };
}

function load(html: string): Document {
  return new DOMParser().parseFromString(
    `<!doctype html><html><head><title>Fixture title</title></head><body>${html}</body></html>`,
    "text/html",
  );
}

function texts(html: string, overrides: Partial<Rule> = {}): string[] {
  const doc = load(html);
  return extractParagraphs(doc.body, rule(overrides)).map(
    (paragraph) => paragraph.text,
  );
}

describe("paragraph scanner fixtures", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it("extracts a GitHub issue body without its code block", () => {
    const result = texts(`
      <main>
        <h1><strong>Crash</strong> when saving</h1>
        <div class="comment-body">
          <p>Run <code>pnpm test</code> before opening the issue.</p>
          <pre><code>throw new Error("not prose")</code></pre>
          <p>Read <a href="/docs">the guide</a> for details.</p>
        </div>
      </main>
    `);

    expect(result).toEqual([
      "{1}Crash{/1} when saving",
      "Run {1} before opening the issue.",
      "Read {1}the guide{/1} for details.",
    ]);
  });

  it("extracts a Reddit thread as independent post and comment paragraphs", () => {
    const result = texts(`
      <main>
        <article>
          <h1>Why does this happen?</h1>
          <p class="post-text">The original post has enough detail.</p>
        </article>
        <section class="comments">
          <div class="comment"><p>First useful reply.</p></div>
          <div class="comment"><p>Second useful reply.</p></div>
        </section>
      </main>
    `);

    expect(result).toEqual([
      "Why does this happen?",
      "The original post has enough detail.",
      "First useful reply.",
      "Second useful reply.",
    ]);
  });

  it("extracts a Wikipedia article section in document order", () => {
    const result = texts(`
      <section id="History">
        <h2>History</h2>
        <p>The project began in a small research group.</p>
        <p>It later became a public encyclopedia.</p>
      </section>
    `);

    expect(result).toEqual([
      "History",
      "The project began in a small research group.",
      "It later became a public encyclopedia.",
    ]);
  });

  it("extracts each Hacker News comment separately", () => {
    const result = texts(`
      <table class="comment-tree"><tbody>
        <tr><td class="comment">The first comment adds context.</td></tr>
        <tr><td class="comment">A second comment challenges it.</td></tr>
        <tr><td class="comment">The final comment links evidence.</td></tr>
      </tbody></table>
    `);

    expect(result).toEqual([
      "The first comment adds context.",
      "A second comment challenges it.",
      "The final comment links evidence.",
    ]);
  });

  it("skips a navigation bar of thirty links", () => {
    const links = Array.from(
      { length: 30 },
      (_, index) => `<a href="/${index + 1}">Link ${index + 1}</a>`,
    ).join("");
    const result = texts(`<nav>${links}</nav>`);

    expect(result).toEqual([]);
  });

  it("splits a long br-separated lyrics block into lines", () => {
    expect(
      texts(
        "<div>First lyric line<br>Second lyric line<br>Third lyric line</div>",
      ),
    ).toEqual(["First lyric line", "Second lyric line", "Third lyric line"]);
  });

  it("keeps br elements as placeholders below the split threshold", () => {
    expect(
      texts("<div>Short line<br>Next line</div>", {
        lineBreakMaxTextCount: 100,
      }),
    ).toEqual(["Short line{1}Next line"]);
  });

  it("skips code blocks but keeps inline code as a placeholder", () => {
    const result = texts(`
      <pre><code>const secret = true;</code></pre>
      <p>Use <code>npm run build</code> before publishing.</p>
    `);

    expect(result).toEqual(["Use {1} before publishing."]);
  });

  it("descends into configured shadow roots", () => {
    const doc = load("");
    const host = doc.createElement("issue-card");
    doc.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<p>Text inside the component.</p>";

    const result = extractParagraphs(
      doc.body,
      rule({ shadowRootSelectors: ["issue-card"] }),
    );

    expect(result.map((paragraph) => paragraph.text)).toEqual([
      "Text inside the component.",
    ]);
  });

  it("skips contenteditable, no-translate, injected, and invisible subtrees", () => {
    const result = texts(`
      <div contenteditable="true"><p>Editable draft.</p></div>
      <div translate="no"><p>Do not translate.</p></div>
      <div class="notranslate"><p>Class excluded.</p></div>
      <div data-imt><p>Injected translation.</p></div>
      <div style="display:none"><p>Invisible text.</p></div>
      <p>Visible paragraph.</p>
    `);

    expect(result).toEqual(["Visible paragraph."]);
  });
});

describe("paragraph scanner rules", () => {
  it("restricts extraction to configured selector roots", () => {
    const doc = load(`
      <aside><p>Outside text.</p></aside>
      <main class="article"><p>Inside text.</p></main>
    `);

    expect(
      extractParagraphs(doc.body, rule({ selectors: [".article"] })).map(
        (paragraph) => paragraph.text,
      ),
    ).toEqual(["Inside text."]);
  });

  it("honors an excluded ancestor when the scan starts inside it", () => {
    const doc = load('<div class="skip"><p>Nested excluded text.</p></div>');
    const nestedRoot = doc.querySelector("p");
    expect(nestedRoot).not.toBeNull();

    expect(
      extractParagraphs(
        nestedRoot as Element,
        rule({ excludeSelectors: [".skip"] }),
      ),
    ).toEqual([]);
  });

  it("extracts block children from a document fragment", () => {
    const fragment = document.createDocumentFragment();
    const paragraph = document.createElement("p");
    paragraph.textContent = "Fragment paragraph.";
    fragment.append(paragraph);

    expect(
      extractParagraphs(fragment, rule()).map((item) => item.text),
    ).toEqual(["Fragment paragraph."]);
  });

  it("treats atomic blocks as a single paragraph", () => {
    expect(
      texts(
        '<section class="atomic"><p>First part.</p><p>Second part.</p></section>',
        { atomicBlockSelectors: [".atomic"] },
      ),
    ).toEqual(["{1}First part.{/1}{2}Second part.{/2}"]);
  });

  it("honors extra inline and block selectors", () => {
    const result = texts(
      `<section><div class="inline">Inline item.</div> Tail text.</section>
       <div><span class="block">Block item.</span><span>Final item.</span></div>`,
      {
        extraInlineSelectors: [".inline"],
        extraBlockSelectors: [".block"],
      },
    );

    expect(result).toEqual([
      "{1}Inline item.{/1} Tail text.",
      "Block item.",
      "{1}Final item.{/1}",
    ]);
  });

  it("produces stable ids and keeps the phase-0 scanner alias", () => {
    const doc = load("<main><p>Stable paragraph text.</p></main>");
    const configured = rule();

    const first = extractParagraphs(doc.body, configured);
    const second = scanParagraphs(doc.body, configured);

    expect(first.map((paragraph) => paragraph.id)).toEqual(
      second.map((paragraph) => paragraph.id),
    );
  });

  it("extracts the title only when enabled", () => {
    const doc = load("<p>Body paragraph.</p>");

    expect(extractTitle(doc, rule({ isTranslateTitle: true }))?.text).toBe(
      "Fixture title",
    );
    expect(extractTitle(doc, rule({ isTranslateTitle: false }))).toBeNull();
    expect(
      extractParagraphs(doc, rule({ isTranslateTitle: true })).map(
        (paragraph) => paragraph.text,
      ),
    ).toEqual(["Fixture title", "Body paragraph."]);
  });

  it("extracts visible paragraphs inside display:contents wrappers even when checkVisibility returns false", () => {
    const doc = load(
      `<section id="outer" style="display: contents"><article><h2>Breaking headline</h2><p>Summary body text.</p></article></section>`,
    );
    const outer = doc.getElementById("outer") as Element & {
      checkVisibility?: () => boolean;
    };
    outer.checkVisibility = () => false;

    const paragraphs = extractParagraphs(doc, rule());
    expect(paragraphs.map((p) => p.text)).toEqual([
      "Breaking headline",
      "Summary body text.",
    ]);
  });

  it("descends into inline anchors that wrap block-level headline and summary elements", () => {
    const doc = load(
      `<div class="card"><a href="/news/1" style="display: inline"><div><h2>Card Headline</h2><p>Card summary paragraph.</p></div></a></div>`,
    );

    const paragraphs = extractParagraphs(doc, rule());
    expect(paragraphs.map((p) => ({ tag: p.container.tagName, text: p.text }))).toEqual([
      { tag: "H2", text: "Card Headline" },
      { tag: "P", text: "Card summary paragraph." },
    ]);
  });

  it("preserves inline math formulas as placeholders instead of dropping them", () => {
    const doc = load(
      `<p>Hidden states <math class="ltx_Math"><msub><mi>h</mi><mi>t</mi></msub></math> depend on time.</p>`,
    );

    const paragraphs = extractParagraphs(doc, rule());
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]?.text).toBe("Hidden states {1} depend on time.");
    expect(paragraphs[0]?.placeholders.get("1")?.tagName.toLowerCase()).toBe("math");
  });

  it("skips universal code-block framework and icon-font elements", () => {
    const result = texts(`
      <div class="prism-code"><span>const x = 42;</span></div>
      <div class="material-icons">arrow_forward</div>
      <span class="material-symbols-outlined">open_in_new</span>
      <button><span class="material-icons">arrow_forward</span> Continue reading</button>
      <p>Normal article sentence.</p>
    `);

    expect(result).toEqual(["Continue reading", "Normal article sentence."]);
  });

  it("skips pure currency, email, relative-time, separator, and HTML tag tokens while keeping normal prose", () => {
    const result = texts(`
      <p>$29.99</p>
      <p>€100</p>
      <p>USD 29.99</p>
      <p>￥1,200</p>
      <p>1,250.00 EUR</p>
      <p>hello@example.com</p>
      <p>5 hrs ago</p>
      <p>2 days ago</p>
      <p>3 MIN READ</p>
      <p>•••</p>
      <p>\u200B\u200B</p>
      <p>&lt;div&gt;</p>
      <p>The subscription costs $29.99 per month.</p>
      <p>Contact hello@example.com for support.</p>
      <p>Three things happened 5 hrs ago in Tokyo.</p>
      <p>Use &lt;div&gt; to group layout blocks.</p>
    `);

    expect(result).toEqual([
      "The subscription costs $29.99 per month.",
      "Contact hello@example.com for support.",
      "Three things happened 5 hrs ago in Tokyo.",
      "Use <div> to group layout blocks.",
    ]);
  });

  it("skips single ASCII letters even when paragraphMinTextCount is 1", () => {
    const result = texts(`<p>X</p><p>a</p><p>·</p><p>OK</p>`, {
      paragraphMinTextCount: 1,
    });

    expect(result).toEqual(["OK"]);
  });

  it("skips matching elements via excludeSelectorsRegexes without dropping surrounding prose", () => {
    const tweetRule: Partial<Rule> = {
      selectors: ["[data-testid='tweetText']"],
      atomicBlockSelectors: ["[data-testid='tweetText']"],
      excludeSelectorsRegexes: {
        "[data-testid='tweetText'] span": ["^[0-9a-zA-Z]{30,}$"],
      },
    };

    const mixed = texts(
      `<div data-testid="tweetText"><span>Check out this contract: </span><span>0x71C7656EC7ab88b098defB751B7401B5f6d8976F</span><span> for details.</span></div>`,
      tweetRule,
    );
    expect(mixed).toEqual(["{1}Check out this contract: {/1}{2} for details.{/2}"]);

    const hashOnly = texts(
      `<div data-testid="tweetText"><span>0x71C7656EC7ab88b098defB751B7401B5f6d8976F</span></div>`,
      tweetRule,
    );
    expect(hashOnly).toEqual([]);
  });

  it("ignores invalid regex patterns and selectors in excludeSelectorsRegexes safely", () => {
    const result = texts(
      `<p><span class="tok">VALID_CODE_123</span> Keep normal text.</p>`,
      {
        excludeSelectorsRegexes: {
          "[invalid((selector": ["^.*$"],
          ".tok": ["[unclosed-regex", "/^[A-Z0-9_]+$/i"],
        },
      },
    );

    expect(result).toEqual(["Keep normal text."]);
  });

  it("unlocks .notranslate and translate='no' elements via excludeSelectorsRemove", () => {
    const html = `
      <div class="notranslate"><p>Unlocked by class removal.</p></div>
      <div translate="no"><p>Unlocked by lowercase translate attr.</p></div>
      <div translate="NO"><p>Unlocked by uppercase translate attr.</p></div>
      <p>Always visible paragraph.</p>
    `;

    // Baseline generalRule still skips all three.
    expect(texts(html)).toEqual(["Always visible paragraph."]);

    // Removing .notranslate and [translate='no'] via mergeRules unlocks all three.
    const unlockedRule = mergeRules(rule(), {
      excludeSelectorsRemove: [".notranslate", "[translate='no']"],
    });
    const doc = load(html);
    expect(
      extractParagraphs(doc.body, unlockedRule).map((p) => p.text),
    ).toEqual([
      "Unlocked by class removal.",
      "Unlocked by lowercase translate attr.",
      "Unlocked by uppercase translate attr.",
      "Always visible paragraph.",
    ]);
  });

  it("allows inline <code> text to be translated when stayOriginalTagsRemove includes CODE", () => {
    const html = `<p>Press <code>Enter key</code> to continue.</p>`;

    // Baseline generalRule encodes inline <code> as an opaque standalone placeholder.
    expect(texts(html)).toEqual(["Press {1} to continue."]);

    // Removing CODE via stayOriginalTagsRemove encodes inline <code> as paired tags.
    const unlockedRule = mergeRules(rule(), {
      stayOriginalTagsRemove: ["CODE"],
    });
    const doc = load(html);
    const extracted = extractParagraphs(doc.body, unlockedRule);
    expect(extracted.map((p) => p.text)).toEqual([
      "Press {1}Enter key{/1} to continue.",
    ]);

    const decoded = decode(
      "按 {1}回车键{/1} 继续。",
      extracted[0]!.placeholders,
      { open: "{", close: "}" },
    );
    const wrapper = doc.createElement("div");
    wrapper.append(decoded);
    expect(wrapper.innerHTML).toBe("按 <code>回车键</code> 继续。");
  });

  it("reuses data-imt-id across feed prepends so existing posts are not re-hashed", () => {
    const doc = load(
      "<div class='feed'><article><p>Existing post text</p></article></div>",
    );
    const first = extractParagraphs(doc.body, rule());
    expect(first).toHaveLength(1);
    const originalId = first[0]!.id;
    first[0]!.container.setAttribute("data-imt-id", originalId);

    const prepended = doc.createElement("article");
    prepended.innerHTML = "<p>Brand new post at top</p>";
    doc.querySelector(".feed")!.prepend(prepended);

    const second = extractParagraphs(doc.body, rule());
    expect(second).toHaveLength(2);
    expect(second[1]!.text).toBe("Existing post text");
    expect(second[1]!.id).toBe(originalId);

    // In-place text mutation on a reused container must produce a fresh ID instead of staying stuck on originalId.
    first[0]!.container.textContent = "Mutated SPA post text";
    const third = extractParagraphs(doc.body, rule());
    const mutated = third.find((p) => p.text === "Mutated SPA post text");
    expect(mutated).toBeDefined();
    expect(mutated!.id).not.toBe(originalId);
  });

  it("does not unwrap stay-original direct ShadowRoot children like <code>", () => {
    const doc = load("");
    const host = doc.createElement("code-badge");
    doc.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<code>const secret = 42;</code>";

    const result = extractParagraphs(
      doc.body,
      rule({ shadowRootSelectors: ["code-badge"] }),
    );
    expect(result).toEqual([]);
  });

  it("crosses ShadowRoot host boundaries for visibility and skip checks, and allows contenteditable='false'", () => {
    const doc = load(
      '<p contenteditable="false">Editable false should translate.</p><p contenteditable="true">Editable true should skip.</p>',
    );
    const hiddenHost = doc.createElement("hidden-card");
    hiddenHost.style.display = "none";
    const hiddenShadow = hiddenHost.attachShadow({ mode: "open" });
    hiddenShadow.innerHTML = "<p>Hidden shadow text</p>";
    doc.body.append(hiddenHost);

    const excludedHost = doc.createElement("excluded-card");
    excludedHost.className = "notranslate";
    const excludedShadow = excludedHost.attachShadow({ mode: "open" });
    excludedShadow.innerHTML = "<p>Excluded shadow text</p>";
    doc.body.append(excludedHost);

    const result = extractParagraphs(
      doc.body,
      rule({ shadowRootSelectors: ["hidden-card", "excluded-card"] }),
    );
    expect(result.map((p) => p.text)).toEqual([
      "Editable false should translate.",
    ]);
  });
});
