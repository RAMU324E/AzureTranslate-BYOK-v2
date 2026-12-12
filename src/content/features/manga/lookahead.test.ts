// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { getMangaSiteSelectorRules } from "../../../shared/manga-sites";
import { extractPrimaryImageFromHtml, findNextPageUrl } from "./lookahead";

describe("single-page manga lookahead helpers", () => {
  it("resolves E-Hentai next page link and stops on last page loop or gallery link", () => {
    const parser = new DOMParser();
    const doc1 = parser.parseFromString(
      `<html><body><a id="next" href="https://e-hentai.org/s/deadbeef01/12345-2">Next</a><img id="img" src="https://hath.network/h/page1.jpg"></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(doc1, "https://e-hentai.org/s/aaaa000001/12345-1")).toBe(
      "https://e-hentai.org/s/deadbeef01/12345-2",
    );

    // Last page: #next points back to same URL -> must stop
    const docLastSame = parser.parseFromString(
      `<html><body><a id="next" href="https://e-hentai.org/s/deadbeef02/12345-20">Next</a></body></html>`,
      "text/html",
    );
    expect(
      findNextPageUrl(docLastSame, "https://e-hentai.org/s/deadbeef02/12345-20"),
    ).toBeNull();

    // Last page pointing to gallery index /g/... -> must stop
    const docLastGallery = parser.parseFromString(
      `<html><body><a id="next" href="https://e-hentai.org/g/12345/abcdef/">Back</a></body></html>`,
      "text/html",
    );
    expect(
      findNextPageUrl(docLastGallery, "https://e-hentai.org/s/deadbeef02/12345-20"),
    ).toBeNull();

    // Last page with ?nl=... reload parameter on same page number -> must stop
    const docLastNl = parser.parseFromString(
      `<html><body><a id="next" href="https://e-hentai.org/s/deadbeef02/12345-20?nl=999">Next</a></body></html>`,
      "text/html",
    );
    expect(
      findNextPageUrl(docLastNl, "https://e-hentai.org/s/deadbeef02/12345-20"),
    ).toBeNull();

    // nhentai.com strictly advances page number within same gallery
    const nhDoc = parser.parseFromString(
      `<html><body><a class="next" href="/g/555/2/">Next</a></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(nhDoc, "https://nhentai.com/g/555/1/")).toBe(
      "https://nhentai.com/g/555/2/",
    );
    expect(findNextPageUrl(nhDoc, "https://nhentai.com/g/555/2/")).toBeNull();
  });

  it("skips generic Next Chapter links and rejects tiny explicit-dimension images", () => {
    const parser = new DOMParser();
    const chapDoc = parser.parseFromString(
      `<html><body><a class="next" href="/manga/foo/chapter-2">Next Chapter</a><a title="下一话" href="/manga/foo/ch2">下一话</a></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(chapDoc, "https://reader.test/manga/foo/chapter-1")).toBeNull();

    const tinyHtml = `
      <html><body>
        <main>
          <img src="https://reader.test/icon.png" width="64" height="64" />
          <img src="https://reader.test/real-page.jpg" width="900" height="1300" />
        </main>
      </body></html>
    `;
    expect(extractPrimaryImageFromHtml(tinyHtml, "https://reader.test/p/1")).toEqual({
      imageUrl: "https://reader.test/real-page.jpg",
      nextUrl: null,
    });
  });

  it("extracts E-Hentai and Danbooru primary images and chained next URLs from HTML", () => {
    const ehRules = getMangaSiteSelectorRules("e-hentai.org");
    const ehHtml = `
      <html><body>
        <div id="i3">
          <a id="next" href="/s/bbbb2222/12345-3">
            <img id="img" src="https://hath.network/h/p2.jpg" />
          </a>
        </div>
      </body></html>
    `;
    expect(
      extractPrimaryImageFromHtml(ehHtml, "https://e-hentai.org/s/aaaa1111/12345-2", ehRules),
    ).toEqual({
      imageUrl: "https://hath.network/h/p2.jpg",
      nextUrl: "https://e-hentai.org/s/bbbb2222/12345-3",
    });

    const danbooruRules = getMangaSiteSelectorRules("danbooru.donmai.us");
    const danbooruHtml = `
      <html><body>
        <section class="image-container">
          <picture>
            <img id="image" src="https://cdn.donmai.us/sample/p2.jpg" />
          </picture>
        </section>
        <a class="next" href="/posts/12745070?q=pool%3A123">next</a>
      </body></html>
    `;
    expect(
      extractPrimaryImageFromHtml(
        danbooruHtml,
        "https://danbooru.donmai.us/posts/12745069?q=pool%3A123",
        danbooruRules,
      ),
    ).toEqual({
      imageUrl: "https://cdn.donmai.us/sample/p2.jpg",
      nextUrl: "https://danbooru.donmai.us/posts/12745070?q=pool%3A123",
    });
  });

  it("rejects cross-origin next links and ignores header/aside images in generic fallback", () => {
    const html = `
      <html>
        <head><link rel="next" href="https://evil.other/page-2" /></head>
        <body>
          <header><img src="/logo.png" /></header>
          <aside><img src="https://reader.test/ad.jpg" /></aside>
          <main><img data-src="https://reader.test/pages/02.webp" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" /></main>
          <a rel="next" href="/chapter/1/page/3">Next</a>
        </body>
      </html>
    `;
    expect(extractPrimaryImageFromHtml(html, "https://reader.test/chapter/1/page/2")).toEqual({
      imageUrl: "https://reader.test/pages/02.webp",
      nextUrl: "https://reader.test/chapter/1/page/3",
    });
  });

  it("does not let a Next Chapter link shadow a subsequent Next Page link with the same selector", () => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(
      `<html><body>
        <nav><a class="next" href="/manga/foo/chapter-2">Next Chapter</a></nav>
        <div class="pager"><a class="next" href="/manga/foo/chapter-1/page-2">Next Page</a></div>
      </body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(doc, "https://reader.test/manga/foo/chapter-1/page-1")).toBe(
      "https://reader.test/manga/foo/chapter-1/page-2",
    );
  });
});
