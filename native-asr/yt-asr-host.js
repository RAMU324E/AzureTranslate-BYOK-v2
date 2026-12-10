#!/usr/bin/env node
/**
 * AzureTranslate BYOK - Native Messaging Host for Local Audio Extraction + Whisper ASR & Optional Debug Log Sink
 * 平时后台 0 进程常驻；仅当用户在视频上点击「请求 AI 字幕 (Beta)」时由浏览器按需唤醒，执行完毕立即退出。
 *
 * 音频抽取三级策略：
 * 1. 若前端嗅探到直接可访问的 HTTP(S) 媒体流 (mediaUrl: .mp4 / .m3u8 / .webm / .mpd)，
 *    优先调用 ffmpeg 携带 Referer / User-Agent 直抽 16kHz 单声道 32k MP3（适配 hanime1.me 等无 yt-dlp 解析器的站点），
 *    失败时回退 yt-dlp 拉取该 mediaUrl；
 * 2. 回退使用 yt-dlp 解析网页 url（YouTube / Bilibili / X / NicoNico / Pornhub 等）；
 * 3. 若仍失败，依次回退携带 Edge / Chrome 浏览器 Cookie 重试。
 *
 * 识别增强：
 * - temperature=0 + 可选 asrLanguage（如日漫直选 ja）；
 * - 基于 Groq/OpenAI verbose_json 的 no_speech_prob / avg_logprob / compression_ratio 过滤静音幻觉段与常见片尾幻觉词；
 * - 超过 24MB 的音频自动按 20 分钟切片上传并合并时间戳。
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const MAX_SINGLE_UPLOAD_BYTES = 24 * 1024 * 1024;
const CHUNK_SECONDS = 1200; // 20 minutes per chunk (~4.5MB at 32kbps)
const DEBUG_LOG_MAX_BYTES = 2 * 1024 * 1024;
const DEBUG_LOG_TRIM_TO_BYTES = 1200 * 1024;

function resolveDebugLogPath() {
  const baseDir =
    process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || os.tmpdir(), "AzureTranslate-BYOK")
      : path.join(os.homedir(), ".local", "share", "AzureTranslate-BYOK");
  try {
    fs.mkdirSync(baseDir, { recursive: true });
  } catch {}
  return path.join(baseDir, "debug.log");
}

function appendDebugLogLines(lines) {
  const logPath = resolveDebugLogPath();
  const safeLines = (Array.isArray(lines) ? lines : [])
    .map((s) => String(s == null ? "" : s).replace(/[\r\n]+/g, " ").trim())
    .filter(Boolean);
  if (safeLines.length) {
    fs.appendFileSync(logPath, safeLines.join("\n") + "\n", "utf8");
    try {
      const st = fs.statSync(logPath);
      if (st.size > DEBUG_LOG_MAX_BYTES) {
        const buf = fs.readFileSync(logPath);
        const start = Math.max(0, buf.length - DEBUG_LOG_TRIM_TO_BYTES);
        const nlIdx = buf.indexOf(0x0a, start);
        const sliced = nlIdx >= 0 ? buf.slice(nlIdx + 1) : buf.slice(start);
        fs.writeFileSync(logPath, sliced);
      }
    } catch {}
  }
  return { ok: true, logPath, written: safeLines.length };
}

function clearDebugLogFile() {
  const logPath = resolveDebugLogPath();
  try {
    fs.writeFileSync(logPath, "", "utf8");
  } catch {}
  return { ok: true, logPath };
}

const HALLUCINATION_PHRASE_RE =
  /^(?:ご視聴ありがとうございました|ご視聴いただきありがとうございました|チャンネル登録(?:お願いします|よろしくお願いします)?|高評価(?:お願いします)?|字幕制作|字幕提供|thank you for watching|thanks for watching|please subscribe|subtitles by\b.*|amara\.org|mbc\s*뉴스|谢谢观看|感谢观看|请不吝点赞.*|订阅频道.*|字幕由.*提供)[。、.！!♪~〜…\s]*$/i;

const POLITE_SILENCE_PHRASE_RE =
  /^(?:ありがとうございました|お疲れ様でした)[。、.！!♪~〜…\s]*$/i;

function sendMessage(msg) {
  return new Promise((resolve) => {
    const buf = Buffer.from(JSON.stringify(msg), "utf8");
    const header = Buffer.alloc(4);
    header.writeUInt32LE(buf.length, 0);
    process.stdout.write(Buffer.concat([header, buf]), () => resolve());
  });
}

function readMessage() {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let totalLen = 0;
    let msgLen = null;
    process.stdin.on("data", (chunk) => {
      chunks.push(chunk);
      totalLen += chunk.length;
      const all = Buffer.concat(chunks, totalLen);
      if (msgLen === null && all.length >= 4) {
        msgLen = all.readUInt32LE(0);
      }
      if (msgLen !== null && all.length >= 4 + msgLen) {
        const body = all.slice(4, 4 + msgLen).toString("utf8");
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(e);
        }
      }
    });
    process.stdin.on("error", reject);
  });
}

function findBin(name, extraDirs = []) {
  const pathEnv = process.env.PATH || "";
  const dirs = [
    ...extraDirs,
    ...pathEnv.split(path.delimiter),
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python311", "Scripts"),
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python312", "Scripts"),
    path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links"),
  ];
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const d of dirs) {
    if (!d) continue;
    for (const ext of exts) {
      const full = path.join(d, name + ext);
      if (fs.existsSync(full)) return full;
    }
  }
  return name;
}

function isHttpUrl(u) {
  return typeof u === "string" && /^https?:\/\//i.test(u.trim());
}

function buildFfmpegHeaders(referer, userAgent) {
  const lines = [];
  const cleanRef = String(referer || "").replace(/[\r\n]+/g, "").trim();
  const cleanUa = String(userAgent || "").replace(/[\r\n]+/g, "").trim();
  if (cleanRef) lines.push(`Referer: ${cleanRef}`);
  if (cleanUa) lines.push(`User-Agent: ${cleanUa}`);
  return lines.length ? lines.join("\r\n") + "\r\n" : "";
}

function transcodeToMp3(ffmpeg, inputPath, outMp3, extraInputArgs = [], timeoutMs = 180000) {
  const args = [
    "-y",
    ...extraInputArgs,
    "-i", inputPath,
    "-vn",
    "-ar", "16000",
    "-ac", "1",
    "-c:a", "libmp3lame",
    "-b:a", "32k",
    outMp3,
  ];
  execFileSync(ffmpeg, args, { stdio: "pipe", timeout: timeoutMs, windowsHide: true });
  return fs.existsSync(outMp3) && fs.statSync(outMp3).size > 1024;
}

function downloadWithYtdlp(ytdlp, targetUrl, rawTpl, id, tmpFiles, extraArgs = []) {
  if (!isHttpUrl(targetUrl)) {
    throw new Error("Invalid non-HTTP(S) media URL");
  }
  const args = [
    "--no-playlist",
    "-f", "ba[abr<=96]/ba/b",
    ...extraArgs,
    "-o", rawTpl,
    "--",
    targetUrl,
  ];
  execFileSync(ytdlp, args, { stdio: "pipe", timeout: 180000, windowsHide: true });
  const downloaded = fs.readdirSync(os.tmpdir())
    .filter((f) => f.startsWith(`imt_asr_raw_${id}.`))
    .map((f) => path.join(os.tmpdir(), f));
  if (!downloaded.length) throw new Error("yt-dlp produced no audio file");
  tmpFiles.push(...downloaded);
  return downloaded[0];
}

function extractAudio({ url, mediaUrl, referer, userAgent, audioBase64, id, rawTpl, outMp3, tmpFiles, ytdlp, ffmpeg }) {
  if (audioBase64) {
    const rawFile = path.join(os.tmpdir(), `imt_asr_raw_${id}.webm`);
    tmpFiles.push(rawFile);
    fs.writeFileSync(rawFile, Buffer.from(audioBase64, "base64"));
    if (!transcodeToMp3(ffmpeg, rawFile, outMp3)) {
      throw new Error("Audio transcoding failed from audioBase64");
    }
    return;
  }

  const errors = [];
  const headerStr = buildFfmpegHeaders(referer, userAgent);
  const ytdlpHeaderArgs = [];
  if (referer) ytdlpHeaderArgs.push("--referer", referer);
  if (userAgent) ytdlpHeaderArgs.push("--user-agent", userAgent);

  // Tier 1: Direct HTTP(S) media stream (MP4 / HLS .m3u8 / WebM) via ffmpeg, then yt-dlp
  if (isHttpUrl(mediaUrl)) {
    try {
      const inputArgs = headerStr ? ["-headers", headerStr] : [];
      if (transcodeToMp3(ffmpeg, mediaUrl, outMp3, inputArgs, 240000)) {
        return;
      }
    } catch (e) {
      errors.push(`ffmpeg(mediaUrl): ${String(e.message || e).slice(0, 140)}`);
    }

    try {
      const dl = downloadWithYtdlp(ytdlp, mediaUrl, rawTpl, id, tmpFiles, ytdlpHeaderArgs);
      if (transcodeToMp3(ffmpeg, dl, outMp3)) return;
    } catch (e) {
      errors.push(`yt-dlp(mediaUrl): ${String(e.message || e).slice(0, 140)}`);
    }
  }

  // Tier 2: yt-dlp on webpage URL
  if (isHttpUrl(url)) {
    try {
      const dl = downloadWithYtdlp(ytdlp, url, rawTpl, id, tmpFiles, ytdlpHeaderArgs);
      if (transcodeToMp3(ffmpeg, dl, outMp3)) return;
    } catch (e) {
      errors.push(`yt-dlp(url): ${String(e.message || e).slice(0, 140)}`);
    }

    // Tier 3: yt-dlp with browser cookies fallback (Edge, then Chrome)
    for (const browser of ["edge", "chrome"]) {
      try {
        const dl = downloadWithYtdlp(ytdlp, url, rawTpl, id, tmpFiles, [
          "--cookies-from-browser", browser,
          ...ytdlpHeaderArgs,
        ]);
        if (transcodeToMp3(ffmpeg, dl, outMp3)) return;
      } catch (e) {
        errors.push(`yt-dlp(${browser}): ${String(e.message || e).slice(0, 120)}`);
      }
    }
  }

  throw new Error(`Audio extraction failed: ${errors.join(" | ").slice(0, 450)}`);
}

async function transcribeChunk({ audioBuf, fileName, asrApiUrl, asrApiKey, asrModel, asrLanguage }) {
  const fd = new FormData();
  fd.append("file", new Blob([audioBuf], { type: "audio/mpeg" }), fileName);
  fd.append("model", asrModel);
  fd.append("response_format", "verbose_json");
  fd.append("temperature", "0");
  if (asrLanguage && asrLanguage !== "auto") {
    fd.append("language", asrLanguage);
  }

  const resp = await fetch(asrApiUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${asrApiKey}`,
    },
    body: fd,
  });

  const rawText = await resp.text();
  if (!resp.ok) {
    throw new Error(`ASR HTTP ${resp.status}: ${rawText.slice(0, 300)}`);
  }
  return JSON.parse(rawText);
}

function isHallucinatedSegment(seg, text) {
  if (!text) return true;
  const noSpeech = typeof seg.no_speech_prob === "number" ? seg.no_speech_prob : 0;
  const avgLogprob = typeof seg.avg_logprob === "number" ? seg.avg_logprob : 0;
  const compRatio = typeof seg.compression_ratio === "number" ? seg.compression_ratio : 1;

  // Classic silent BGM/OP/ED hallucination
  if (noSpeech >= 0.75 && avgLogprob < -1.0) return true;
  // High-entropy silent garbage
  if (noSpeech >= 0.88) return true;
  // Repetitive compression loop
  if (compRatio > 2.4 && text.length >= 12) return true;
  // Known Whisper phantom outro phrases during low-confidence / silent intervals
  if (HALLUCINATION_PHRASE_RE.test(text) && (noSpeech >= 0.3 || avgLogprob < -0.6)) return true;
  // Everyday polite phrases only dropped under strong silence confidence
  if (POLITE_SILENCE_PHRASE_RE.test(text) && noSpeech >= 0.65 && avgLogprob < -0.8) return true;

  return false;
}

function parseAsrSegments(data, offsetSec = 0) {
  const segments = Array.isArray(data.segments) ? data.segments : [];
  const rawItems = [];

  for (const s of segments) {
    const text = String(s.text || "").trim();
    if (isHallucinatedSegment(s, text)) continue;
    const start = (Number(s.start) || 0) + offsetSec;
    const end = (Number(s.end) || (Number(s.start) + 2)) + offsetSec;
    rawItems.push({ start, end, text });
  }

  // Collapse >=3 consecutive identical hallucination loops into at most 2
  const items = [];
  let repeatCount = 0;
  let lastNorm = "";
  for (const it of rawItems) {
    const norm = it.text.toLowerCase().replace(/\s+/g, "");
    if (norm === lastNorm) {
      repeatCount++;
      if (repeatCount >= 2) continue;
    } else {
      lastNorm = norm;
      repeatCount = 0;
    }
    items.push(it);
  }

  // Only fall back to top-level data.text when the server returned no segments array at all
  if (!items.length && segments.length === 0 && data.text) {
    const fallbackText = String(data.text).trim();
    if (fallbackText && !HALLUCINATION_PHRASE_RE.test(fallbackText)) {
      items.push({
        start: offsetSec,
        end: offsetSec + (Number(data.duration) || 5),
        text: fallbackText,
      });
    }
  }
  return items;
}

async function main() {
  const tmpFiles = [];
  try {
    const req = await readMessage();
    if (req && req.action === "debug_log_append") {
      const res = appendDebugLogLines(req.lines);
      await sendMessage(res);
      return;
    }
    if (req && req.action === "debug_log_clear") {
      const res = clearDebugLogFile();
      await sendMessage(res);
      return;
    }
    if (req && req.action === "debug_log_info") {
      await sendMessage({ ok: true, logPath: resolveDebugLogPath() });
      return;
    }
    const url = (req.url || "").trim();
    const mediaUrl = (req.mediaUrl || "").trim();
    const referer = (req.referer || url).trim();
    const userAgent = (req.userAgent || "").trim();
    const asrApiUrl = (req.asrApiUrl || "https://api.groq.com/openai/v1/audio/transcriptions").trim();
    const asrApiKey = (req.asrApiKey || "").trim();
    const asrModel = (req.asrModel || "whisper-large-v3-turbo").trim();
    const asrLanguage = (req.asrLanguage || "auto").trim();

    if (!url && !mediaUrl && !req.audioBase64) throw new Error("Missing video url");
    if (!asrApiKey) throw new Error("未配置 ASR API Key，请在「设置 → 视频字幕 → AI 语音识别字幕 (ASR BYOK)」中填入 API Key");

    const id = Date.now() + "_" + Math.random().toString(36).slice(2, 8);
    const rawTpl = path.join(os.tmpdir(), `imt_asr_raw_${id}.%(ext)s`);
    const outMp3 = path.join(os.tmpdir(), `imt_asr_${id}.mp3`);
    tmpFiles.push(outMp3);

    const ytdlp = findBin("yt-dlp");
    const ffmpeg = findBin("ffmpeg");

    extractAudio({
      url,
      mediaUrl,
      referer,
      userAgent,
      audioBase64: req.audioBase64,
      id,
      rawTpl,
      outMp3,
      tmpFiles,
      ytdlp,
      ffmpeg,
    });

    if (!fs.existsSync(outMp3)) throw new Error("Audio transcoding failed");
    const stat = fs.statSync(outMp3);

    let subtitleItems = [];
    let detectedLanguage = asrLanguage && asrLanguage !== "auto" ? asrLanguage : "en";

    if (stat.size <= MAX_SINGLE_UPLOAD_BYTES) {
      const audioBuf = fs.readFileSync(outMp3);
      const data = await transcribeChunk({
        audioBuf,
        fileName: "audio.mp3",
        asrApiUrl,
        asrApiKey,
        asrModel,
        asrLanguage,
      });
      if (data.language) detectedLanguage = data.language;
      subtitleItems = parseAsrSegments(data, 0);
    } else {
      const chunkPrefix = `imt_asr_chunk_${id}_`;
      const chunkTpl = path.join(os.tmpdir(), `${chunkPrefix}%03d.mp3`);
      execFileSync(
        ffmpeg,
        ["-y", "-i", outMp3, "-f", "segment", "-segment_time", String(CHUNK_SECONDS), "-c", "copy", chunkTpl],
        { stdio: "pipe", timeout: 120000, windowsHide: true }
      );
      const chunkFiles = fs.readdirSync(os.tmpdir())
        .filter((f) => f.startsWith(chunkPrefix) && f.endsWith(".mp3"))
        .sort()
        .map((f) => path.join(os.tmpdir(), f));
      tmpFiles.push(...chunkFiles);
      if (!chunkFiles.length) throw new Error("Audio chunk splitting failed");

      let offsetSec = 0;
      for (let idx = 0; idx < chunkFiles.length; idx++) {
        const audioBuf = fs.readFileSync(chunkFiles[idx]);
        const data = await transcribeChunk({
          audioBuf,
          fileName: `chunk_${idx}.mp3`,
          asrApiUrl,
          asrApiKey,
          asrModel,
          asrLanguage,
        });
        if (idx === 0 && data.language) detectedLanguage = data.language;
        subtitleItems.push(...parseAsrSegments(data, offsetSec));
        offsetSec += Number(data.duration) || CHUNK_SECONDS;
      }
    }

    await sendMessage({
      ok: true,
      language: detectedLanguage,
      model: asrModel,
      subtitleItems,
    });
  } catch (err) {
    await sendMessage({
      ok: false,
      error: err && err.message ? err.message : String(err),
    });
  } finally {
    for (const f of tmpFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {}
    }
    process.exit(0);
  }
}

if (require.main === module) {
  main();
} else {
  module.exports = { parseAsrSegments, isHallucinatedSegment, buildFfmpegHeaders, isHttpUrl, resolveDebugLogPath, appendDebugLogLines, clearDebugLogFile };
}
