import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createProfileManager, PROFILES_STORAGE_KEY } from "../storage/profiles.js";

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, val) => map.set(key, String(val)),
    removeItem: key => map.delete(key),
    snapshot: () => Object.fromEntries(map.entries()),
  };
}

test("initializes Default profile from existing localStorage without losing settings", () => {
  const storage = createMemoryStorage({
    kvWorkerUrl: "https://worker-a.example",
    adminApiToken: "secret-a",
    r2BucketName: "bucket-a",
    r2DomainList: JSON.stringify(["https://a.pages.dev"]),
    appLang: "ja",
  });
  const manager = createProfileManager({ storage, now: () => 1000 });
  const list = manager.listProfiles();
  assert.equal(list.activeId, "default");
  assert.equal(list.profiles.length, 1);
  assert.equal(list.profiles[0].name, "Default");
  assert.equal(storage.getItem("kvWorkerUrl"), "https://worker-a.example");
  assert.ok(storage.getItem(PROFILES_STORAGE_KEY));
});

test("switching profiles isolates worker/R2 settings and clears transient ledger caches while keeping shared appLang", () => {
  const storage = createMemoryStorage({
    kvWorkerUrl: "https://worker-a.example",
    adminApiToken: "token-a",
    r2BucketName: "bucket-a",
    r2DomainList: JSON.stringify(["https://a.pages.dev"]),
    ipfsCidMap: JSON.stringify({ "a.webp": "QmA" }),
    cividge_managed_projection_v5_r2: JSON.stringify([{ Key: "a.mp4" }]),
    cividge_retired_local_entries_v1_r2: JSON.stringify(["old-a"]),
    cividge_drift_fail_counts: JSON.stringify({ QmA: 1 }),
    appLang: "ja",
  });
  let tick = 1000;
  const manager = createProfileManager({ storage, now: () => ++tick, random: () => 0.123456 });

  const profileB = manager.createProfile("OKPN Isolated", { duplicateCurrent: false });
  assert.equal(profileB.name, "OKPN Isolated");
  assert.equal(storage.getItem("kvWorkerUrl"), null);
  assert.equal(storage.getItem("r2BucketName"), null);
  assert.equal(storage.getItem("r2DomainList"), null);
  assert.equal(storage.getItem("ipfsCidMap"), null);
  assert.equal(storage.getItem("cividge_managed_projection_v5_r2"), null);
  assert.equal(storage.getItem("cividge_retired_local_entries_v1_r2"), null);
  assert.equal(storage.getItem("cividge_drift_fail_counts"), null);
  assert.equal(storage.getItem("appLang"), "ja");

  storage.setItem("kvWorkerUrl", "https://worker-b.example");
  storage.setItem("r2BucketName", "bucket-b");
  manager.syncActiveFromStorage();

  manager.switchProfile("default");
  assert.equal(storage.getItem("kvWorkerUrl"), "https://worker-a.example");
  assert.equal(storage.getItem("r2BucketName"), "bucket-a");
  assert.equal(storage.getItem("ipfsCidMap"), JSON.stringify({ "a.webp": "QmA" }));

  manager.switchProfile(profileB.id);
  assert.equal(storage.getItem("kvWorkerUrl"), "https://worker-b.example");
  assert.equal(storage.getItem("r2BucketName"), "bucket-b");
});

test("duplicate, rename, and refuse deleting the last remaining profile", () => {
  const storage = createMemoryStorage({ kvWorkerUrl: "https://worker-a.example" });
  let tick = 2000;
  const manager = createProfileManager({ storage, now: () => ++tick, random: () => 0.654321 });

  const copy = manager.createProfile("CopyEnv", { duplicateCurrent: true });
  assert.equal(storage.getItem("kvWorkerUrl"), "https://worker-a.example");
  manager.renameProfile(copy.id, "RenamedEnv");
  assert.equal(manager.getActiveProfile().name, "RenamedEnv");

  manager.deleteProfile(copy.id);
  assert.equal(manager.listProfiles().activeId, "default");
  assert.throws(() => manager.deleteProfile("default"), /Cannot delete the last profile/);
});

test("index.html exposes profile selector controls and privacy guidance", () => {
  const html = fs.readFileSync(path.join(process.cwd(), "index.html"), "utf-8");
  assert.match(html, /id="topbarProfileSelect"/);
  assert.match(html, /id="drawerProfileSelect"/);
  assert.match(html, /id="profileManagerGroup"/);
  assert.match(html, /data-i18n="profilePrivacyHint"/);
});
