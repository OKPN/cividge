import { safeHttpUrl } from "../security/presentation.js";
import { canonicalFilenamePolicy } from "../view-policy.js";

// --- 📦 アプリ統合データのエクスポート & インポート (R2 / Civitai / 変換設定) ---

export function buildAppExportPayload(deps) {
  const {
    r2AccountId, r2BucketName, r2AccessKeyId, r2SecretAccessKey, r2PublicDomain, r2DevDomain,
    filebaseBucket, filebaseApiKey, filebaseSecretKey,
    kuboRpcUrl, kvWorkerUrl, adminApiToken,
    getCurrentCivitaiUser, getCivitaiUserList,
    getR2DomainList, getSelectedR2Domain,
    getConversionMode, renamePattern,
  } = deps;

  const accountId       = (localStorage.getItem("r2AccountId") || r2AccountId?.value || "").trim();
  const bucketName      = (localStorage.getItem("r2BucketName") || r2BucketName?.value || "").trim();
  const accessKeyId     = (localStorage.getItem("r2AccessKeyId") || r2AccessKeyId?.value || "").trim();
  const secretAccessKey = (localStorage.getItem("r2SecretAccessKey") || r2SecretAccessKey?.value || "").trim();
  const publicDomain    = (localStorage.getItem("r2PublicDomain") || r2PublicDomain?.value || "").trim();
  const devDomain       = (localStorage.getItem("r2DevDomain") || r2DevDomain?.value || "").trim();

  // Filebase
  const fbBucket = (localStorage.getItem("filebaseBucket") || filebaseBucket?.value || "").trim();
  const fbKeyId  = (localStorage.getItem("filebaseApiKey") || filebaseApiKey?.value || "").trim();
  const fbSecret = (localStorage.getItem("filebaseSecretKey") || filebaseSecretKey?.value || "").trim();

  // Kubo
  const kUrl     = (localStorage.getItem("kuboRpcUrl") || kuboRpcUrl?.value || "").trim();
  const kAutoPinR2 = localStorage.getItem("kuboAutoPinR2");
  const kAutoPin = localStorage.getItem("kuboAutoPin");
  const kPrioritizePinned = localStorage.getItem("kuboPrioritizePinned");

  // KV Worker
  const kvUrl    = (localStorage.getItem("kvWorkerUrl") || kvWorkerUrl?.value || "").trim();
  const kvToken  = (localStorage.getItem("adminApiToken") || adminApiToken?.value || "").trim();

  const currentCivitaiUser = getCurrentCivitaiUser();
  const civitaiUserList = getCivitaiUserList();
  const domainList = getR2DomainList();
  const selectedDomain = getSelectedR2Domain();
  const filebaseDomainList = getR2DomainList("filebase");
  const selectedFilebaseDomain = getSelectedR2Domain("filebase");
  const storageProvider = localStorage.getItem("storageProvider") || "r2";

  const payload = { v: 4 };
  if (storageProvider) payload.sp = storageProvider;
  if (accountId) payload.a = accountId;
  if (bucketName) payload.b = bucketName;
  if (accessKeyId) payload.k = accessKeyId;
  if (secretAccessKey) payload.s = secretAccessKey;
  if (publicDomain) payload.p = publicDomain;
  if (devDomain) payload.d = devDomain;
  if (domainList.length > 0) payload.dl = domainList;
  if (selectedDomain) payload.ds = selectedDomain;
  if (filebaseDomainList.length > 0) payload.fdl = filebaseDomainList;
  if (selectedFilebaseDomain) payload.fds = selectedFilebaseDomain;

  if (fbBucket) payload.fb = fbBucket;
  if (fbKeyId) payload.fk = fbKeyId;
  if (fbSecret) payload.fs = fbSecret;

  if (kUrl) payload.ku = kUrl;
  if (kAutoPinR2 !== null) payload.kpr2 = (kAutoPinR2 !== "false");
  if (kAutoPin !== null) payload.kp = (kAutoPin !== "false");
  if (kPrioritizePinned !== null) payload.kpp = (kPrioritizePinned !== "false");

  if (kvUrl) payload.kv = kvUrl;
  if (kvToken) payload.kt = kvToken;

  if (currentCivitaiUser) payload.cu = currentCivitaiUser;
  if (civitaiUserList.length > 0) payload.cul = civitaiUserList;

  payload.fmt = getConversionMode();
  payload.pat = canonicalFilenamePolicy(renamePattern?.value);

  return payload;
}

