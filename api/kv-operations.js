import { safeHttpUrl } from "../security/presentation.js";
import { redactSecrets, safeConsole } from "../security/diagnostics.js";
import { loadLedgerFromLocalStorage } from "../managed/managed-cache.js";
import { showCustomConfirm } from "../ui/dialogs.js";

export function createKvOperations(deps) {
  const {
    kvWorkerUrl,
    adminApiToken,
    getSelectedR2Domain,
    normalizeDeliveryProvider,
    managedController,
    getLifecycleRequest,
    getLinkBindingRequest,
    getS3Client,
    getBucketName,
    safeDeleteS3Objects,
    unpinFromKubo,
    getKuboPlacementApplication,
    videoPreviewCache,
    getAppLanguage,
    removeCommittedLinkFromUi,
  } = deps;

  function getCustomKvWorkerUrl() {
    const rawUrl = (localStorage.getItem("kvWorkerUrl") || kvWorkerUrl?.value || "").trim().replace(/\/$/, "");
    if (!rawUrl) return "";
    // Workerのホスト名だけが入力されても、fetchがローカル相対パスとして解釈しないようにする。
    return safeHttpUrl(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`, { endpoint: true }).replace(/\/$/, "");
  }

  function getKvApiEndpoint() {
    const customUrl = getCustomKvWorkerUrl();
    if (customUrl) {
      if (customUrl.endsWith("/api/cividge-kv")) {
        return customUrl;
      }
      return `${customUrl}/api/cividge-kv`;
    }
    return "";
  }

  function getKvDeliveryBaseDomain() {
    // 🌟 ユーザーが指定・選択している「画像の公開・配信URL (STEP 1)」を最優先で使用！
    const selectedDomain = getSelectedR2Domain();
    if (selectedDomain && selectedDomain.trim()) {
      return selectedDomain.trim().replace(/\/$/, "");
    }
    const customUrl = getCustomKvWorkerUrl();
    if (customUrl) {
      // 末尾の canonical control-plane path を除去して配信オリジンを取得
      return customUrl.replace(/\/api\/cividge-kv\/?$/, "");
    }
    return (typeof window !== "undefined" ? window.location.origin : "").replace(/\/$/, "");
  }

  function getAdminApiToken() {
    return (localStorage.getItem("adminApiToken") || adminApiToken?.value || "").trim();
  }

  function hasAdminAccess() {
    // 🛡️ KV台帳モード: 管理者トークン (Admin Token) と KV Worker URL が設定されている場合に有効化
    const custom = getCustomKvWorkerUrl();
    const token = getAdminApiToken();
    return Boolean(token && custom);
  }

  // [INV-CORE-006] ホスト名抽出・KVキー生成ヘルパー:
  // すべてのKVレコードを `host:filename` という均一なキー構造にするための共通関数。
  // 「コピー元（単体キー）」と「エイリアス（ドメイン付きキー）」の非対称性を根絶する。
  function extractCleanHost(domainOrUrl) {
    return String(domainOrUrl || "").trim().toLowerCase().replace(/^https?:\/\//, "").split('/')[0].split(':')[0];
  }

  function buildKvKey(domainOrUrl, filename) {
    const host = extractCleanHost(domainOrUrl);
    return host ? `${host}:${filename}` : filename;
  }

  async function registerKvCid(key, cid = "", size = 0, mime = "", s3Key = "", password = "", blobOrBytes = null, ttl = 0, expiresAt = null, unpinned = false, kuboStatus = null, allowedHost = null, overwriteAllowedHost = false, width = null, height = null, civitaiTemporary = undefined, contentCid = null, backend = null, mutationOptions = {}) {
    if (!key) return;
    const token = getAdminApiToken();
    const endpoint = getKvApiEndpoint();

    // 🛡️ KV連携が有効でない（トークンも独自Workerもない）場合、中央KVへの登録はスキップする。
    if (!hasAdminAccess()) {
      safeConsole.log(`[責任分離] 一般ユーザーモードのため、中央KVへの登録をスキップしました: ${key}`);
      return;
    }
    try {
      const payload = { key, cid: cid || "", size, mime, s3Key: s3Key || key };
      if (mutationOptions.createOnly) payload.createOnly = true;
      if (mutationOptions.confirmPlacementPresent) payload.confirmPlacementPresent = true;
      if (mutationOptions.policyChange) payload.policyChange = true;
      if (mutationOptions.cachePolicy) payload.cachePolicy = mutationOptions.cachePolicy;
      if (mutationOptions.uploadAttemptId) payload.uploadAttemptId = mutationOptions.uploadAttemptId;
      if (mutationOptions.objectId) payload.objectId = mutationOptions.objectId;
      if (mutationOptions.bucket) payload.bucket = mutationOptions.bucket;
      if (contentCid) payload.contentCid = contentCid;
      if (backend) payload.backend = backend;
      // Civitai 転送専用の短期置き場だけを、次回の明示更新で回収できるようにする。
      // undefined は既存レコードの印を維持するため、通常のメタデータ更新では送らない。
      if (civitaiTemporary !== undefined) payload.civitaiTemporary = Boolean(civitaiTemporary);
      const numericWidth = Math.floor(Number(width));
      const numericHeight = Math.floor(Number(height));
      if (numericWidth > 0 && numericHeight > 0) {
        payload.width = numericWidth;
        payload.height = numericHeight;
      }
      if (unpinned) {
        payload.unpinned = true;
      }
      if (kuboStatus) {
        payload.kuboStatus = kuboStatus;
        payload.lastKuboPinAttempt = Date.now();
      }
      if (allowedHost !== null && allowedHost !== undefined) {
        // 🌐 配信ドメイン制限（特定のドメインのみで配信し、他ドメインでのアクセスを404遮断）
        const cleanHost = String(allowedHost).trim().toLowerCase().replace(/^https?:\/\//, "").split('/')[0].split(':')[0];
        if (cleanHost) payload.allowedHost = cleanHost;
        if (overwriteAllowedHost) payload.overwriteAllowedHost = true;
      }
      if (ttl !== null && ttl !== undefined) {
        if (ttl > 0) {
          payload.ttl = ttl;
          payload.expiresAt = expiresAt || (Date.now() + ttl * 1000);
        } else if (expiresAt && Number(expiresAt) > 0) {
          // 保存先の状態更新時は継続時間を復元できない場合がある。絶対期限を優先する。
          payload.expiresAt = Number(expiresAt);
        } else {
          // ⏳ 0 または無期限化: KV側にも明示的に解除を指示
          payload.ttl = 0;
          payload.expiresAt = 0;
          payload.clearTtl = true;
        }
      }
      if (password && typeof password === "string" && password.trim().length > 0) {
        payload.password = password.trim();
      }
      const headers = { "Content-Type": "application/json" };
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (errData.code === "CID_CONFLICT" || errData.code === "LINK_OBJECT_CONFLICT" || errData.code === "OBJECT_REF_CONFLICT") {
          throw new Error(`同名ファイル「${key}」が別の内容で既に登録されています。ファイル名を変更してください。`);
        }
        if (errData.code === "RESERVATION_CONFLICT") throw new Error(`このLinkでは別のアップロードが未完了です。保存先の確認・再開が必要です: ${key}`);
        if (errData.code === "LIFECYCLE_CONFLICT") throw new Error(`Object/Placementの状態遷移が進行中です。後で再試行してください: ${key}`);
        throw new Error(redactSecrets(errData.error || `KV登録エラー (${res.status})`));
      }
      return true;
    } catch (e) {
      safeConsole.warn("Failed to register CID to KV:", e);
      throw e;
    }
  }

  function getLifecycleApiEndpoint() {
    const worker = getCustomKvWorkerUrl()
      .replace(/\/api\/cividge-kv\/?$/, "")
      .replace(/\/$/, "");
    return worker ? `${worker}/api/lifecycle` : "";
  }

  async function objectIdForManagedLink(linkKey) {
    if (!linkKey?.includes(":")) throw new Error("Canonical Link key is required to resolve ObjectId");
    const response = await getLinkBindingRequest()({ action: "inspect", linkKey });
    const objectId = response?.binding?.status === "BOUND" ? response.binding.objectRef : null;
    if (!/^sha256:[0-9a-f]{64}$/.test(objectId || "")) throw new Error("Managed ObjectId is unavailable");
    return objectId;
  }

  // Provider/CID only select a visible Link candidate. They never construct an
  // ObjectId; the LinkBinding authority resolves the exact managed Object.
  async function getObjectRefForUi(provider, s3Key, cid) {
    const normalized = normalizeDeliveryProvider(provider);
    const candidates = [...(managedController.getContents() || []), ...(loadLedgerFromLocalStorage(normalized) || [])];
    const item = candidates.find(entry => entry.entryKind === "link" &&
      entry.storageProvider === normalized &&
      (entry.rawKey === s3Key || entry.s3Key === s3Key || entry.metadata?.s3Key === s3Key ||
        (cid && (entry.cid === cid || entry.contentCid === cid))));
    const linkKey = s3Key?.includes(":") ? s3Key : item?.rawKey;
    return objectIdForManagedLink(linkKey);
  }

  // The browser can execute Filebase/Kubo capabilities, but never decides that an
  // Object is unreferenced. It claims a task authorized by the Durable Object and
  // reports the outcome for retryable bookkeeping.
  async function executeAuthorizedBrowserReleaseTasks(objectRef, tasks = []) {
    const lifecycleRequest = getLifecycleRequest();
    for (const task of tasks) {
      if (task.operation !== "release") continue;
      const claimed = await lifecycleRequest({ action: "claimPlacement", objectRef, placement: task.kind, operation: "release" });
      const claim = claimed.claim;
      try {
        if (task.kind === "filebase") {
          const s3 = getS3Client("filebase");
          const bucket = getBucketName("filebase");
          if (!s3 || !bucket) throw new Error("Filebase is not configured in this browser");
          if (claim.locator.bucket !== bucket) throw new Error("Filebase Placement bucket does not match this browser's configured bucket");
          await safeDeleteS3Objects(s3, bucket, [claim.locator.key]);
        } else if (task.kind === "kubo") {
          const result = await unpinFromKubo(claim.locator.cid);
          if (!result?.success) throw new Error(result?.error || "Kubo unpin failed");
        } else {
          throw new Error(`Unsupported browser placement: ${task.kind}`);
        }
        await lifecycleRequest({
          action: "reportPlacement",
          objectRef,
          placement: task.kind,
          claimId: claim.claimId,
          generation: claim.generation,
          operation: "release",
          outcome: "released",
        });
      } catch (error) {
        await lifecycleRequest({
          action: "reportPlacement",
          objectRef,
          placement: task.kind,
          claimId: claim.claimId,
          generation: claim.generation,
          operation: "release",
          outcome: "retryable",
          error: error.message,
        }).catch(() => {});
        throw error;
      }
    }
  }

  async function ensureAuthoritativeKuboPin(objectRef, cid, { requestPin = true } = {}) {
    await getKuboPlacementApplication().acquire({ objectRef, cid, existingOnly: !requestPin });
    return true;
  }

  async function requestAuthorizedRelease(objectRef, reason, placement = null, { allowLastPlacementDrift = false } = {}) {
    if (!objectRef || !hasAdminAccess()) return null;
    const action = placement ? "requestPlacementRelease" : "requestRelease";
    const result = await getLifecycleRequest()({ action, objectRef,
      reason: allowLastPlacementDrift ? "manual-drift" : reason,
      ...(allowLastPlacementDrift ? { allowLastPlacementDrift: true } : {}),
      ...(placement ? { placement } : {}) });
    if (!placement && Array.isArray(result?.lifecycle?.links) && result.lifecycle.links.length === 0) {
      void videoPreviewCache.remove(objectRef).catch(() => {});
    }
    if (result?.browserTasks?.length) await executeAuthorizedBrowserReleaseTasks(objectRef, result.browserTasks);
    return result;
  }

  async function requestManualPlacementRelease(objectRef, placement, linkName) {
    try {
      await requestAuthorizedRelease(objectRef, "manual-placement", placement);
      return true;
    } catch (error) {
      if (!String(error?.message || "").includes("another PRESENT placement")) throw error;
      const isEn = getAppLanguage() === "en";
      const confirmed = await showCustomConfirm(
        isEn
          ? `No other managed storage is confirmed for '${linkName}'. Remove this last placement anyway? The public Link will remain, but delivery depends on IPFS nodes and gateways retaining the blocks. It may stop working at any time; Cividge cannot guarantee it will remain available.`
          : `'${linkName}' には、ほかに保管完了を確認できた保存先がありません。この最後の保存先を外しますか？公開LinkとURLは残りますが、配信はIPFSノードやGatewayにブロックが残っている間だけです。いつ配信できなくなってもおかしくなく、Cividgeは保持を保証できません。`,
        isEn ? "Release last managed copy?" : "最後の保存先を外しますか？",
        isEn ? "Release and allow IPFS drift" : "外してIPFSへ委ねる"
      );
      if (!confirmed) return false;
      await requestAuthorizedRelease(objectRef, "manual-drift", placement, { allowLastPlacementDrift: true });
      return true;
    }
  }

  async function deleteKvCid(key, expectedGeneration = null) {
    if (!key) return;
    if (!hasAdminAccess()) {
      safeConsole.log(`[責任分離] 一般ユーザーモードのため、KV削除をスキップしました: ${key}`);
      return;
    }
    const token = getAdminApiToken();
    const endpoint = getKvApiEndpoint();
    const sep = endpoint.includes("?") ? "&" : "?";
    const headers = {};
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    const remove = async (objectRef = "") => {
      const retry = objectRef ? `&objectRef=${encodeURIComponent(objectRef)}` : "";
      const generation = expectedGeneration == null ? "" : `&generation=${encodeURIComponent(expectedGeneration)}`;
      const response = await fetch(`${endpoint}${sep}key=${encodeURIComponent(key)}${retry}${generation}`, {
        method: "DELETE",
        headers,
      });
      const result = await response.json().catch(() => ({}));
      return { response, result };
    };
    let attempt = await remove();
    if (!attempt.response.ok && attempt.result.retryable && attempt.result.objectRef) {
      attempt = await remove(attempt.result.objectRef);
    }
    if (!attempt.response.ok) {
      throw new Error(redactSecrets(attempt.result.error || `KV deletion error (${attempt.response.status})`));
    }
    removeCommittedLinkFromUi(key);
    return attempt.result;
  }

  return {
    getCustomKvWorkerUrl,
    getKvApiEndpoint,
    getKvDeliveryBaseDomain,
    getAdminApiToken,
    hasAdminAccess,
    extractCleanHost,
    buildKvKey,
    registerKvCid,
    getLifecycleApiEndpoint,
    objectIdForManagedLink,
    getObjectRefForUi,
    executeAuthorizedBrowserReleaseTasks,
    ensureAuthoritativeKuboPin,
    requestAuthorizedRelease,
    requestManualPlacementRelease,
    deleteKvCid,
  };
}
