import { safeConsole } from "../security/diagnostics.js";
// --- ComfyUI ワークフロー / 生成メタデータ検出ユーティリティ ---
function parseA1111Parameters(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const negIndex = trimmed.indexOf("Negative prompt:");
  const stepsIndex = trimmed.search(/\bSteps:\s*\d+/);

  let prompt = "";
  let negativePrompt = "";
  let params = "";

  if (negIndex !== -1) {
    prompt = trimmed.substring(0, negIndex).trim();
    if (stepsIndex !== -1 && stepsIndex > negIndex) {
      negativePrompt = trimmed.substring(negIndex + "Negative prompt:".length, stepsIndex).trim();
      params = trimmed.substring(stepsIndex).trim();
    } else {
      negativePrompt = trimmed.substring(negIndex + "Negative prompt:".length).trim();
    }
  } else if (stepsIndex !== -1) {
    prompt = trimmed.substring(0, stepsIndex).trim();
    params = trimmed.substring(stepsIndex).trim();
  } else {
    prompt = trimmed;
  }

  return { prompt, negativePrompt, params, raw: trimmed };
}

function unescapeJsonString(str) {
  if (!str) return "";
  try {
    const sanitized = str.replace(/[\u0000-\u001f]/g, (c) => {
      if (c === "\n") return "\\n";
      if (c === "\r") return "\\r";
      if (c === "\t") return "\\t";
      return "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0");
    });
    return JSON.parse(`"${sanitized}"`);
  } catch (e) {
    return str
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

const EXCLUDE_WORDS = new Set([
  "true", "false", "null", "undefined", "none", "fixed", "increment",
  "decrement", "randomize", "auto", "enable", "disable", "cpu", "gpu", "cuda",
  "euler", "euler_ancestral", "heun", "dpm_2", "karras", "exponential",
  "normal", "simple", "ddim", "uni_pc"
]);

function isExcludedString(s) {
  if (!s || s.length < 3) return true;
  const lower = s.toLowerCase().trim();
  if (EXCLUDE_WORDS.has(lower)) return true;
  if (/^https?:\/\//i.test(lower)) return true;
  if (/\.(safetensors|ckpt|pt|bin|pth|onnx|engine|yaml|json|png|jpg|jpeg|webp|mp4|webm|gif|mov)$/i.test(lower)) return true;
  if (/^[\d\s.,_-]+$/.test(lower)) return true;
  return false;
}

function extractPromptsFromRawText(text) {
  if (!text || typeof text !== "string") return null;

  // AI関連キーワードが一切ない場合は重い走査をスキップ（高速化）
  const hasAiHint = text.includes('"inputs"') || 
                    text.includes('"class_type"') || 
                    text.includes('"prompt"') || 
                    text.includes('"workflow"') || 
                    text.includes('"nodes"') ||
                    text.includes('"widgets_values"') ||
                    text.includes('Negative prompt:') ||
                    text.includes('Steps:');
  if (!hasAiHint) return null;

  const candidates = [];

  const addCandidate = (rawVal) => {
    const val = unescapeJsonString(rawVal).trim();
    if (!isExcludedString(val) && !candidates.includes(val)) {
      candidates.push(val);
    }
  };

  // 1. "widgets_values": [...] の配列内を走査 (UI workflow形式)
  const widgetArrayMatches = text.matchAll(/"widgets_values"\s*:\s*\[([\s\S]*?)\]/gi);
  for (const m of widgetArrayMatches) {
    const arrayContent = m[1];
    const stringMatches = arrayContent.matchAll(/"((?:[^"\\]|\\.)*)"/gi);
    for (const sm of stringMatches) {
      addCandidate(sm[1]);
    }
  }

  // 2. キー名による抽出 ("text", "prompt", "positive", "caption", "text_positive", etc.)
  const keyMatches = text.matchAll(/"(?:text|prompt|positive|text_positive|caption|prompt_text)"\s*:\s*"((?:[^"\\]|\\.)*)"/gi);
  for (const m of keyMatches) {
    addCandidate(m[1]);
  }

  if (candidates.length === 0) return null;

  const negKeywords = ["low quality", "worst quality", "blurry", "bad anatomy", "watermark", "deformed", "ugly", "nsfw", "lowres", "bad hands", "error", "missing fingers"];
  const positives = [];
  const negatives = [];

  for (const c of candidates) {
    const lower = c.toLowerCase();
    const isNeg = negKeywords.some(k => lower.includes(k)) || lower.startsWith("negative") || lower.includes("embedding:");
    if (isNeg) {
      negatives.push(c);
    } else {
      positives.push(c);
    }
  }

  let prompt = "";
  let negativePrompt = "";

  if (positives.length > 0) {
    positives.sort((a, b) => b.length - a.length);
    prompt = positives[0];
    if (negatives.length > 0) {
      negativePrompt = negatives[0];
    } else if (positives.length > 1) {
      negativePrompt = positives[1];
    }
  } else {
    prompt = candidates[0];
    if (candidates.length > 1) negativePrompt = candidates[1];
  }

  return {
    prompt,
    negativePrompt,
    params: `Extracted ${candidates.length} candidate(s)`,
    raw: text.slice(0, 5000),
  };
}

