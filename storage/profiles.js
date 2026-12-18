export const PROFILES_STORAGE_KEY = "cividge_profiles_v1";

export const PROFILE_SCOPED_KEYS = [
  "kvWorkerUrl",
  "adminApiToken",
  "storageProvider",
  "uploadProvider",
  "autoSelectedDomain",
  "activeStorageTab",
  "storagePerPage",
  "r2AccountId",
  "r2BucketName",
  "r2AccessKeyId",
  "r2SecretAccessKey",
  "r2DomainList",
  "r2SelectedDomain",
  "r2PublicDomain",
  "r2DevDomain",
  "r2StorageLimit",
  "r2AutoFifo",
  "filebaseBucket",
  "filebaseApiKey",
  "filebaseSecretKey",
  "filebaseDomainList",
  "filebaseSelectedDomain",
  "filebaseStorageLimit",
  "autoFifo",
  "kuboRpcUrl",
  "kuboAutoPin",
  "kuboAutoPinR2",
  "kuboPrioritizePinned",
  "kuboSkipMediaPin",
  "ipfsCidMap",
  "fileDomainMap",
  "r2HashMap",
  "civitai_temp_transfers_v1",
];

const TRANSIENT_ENV_CACHE_KEYS = [
  "cividge_managed_projection_v5_r2",
  "cividge_managed_projection_v5_filebase",
  "cividge_managed_projection_v5_all",
  "cividge_retired_local_entries_v1_r2",
  "cividge_retired_local_entries_v1_filebase",
  "cividge_retired_local_entries_v1_all",
  "cividge_drift_fail_counts",
];

function captureScopedValues(storage) {
  const values = {};
  for (const key of PROFILE_SCOPED_KEYS) {
    const val = storage.getItem(key);
    if (val !== null && val !== undefined) {
      values[key] = String(val);
    }
  }
  return values;
}

function applyScopedValues(storage, values = {}) {
  for (const key of PROFILE_SCOPED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(values, key) && values[key] !== null && values[key] !== undefined) {
      storage.setItem(key, String(values[key]));
    } else {
      storage.removeItem(key);
    }
  }
}

function clearTransientEnvCaches(storage) {
  for (const key of TRANSIENT_ENV_CACHE_KEYS) {
    try {
      storage.removeItem(key);
    } catch (_) {
      // Ignore storage errors on cache cleanup.
    }
  }
}

function makeId(now = Date.now(), random = Math.random) {
  return `p_${now.toString(36)}_${Math.floor(random() * 1e6).toString(36)}`;
}

export function createProfileManager({ storage = globalThis.localStorage, now = () => Date.now(), random = Math.random } = {}) {
  function readRawStore() {
    try {
      const raw = storage.getItem(PROFILES_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || !parsed.profiles || typeof parsed.profiles !== "object") {
        return null;
      }
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function writeRawStore(store) {
    storage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(store));
  }

  function ensureStore() {
    let store = readRawStore();
    if (!store || Object.keys(store.profiles).length === 0) {
      const ts = now();
      store = {
        activeId: "default",
        order: ["default"],
        profiles: {
          default: {
            id: "default",
            name: "Default",
            updatedAt: ts,
            values: captureScopedValues(storage),
          },
        },
      };
      writeRawStore(store);
      return store;
    }
    const ids = Object.keys(store.profiles);
    if (!Array.isArray(store.order)) store.order = ids;
    store.order = store.order.filter(id => Boolean(store.profiles[id]));
    for (const id of ids) {
      if (!store.order.includes(id)) store.order.push(id);
    }
    if (!store.activeId || !store.profiles[store.activeId]) {
      store.activeId = store.order[0];
      writeRawStore(store);
    }
    return store;
  }

  function listProfiles() {
    const store = ensureStore();
    return {
      activeId: store.activeId,
      profiles: store.order.map(id => ({
        id,
        name: store.profiles[id].name,
        updatedAt: store.profiles[id].updatedAt,
      })),
    };
  }

  function getActiveProfile() {
    const store = ensureStore();
    const active = store.profiles[store.activeId];
    return { id: active.id, name: active.name, updatedAt: active.updatedAt };
  }

  function syncActiveFromStorage() {
    const store = ensureStore();
    const active = store.profiles[store.activeId];
    active.values = captureScopedValues(storage);
    active.updatedAt = now();
    writeRawStore(store);
    return getActiveProfile();
  }

  function switchProfile(targetId) {
    const store = ensureStore();
    if (!store.profiles[targetId]) {
      throw new Error(`Unknown profile: ${targetId}`);
    }
    if (store.activeId === targetId) {
      return getActiveProfile();
    }
    const current = store.profiles[store.activeId];
    current.values = captureScopedValues(storage);
    current.updatedAt = now();

    const target = store.profiles[targetId];
    applyScopedValues(storage, target.values || {});
    clearTransientEnvCaches(storage);
    store.activeId = targetId;
    writeRawStore(store);
    return getActiveProfile();
  }

  function createProfile(name, { duplicateCurrent = false } = {}) {
    const trimmed = String(name || "").trim();
    if (!trimmed) throw new Error("Profile name is required");
    const store = ensureStore();
    const current = store.profiles[store.activeId];
    current.values = captureScopedValues(storage);
    current.updatedAt = now();

    const id = makeId(now(), random);
    const values = duplicateCurrent ? { ...current.values } : {};
    store.profiles[id] = {
      id,
      name: trimmed,
      updatedAt: now(),
      values,
    };
    store.order.push(id);
    applyScopedValues(storage, values);
    clearTransientEnvCaches(storage);
    store.activeId = id;
    writeRawStore(store);
    return getActiveProfile();
  }

  function renameProfile(id, newName) {
    const trimmed = String(newName || "").trim();
    if (!trimmed) throw new Error("Profile name is required");
    const store = ensureStore();
    if (!store.profiles[id]) throw new Error(`Unknown profile: ${id}`);
    store.profiles[id].name = trimmed;
    store.profiles[id].updatedAt = now();
    writeRawStore(store);
    return { id, name: trimmed, updatedAt: store.profiles[id].updatedAt };
  }

  function deleteProfile(id) {
    const store = ensureStore();
    if (!store.profiles[id]) throw new Error(`Unknown profile: ${id}`);
    if (store.order.length <= 1) {
      throw new Error("Cannot delete the last profile");
    }
    if (store.activeId === id) {
      const nextId = store.order.find(candidate => candidate !== id);
      applyScopedValues(storage, store.profiles[nextId].values || {});
      clearTransientEnvCaches(storage);
      store.activeId = nextId;
    }
    delete store.profiles[id];
    store.order = store.order.filter(candidate => candidate !== id);
    writeRawStore(store);
    return getActiveProfile();
  }

  return {
    listProfiles,
    getActiveProfile,
    syncActiveFromStorage,
    switchProfile,
    createProfile,
    renameProfile,
    deleteProfile,
  };
}
