/**
 * One-click Chrome / Edge Native Messaging Host installer (com.immersive.byok.asr).
 * Supports both AzureTranslate BYOK v2 (dist/) and existing unpacked builds.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

function computeExtensionId(extDir) {
  let resolved = path.resolve(extDir);
  if (process.platform === "win32" && resolved.length >= 2 && resolved[1] === ":") {
    resolved = resolved[0].toUpperCase() + resolved.slice(1);
  }
  const utf16 = Buffer.from(resolved, "utf16le");
  const hash = crypto.createHash("sha256").update(utf16).digest("hex").slice(0, 32);
  let id = "";
  for (const ch of hash) {
    id += String.fromCharCode("a".charCodeAt(0) + parseInt(ch, 16));
  }
  return id;
}

const hostDir = __dirname;
const rootDir = path.resolve(hostDir, "..");
const distDir = path.join(rootDir, "dist");
const candidateDirs = [rootDir, distDir].filter((d) => fs.existsSync(d));

const origins = new Set();
for (const dir of candidateDirs) {
  origins.add(`chrome-extension://${computeExtensionId(dir)}/`);
  const lower = dir[0].toLowerCase() + dir.slice(1);
  origins.add(`chrome-extension://${computeExtensionId(lower)}/`);
}

// 自动扫描当前电脑 Edge / Chrome Profile 中已加载的本扩展 ID
const localAppData = process.env.LOCALAPPDATA || "";
const browserDataDirs = [
  path.join(localAppData, "Microsoft", "Edge", "User Data"),
  path.join(localAppData, "Google", "Chrome", "User Data")
];
for (const uDir of browserDataDirs) {
  if (!fs.existsSync(uDir)) continue;
  for (const sub of ["Default", "Profile 1", "Profile 2", "Profile 3"]) {
    for (const pf of ["Preferences", "Secure Preferences"]) {
      const pFile = path.join(uDir, sub, pf);
      if (!fs.existsSync(pFile)) continue;
      try {
        const txt = fs.readFileSync(pFile, "utf8");
        const re = /"([a-p]{32})"\s*:\s*\{[^{}]{0,3000}(?:AzureTranslate|译 BYOK|azure-translate|byok)/gi;
        for (const m of txt.matchAll(re)) origins.add(`chrome-extension://${m[1]}/`);
      } catch {}
    }
  }
}
const originList = Array.from(origins);

const batPath = path.join(hostDir, "yt-asr-host.bat");
fs.writeFileSync(batPath, `@echo off\r\n"${process.execPath}" "%~dp0yt-asr-host.js"\r\n`, "utf8");
const manifestPath = path.join(hostDir, "com.immersive.byok.asr.json");
const hostName = "com.immersive.byok.asr";

const manifest = {
  name: hostName,
  description: "AzureTranslate BYOK - Local yt-dlp + Whisper ASR & Debug Log Host",
  path: batPath,
  type: "stdio",
  allowed_origins: originList
};

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

const regKeys = [
  `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${hostName}`,
  `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${hostName}`,
  `HKCU\\Software\\Chromium\\NativeMessagingHosts\\${hostName}`
];

for (const key of regKeys) {
  execFileSync("reg.exe", ["add", key, "/ve", "/t", "REG_SZ", "/d", manifestPath, "/f"], { stdio: "inherit" });
}

console.log("Registered Native Messaging Host:", hostName);
console.log("Manifest:", manifestPath);
console.log("Allowed origins:", originList.join(", "));