function parseComfyPromptJson(rawJson) {
  if (!rawJson) return null;
  let obj = null;
  try {
    obj = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
  } catch (e) {
    if (typeof rawJson === "string") {
      return extractPromptsFromRawText(rawJson);
    }
    return null;
  }
  if (!obj || typeof obj !== "object") return null;

  // { prompt: { ... }, workflow: { ... } } などのラッパー対応
  const targetObj = (obj.prompt && typeof obj.prompt === "object") ? obj.prompt : obj;

  const textNodes = [];
  for (const k of Object.keys(targetObj)) {
    const node = targetObj[k];
    if (node && node.inputs) {
      const val = node.inputs.text || node.inputs.prompt || node.inputs.positive || node.inputs.text_positive || node.inputs.caption;
      if (typeof val === "string" && !isExcludedString(val)) {
        textNodes.push({
          type: node.class_type || "CLIPTextEncode",
          text: val.trim(),
        });
      }
    }
  }

  const wfObj = (obj.workflow && typeof obj.workflow === "object") ? obj.workflow : obj;
  if (textNodes.length === 0 && Array.isArray(wfObj.nodes)) {
    for (const node of wfObj.nodes) {
      if (node && Array.isArray(node.widgets_values)) {
        for (const val of node.widgets_values) {
          if (typeof val === "string" && !isExcludedString(val)) {
            textNodes.push({
              type: node.type || "CLIPTextEncode",
              text: val.trim(),
            });
          }
        }
      }
    }
  }

  if (textNodes.length === 0) {
    return extractPromptsFromRawText(JSON.stringify(obj));
  }

  const prompt = textNodes[0]?.text || "";
  const negativePrompt = textNodes.length > 1 ? textNodes[1]?.text : "";
  return {
    prompt,
    negativePrompt,
    params: `Nodes: ${textNodes.length}`,
    raw: typeof rawJson === "string" ? rawJson : JSON.stringify(rawJson, null, 2),
  };
}

function parseNovelAiComment(raw) {
  if (!raw) return null;
  try {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (obj && (obj.prompt || obj.uc)) {
      return {
        prompt: obj.prompt || "",
        negativePrompt: obj.uc || "",
        params: `Steps: ${obj.steps || ""}, Scale: ${obj.scale || ""}, Seed: ${obj.seed || ""}`,
        raw: typeof raw === "string" ? raw : JSON.stringify(raw),
      };
    }
  } catch (e) {}
  return null;
}

