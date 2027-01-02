import { GetObjectCommand } from "@aws-sdk/client-s3";
import { loadLedgerFromLocalStorage } from "./managed-cache.js";
import { KUBO_PLACEMENT_STATE, resolveKuboPlacementState } from "../kubo-placement.js";
import { escapeHtml } from "../security/presentation.js";
import { redactSecrets, safeConsole } from "../security/diagnostics.js";
import { copyToClipboard, showCustomConfirm, showCustomAlert } from "../ui/dialogs.js";
import { localizeLifecycleError } from "../ui/i18n.js";
import { openCivitaiIntent } from "../ui/url-palette.js";
import { getDomainCompatInfo } from "../storage/domains.js";

export function initManagedActions(deps) {
  const {
    r2FileList,
    managedController,
    getS3Client,
    getBucketName,
    getStoredIpfsCid,
    storeIpfsCid,
    registerKvCid,
    deleteKvCid,
    addOrUpdateLocalLedgerItem,
    removeItemsFromLocalLedger,
    retireManagedEntry,
    renderCurrentStoragePage,
    updateSelectedR2ActionButtonsState,
    getAppLanguage,
    hasAdminAccess,
    isValidIpfsCid,
    setFileStoredDomain,
    getObjectRefForUi,
    ensureAuthoritativeKuboPin,
    requestAuthorizedRelease,
    requestManualPlacementRelease,
    getR2DomainList,
    checkKuboOnline,
    getKuboRpcEndpoint,
    addFileToKubo,
    calculateFilebaseCid,
    storeR2Hash,
    deleteR2Hash,
    objectIdForManagedLink,
    kuboPlacementApplication,
    activeKuboPins,
  } = deps;

r2FileList?.addEventListener("click", async (e) => {
  const target = e.target;
  const rowProvider = target.closest(".result-item")?.dataset?.provider || managedController.getActiveProvider();
  const isFilebase = rowProvider === "filebase";
  const s3 = getS3Client(rowProvider);
  const bucketName = getBucketName(rowProvider);

  // 📋 配信ドメインバッジ（＋の左）クリックで直接クリップボードにコピー
  if (target.classList.contains("copy-card-url-btn") || target.closest(".copy-card-url-btn")) {
    const btn = target.classList.contains("copy-card-url-btn") ? target : target.closest(".copy-card-url-btn");
    const url = btn?.dataset?.url;
    if (url) {
      await copyToClipboard(url);
      const origHtml = btn.innerHTML;
      btn.innerHTML = "📋 コピー完了！";
      btn.style.color = "#34d399";
      btn.style.borderColor = "#34d399";
      setTimeout(() => {
        btn.innerHTML = origHtml;
        btn.style.color = "";
        btn.style.borderColor = "";
      }, 1400);
    }
    return;
  }

  // Presentation: ファイル名変更に見えるインライン編集。
  // Domain: 元Linkと同じhostに、同じObjectRefを指すpeer Linkをcreate-onlyで追加する。
  // 元Linkと物理Objectは変更・削除しない。
  if (target.classList.contains("rename-file-btn") || target.closest(".rename-file-btn")) {
    const btn = target.classList.contains("rename-file-btn") ? target : target.closest(".rename-file-btn");
    const oldKey = btn.dataset.key;
    if (!oldKey) return;

    const row = btn.closest(".item-name-group, .item-name-row");
    if (!row) return;

    const article = btn.closest(".result-item");
    const originalS3Key = btn.dataset.s3key || article?.dataset?.s3key || oldKey;
    // oldKey は KV の内部キーで、ドメイン別レコードでは
    // "hostname:filename.ext" になる。編集欄には公開ファイル名だけを使う。
    const displayName = btn.dataset.displayname || article?.dataset?.displayname ||
      (oldKey.includes(":") ? oldKey.split(":").slice(1).join(":") : oldKey);

    const lastDotIndex = displayName.lastIndexOf(".");
    const baseName = lastDotIndex > 0 ? displayName.substring(0, lastDotIndex) : displayName;
    const ext = lastDotIndex > 0 ? displayName.substring(lastDotIndex) : "";

    const originalHtml = row.innerHTML;

    row.innerHTML = `
      <div class="rename-inline-form" style="display: flex; align-items: center; gap: 6px; flex: 1; flex-wrap: wrap;">
        <input type="text" class="rename-input" value="${escapeHtml(baseName)}" style="flex: 1; min-width: 120px; height: 28px; border: 1px solid var(--border); border-radius: 4px; background: rgba(0,0,0,0.4); color: var(--text); padding: 0 8px; font-size: 12px; outline: none;">
        <span class="rename-ext" style="font-size: 12px; color: var(--muted); font-weight: bold;">${escapeHtml(ext)}</span>
        <button type="button" class="primary-button rename-save-btn" data-key="${escapeHtml(oldKey)}" style="min-height: 28px; padding: 0 10px; font-size: 11.5px; font-weight: bold;">保存</button>
        <button type="button" class="ghost-button rename-cancel-btn" style="min-height: 28px; padding: 0 10px; font-size: 11.5px;">戻る</button>
      </div>
    `;

    const input = row.querySelector(".rename-input");
    const saveBtn = row.querySelector(".rename-save-btn");
    const cancelBtn = row.querySelector(".rename-cancel-btn");

    if (input) {
      input.focus();
      input.select();

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          saveBtn?.click();
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancelBtn?.click();
        }
      });
    }

    cancelBtn?.addEventListener("click", () => {
      row.innerHTML = originalHtml;
    });

    saveBtn?.addEventListener("click", async () => {
      const newBaseName = input?.value?.trim()?.replace(/[\\/:*?"<>|]/g, "-");
      if (!newBaseName || newBaseName === baseName) {
        row.innerHTML = originalHtml;
        return;
      }

      const newKey = ext ? `${newBaseName}${ext}` : newBaseName;

      const isFilebase = rowProvider === "filebase";
      const currentSize = parseInt(btn.dataset.size || article?.dataset?.size || "0", 10);
      let cid = btn.dataset.cid || article?.dataset?.cid || getStoredIpfsCid(oldKey) || getStoredIpfsCid(originalS3Key);
      let size = currentSize;
      let mime = "";

      // 🚀 [INV-LOCAL-FIRST-UI] 手元台帳キャッシュからメタデータ取得と同名衝突チェック（kv.list 全件走査 2重連打を完全根絶）
      const localLedgerList = (managedController.getContents() && managedController.getContents().length > 0)
        ? managedController.getContents()
        : (loadLedgerFromLocalStorage(rowProvider) || []);

      const currentKv = localLedgerList.find(f => f.storageProvider === rowProvider && (f.rawKey || f.Key) === oldKey);
      if (currentKv) {
        if (!cid) cid = currentKv.cid || currentKv.contentCid || currentKv.metadata?.cid;
        if (!size) size = currentKv.Size || currentKv.size || currentKv.metadata?.size || 0;
        mime = currentKv.mime || currentKv.metadata?.mime || "";
      }

      if (isFilebase && !cid) {
        alert("⚠️ このファイルの CID が見つからないためリネームできません。");
        row.innerHTML = originalHtml;
        return;
      }

      // Link identityはcanonical `host:filename` のみ。ペン操作でhostは変えない。
      const colonIdx = oldKey.indexOf(":");
      if (colonIdx <= 0 || colonIdx === oldKey.length - 1) {
        alert("❌ 元リンクがcanonical host:filename形式ではないため、別名リンクを作成できません。");
        row.innerHTML = originalHtml;
        return;
      }
      const sourceHost = oldKey.slice(0, colonIdx).toLowerCase();
      const targetNewKey = `${sourceHost}:${newKey}`;

      // 同じLink identityは、同じObjectを指していても必ずconflict。上書きはしない。
      const conflictingFile = localLedgerList.find(f => (f.rawKey || f.Key) === targetNewKey);
      if (conflictingFile) {
        alert(`⚠️ 同名のリンク「${newKey}」はすでに存在します。\n別のファイル名を指定してください。`);
        row.innerHTML = originalHtml;
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = "...";

      try {
        // 1. 新キーで登録（実体 S3 キー名 originalS3Key を引き継ぐ）
        // unpinned / kuboPlacementState などの状態もそのまま継承
        let unpinned = Boolean(currentKv?.unpinned || currentKv?.metadata?.unpinned);
        let ttl = currentKv?.ttl || currentKv?.metadata?.ttl || 0;
        let expiresAt = currentKv?.expiresAt || currentKv?.metadata?.expiresAt || null;
        let password = currentKv?.password || currentKv?.metadata?.password || "";
        // 🌐 元カードのDOM設定（allowedHost, expiresAt）をまず最優先で取得
        const domAllowedHost = article?.dataset?.allowedhost || null;
        const domExpiresAt = Number(article?.dataset?.expiresat || 0) || null;
        let allowedHost = domAllowedHost || currentKv?.metadata?.allowedHost || currentKv?.metadata?.d || null;
        if (domExpiresAt && domExpiresAt > Date.now()) {
          expiresAt = domExpiresAt;
          ttl = Math.round((domExpiresAt - Date.now()) / 1000);
        }

        const targetCid = isValidIpfsCid(cid) ? cid : (currentKv?.contentCid || currentKv?.metadata?.contentCid || "");
        const objectId = await objectIdForManagedLink(oldKey);
        const created = await registerKvCid(
          targetNewKey, targetCid, size, mime, originalS3Key, password, null, ttl, expiresAt,
           unpinned, null, allowedHost, false,
          null, null, undefined,
          currentKv?.contentCid || currentKv?.metadata?.contentCid || null,
          isFilebase ? (currentKv?.metadata?.backend === "filebase_rpc" ? "filebase_rpc" : "filebase") : "r2",
           { createOnly: true, objectId, bucket: currentKv?.metadata?.bucket }
        );
        if (created !== true) {
          throw new Error("KV台帳Workerと管理トークンが未設定のため、peer Linkを作成できません。");
        }

        if (isFilebase) {
          storeIpfsCid(targetNewKey, cid);
          storeIpfsCid(originalS3Key, cid);
          storeIpfsCid(oldKey, cid);

          try {
            const map = JSON.parse(localStorage.getItem("ipfsCidMap") || "{}");
            map[originalS3Key] = cid;
            map[oldKey] = cid;
            map[targetNewKey] = cid;
            localStorage.setItem("ipfsCidMap", JSON.stringify(map));
          } catch (e) {}
        }

        if (allowedHost) {
          setFileStoredDomain(targetNewKey, allowedHost);
        }

        // 元Linkはpeerとしてそのまま残す。delete/update/renameは行わない。

        // 🚀 [INV-LOCAL-FIRST-UI] Local-First: 手元台帳に新名前レコードを追加して即時描画
        const existingItem = (managedController.getContents() || []).find(i => i.storageProvider === rowProvider && (i.rawKey || i.Key) === oldKey);
        if (existingItem) {
          addOrUpdateLocalLedgerItem(rowProvider, {
            ...existingItem,
            // Presentation name and canonical Link identity are distinct.
            // Keep host:filename only in rawKey; using it as Key makes the
            // immediate public URL append the host twice until the next reload.
            Key: newKey,
            name: newKey,
            rawKey: targetNewKey,
            displayName: newKey,
            objectId,
            metadata: { ...(existingItem.metadata || {}), objectId, oid: objectId },
          });
        } else {
          renderCurrentStoragePage();
        }
      } catch (err) {
        safeConsole.error("Rename failed:", err);
        alert(`❌ リネームに失敗しました: ${redactSecrets(err.message)}`);
        row.innerHTML = originalHtml;
      }
    });

    return;
  }

  if (target.classList.contains("civitai-r2-post-btn")) {
    const url = target.dataset.url;
    const name = target.dataset.name;
    openCivitaiIntent(url, name);
    return;
  }

  // 🌐 配信ドメイン追加（＋ボタン）: 同一CID・同一ファイル名で別ドメイン用のKV配信カードを作成
  if (target.classList.contains("add-domain-alias-btn") || target.closest(".add-domain-alias-btn")) {
    const btn = target.classList.contains("add-domain-alias-btn") ? target : target.closest(".add-domain-alias-btn");
    const article = btn.closest(".result-item");
    const oldKey = article?.dataset?.key;
    const displayName = article?.dataset?.displayname || (oldKey && oldKey.includes(":") ? oldKey.split(":").slice(1).join(":") : oldKey);
    const s3Key = article?.dataset?.s3key || displayName || oldKey;
    const cid = article?.dataset?.cid || "";
    const size = Number(article?.dataset?.size || 0);
    const itemProvider = article?.dataset?.provider || rowProvider;
    const isFilebase = itemProvider === "filebase";
    const currentDomain = (article?.dataset?.allowedhost || "").replace(/^https?:\/\//, "").replace(/\/$/, "").split(":")[0];

    const availableDomains = getR2DomainList(itemProvider).filter(d => {
      const clean = d.replace(/^https?:\/\//, "").replace(/\/$/, "").split(":")[0];
      return clean.toLowerCase() !== currentDomain.toLowerCase();
    });

    if (availableDomains.length === 0) {
      await showCustomAlert("追加可能な他の配信ドメインが設定されていません。\nクラウドストレージ接続設定から配信ドメインを追加してください。", "ℹ️ ドメイン追加");
      return;
    }

    const modal = document.getElementById("aliasCreateModal");
    const filenameInput = document.getElementById("aliasTargetFilenameInput");
    const domainSelect = document.getElementById("aliasTargetDomainSelect");
    const cancelBtn = document.getElementById("cancelAliasBtn");
    const submitBtn = document.getElementById("submitAliasBtn");

    if (!modal || !domainSelect || !submitBtn) return;

    filenameInput.value = displayName;
    domainSelect.innerHTML = "";
    availableDomains.forEach(d => {
      const opt = document.createElement("option");
      opt.value = d;
      let icon = "🌐 ";
      if (getDomainCompatInfo(d).mode === "static_relay") icon = "⚡ ";
      else if (d.includes(".r2.dev")) icon = "📦 ";
      opt.textContent = `${icon}${d}`;
      domainSelect.appendChild(opt);
    });

    // モーダルを完全に画面中央に表示
    modal.style.display = "flex";

    const closeModal = () => {
      modal.style.display = "none";
      submitBtn.onclick = null;
      cancelBtn.onclick = null;
    };

    cancelBtn.onclick = () => closeModal();

    submitBtn.onclick = async () => {
      const targetDomainUrl = domainSelect.value;
      if (!targetDomainUrl) return;

      const cleanHost = targetDomainUrl.replace(/^https?:\/\//, "").replace(/\/$/, "").split(":")[0];
      const newDomainKey = `${cleanHost}:${displayName}`;

      submitBtn.disabled = true;
      submitBtn.textContent = "作成中...";

      try {
        let unpinned = false;
        let ttl = 0;
        let expiresAt = null;
        let password = "";

        const domExpiresAt = Number(article?.dataset?.expiresat || 0) || null;
        if (domExpiresAt && domExpiresAt > Date.now()) {
          expiresAt = domExpiresAt;
          ttl = Math.round((domExpiresAt - Date.now()) / 1000);
        }

        // 🚀 [INV-LOCAL-FIRST-UI] 手元台帳から既存アイテムのメタデータを取得（kv.list 呼び出しゼロ化）
        const currentItem = (managedController.getContents() || []).find(f => f.storageProvider === rowProvider && ((f.rawKey || f.Key) === oldKey || f.Key === displayName));
        if (currentItem) {
          unpinned = Boolean(currentItem.unpinned || currentItem.metadata?.unpinned);
          if (!expiresAt) {
            ttl = currentItem.ttl || currentItem.metadata?.ttl || 0;
            expiresAt = currentItem.expiresAt || currentItem.metadata?.expiresAt || null;
          }
          password = currentItem.password || currentItem.metadata?.password || "";
        }

        const resolvedCid = cid || getStoredIpfsCid(oldKey) || getStoredIpfsCid(displayName) || getStoredIpfsCid(s3Key) || "";
        const targetCid = isValidIpfsCid(resolvedCid) ? resolvedCid : "";
        const targetBackend = isFilebase
          ? ((currentItem?.metadata?.backend || currentItem?.metadata?.b) === "filebase_rpc" ? "filebase_rpc" : "filebase")
          : "r2";
        const objectId = await objectIdForManagedLink(oldKey);

        await registerKvCid(
          newDomainKey,
          targetCid,
          size,
          "",
          s3Key,
          password,
          null,
          ttl,
          expiresAt,
          unpinned,
          null,
          cleanHost,
          true, // overwriteAllowedHost: この新ドメインのみ許可
          null,
          null,
          undefined,
          resolvedCid || null, // contentCid
          targetBackend, // backend: [INV-FRONT-DOMAIN-STORAGE-SCOPE] 帰属ストレージの完全固定
           { createOnly: true, objectId, bucket: currentItem?.metadata?.bucket }
        );

        if (resolvedCid) {
          storeIpfsCid(newDomainKey, resolvedCid);
        }
        setFileStoredDomain(newDomainKey, targetDomainUrl);

        // 新URLのウォームアップ
        const newUrl = `${targetDomainUrl.replace(/\/$/, "")}/${encodeURIComponent(displayName)}`;
        fetch(newUrl, { method: "HEAD", mode: "no-cors" }).catch(() => {});

        closeModal();

        // 🚀 [INV-LOCAL-FIRST-UI] Local-First 原則: 手元台帳にエイリアスレコードを追加して即時描画
        addOrUpdateLocalLedgerItem(rowProvider, {
          storageProvider: targetBackend,
          entryKind: "link",
          Key: displayName,
          rawKey: newDomainKey,
          s3Key: s3Key || displayName,
          Size: size || 0,
          LastModified: new Date().toISOString(),
          isFromS3: currentItem?.isFromS3 ?? true,
          cid: targetBackend === "r2" ? (resolvedCid || null) : targetCid,
          contentCid: resolvedCid || null,
          objectId,
          password: password || null,
          passwordHash: password ? "hash" : null,
          expiresAt: expiresAt || null,
          ttl: ttl || 0,
          civitaiTemporary: Boolean(currentItem?.civitaiTemporary),
          metadata: {
            backend: targetBackend,
            allowedHost: targetDomainUrl,
            s3Key: s3Key || displayName,
            cid: targetCid,
            objectId,
            oid: objectId,
            unpinned,
            kuboPlacementState: resolveKuboPlacementState(currentItem),
            expiresAt,
            ttl,
          }
        });
      } catch (err) {
        safeConsole.error("Failed to add domain alias:", err);
        alert(`❌ ドメイン追加に失敗しました: ${redactSecrets(err.message)}`);
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "エイリアス作成";
      }
    };
    return;
  }



  // 📋 小型 CID コピーボタン
  if (target.classList.contains("copy-cid-btn")) {
    const cid = target.dataset.cid;
    if (cid) {
      await copyToClipboard(cid, target, "📋 コピー完了");
    }
    return;
  }

  // 🏠 自宅 Kubo からの Pin 解除ボタン（Tailscale / ローカル連携時）
  if (target.classList.contains("kubo-unpin-manual-btn")) {
    const key = target.dataset.key;
    const cid = target.dataset.cid;
    if (!cid) return;

    const endpoint = getKuboRpcEndpoint();
    const isLocal = endpoint.includes("127.0.0.1") || endpoint.includes("localhost");
    const isTailscale = endpoint.includes(".ts.net") || endpoint.startsWith("https://");
    if (!isLocal && !isTailscale && !endpoint.startsWith("http://")) {
      await showCustomAlert("Kuboノードへの接続エンドポイントが設定されていません。\n\n設定画面からKubo RPCエンドポイント（http://127.0.0.1:5001等）を設定してください。", "⚠️ 未接続");
      return;
    }

    const ok = await showCustomConfirm(
      `自宅Kuboノードから '${key}' のPinを解除しますか？\n\n他の保存先で保持中なら配信は継続できます。これが最後の保持済み保存先の場合、次の確認でIPFSへ委ねることを明示できます。`,
      "🏠 Kubo Pin解除の確認"
    );
    if (!ok) return;

    target.disabled = true;
    const origText = target.textContent;
    target.textContent = "解除中...";

    try {
      const cachedItem = (managedController.getContents() || []).find(i => i.storageProvider === rowProvider && (i.rawKey || i.Key) === key);
      const meta = cachedItem?.metadata || cachedItem || {};
      const isR2 = meta.backend === "r2" || meta.b === "r2" || cachedItem?.backend === "r2" || rowProvider === "r2";
      const objectRef = await getObjectRefForUi(isR2 ? "r2" : "filebase", meta.s3Key || key, cid);
      const released = await requestManualPlacementRelease(objectRef, "kubo", key);
      if (!released) {
        target.disabled = false;
        target.textContent = origText;
        return;
      }
      if (cachedItem) {
        addOrUpdateLocalLedgerItem(rowProvider, {
          ...cachedItem,
          kuboPlacementState: KUBO_PLACEMENT_STATE.ABSENT,
          metadata: { ...(cachedItem.metadata || {}), kuboPlacementState: KUBO_PLACEMENT_STATE.ABSENT },
        });
      } else {
        renderCurrentStoragePage();
      }
    } catch (err) {
      const message = localizeLifecycleError(err.message, getAppLanguage());
      const localizedReleaseBlock = message !== err.message;
      const isEn = getAppLanguage() === "en";
      await showCustomAlert(
        localizedReleaseBlock ? message : `${isEn ? "Error" : "エラー"}: ${redactSecrets(message)}`,
        localizedReleaseBlock ? (isEn ? "❌ Cannot release storage" : "❌ 保存先を外せません") : (isEn ? "❌ Error" : "❌ エラー"),
      );
      target.disabled = false;
      target.textContent = origText;
    }
    return;
  }

  // 🏠 自宅 Kubo への Pin 再実行ボタン（Tailscale / ローカル連携時）
  if (target.classList.contains("kubo-pin-manual-btn")) {
    const key = target.dataset.key;
    const cid = target.dataset.cid;
    const provider = target.dataset.provider || rowProvider;
    if (!cid && provider !== "r2") return;

    const endpoint = getKuboRpcEndpoint();
    const isLocal = endpoint.includes("127.0.0.1") || endpoint.includes("localhost");
    const isTailscale = endpoint.includes(".ts.net") || endpoint.startsWith("https://");
    if (!isLocal && !isTailscale && !endpoint.startsWith("http://")) {
      await showCustomAlert("Kuboノードへの接続エンドポイントが設定されていません。\n\n設定画面からKubo RPCエンドポイント（http://127.0.0.1:5001等）を設定してください。", "⚠️ 未接続");
      return;
    }

    if (provider === "r2") {
      const s3Key = target.dataset.s3key || key;
      const ok = await showCustomConfirm(
        `自宅Kuboノードへ '${key}' を実体送信してPin留め（保持）しますか？\n\n（Kuboノード内にファイルを直接保存し、IPFSネットワークへ公開告知します）`,
        "🏠 Kubo Pin留め（実体保存）"
      );
      if (!ok) return;

      target.disabled = true;
      const origText = target.textContent;
      target.textContent = "送信中...";

      const online = await checkKuboOnline(1500);
      if (!online.online) {
        await showCustomAlert(
          `自宅 Kubo ノードに接続できませんでした（${online.error}）。\nWSL/Docker上でKuboが稼働しているか確認してください。`,
          "❌ ノード未検出"
        );
        target.disabled = false;
        target.textContent = origText;
        return;
      }

      try {
        // R2 から Blob を取得
        const r2S3 = getS3Client("r2");
        const r2Bucket = getBucketName("r2");
        let blob = null;
        if (r2S3 && r2Bucket) {
          const getRes = await r2S3.send(new GetObjectCommand({ Bucket: r2Bucket, Key: s3Key }));
          blob = await getRes.Body.transformToByteArray().then(bytes => new Blob([bytes]));
        } else {
          // フォールバック: 公開URLから fetch
          const article = target.closest(".result-item");
          const domain = article?.dataset?.allowedhost || (typeof window !== "undefined" ? window.location.origin : "");
          const publicUrl = `${domain}/${encodeURIComponent(key)}`;
          blob = await fetch(publicUrl).then(r => r.blob());
        }

        if (!blob) throw new Error("実体データの取得に失敗しました");

        const expectedCid = await calculateFilebaseCid(new Uint8Array(await blob.arrayBuffer()));
        const objectRef = await getObjectRefForUi("r2", s3Key, expectedCid);
        await kuboPlacementApplication.acquire({
          objectRef,
          cid: expectedCid,
          performAcquire: () => addFileToKubo(blob, key),
        });

        const realCid = expectedCid;
        if (realCid) {
          storeIpfsCid(key, realCid);
          storeIpfsCid(s3Key, realCid);
          storeR2Hash(key, realCid);
          storeR2Hash(s3Key, realCid);
        }

        // Projection metadata is synchronized from the lifecycle authority.
        const cachedItem = (managedController.getContents() || []).find(i => i.storageProvider === rowProvider && (i.rawKey || i.Key) === key);

        // 🚀 [INV-LOCAL-FIRST-UI] Local-First: 手元台帳を即座に更新して再描画（サーバー全件フェッチゼロ化）
        if (cachedItem) {
          addOrUpdateLocalLedgerItem(rowProvider, {
            ...cachedItem,
            kuboPlacementState: KUBO_PLACEMENT_STATE.PRESENT,
            contentCid: realCid || (isValidIpfsCid(cid) ? cid : null),
            metadata: {
              ...(cachedItem.metadata || {}),
              kuboPlacementState: KUBO_PLACEMENT_STATE.PRESENT,
              contentCid: realCid || (isValidIpfsCid(cid) ? cid : null),
            },
          });
        } else {
          renderCurrentStoragePage();
        }
        await showCustomAlert(`✅ 自宅 Kubo ノードへの実体保存と Pin 留めに成功しました！\n\nCID: ${realCid || (isValidIpfsCid(cid) ? cid : "（不明）")}`, "🎉 保全完了");
      } catch (err) {
        await showCustomAlert(`エラー: ${redactSecrets(err.message)}`, "❌ エラー");
        target.disabled = false;
        target.textContent = origText;
      }
      return;
    }

    const ok = await showCustomConfirm(
      `自宅Kuboノードへ '${key}' をPin留め（保持）しますか？\n\n（P2Pネットワーク経由でデータをノード内にダウンロード・固定保持します）`,
      "🏠 Kubo Pin留めの確認"
    );
    if (!ok) return;

    target.disabled = true;
    const origText = target.textContent;
    target.textContent = "確認中...";

    const online = await checkKuboOnline(1500);
    if (!online.online) {
      await showCustomAlert(
        `自宅 Kubo ノードに接続できませんでした（${online.error}）。\nWSL/Docker上でKuboが稼働しているか確認してください。`,
        "❌ ノード未検出"
      );
      target.disabled = false;
      target.textContent = origText;
      return;
    }

    try {
      const cachedBeforePin = (managedController.getContents() || []).find(i => i.storageProvider === rowProvider && (i.rawKey || i.Key) === key);
      const sourceMeta = cachedBeforePin?.metadata || cachedBeforePin || {};
      const acquisitionObjectRef = await getObjectRefForUi("filebase", sourceMeta.s3Key || key, cid);
      activeKuboPins.add(cid);
      await kuboPlacementApplication.acquire({
        objectRef: acquisitionObjectRef,
        cid,
        onState(state) {
          target.dataset.placementState = state;
          if (state === KUBO_PLACEMENT_STATE.PIN_REQUESTED) target.textContent = "Pin要求中...";
          else if (state === KUBO_PLACEMENT_STATE.PINNING) target.textContent = "同期中...";
          else if (state === KUBO_PLACEMENT_STATE.RETRYABLE) target.textContent = "再試行";
          else if (state === KUBO_PLACEMENT_STATE.PRESENT) target.textContent = "🏠 Kubo: 保持中";
        },
      });
      activeKuboPins.delete(cid);
      const cachedItem = (managedController.getContents() || []).find(i => i.storageProvider === rowProvider && (i.rawKey || i.Key) === key);
      if (cachedItem) {
        addOrUpdateLocalLedgerItem(rowProvider, {
          ...cachedItem,
          kuboPlacementState: KUBO_PLACEMENT_STATE.PRESENT,
          metadata: {
            ...(cachedItem.metadata || {}),
            kuboPlacementState: KUBO_PLACEMENT_STATE.PRESENT,
          },
        });
      } else {
        renderCurrentStoragePage();
      }
      await showCustomAlert(`✅ 自宅 Kubo ノードで Pin を確認しました。\n\nCID: ${cid}`, "🎉 保全完了");
    } catch (err) {
      activeKuboPins.delete(cid);
      await showCustomAlert(`エラー: ${redactSecrets(err.message)}`, "❌ エラー");
      target.disabled = false;
      target.textContent = "再試行";
      target.title = origText;
    }
    return;
  }

  // ⚡ Filebase からの削除（アンピン）：Filebase S3 から削除し、KVとURLは維持
  if (target.classList.contains("unpin-file-btn")) {
    const key = target.dataset.key;
    const s3Key = target.dataset.s3key || key;
    const article = target.closest(".result-item");
    const cid = target.dataset.cid || article?.dataset?.cid || getStoredIpfsCid(key) || getStoredIpfsCid(s3Key);

    const isEn = getAppLanguage() === "en";
    const confirmMsg = isEn
      ? `Unpin and remove '${key}' from Filebase? If another managed placement is not confirmed, Cividge will ask separately before allowing this to become IPFS drift. The public Link remains, but availability is not guaranteed after the last managed copy is released. Re-storing to Filebase requires uploading the original again.`
      : `ファイル '${key}' を Filebase からアンピンしますか？ほかの保存先で保管完了が確認できない場合は、IPFSへ委ねてよいか別途確認します。公開Linkは残りますが、最後の管理保存先を外した後の配信は保証されません。Filebaseへ再保管するには元ファイルの再アップロードが必要です。`;
    const confirmTitle = isEn ? "☁️ Unpin from Filebase" : "☁️ Filebase 削除の確認";
    const ok = await showCustomConfirm(confirmMsg, confirmTitle);
    if (!ok) return;

    try {
      // 🚀 [INV-LOCAL-FIRST-UI] 手元台帳から既存のメタデータを取得（kv.getWithMetadata 通信ゼロ化）
      const cachedItem = (managedController.getContents() || []).find(i => i.storageProvider === rowProvider && (i.rawKey || i.Key) === key);
      const meta = cachedItem?.metadata || cachedItem || {};
      const isKuboPresent = resolveKuboPlacementState(cachedItem) === KUBO_PLACEMENT_STATE.PRESENT;
      const objectRef = await getObjectRefForUi("filebase", meta.s3Key || s3Key || key, cid);

      const isKuboAutoPin = localStorage.getItem("kuboAutoPin") !== "false";
      if (!isKuboPresent && isKuboAutoPin && cid) {
        const kuboCheck = await checkKuboOnline(1500);
        if (kuboCheck.online) {
          activeKuboPins.add(cid);
          try {
            await ensureAuthoritativeKuboPin(objectRef, cid);
          } finally {
            activeKuboPins.delete(cid);
          }
        }
      }

      if (key && cid) {
        // Only the authority can grant the Filebase actuator task.
        const released = await requestManualPlacementRelease(objectRef, "filebase", key);
        if (!released) return;
      }

      // 🚀 [INV-LOCAL-FIRST-UI] Local-First 原則: 手元台帳の該当アイテムを更新し即座に再描画
      const item = (managedController.getContents() || []).find(i => i.storageProvider === rowProvider && (i.rawKey || i.Key) === key);
      if (item) {
        addOrUpdateLocalLedgerItem(rowProvider, {
          ...item,
          isFromS3: false,
        });
      } else {
        renderCurrentStoragePage();
      }
    } catch (err) {
      const message = localizeLifecycleError(err.message, getAppLanguage());
      const localizedReleaseBlock = message !== err.message;
      const isEn = getAppLanguage() === "en";
      await showCustomAlert(
        localizedReleaseBlock ? message : `${isEn ? "Removal failed" : "削除に失敗しました"}: ${redactSecrets(message)}`,
        localizedReleaseBlock ? (isEn ? "❌ Cannot release storage" : "❌ 保存先を外せません") : (isEn ? "❌ Error" : "❌ エラー"),
      );
    }
    return;
  }

  // ⚡ R2 バケットからの実体消去（安全ライフサイクルガード: 自宅Kubo保全済み時のみ実行可能）
  if (target.classList.contains("unpin-r2-origin-btn")) {
    const key = target.dataset.key;
    const s3Key = target.dataset.s3key || key;
    const cid = target.dataset.cid;

    const isEn = getAppLanguage() === "en";
    const confirmMsg = isEn
      ? `Remove R2 storage object for '${key}' to free up bucket quota?\n\n・The object will be safely removed from Cloudflare R2 bucket.\n・Since it is already stored on your home Kubo node, the public URL will remain fully accessible via IPFS / Kubo.\n・Filebase is NOT used or affected.`
      : `自宅Kuboに保全されているため、'${key}' の R2 実体を消去してバケット容量を解放しますか？\n\n・R2 バケットから実体オブジェクトが削除され、10GB の無料枠が空きます。\n・すでに自宅 Kubo ノードに実体が保全されているため、公開 URL は引き続き IPFS / Kubo 経由で正常にアクセス可能です。\n・※ Filebase の帯域や枠は一切消費されません。`;
    const confirmTitle = isEn ? "⚡ Free R2 Storage" : "⚡ R2 実体消去（容量解放）の確認";
    const ok = await showCustomConfirm(confirmMsg, confirmTitle);
    if (!ok) return;

    try {
      const released = await requestManualPlacementRelease(await getObjectRefForUi("r2", s3Key, cid), "r2", key);
      if (!released) return;

      // ローカルハッシュキャッシュをパージ
      deleteR2Hash(s3Key);
      deleteR2Hash(key);

      // 🚀 [INV-LOCAL-FIRST-UI] Local-First 原則: 手元台帳の該当アイテムを更新し即座に再描画
      const item = (managedController.getContents() || []).find(i => i.storageProvider === rowProvider && (i.rawKey || i.Key) === key);
      if (item) {
        addOrUpdateLocalLedgerItem(rowProvider, {
          ...item,
          isFromS3: false,
        });
      } else {
        renderCurrentStoragePage();
      }
      await showCustomAlert(
        isEn ? "✅ R2 object deleted successfully. Media will now be served from your home Kubo node." : "✅ R2 実体を削除し、バケット容量を解放しました！\n今後は自宅 Kubo ノードから安全に配信されます。",
        "🎉 容量解放完了"
      );
    } catch (err) {
      await showCustomAlert(`削除に失敗しました: ${redactSecrets(err.message)}`, "❌ エラー");
    }
    return;
  }

  // 🚫 リンク抹消：KV から削除して即座に 404 化し、共有リンクが無ければ S3 の実体も削除
  if (target.classList.contains("delete-r2-file-btn")) {
    const key = target.dataset.key;
    // The lifecycle authority, not this rendered page, decides whether this
    // was the final Link and whether physical cleanup may start.
    if (!key) return;
    try {
      const item = (managedController.getContents() || []).find(entry => entry.storageProvider === rowProvider && (entry.rawKey || entry.Key) === key);
      if (!item) throw new Error("Managed entry is no longer in the current list");
      const isLocalEntry = item.entryKind === "local";
      const ok = await showCustomConfirm(
        isLocalEntry
          ? `'${key}' をこのブラウザの一覧から退場させますか？\n\n物理ファイル、他のLink、Placementには触れません。`
          : `リンク '${key}' を削除しますか？\n\nURLは即座に404になります。実体のrelease可否はサーバー側台帳が判断します。`,
        isLocalEntry ? "🗑️ 一覧から退場" : "🗑️ リンク削除の確認", "削除する"
      );
      if (!ok) return;
      if (isLocalEntry) {
        retireManagedEntry(rowProvider, item);
        return;
      }
      if (!hasAdminAccess()) throw new Error("Link deletion requires the KV Worker admin capability");
      const deleted = await deleteKvCid(key, item.metadata?.g);
      await requestAuthorizedRelease(deleted?.objectRef, "manual-delete").catch(error => {
        safeConsole.warn("Object retained because release is not yet authorized:", error);
      });
      removeItemsFromLocalLedger(rowProvider, [key]);
    } catch (err) {
      await showCustomAlert(`削除に失敗しました: ${redactSecrets(err.message)}`, "❌ エラー");
    }
    return;
  }

  if (target.classList.contains("r2-file-checkbox")) {
    updateSelectedR2ActionButtonsState();
  }
});

}
