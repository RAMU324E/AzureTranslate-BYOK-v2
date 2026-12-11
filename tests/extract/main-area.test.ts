import { afterEach, describe, expect, it } from "vitest";

import {
  findMainContent,
  findMainHeadline,
  mainContentScore,
} from "../../src/content/extract/main-area";

afterEach(() => {
  document.body.replaceChildren();
});

describe("main-area detection", () => {
  it("selects semantic prose and excludes navigation, aside, and footer", () => {
    document.body.innerHTML = `
      <nav>${"Navigation link ".repeat(30)}</nav>
      <main id="shell">
        <article id="story"><h1>Headline</h1><p>${"Article sentence with useful detail. ".repeat(15)}</p></article>
        <aside>${"Related link ".repeat(40)}</aside>
      </main>
      <footer>${"Footer text ".repeat(40)}</footer>`;

    expect(findMainContent(document)?.id).toBe("story");
    expect(mainContentScore(document.querySelector("nav")!)).toBe(0);
    expect(mainContentScore(document.querySelector("aside")!)).toBe(0);
  });

  it("falls back to the densest non-semantic container", () => {
    document.body.innerHTML = `
      <div id="toolbar"><a>${"Menu ".repeat(30)}</a></div>
      <div id="copy"><p>${"Dense prose sentence with several words. ".repeat(12)}</p></div>`;
    expect(findMainContent(document)?.id).toBe("copy");
  });

  it("preserves a visible document <h1> positioned outside and before the main article", () => {
    document.body.innerHTML = `
      <nav><h1>Site Navigation Logo</h1></nav>
      <header class="article-hero">
        <h1 id="headline">Breaking Headline Outside Article</h1>
      </header>
      <article id="story">
        <p>${"Article paragraph with substantial detail. ".repeat(15)}</p>
      </article>
      <section><h1 id="after">Related Section After</h1></section>`;

    const main = findMainContent(document);
    expect(main?.id).toBe("story");
    expect(findMainHeadline(document, main!)?.id).toBe("headline");
  });

  it("ignores outside <h1> when hidden, excluded, after main, or when main already has an <h1>", () => {
    document.body.innerHTML = `
      <header class="skip"><h1 id="excluded">Excluded Headline</h1></header>
      <div style="display: none"><h1 id="hidden">Hidden Headline</h1></div>
      <article id="story">
        <p>${"Article paragraph with substantial detail. ".repeat(15)}</p>
      </article>`;
    const story = findMainContent(document)!;
    expect(findMainHeadline(document, story, [".skip"])).toBeNull();

    document.body.innerHTML = `
      <header><h1 id="masthead">Site Masthead</h1></header>
      <article id="story">
        <h1 id="inner">Real Article Headline</h1>
        <p>${"Article paragraph with substantial detail. ".repeat(15)}</p>
      </article>`;
    const storyWithInnerH1 = findMainContent(document)!;
    expect(findMainHeadline(document, storyWithInnerH1)).toBeNull();
  });
});
