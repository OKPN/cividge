import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const renderSource = readFileSync(new URL("../managed/managed-render.js", import.meta.url), "utf8");
const begin = renderSource.indexOf("export function renderCurrentStoragePage(deps) {");
const end = renderSource.indexOf("// --- 🌊 IPFS漂流ファイル", begin);
const renderer = renderSource.slice(begin, end);

test("managed card rendering never starts a provider or Worker observation", () => {
  assert.ok(begin > 0 && end > begin);
  assert.doesNotMatch(renderer, /\bfetch\s*\(|\.send\s*\(|\bHeadObjectCommand\b|\bGetObjectCommand\b|\blifecycleRequest\s*\(/);
  assert.doesNotMatch(renderer, /\bobserveMissingFilebaseCids\s*\(/);
});

test("cached image rows use the original public URL without a managed refresh", () => {
  assert.doesNotMatch(renderer, /item\.isCached\s*&&\s*isImage/);
  assert.match(renderer, /else if \(isImage\)\s*\{[\s\S]*?src="\$\{escapeHtml\(publicUrl\)\}"/);
  assert.match(renderer, /if \(isImage && !hasPassword\)[\s\S]*?addEventListener\("error"/);
  assert.match(renderer, /failedImage\.replaceWith\(fallback\)/);
  assert.match(renderer, /event => showPlaceholder\(event\.currentTarget\)/);
});

test("tab and page projection paths do not start a network observation", () => {
  const uiSource = readFileSync(new URL("../managed/managed-ui.js", import.meta.url), "utf8");
  const begin = uiSource.indexOf("function selectManagedStorageView(view) {");
  const end = uiSource.indexOf('reloadR2FilesButton?.addEventListener("click"', begin);
  assert.ok(begin > 0 && end > begin);
  assert.doesNotMatch(uiSource.slice(begin, end), /\bfetch\s*\(|\bfetchAndRenderR2Files\s*\(|\.send\s*\(/);
});