// ==========================================
// 🧬 PNG メタデータ救出・再注入エンジン (ComfyUI / A1111 互換)
// ==========================================
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function calculateCrc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ bytes[i]) & 0xFF];
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// 元画像から ComfyUI / A1111 のメタデータ (tEXt / iTXt チャンクおよびテキスト) を救出
async function extractMetadataChunksFromPng(fileOrBuffer) {
  try {
    const buffer = (fileOrBuffer instanceof ArrayBuffer) ? fileOrBuffer : await fileOrBuffer.arrayBuffer();
    const view = new DataView(buffer);
    if (view.byteLength < 8 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) {
      return { chunks: [], texts: {} };
    }

    const chunks = [];
    const texts = {};
    let offset = 8;
    const length = buffer.byteLength;

    while (offset < length - 8) {
      const chunkLength = view.getUint32(offset);
      const chunkType = String.fromCharCode(
        view.getUint8(offset + 4),
        view.getUint8(offset + 5),
        view.getUint8(offset + 6),
        view.getUint8(offset + 7)
      );

      if (chunkType === "IEND") break;

      // ComfyUI (prompt, workflow) および A1111 (parameters), NovelAI (Comment) 等のテキストメタデータを救出
      // ※ 位置情報・撮影機材情報が含まれうる "eXIf" チャンクは意図的に除外（プライバシー更地化）
      if (chunkType === "tEXt" || chunkType === "iTXt") {
        const fullChunk = new Uint8Array(buffer, offset, chunkLength + 12);
        chunks.push(new Uint8Array(fullChunk)); // コピーして保持

        const chunkData = new Uint8Array(buffer, offset + 8, chunkLength);
        let nullIndex = -1;
        for (let i = 0; i < chunkData.length; i++) {
          if (chunkData[i] === 0) { nullIndex = i; break; }
        }
        if (nullIndex > 0) {
          const keyword = new TextDecoder("utf-8").decode(chunkData.subarray(0, nullIndex));
          try {
            const valText = new TextDecoder("utf-8").decode(chunkData.subarray(nullIndex + 1));
            texts[keyword] = valText;
          } catch (e) {}
        }
      }

      offset += chunkLength + 12;
    }
    return { chunks, texts };
  } catch (err) {
    safeConsole.warn("Failed to extract PNG metadata chunks:", err);
    return { chunks: [], texts: {} };
  }
}

// 変換後の PNG バイナリの IEND 直前に救出したメタデータチャンクを再注入
async function injectMetadataChunksIntoPng(pngBlobOrBuffer, chunks) {
  if (!chunks || chunks.length === 0) return pngBlobOrBuffer;
  try {
    const buffer = (pngBlobOrBuffer instanceof ArrayBuffer) ? pngBlobOrBuffer : await pngBlobOrBuffer.arrayBuffer();
    const view = new DataView(buffer);
    if (view.byteLength < 8 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) {
      return pngBlobOrBuffer;
    }

    // IEND チャンクの位置を探索
    let offset = 8;
    let iendOffset = -1;
    const length = buffer.byteLength;

    while (offset < length - 8) {
      const chunkLength = view.getUint32(offset);
      const chunkType = String.fromCharCode(
        view.getUint8(offset + 4),
        view.getUint8(offset + 5),
        view.getUint8(offset + 6),
        view.getUint8(offset + 7)
      );
      if (chunkType === "IEND") {
        iendOffset = offset;
        break;
      }
      offset += chunkLength + 12;
    }

    if (iendOffset === -1) return pngBlobOrBuffer;

    let extraSize = 0;
    for (const c of chunks) extraSize += c.byteLength;

    const newBuffer = new Uint8Array(buffer.byteLength + extraSize);
    // IENDの手前までコピー
    newBuffer.set(new Uint8Array(buffer, 0, iendOffset), 0);

    // 救出したメタデータチャンク群を挿入
    let cur = iendOffset;
    for (const c of chunks) {
      newBuffer.set(c, cur);
      cur += c.byteLength;
    }

    // 残りのIENDチャンクをコピー
    newBuffer.set(new Uint8Array(buffer, iendOffset), cur);

    return new Blob([newBuffer], { type: "image/png" });
  } catch (err) {
    safeConsole.warn("Failed to inject PNG metadata chunks:", err);
    return pngBlobOrBuffer;
  }
}

