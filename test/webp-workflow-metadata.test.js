import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { extractComfyTexts, injectComfyMetadataIntoWebp } from "../media/metadata.js";

const enc = new TextEncoder();
const ascii = value => Array.from(value, ch => ch.charCodeAt(0));

function webpChunk(type, data) {
  const pad = data.length % 2;
  const out = new Uint8Array(8 + data.length + pad);
  out.set(ascii(type), 0);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

function riffWebp(chunks) {
  const total = 12 + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  out.set(ascii("RIFF"), 0);
  new DataView(out.buffer).setUint32(4, total - 8, true);
  out.set(ascii("WEBP"), 8);
  let cursor = 12;
  for (const chunk of chunks) { out.set(chunk, cursor); cursor += chunk.length; }
  return out;
}

const fakeImagePayload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
const plainWebp = () => new Blob([riffWebp([webpChunk("VP8 ", fakeImagePayload)])], { type: "image/webp" });

// Faithful port of the ComfyUI frontend getWebpMetadata / parseExifData
// (read from the installed comfyui_frontend_package bundle).
function comfyParseExifData(exif) {
  const little = String.fromCharCode(...exif.slice(0, 2)) === "II";
  function readInt(start, le, length) {
    const slice = exif.slice(start, start + length);
    const dv = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
    return length === 2 ? dv.getUint16(0, le) : dv.getUint32(0, le);
  }
  const ifd0 = readInt(4, little, 4);
  function parseIFD(offset) {
    const count = readInt(offset, little, 2);
    const result = {};
    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12;
      const tag = readInt(entry, little, 2);
      const type = readInt(entry + 2, little, 2);
      const num = readInt(entry + 4, little, 4);
      const valueOffset = readInt(entry + 8, little, 4);
      let value;
      if (type === 2) value = new TextDecoder("utf-8").decode(exif.subarray(valueOffset, valueOffset + num - 1));
      result[tag] = value;
    }
    return result;
  }
  return parseIFD(ifd0);
}

function comfyGetWebpMetadata(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 1380533830 || view.getUint32(8) !== 1464156752) return {};
  let offset = 12;
  const out = {};
  while (offset < bytes.length) {
    const len = view.getUint32(offset + 4, true);
    if (String.fromCharCode(...bytes.slice(offset, offset + 4)) === "EXIF") {
      let start = offset + 8;
      let size = len;
      if (String.fromCharCode(...bytes.slice(start, start + 6)) == "Exif\0\0") { start += 6; size -= 6; }
      const tags = comfyParseExifData(bytes.slice(start, start + size));
      for (const key in tags) {
        const value = tags[Number(key)];
        if (typeof value === "string") {
          const colon = value.indexOf(":");
          out[value.slice(0, colon)] = value.slice(colon + 1);
        }
      }
      break;
    }
    offset += 8 + len + (len % 2);
  }
  return out;
}

const workflowJson = JSON.stringify({ nodes: [{ id: 1, type: "KSampler" }], links: [] });
const promptJson = JSON.stringify({ 1: { class_type: "KSampler", inputs: { seed: 1 } } });

test("injected WebP is readable by the ComfyUI frontend parser with workflow and prompt intact", async () => {
  const result = await injectComfyMetadataIntoWebp(plainWebp(), { workflow: workflowJson, prompt: promptJson }, 640, 480);
  assert.equal(result.injected, true);
  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  const parsed = comfyGetWebpMetadata(bytes);
  assert.equal(parsed.workflow, workflowJson);
  assert.equal(parsed.prompt, promptJson);
  assert.deepEqual(JSON.parse(parsed.workflow).nodes[0], { id: 1, type: "KSampler" });

  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(4, true), bytes.length - 8, "RIFF size must match the file length");
  assert.equal(String.fromCharCode(...bytes.slice(12, 16)), "VP8X");
  assert.equal(bytes[20] & 0x08, 0x08, "VP8X must advertise the EXIF flag");
  assert.equal(1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), 640);
  assert.equal(1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)), 480);
  const asString = String.fromCharCode(...bytes);
  assert.ok(asString.includes("VP8 "), "original image chunk must be kept");
});

