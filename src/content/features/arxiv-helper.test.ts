import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  runtime: {
    getURL: vi.fn((path: string) => `chrome-extension://test-id/${path}`),
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { setUiLocaleOverride } from "../../ui/shared/i18n";
import type { FeatureContext } from "./context";
import {
  extractArxivPaperId,
  init,
  isArxivHostname,
  resolveArxivHtmlUrl,
} from "./arxiv-helper";

const originalLocationDescriptor = Object.getOwnPropertyDescriptor(
  window,
  "location",
);
const originalTopDescriptor = Object.getOwnPropertyDescriptor(window, "top");

function setLocation(url: string): void {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: new URL(url),
  });
}

function mountArxivSidebar(officialHtmlHref?: string): HTMLUListElement {
  document.body.innerHTML = `
    <div class="extra-services">
      <div class="full-text">
        <ul>
          <li><a href="/pdf/2401.12345">View PDF</a></li>
          ${
            officialHtmlHref !== undefined
              ? `<li><a id="latexml-download-link" href="${officialHtmlHref}">HTML (experimental)</a></li>`
              : ""
          }
        </ul>
      </div>
    </div>
  `;
  return document.querySelector(".extra-services .full-text ul")!;
}

beforeEach(() => {
  browserMock.runtime.getURL.mockClear();
  setLocation("https://arxiv.org/abs/2401.12345v2");
});

afterEach(() => {
  setUiLocaleOverride("auto");
  document.body.replaceChildren();
  if (originalLocationDescriptor) {
    Object.defineProperty(window, "location", originalLocationDescriptor);
  }
  if (originalTopDescriptor) {
    Object.defineProperty(window, "top", originalTopDescriptor);
  }
  vi.restoreAllMocks();
});