// ==========================================
// 🧬 WebP への生成情報 (ComfyUI / A1111) 注入・抽出エンジン
// ComfyUI 本家フロントエンド (getWebpMetadata / parseExifData) が読む形式:
//   EXIF チャンク内 IFD0 の文字列タグ (type=2) に "key:value" を格納する
//   0x010f Make = "workflow:{...}" / 0x0110 Model = "prompt:{...}"
//   (A1111 の parameters は 0x010e ImageDescription = "parameters:...")
// 掲示板へ公開する用途では既定で OFF。PC 保存・軽量化用の明示オプション。
// ==========================================
const COMFY_TEXT_KEYS = ["workflow", "prompt", "parameters"];

function readAscii(bytes, start, length) {
  let text = "";
  for (let i = 0; i < length && start + i < bytes.length; i++) text += String.fromCharCode(bytes[start + i]);
  return text;
}

function putComfyText(texts, key, value) {
  const normalized = String(key || "").trim().toLowerCase();
  if (!COMFY_TEXT_KEYS.includes(normalized) || !value) return;
  if (!(normalized in texts)) texts[normalized] = value;
}

async function inflateBytes(bytes) {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (_) {
    return null;
  }
}

async function readPngComfyTexts(bytes, view, texts) {
  const decoder = new TextDecoder("utf-8");
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = readAscii(bytes, offset + 4, 4);
    if (type === "IEND") break;
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > bytes.length) break;
    if (type === "tEXt" || type === "iTXt" || type === "zTXt") {
      const data = bytes.subarray(dataStart, dataEnd);
      const nul = data.indexOf(0);
      if (nul > 0) {
        const key = decoder.decode(data.subarray(0, nul));
        let body = null;
        if (type === "tEXt") {
          body = data.subarray(nul + 1);
        } else if (type === "zTXt") {
          body = await inflateBytes(data.subarray(nul + 2));
        } else {
          const compressed = data[nul + 1] === 1;
          let p = nul + 3;
          while (p < data.length && data[p] !== 0) p++;
          p++;
          while (p < data.length && data[p] !== 0) p++;
          p++;
          const rest = data.subarray(Math.min(p, data.length));
          body = compressed ? await inflateBytes(rest) : rest;
        }
        if (body) putComfyText(texts, key, decoder.decode(body));
      }
    }
    offset += length + 12;
  }
}

function readWebpComfyTexts(bytes, view, texts) {
  const decoder = new TextDecoder("utf-8");
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    if (type === "EXIF") {
      let start = offset + 8;
      let length = Math.min(size, bytes.length - start);
      if (readAscii(bytes, start, 6) === "Exif\0\0") { start += 6; length -= 6; }
      if (length < 8) return;
      const exif = bytes.subarray(start, start + length);
      const little = exif[0] === 0x49;
      const dv = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
      const u16 = o => dv.getUint16(o, little);
      const u32 = o => dv.getUint32(o, little);
      const ifd = u32(4);
      if (ifd + 2 > exif.length) return;
      const count = u16(ifd);
      for (let i = 0; i < count; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > exif.length) break;
        const entryType = u16(entry + 2);
        const entryCount = u32(entry + 4);
        if (entryType !== 2 || entryCount < 2) continue;
        const valueStart = entryCount <= 4 ? entry + 8 : u32(entry + 8);
        if (valueStart + entryCount > exif.length) continue;
        const text = decoder.decode(exif.subarray(valueStart, valueStart + entryCount - 1));
        const colon = text.indexOf(":");
        if (colon > 0) putComfyText(texts, text.slice(0, colon), text.slice(colon + 1));
      }
      return;
    }
    offset += 8 + size + (size % 2);
  }
}

// 元画像 (PNG / WebP) から ComfyUI・A1111 の生成情報テキストのみを抽出する。
// 位置情報・撮影機材などの汎用 Exif は意図的に扱わない（プライバシー更地化を維持）。
export async function extractComfyTexts(fileOrBuffer) {
  const texts = {};
  try {
    const buffer = (fileOrBuffer instanceof ArrayBuffer) ? fileOrBuffer : await fileOrBuffer.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    if (bytes.length >= 8 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
      await readPngComfyTexts(bytes, view, texts);
    } else if (bytes.length >= 12 && readAscii(bytes, 0, 4) === "RIFF" && readAscii(bytes, 8, 4) === "WEBP") {
      readWebpComfyTexts(bytes, view, texts);
    }
  } catch (err) {
    safeConsole.warn("Failed to extract generation metadata:", err);
  }
  return texts;
}