test("existing VP8X flags (alpha) are preserved and the EXIF flag is added", async () => {
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x10; // alpha
  vp8x[4] = 63; // width - 1
  vp8x[7] = 31; // height - 1
  const source = new Blob([riffWebp([webpChunk("VP8X", vp8x), webpChunk("ALPH", new Uint8Array([0, 1, 2, 3])), webpChunk("VP8 ", fakeImagePayload)])]);
  const result = await injectComfyMetadataIntoWebp(source, { prompt: promptJson }, 0, 0);
  assert.equal(result.injected, true);
  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  assert.equal(bytes[20], 0x10 | 0x08);
  assert.equal(1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), 64);
  assert.equal(comfyGetWebpMetadata(bytes).prompt, promptJson);
});

test("nothing is injected without generation texts or for non-WebP input", async () => {
  const blob = plainWebp();
  const noTexts = await injectComfyMetadataIntoWebp(blob, {}, 10, 10);
  assert.equal(noTexts.injected, false);
  assert.equal(noTexts.blob, blob);
  const notWebp = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])]);
  const result = await injectComfyMetadataIntoWebp(notWebp, { workflow: workflowJson }, 10, 10);
  assert.equal(result.injected, false);
  assert.equal(result.blob, notWebp);
});

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(ascii(type), 4);
  out.set(data, 8);
  return out;
}

function textChunk(keyword, text) {
  return pngChunk("tEXt", new Uint8Array([...enc.encode(keyword), 0, ...enc.encode(text)]));
}

function buildPng(chunks) {
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const total = signature.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  out.set(signature, 0);
  let cursor = signature.length;
  for (const chunk of chunks) { out.set(chunk, cursor); cursor += chunk.length; }
  return out;
}

test("extractComfyTexts reads ComfyUI/A1111 PNG text chunks, iTXt, and ignores unrelated Exif", async () => {
  const itxt = pngChunk("iTXt", new Uint8Array([...enc.encode("parameters"), 0, 0, 0, 0, 0, ...enc.encode("1girl, masterpiece\nSteps: 20")]));
  const png = buildPng([
    pngChunk("IHDR", new Uint8Array(13)),
    textChunk("workflow", workflowJson),
    textChunk("prompt", promptJson),
    itxt,
    pngChunk("eXIf", enc.encode("GPS-SECRET")),
    textChunk("Software", "camera"),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
  const texts = await extractComfyTexts(new Blob([png]));
  assert.equal(texts.workflow, workflowJson);
  assert.equal(texts.prompt, promptJson);
  assert.equal(texts.parameters, "1girl, masterpiece\nSteps: 20");
  assert.deepEqual(Object.keys(texts).sort(), ["parameters", "prompt", "workflow"]);
});

test("PNG -> WebP -> extract round trip keeps the same texts", async () => {
  const png = buildPng([pngChunk("IHDR", new Uint8Array(13)), textChunk("workflow", workflowJson), textChunk("prompt", promptJson), pngChunk("IEND", new Uint8Array(0))]);
  const texts = await extractComfyTexts(new Blob([png]));
  const injected = await injectComfyMetadataIntoWebp(plainWebp(), texts, 32, 32);
  const again = await extractComfyTexts(injected.blob);
  assert.deepEqual(again, texts);
});

test("workflow retention is opt-in: wiring, default OFF, WebP-only, and cache signature", () => {
  const converter = fs.readFileSync(path.join(process.cwd(), "upload/conversion.js"), "utf-8");
  assert.match(converter, /shouldKeepWorkflow = \(\) => false/);
  assert.match(converter, /options\.mimeType === "image\/webp" && finalBlob && shouldKeepWorkflow\(\)/);
  const app = fs.readFileSync(path.join(process.cwd(), "app.js"), "utf-8");
  assert.match(app, /shouldKeepWorkflow: isKeepWorkflowEnabled/);
  assert.match(app, /localStorage\.getItem\("keepWorkflow"\) === "true" && isConversionEnabled\(\) && getConversionMode\(\) === "webp"/);
  assert.match(app, /const keepWf = isKeepWorkflowEnabled\(\) \? "wf" : ""/);
  const html = fs.readFileSync(path.join(process.cwd(), "index.html"), "utf-8");
  assert.match(html, /id="keepWorkflowCheck"(?![^>]*checked)/);
  const workflowCache = fs.readFileSync(path.join(process.cwd(), "upload/workflow-cache.js"), "utf-8");
  assert.match(workflowCache, /result\.retainedWorkflow === true/);
});
