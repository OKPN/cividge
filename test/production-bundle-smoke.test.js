import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, dirname } from "node:path";

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const assetsDir = join(rootDir, "dist", "assets");

test("built production bundle executes startup and switches R2/Filebase/All tabs without errors", () => {
  assert.ok(existsSync(assetsDir), "dist/assets must exist; run `npm run build` before tests");
  const entryFile = readdirSync(assetsDir).find(
    (name) => /^index-[A-Za-z0-9_-]+\.js$/.test(name) && !name.includes("browser"),
  );
  assert.ok(entryFile, "expected built entry bundle index-*.js in dist/assets");

  const script = `
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { saveLedgerToLocalStorage } from ${JSON.stringify(pathToFileURL(join(rootDir, "managed", "managed-cache.js")).href)};

const rootDir = ${JSON.stringify(rootDir)};
const assetsDir = ${JSON.stringify(assetsDir)};
const entryFile = ${JSON.stringify(entryFile)};
const html = readFileSync(join(rootDir, "index.html"), "utf8");
const elementsById = new Map();

function makeElement(tag = "DIV", id = "") {
  const listeners = new Map();
  return {
    tagName: tag.toUpperCase(),
    id,
    value: "",
    checked: false,
    disabled: false,
    hidden: false,
    open: false,
    textContent: "",
    _innerHTML: "",
    get innerHTML() { return this._innerHTML; },
    set innerHTML(v) { this._innerHTML = String(v); if (v === "") this.children = []; },
    className: "",
    style: new Proxy({}, { get: (t, p) => t[p] ?? "", set: (t, p, v) => { t[p] = v; return true; } }),
    dataset: {},
    options: [],
    selectedOptions: [{ value: "", textContent: "", dataset: {} }],
    selectedIndex: 0,
    children: [],
    parentElement: null,
    isConnected: true,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
    dispatchClick() {
      for (const fn of (listeners.get("click") || [])) {
        fn({ target: this, currentTarget: this, preventDefault() {} });
      }
    },
    contains(other) { return this.children.includes(other); },
    add(opt) { this.options.push(opt); },
    append(...nodes) { this.children.push(...nodes); },
    appendChild(n) { this.children.push(n); return n; },
    prepend(...nodes) { this.children.unshift(...nodes); },
    replaceChildren(...nodes) { this.children = [...nodes]; this.options = [...nodes]; },
    replaceWith() {},
    remove() {},
    removeChild() {},
    setAttribute(k, v) { this[k] = v; },
    getAttribute(k) { return this[k] ?? null; },
    querySelector() { return makeElement("DIV"); },
    querySelectorAll() { return []; },
    closest() { return null; },
    insertAdjacentHTML() {},
    focus() {},
    select() {},
    click() {},
    scrollIntoView() {},
    getContext() { return {}; },
  };
}

for (const im of html.matchAll(/<([a-zA-Z0-9-]+)\\b[^>]*\\bid="([^"]+)"/g)) {
  elementsById.set(im[2], makeElement(im[1], im[2]));
}

const storage = new Map([
  ["kvWorkerUrl", "https://kv.k7m.f5.si"],
  ["adminApiToken", "dummy-token"],
  ["r2AccountId", "acc123"],
  ["r2BucketName", "my-bucket"],
  ["r2AccessKeyId", "key123"],
  ["r2SecretAccessKey", "sec123"],
  ["r2DomainList", JSON.stringify(["https://test-up.pages.dev"])],
  ["r2SelectedDomain", "https://test-up.pages.dev"],
  ["filebaseBucket", "fb-bucket"],
  ["filebaseApiKey", "fb-key"],
  ["filebaseSecretKey", "fb-sec"],
  ["filebaseDomainList", JSON.stringify(["https://test-up.pages.dev"])],
  ["filebaseSelectedDomain", "https://test-up.pages.dev"],
]);

const mkStorage = () => ({
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
  clear: () => storage.clear(),
});

globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.FileReader = class {};
globalThis.document = {
  body: makeElement("BODY"),
  documentElement: makeElement("HTML"),
  head: makeElement("HEAD"),
  createElement: (tag) => makeElement(tag),
  createTextNode: (text) => ({ textContent: text }),
  getElementById: (id) => elementsById.get(id) || null,
  querySelector: (sel) => {
    if (sel.startsWith("#") && !sel.includes(" ")) return elementsById.get(sel.slice(1)) || null;
    return null;
  },
  querySelectorAll: () => [],
  addEventListener() {},
};
globalThis.localStorage = mkStorage();
globalThis.sessionStorage = mkStorage();
Object.defineProperty(globalThis, "navigator", {
  value: { language: "ja", clipboard: { writeText: async () => {} } },
  configurable: true,
});
globalThis.location = { href: "https://cividge.pages.dev/", origin: "https://cividge.pages.dev", pathname: "/", search: "", hash: "" };
globalThis.history = { replaceState() {} };
globalThis.Option = function (text, value) { return { text, textContent: text, value, disabled: false }; };
globalThis.Image = function () { return {}; };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.requestAnimationFrame = () => 1;
globalThis.alert = () => {};
globalThis.confirm = () => true;
globalThis.prompt = () => "";
globalThis.fetch = async () => new Response("{}", { status: 200 });

// Seed presentation cache using the real managed-cache helper (ZERO fake app globals)
saveLedgerToLocalStorage("r2", [
  {
    storageProvider: "r2",
    Key: "vbt0bcb8.mp4",
    rawKey: "test-up.pages.dev:vbt0bcb8.mp4",
    s3Key: "vbt0bcb8.mp4",
    Size: 1024,
    LastModified: "2026-12-18T00:00:00.000Z",
    entryKind: "link",
    isFromS3: true,
    metadata: { b: "r2" },
  },
]);
saveLedgerToLocalStorage("filebase", [
  {
    storageProvider: "filebase",
    Key: "onn9im.webp",
    rawKey: "test-up.pages.dev:onn9im.webp",
    s3Key: "onn9im.webp",
    Size: 512,
    LastModified: "2026-12-20T00:00:00.000Z",
    entryKind: "link",
    isFromS3: true,
    cid: "QmVHKF1xMjvB14TCakw6abUKJkLYWPpjkbHmTGt9ytdKEH",
    metadata: { b: "filebase" },
  },
]);

await import(pathToFileURL(join(assetsDir, entryFile)).href);

const list = elementsById.get("r2FileList");
const names = () => list.children.map((c) => c.dataset?.displayname).filter(Boolean);

const results = {
  startup: names(),
};
elementsById.get("storageTabR2")?.dispatchClick();
results.r2 = names();
elementsById.get("storageTabFilebase")?.dispatchClick();
results.filebase = names();
elementsById.get("storageTabAll")?.dispatchClick();
results.all = names();

console.log(JSON.stringify(results));
`;

  const raw = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: rootDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const lines = raw.trim().split(/\r?\n/);
  const results = JSON.parse(lines[lines.length - 1]);

  assert.deepEqual(results.startup, ["onn9im.webp", "vbt0bcb8.mp4"], "startup must render newest-first across R2 and Filebase");
  assert.deepEqual(results.r2, ["vbt0bcb8.mp4"], "R2 tab must filter to R2 cards");
  assert.deepEqual(results.filebase, ["onn9im.webp"], "Filebase tab must filter to Filebase cards");
  assert.deepEqual(results.all, ["onn9im.webp", "vbt0bcb8.mp4"], "All tab must restore newest-first merged cards");
});