function buildComfyExifPayload(texts) {
  const entries = [];
  if (texts.parameters) entries.push({ tag: 0x010e, text: `parameters:${texts.parameters}` });
  if (texts.workflow) entries.push({ tag: 0x010f, text: `workflow:${texts.workflow}` });
  if (texts.prompt) entries.push({ tag: 0x0110, text: `prompt:${texts.prompt}` });
  if (!entries.length) return null;

  const encoder = new TextEncoder();
  const encoded = entries.map(entry => {
    const raw = encoder.encode(entry.text);
    const bytes = new Uint8Array(raw.length + 1);
    bytes.set(raw);
    return { tag: entry.tag, bytes };
  });
  const dataStart = 8 + 2 + encoded.length * 12 + 4;
  const dataSize = encoded.reduce((sum, item) => sum + item.bytes.length + (item.bytes.length % 2), 0);
  const out = new Uint8Array(dataStart + dataSize);
  const dv = new DataView(out.buffer);
  out.set([0x49, 0x49, 0x2a, 0x00], 0);
  dv.setUint32(4, 8, true);
  dv.setUint16(8, encoded.length, true);
  let cursor = dataStart;
  encoded.forEach((item, index) => {
    const entry = 10 + index * 12;
    dv.setUint16(entry, item.tag, true);
    dv.setUint16(entry + 2, 2, true);
    dv.setUint32(entry + 4, item.bytes.length, true);
    dv.setUint32(entry + 8, cursor, true);
    out.set(item.bytes, cursor);
    cursor += item.bytes.length + (item.bytes.length % 2);
  });
  return out;
}

// 変換後の WebP (RIFF) に VP8X + EXIF チャンクを付与する。失敗・検証不一致時は元の Blob を返す。
export async function injectComfyMetadataIntoWebp(webpBlob, texts, width = 0, height = 0, { verify = true } = {}) {
  const unchanged = { blob: webpBlob, injected: false };
  const exif = buildComfyExifPayload(texts || {});
  if (!exif) return unchanged;
  try {
    const buffer = await webpBlob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    if (bytes.length < 20 || readAscii(bytes, 0, 4) !== "RIFF" || readAscii(bytes, 8, 4) !== "WEBP") return unchanged;

    const kept = [];
    let flags = 0;
    let canvasWidth = Number(width) || 0;
    let canvasHeight = Number(height) || 0;
    let hasImage = false;
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const type = readAscii(bytes, offset, 4);
      const size = view.getUint32(offset + 4, true);
      if (offset + 8 + size > bytes.length) return unchanged;
      if (type === "VP8X") {
        flags = bytes[offset + 8];
        if (!canvasWidth) canvasWidth = 1 + (bytes[offset + 12] | (bytes[offset + 13] << 8) | (bytes[offset + 14] << 16));
        if (!canvasHeight) canvasHeight = 1 + (bytes[offset + 15] | (bytes[offset + 16] << 8) | (bytes[offset + 17] << 16));
      } else if (type !== "EXIF") {
        const chunk = new Uint8Array(8 + size + (size % 2));
        chunk.set(bytes.subarray(offset, offset + 8 + size));
        kept.push(chunk);
        if (type === "ALPH" || type === "VP8L") flags |= 0x10;
        if (type === "VP8 " || type === "VP8L") hasImage = true;
      }
      offset += 8 + size + (size % 2);
    }
    if (!hasImage || !canvasWidth || !canvasHeight) return unchanged;
    flags |= WEBP_VP8X_FLAG_EXIF;

    const vp8x = new Uint8Array(18);
    const vdv = new DataView(vp8x.buffer);
    vp8x.set([0x56, 0x50, 0x38, 0x58], 0);
    vdv.setUint32(4, 10, true);
    vp8x[8] = flags;
    const w = canvasWidth - 1;
    const h = canvasHeight - 1;
    vp8x[12] = w & 0xff; vp8x[13] = (w >> 8) & 0xff; vp8x[14] = (w >> 16) & 0xff;
    vp8x[15] = h & 0xff; vp8x[16] = (h >> 8) & 0xff; vp8x[17] = (h >> 16) & 0xff;

    const exifChunk = new Uint8Array(8 + exif.length + (exif.length % 2));
    exifChunk.set([0x45, 0x58, 0x49, 0x46], 0);
    new DataView(exifChunk.buffer).setUint32(4, exif.length, true);
    exifChunk.set(exif, 8);

    const parts = [vp8x, ...kept, exifChunk];
    const total = 12 + parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    out.set([0x52, 0x49, 0x46, 0x46], 0);
    new DataView(out.buffer).setUint32(4, total - 8, true);
    out.set([0x57, 0x45, 0x42, 0x50], 8);
    let cursor = 12;
    for (const part of parts) { out.set(part, cursor); cursor += part.length; }

    const injectedBlob = new Blob([out], { type: "image/webp" });
    if (verify && typeof Image !== "undefined" && typeof URL !== "undefined" && URL.createObjectURL) {
      const testUrl = URL.createObjectURL(injectedBlob);
      try {
        await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(true);
          img.onerror = () => reject(new Error("Decoded image broken"));
          img.src = testUrl;
        });
      } catch (testErr) {
        safeConsole.warn("Injected WebP verification failed, falling back to clean WebP:", testErr);
        return unchanged;
      } finally {
        URL.revokeObjectURL(testUrl);
      }
    }
    return { blob: injectedBlob, injected: true };
  } catch (err) {
    safeConsole.warn("Failed to inject WebP metadata, fallback:", err);
    return unchanged;
  }
}

