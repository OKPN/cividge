import assert from "node:assert/strict";
import test from "node:test";
import { getDomainCompatInfo, initDomainManagement } from "../storage/domains.js";

function createElement() {
  const listeners = new Map();
  return {
    value: "",
    textContent: "",
    disabled: false,
    style: {},
    addEventListener(type, fn) { listeners.set(type, fn); },
    async trigger(type, event = { preventDefault() {} }) {
      const fn = listeners.get(type);
      if (fn) await fn(event);
    },
    focus() {},
  };
}

function withEnv(fn) {
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  const prevAlert = globalThis.alert;
  const prevDocument = globalThis.document;
  const store = new Map();
  const alerts = [];
  globalThis.localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  };
  globalThis.document = { getElementById: () => null };
  globalThis.alert = (msg) => { alerts.push(String(msg)); };
  return Promise.resolve().then(() => fn(store, alerts)).finally(() => {
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
    globalThis.alert = prevAlert;
    globalThis.document = prevDocument;
  });
}

test("Worker-verified domain is shared across R2 and Filebase even when the other storage has files on that host", async () => {
  await withEnv(async (store) => {
    const lists = { r2: [], filebase: [] };
    const selected = { r2: "", filebase: "" };
    store.set("cividge_managed_projection_v5_filebase", JSON.stringify([
      ["sample.webp", "Qm" + "a".repeat(44), 100, 1000, "sample.webp", "filebase", 1, "img.example.com:sample.webp", "img.example.com", "ABSENT", "link", 0, 0, "filebase", "fb", 0, 0, "image/webp", ""],
    ]));
    globalThis.fetch = async () => ({
      ok: true,
      url: "https://relay.example.com/r/img.example.com/404-character.webp",
      headers: new Headers({ "content-type": "image/webp", "x-cividge-relay-host": "img.example.com" }),
    });

    const input = createElement();
    const saveBtn = createElement();
    initDomainManagement({
      normalizeDeliveryProvider: p => (p === "filebase" ? "filebase" : "r2"),
      getSelectedR2Domain: p => selected[p],
      getR2DomainList: p => [...lists[p]],
      saveR2DomainList: (list, p) => { lists[p] = [...list]; },
      setSelectedR2Domain: (d, p) => { selected[p] = d; },
      renderR2DomainSelect() {},
      updateR2Status() {},
      render() {},
      renderCurrentStoragePage() {},
      managedController: { getActiveProvider: () => "r2" },
      r2DomainCompatBadge: createElement(),
      filebaseDomainCompatBadge: createElement(),
      r2DomainSelect: createElement(), r2DomainAddBtn: createElement(), r2DomainDeleteBtn: createElement(),
      r2DomainAddForm: createElement(), r2DomainNewInput: input, r2DomainNewSaveBtn: saveBtn, r2DomainNewCancelBtn: createElement(), r2DomainTestBtn: createElement(),
      filebaseDomainSelect: createElement(), filebaseDomainAddBtn: createElement(), filebaseDomainDeleteBtn: createElement(),
      filebaseDomainAddForm: createElement(), filebaseDomainNewInput: createElement(), filebaseDomainNewSaveBtn: createElement(), filebaseDomainNewCancelBtn: createElement(), filebaseDomainTestBtn: createElement(),
    });

    input.value = "https://img.example.com";
    await saveBtn.trigger("click");

    assert.deepEqual(getDomainCompatInfo("https://img.example.com"), { hasCompatLayer: true, mode: "static_relay" });
    assert.deepEqual(lists.r2, ["https://img.example.com"]);
    assert.deepEqual(lists.filebase, ["https://img.example.com"]);
    assert.equal(selected.r2, "https://img.example.com");
    assert.equal(selected.filebase, "https://img.example.com");
  });
});

test("unverified direct domain remains storage-exclusive under INV-FRONT-DOMAIN-STORAGE-SCOPE", async () => {
  await withEnv(async (store) => {
    const lists = { r2: [], filebase: ["https://direct.example.com"] };
    const selected = { r2: "", filebase: "https://direct.example.com" };
    store.set("cividge_managed_projection_v5_filebase", JSON.stringify([
      ["sample.webp", "Qm" + "b".repeat(44), 100, 1000, "sample.webp", "filebase", 1, "direct.example.com:sample.webp", "direct.example.com", "ABSENT", "link", 0, 0, "filebase", "fb", 0, 0, "image/webp", ""],
    ]));
    globalThis.fetch = async () => ({
      ok: false,
      url: "https://direct.example.com/404-character.webp",
      headers: new Headers({ "content-type": "text/plain" }),
    });

    const input = createElement();
    const saveBtn = createElement();
    initDomainManagement({
      normalizeDeliveryProvider: p => (p === "filebase" ? "filebase" : "r2"),
      getSelectedR2Domain: p => selected[p],
      getR2DomainList: p => [...lists[p]],
      saveR2DomainList: (list, p) => { lists[p] = [...list]; },
      setSelectedR2Domain: (d, p) => { selected[p] = d; },
      renderR2DomainSelect() {},
      updateR2Status() {},
      render() {},
      renderCurrentStoragePage() {},
      managedController: { getActiveProvider: () => "r2" },
      r2DomainCompatBadge: createElement(),
      filebaseDomainCompatBadge: createElement(),
      r2DomainSelect: createElement(), r2DomainAddBtn: createElement(), r2DomainDeleteBtn: createElement(),
      r2DomainAddForm: createElement(), r2DomainNewInput: input, r2DomainNewSaveBtn: saveBtn, r2DomainNewCancelBtn: createElement(), r2DomainTestBtn: createElement(),
      filebaseDomainSelect: createElement(), filebaseDomainAddBtn: createElement(), filebaseDomainDeleteBtn: createElement(),
      filebaseDomainAddForm: createElement(), filebaseDomainNewInput: createElement(), filebaseDomainNewSaveBtn: createElement(), filebaseDomainNewCancelBtn: createElement(), filebaseDomainTestBtn: createElement(),
    });

    input.value = "https://direct.example.com";
    await saveBtn.trigger("click");

    assert.deepEqual(getDomainCompatInfo("https://direct.example.com"), { hasCompatLayer: false, mode: "none" });
    assert.deepEqual(lists.r2, []);
    assert.deepEqual(lists.filebase, ["https://direct.example.com"]);
  });
});