export function applyAppImportPayload(payload, deps) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const stringFields = ["sp", "a", "b", "k", "s", "p", "d", "ds", "fds", "fb", "fk", "fs", "ku", "kv", "kt", "cu", "fmt", "pat"];
  if (stringFields.some(key => payload[key] !== undefined && typeof payload[key] !== "string")) return false;
  if (["dl", "fdl", "cul"].some(key => payload[key] !== undefined && (!Array.isArray(payload[key]) || payload[key].some(value => typeof value !== "string")))) return false;
  if (["kv", "ku"].some(key => payload[key] && !safeHttpUrl(payload[key], { endpoint: true }))) return false;

  const {
    providerFilebase, providerR2,
    r2AccountId, r2BucketName, r2AccessKeyId, r2SecretAccessKey,
    saveR2DomainList, setSelectedR2Domain, renderR2DomainSelect,
    filebaseBucket, filebaseApiKey, filebaseSecretKey,
    kuboRpcUrl, kuboAutoPinR2Check, kuboAutoPinCheck, kuboPrioritizePinned,
    kvWorkerUrl, adminApiToken, updateAdminTokenStatusUI,
    commitConversionMode, commitFilenamePolicy,
    loadSettings, renderCivitaiUserSelect, fetchAndRenderCivitaiGallery,
    updateR2Status, updateCivitaiStatus, updateSettingsStatusChips,
    saveR2SettingsAuto, fetchAndRenderR2Files,
  } = deps;

  let hasRestoredAny = false;

  // 0. ストレージプロバイダー設定
  if (payload.sp) {
    localStorage.setItem("storageProvider", payload.sp);
    if (payload.sp === "filebase") {
      if (providerFilebase) providerFilebase.checked = true;
    } else {
      if (providerR2) providerR2.checked = true;
    }
    hasRestoredAny = true;
  }

  // 1. R2 接続設定
  if (payload.a && payload.b && payload.k && payload.s) {
    localStorage.setItem("r2AccountId", payload.a);
    localStorage.setItem("r2BucketName", payload.b);
    localStorage.setItem("r2AccessKeyId", payload.k);
    localStorage.setItem("r2SecretAccessKey", payload.s);
    if (payload.p) localStorage.setItem("r2PublicDomain", payload.p);
    if (payload.d) localStorage.setItem("r2DevDomain", payload.d);

    if (r2AccountId) r2AccountId.value = payload.a;
    if (r2BucketName) r2BucketName.value = payload.b;
    if (r2AccessKeyId) r2AccessKeyId.value = payload.k;
    if (r2SecretAccessKey) r2SecretAccessKey.value = payload.s;
    hasRestoredAny = true;
  }

  // 1.1 R2 配信ドメインリスト復元
  if (Array.isArray(payload.dl) && payload.dl.length > 0) {
    saveR2DomainList(payload.dl);
    if (payload.ds) setSelectedR2Domain(payload.ds);
    renderR2DomainSelect();
    hasRestoredAny = true;
  }
  if (Array.isArray(payload.fdl) && payload.fdl.length > 0) {
    saveR2DomainList(payload.fdl, "filebase");
    if (payload.fds) setSelectedR2Domain(payload.fds, "filebase");
    hasRestoredAny = true;
  }
  // 1.2 Filebase 接続設定
  if (payload.fb && payload.fk && payload.fs) {
    localStorage.setItem("filebaseBucket", payload.fb);
    localStorage.setItem("filebaseApiKey", payload.fk);
    localStorage.setItem("filebaseSecretKey", payload.fs);
    if (filebaseBucket) filebaseBucket.value = payload.fb;
    if (filebaseApiKey) filebaseApiKey.value = payload.fk;
    if (filebaseSecretKey) filebaseSecretKey.value = payload.fs;
    hasRestoredAny = true;
  }

  // 1.3 自宅 Kubo 設定
  if (payload.ku) {
    localStorage.setItem("kuboRpcUrl", payload.ku);
    if (kuboRpcUrl) kuboRpcUrl.value = payload.ku;
    hasRestoredAny = true;
  }
  if (payload.kpr2 !== undefined) {
    localStorage.setItem("kuboAutoPinR2", String(payload.kpr2));
    if (kuboAutoPinR2Check) kuboAutoPinR2Check.checked = Boolean(payload.kpr2);
  }
  if (payload.kp !== undefined) {
    localStorage.setItem("kuboAutoPin", String(payload.kp));
    if (kuboAutoPinCheck) kuboAutoPinCheck.checked = Boolean(payload.kp);
  }
  if (payload.kpp !== undefined) {
    localStorage.setItem("kuboPrioritizePinned", String(payload.kpp));
    if (kuboPrioritizePinned) kuboPrioritizePinned.checked = Boolean(payload.kpp);
  }

  // 1.4 KV台帳 Worker & トークン
  if (payload.kv) {
    if (!payload.kt && payload.kv !== localStorage.getItem("kvWorkerUrl")) {
      localStorage.removeItem("adminApiToken");
      if (adminApiToken) adminApiToken.value = "";
    }
    localStorage.setItem("kvWorkerUrl", payload.kv);
    if (kvWorkerUrl) kvWorkerUrl.value = payload.kv;
    hasRestoredAny = true;
  }
  if (payload.kt) {
    localStorage.setItem("adminApiToken", payload.kt);
    if (adminApiToken) adminApiToken.value = payload.kt;
    hasRestoredAny = true;
  }
  updateAdminTokenStatusUI();

  // 2. Civitai 設定
  if (Array.isArray(payload.cul) && payload.cul.length > 0) {
    localStorage.setItem("civitaiUserList", JSON.stringify(payload.cul));
    hasRestoredAny = true;
  }
  if (payload.cu) {
    localStorage.setItem("civitaiUsername", payload.cu);
    hasRestoredAny = true;
  } else if (Array.isArray(payload.cul) && payload.cul.length > 0) {
    localStorage.setItem("civitaiUsername", payload.cul[0]);
    hasRestoredAny = true;
  }

  // 3. 変換・リネーム設定
  if (payload.fmt !== undefined) {
    commitConversionMode(payload.fmt);
  }
  if (payload.pat !== undefined) {
    commitFilenamePolicy(payload.pat);
  }

  // 4. IPFS CID 対応表の同期復元
  if (payload.cm && typeof payload.cm === "object") {
    try {
      const curMap = JSON.parse(localStorage.getItem("ipfsCidMap") || "{}");
      localStorage.setItem("ipfsCidMap", JSON.stringify({ ...curMap, ...payload.cm }));
      hasRestoredAny = true;
    } catch (e) {}
  }

  // UI へ再反映
  loadSettings();
  renderCivitaiUserSelect();
  fetchAndRenderCivitaiGallery();
  updateR2Status();
  updateCivitaiStatus();
  updateSettingsStatusChips();

  // ☁️ 復元後に自動保存 & ファイル一覧同期を確実に実行
  if (hasRestoredAny) {
    saveR2SettingsAuto();
    fetchAndRenderR2Files();
  }

  return hasRestoredAny;
}