const WEBP_VP8X_FLAG_EXIF = 0x08;

export async function detectComfyMetadata(file) {
  if (!file) return { hasWorkflow: false, hasPrompt: false, hasA1111: false, type: "none" };

  const fileName = (file.name || "").toLowerCase();
  const isPng = fileName.endsWith(".png") || file.type === "image/png";
  const isMp4 = fileName.endsWith(".mp4") || file.type === "video/mp4";
  const isWebm = fileName.endsWith(".webm") || file.type === "video/webm";

  let promptDetails = null;

  try {
    // 1. 先頭領域（10MB以下の動画クリップは全体、それ以外は先頭 5MB）
    const isSmallVideo = (isMp4 || isWebm) && file.size <= 10 * 1024 * 1024;
    const headSize = isSmallVideo ? file.size : Math.min(file.size, 5 * 1024 * 1024);
    const headBuffer = await file.slice(0, headSize).arrayBuffer();

    if (isPng) {
      const view = new DataView(headBuffer);
      if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
        let offset = 8;
        const length = headBuffer.byteLength;
        let hasWorkflow = false;
        let hasPrompt = false;
        let hasA1111 = false;
        let nodeCount = 0;

        while (offset < length - 8) {
          const chunkLength = view.getUint32(offset);
          offset += 4;
          const chunkType = String.fromCharCode(
            view.getUint8(offset),
            view.getUint8(offset + 1),
            view.getUint8(offset + 2),
            view.getUint8(offset + 3)
          );
          offset += 4;

          if (chunkType === "IEND") break;

          if (chunkType === "tEXt" || chunkType === "iTXt") {
            const chunkData = new Uint8Array(headBuffer, offset, chunkLength);
            let nullIndex = -1;
            for (let i = 0; i < chunkData.length; i++) {
              if (chunkData[i] === 0) { nullIndex = i; break; }
            }
            if (nullIndex > 0) {
              const keyword = new TextDecoder("utf-8").decode(chunkData.subarray(0, nullIndex));
              if (keyword === "workflow") {
                hasWorkflow = true;
                try {
                  const text = new TextDecoder("utf-8").decode(chunkData.subarray(nullIndex + 1));
                  const wfJson = JSON.parse(text);
                  if (Array.isArray(wfJson.nodes)) nodeCount = wfJson.nodes.length;
                  if (!promptDetails) promptDetails = parseComfyPromptJson(wfJson);
                } catch (e) {}
              } else if (keyword === "prompt") {
                hasPrompt = true;
                try {
                  const text = new TextDecoder("utf-8").decode(chunkData.subarray(nullIndex + 1));
                  const parsed = parseComfyPromptJson(text);
                  if (parsed && parsed.prompt) promptDetails = parsed;
                } catch (e) {}
              } else if (keyword === "parameters") {
                hasA1111 = true;
                try {
                  const text = new TextDecoder("utf-8").decode(chunkData.subarray(nullIndex + 1));
                  promptDetails = parseA1111Parameters(text);
                } catch (e) {}
              } else if (keyword === "Comment") {
                try {
                  const text = new TextDecoder("utf-8").decode(chunkData.subarray(nullIndex + 1));
                  if (!promptDetails) promptDetails = parseNovelAiComment(text);
                } catch (e) {}
              }
            }
          }

          offset += chunkLength + 4;
        }

        if (hasWorkflow) return { hasWorkflow: true, hasPrompt, hasA1111, nodeCount, type: "comfy_workflow", promptDetails };
        if (hasPrompt) return { hasWorkflow: false, hasPrompt: true, hasA1111, type: "comfy_prompt", promptDetails };
        if (hasA1111) return { hasWorkflow: false, hasPrompt: false, hasA1111: true, type: "a1111", promptDetails };
      }
    }

    // 2. テキスト判定
    let textSample = new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(headBuffer));

    // 3. 動画（MP4 / WebM）で 10MB 超の場合、末尾（moov atom）も読み込む
    if ((isMp4 || isWebm) && file.size > headSize) {
      const tailSize = Math.min(file.size, 5 * 1024 * 1024);
      const tailBuffer = await file.slice(file.size - tailSize).arrayBuffer();
      const tailText = new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(tailBuffer));
      textSample = textSample + "\n" + tailText;
    }

    // 判定ロジック（ComfyUI-VideoHelperSuite / VHS 形式対応 & 汎用プロンプト検出）
    const hasWf = (textSample.includes('"nodes"') && textSample.includes('"links"')) ||
                  (textSample.includes('"workflow"') && textSample.includes('"nodes"'));
    let hasPrompt = (textSample.includes('"inputs"') && (textSample.includes('"class_type"') || textSample.includes('"text"'))) ||
                    textSample.includes('"client_id"') || textSample.includes('"extra_pnginfo"');
    const hasA1111 = textSample.includes("Negative prompt:") || textSample.includes("Steps: ");

    if (!promptDetails) {
      if (hasA1111) {
        const m = textSample.match(/([\s\S]+?)(Negative prompt:[\s\S]+?)(Steps:\s*\d+[\s\S]*)/);
        if (m) {
          promptDetails = parseA1111Parameters(m[0]);
        } else {
          const negIdx = textSample.indexOf("Negative prompt:");
          if (negIdx !== -1) {
            const start = Math.max(0, negIdx - 800);
            promptDetails = parseA1111Parameters(textSample.substring(start, negIdx + 800));
          }
        }
      }

      if (!promptDetails) {
        promptDetails = extractPromptsFromRawText(textSample);
      }
    }

    if (promptDetails && promptDetails.prompt) {
      hasPrompt = true;
    }

    if (hasWf) return { hasWorkflow: true, hasPrompt: true, hasA1111: false, type: "comfy_workflow", promptDetails };
    if (hasPrompt) return { hasWorkflow: false, hasPrompt: true, hasA1111: false, type: "comfy_prompt", promptDetails };
    if (hasA1111) return { hasWorkflow: false, hasPrompt: false, hasA1111: true, type: "a1111", promptDetails };
    if (promptDetails && promptDetails.prompt) return { hasWorkflow: false, hasPrompt: true, hasA1111: false, type: "ai_metadata", promptDetails };

  } catch (err) {
    safeConsole.warn("Metadata detection error:", err);
  }

  return { hasWorkflow: false, hasPrompt: Boolean(promptDetails?.prompt), hasA1111: false, type: promptDetails ? "comfy_prompt" : "none", promptDetails };
}

