import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const USERSCRIPT_HEADER = `// ==UserScript==
// @name         译 BYOK — 双语网页翻译
// @name:en      BYOK Translate — Bilingual Web Translator
// @namespace    https://github.com/byok-translate
// @version      0.3.0
// @description  在网页原文旁显示双语译文
// @description:en Show bilingual translations beside the original page text
// @match        http://*/*
// @match        https://*/*
// @exclude      *://*/*.pdf*
// @exclude      *://*/*.srt*
// @exclude      *://*/*.vtt*
// @exclude      *://*/*.ass*
// @exclude      *://*/*.ssa*
// @exclude      *://*/*.ttml*
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @connect      translate.googleapis.com
// @run-at       document-idle
// ==/UserScript==
/* eslint-disable */`;

export default defineConfig({
  build: {
    target: "es2020",
    outDir: "dist-userscript",
    emptyOutDir: false,
    minify: false,
    sourcemap: false,
    lib: {
      entry: fileURLToPath(
        new URL("./src/userscript/index.ts", import.meta.url),
      ),
      formats: ["iife"],
      name: "BilingualTranslatorUserscript",
      fileName: () => "bilingual-translator.user.js",
    },
    rollupOptions: {
      output: {
        banner: USERSCRIPT_HEADER,
      },
    },
  },
});