describe("arxiv-helper", () => {
  it("validates arXiv hostnames and extracts modern & legacy paper IDs", () => {
    expect(isArxivHostname("arxiv.org")).toBe(true);
    expect(isArxivHostname("export.arxiv.org")).toBe(true);
    expect(isArxivHostname("notarxiv.org")).toBe(false);

    expect(extractArxivPaperId("/abs/2401.12345v2")).toBe("2401.12345v2");
    expect(extractArxivPaperId("/abs/2401.12345/")).toBe("2401.12345");
    expect(extractArxivPaperId("/abs/hep-th/9901001")).toBe("hep-th/9901001");
    expect(extractArxivPaperId("/abs/")).toBeNull();
    expect(extractArxivPaperId("/pdf/2401.12345")).toBeNull();
    expect(extractArxivPaperId("/abs/../etc/passwd")).toBeNull();
    expect(extractArxivPaperId("/abs/2401.12345/..")).toBeNull();
    expect(extractArxivPaperId("/abs/%2e%2e/secret")).toBeNull();
    expect(extractArxivPaperId("/abs/2401 12345")).toBeNull();
    expect(extractArxivPaperId("/abs/2401\n12345")).toBeNull();
    expect(extractArxivPaperId("/abs/2401\u000012345")).toBeNull();
  });

  it("injects official HTML link when #latexml-download-link has href and PDF reader link", () => {
    const list = mountArxivSidebar("https://arxiv.org/html/2401.12345v2");

    const dispose = init();

    const items = list.querySelectorAll('li[data-byok="arxiv-actions"]');
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.getAttribute("data-imt")).toBe("arxiv-action");
      expect(item.getAttribute("translate")).toBe("no");
    }

    const htmlLink = items[0]!.querySelector("a")!;
    const pdfLink = items[1]!.querySelector("a")!;
    expect(htmlLink.textContent).toBe("双语阅读 HTML 版");
    expect(htmlLink.href).toBe("https://arxiv.org/html/2401.12345v2");
    expect(htmlLink.target).toBe("_blank");
    expect(htmlLink.rel).toBe("noopener noreferrer");

    const expectedPdfUrl = encodeURIComponent(
      "https://arxiv.org/pdf/2401.12345v2.pdf",
    );
    expect(pdfLink.textContent).toBe("双语 PDF 阅读");
    expect(pdfLink.href).toBe(
      `chrome-extension://test-id/src/pdf/index.html?file=${expectedPdfUrl}`,
    );
    expect(pdfLink.target).toBe("_blank");
    expect(pdfLink.rel).toBe("noopener noreferrer");

    dispose();
    expect(list.querySelectorAll('li[data-byok="arxiv-actions"]')).toHaveLength(
      0,
    );
  });

  it("falls back to ar5iv HTML URL when #latexml-download-link is missing or empty", () => {
    setLocation("https://export.arxiv.org/abs/hep-th/9901001/");
    const list = mountArxivSidebar();

    const dispose = init();

    const items = list.querySelectorAll('li[data-byok="arxiv-actions"]');
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.getAttribute("data-imt")).toBe("arxiv-action");
      expect(item.getAttribute("translate")).toBe("no");
    }
    expect(items[0]!.querySelector("a")!.href).toBe(
      "https://ar5iv.labs.arxiv.org/html/hep-th/9901001",
    );
    expect(items[1]!.querySelector("a")!.href).toBe(
      `chrome-extension://test-id/src/pdf/index.html?file=${encodeURIComponent("https://arxiv.org/pdf/hep-th/9901001.pdf")}`,
    );

    dispose();
  });

  it("resolves relative #latexml-download-link href against arxiv.org and stays idempotent on re-init", () => {
    const list = mountArxivSidebar("/html/2401.12345v2");

    init();
    const disposeSecond = init();

    const items = list.querySelectorAll('li[data-byok="arxiv-actions"]');
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.getAttribute("data-imt")).toBe("arxiv-action");
      expect(item.getAttribute("translate")).toBe("no");
    }
    expect(items[0]!.querySelector("a")!.href).toBe(
      "https://arxiv.org/html/2401.12345v2",
    );

    disposeSecond();
    expect(list.querySelectorAll('li[data-byok="arxiv-actions"]')).toHaveLength(
      0,
    );
  });

  it("does nothing on non-arXiv hosts, non-/abs/ paths, iframes, or missing sidebar container", () => {
    const list = mountArxivSidebar();

    setLocation("https://example.com/abs/2401.12345");
    init();
    expect(list.querySelectorAll('[data-byok="arxiv-actions"]')).toHaveLength(0);

    setLocation("https://arxiv.org/pdf/2401.12345");
    init();
    expect(list.querySelectorAll('[data-byok="arxiv-actions"]')).toHaveLength(0);

    setLocation("https://arxiv.org/abs/2401.12345");
    Object.defineProperty(window, "top", {
      configurable: true,
      value: {},
    });
    init();
    expect(list.querySelectorAll('[data-byok="arxiv-actions"]')).toHaveLength(0);

    if (originalTopDescriptor) {
      Object.defineProperty(window, "top", originalTopDescriptor);
    }
    document.body.innerHTML = "<main>No sidebar</main>";
    expect(() => init()()).not.toThrow();
  });

  it("rejects javascript: and non-http(s) #latexml-download-link hrefs and falls back to ar5iv", () => {
    const list = mountArxivSidebar("javascript:alert(1)");
    expect(resolveArxivHtmlUrl("2401.12345v2", document)).toBe(
      "https://ar5iv.labs.arxiv.org/html/2401.12345v2",
    );

    const dispose = init();
    const items = list.querySelectorAll('li[data-byok="arxiv-actions"]');
    expect(items).toHaveLength(2);
    expect(items[0]!.getAttribute("data-imt")).toBe("arxiv-action");
    expect(items[0]!.getAttribute("translate")).toBe("no");
    expect(items[0]!.querySelector("a")!.href).toBe(
      "https://ar5iv.labs.arxiv.org/html/2401.12345v2",
    );
    dispose();

    mountArxivSidebar("data:text/html,<script>alert(1)</script>");
    expect(resolveArxivHtmlUrl("2401.12345v2", document)).toBe(
      "https://ar5iv.labs.arxiv.org/html/2401.12345v2",
    );

    mountArxivSidebar("http://[::1");
    expect(resolveArxivHtmlUrl("2401.12345v2", document)).toBe(
      "https://ar5iv.labs.arxiv.org/html/2401.12345v2",
    );
  });

  it("renders English action labels when uiLanguage is en", () => {
    const list = mountArxivSidebar("https://arxiv.org/html/2401.12345v2");
    const dispose = init({
      config: { uiLanguage: "en" },
    } as FeatureContext);

    const items = list.querySelectorAll('li[data-byok="arxiv-actions"]');
    expect(items).toHaveLength(2);
    expect(items[0]!.querySelector("a")!.textContent).toBe("Bilingual HTML");
    expect(items[1]!.querySelector("a")!.textContent).toBe("Bilingual PDF");
    dispose();
  });
});
