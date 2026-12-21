import { safeConsole } from "../security/diagnostics.js";

export function renderCurrentStoragePage(deps) {
  const {
    r2FileList,
    document,
    localStorage,
    getAppLanguage,
    i18nDict,
    getVisibleManagedContents,
    getStorageListLabels,
    updateStoragePaginationUI,
    managedController,
    classifyDriftCandidates,
    getDriftLinkIdentity,
    getHiddenDriftLinks,
    getSelectedR2Domain,
    getStoredIpfsCid,
    isValidIpfsCid,
    ipfsAvailabilityByCid,
    getFileStoredDomain,
    getPublicDeliveryUrl,
    canUseCivitaiPostIntent,
    KUBO_PLACEMENT_STATE,
    renderDriftAvailabilityBadge,
    createCardDomainBadgeHtml,
    createCardTtlSelectHtml,
    escapeHtml,
    formatBytes,
    attachJxlPreviewFallback,
    showVideoPreview,
    hasAdminAccess,
    objectIdForManagedLink,
    saveLedgerToLocalStorage,
    checkRemoteFileWf,
    updateSelectedR2ActionButtonsState,
  } = deps;
  if (!r2FileList) return;
  const lang = getAppLanguage();
  const dict = i18nDict[lang] || i18nDict.ja;
  // 取得元が現在タブと一致するカードだけを描画する。非同期取得中の旧タブ
  // データや、旧バージョンがメモリに残した未分類データを表示しない。
  const visibleContents = getVisibleManagedContents();
  const totalItems = visibleContents.length;
  const labels = getStorageListLabels();

  updateStoragePaginationUI(totalItems);

  r2FileList.innerHTML = "";
  if (totalItems === 0) {
    r2FileList.innerHTML = `<span class="item-meta" style="padding: 18px; color: var(--muted); display: block; text-align: center;">${escapeHtml(dict.noFilesR2)}</span>`;
    return;
  }

  // Hidden drift rows are a presentation filter, so pagination must slice the
  // same filtered snapshot used for the count. visiblePage() would paginate
  // the unfiltered controller rows and could let hidden entries leak back in.
  const perPage = managedController.getPerPage();
  const pageItems = perPage <= 0
    ? visibleContents
    : visibleContents.slice((managedController.getPage() - 1) * perPage, managedController.getPage() * perPage);
  const driftLinkIdentities = new Set(classifyDriftCandidates(managedController.getContents()).map(getDriftLinkIdentity));

  const isKuboAutoPin = localStorage.getItem("kuboAutoPin") !== "false";

  pageItems.forEach(item => {
    const isFilebase = item.storageProvider === "filebase";
    const baseDomain = (getSelectedR2Domain(item.storageProvider) || (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/$/, "");
    const article = document.createElement("article");
    article.className = "result-item";
    const ext = item.Key ? item.Key.split('.').pop().toLowerCase() : "";
    const isVideo = ["mp4", "webm", "ogv", "mov", "m4v"].includes(ext);
    const isImage = ["jpg", "jpeg", "png", "webp", "gif", "avif", "jxl"].includes(ext);
    
    const rawCid = isFilebase
      ? (item.cid || getStoredIpfsCid(item.Key) || (item.s3Key ? getStoredIpfsCid(item.s3Key) : null))
      : (item.contentCid || item.cid || item.metadata?.contentCid || item.metadata?.c_cid || getStoredIpfsCid(item.Key) || (item.s3Key ? getStoredIpfsCid(item.s3Key) : null));
    const itemCid = isValidIpfsCid(rawCid) ? rawCid : null;

    const itemKey = item.rawKey || item.Key || "";
    const itemDisplayName = item.Key || "";
    const driftIdentity = getDriftLinkIdentity({ ...item, cid: itemCid });
    const isDriftRow = driftLinkIdentities.has(driftIdentity);
    const isLocallyHiddenDrift = Boolean(isDriftRow && driftIdentity && getHiddenDriftLinks().has(driftIdentity));
    const locallyHiddenBadgeHtml = isLocallyHiddenDrift
      ? `<span style="font-size:10px;padding:2px 6px;border-radius:4px;background:rgba(148,163,184,.12);color:#cbd5e1;border:1px solid rgba(148,163,184,.3);">${lang === "en" ? "Hidden in this browser" : "このブラウザで非表示中"}</span>`
      : "";

    article.dataset.key = itemKey;
    article.dataset.displayname = itemDisplayName;
    article.dataset.s3key = item.s3Key || itemDisplayName || itemKey;
    article.dataset.size = String(item.Size || 0);
    article.dataset.cid = itemCid || "";
    article.dataset.expiresat = item.expiresAt ? String(item.expiresAt) : "0";
    article.dataset.allowedhost = (item.metadata?.allowedHost || item.metadata?.d || "") || "";
    article.dataset.provider = item.storageProvider || (isFilebase ? "filebase" : "r2");
    if (isDriftRow && driftIdentity) article.dataset.driftkey = driftIdentity;
    if (isDriftRow && itemCid && ipfsAvailabilityByCid.has(itemCid)) article.dataset.driftstatus = ipfsAvailabilityByCid.get(itemCid);

    // 🌐 このファイルカード専用の固定配信ドメイン（プルダウン切り替えで絶対に釣られない）
    const rawAllowedHost = item.metadata?.allowedHost || item.metadata?.d || "";
    const fileDomain = getFileStoredDomain(itemKey, itemDisplayName, rawAllowedHost).replace(/\/$/, "");
    article.dataset.allowedhost = fileDomain;

    // 公開・コピー用URLはストレージ種別やCIDの有無にかかわらず常に配信ドメイン + ファイル名。
    const publicUrl = getPublicDeliveryUrl(item.Key, isFilebase ? "filebase" : "r2", fileDomain);

    const hasPassword = Boolean(item.isPasswordProtected || item.password || item.metadata?.passwordHash || item.metadata?.password);
    const canUseCivitai = canUseCivitaiPostIntent({ name: itemDisplayName, mimeType: item.metadata?.mime || item.mime });
    const pwdBadgeHtml = hasPassword
      ? `<span class="password-badge" style="background: rgba(99, 102, 241, 0.2); color: #a5b4fc; border: 1px solid rgba(99, 102, 241, 0.5); font-size: 10px; padding: 1px 6px; border-radius: 4px; font-weight: 700; display: inline-flex; align-items: center; gap: 3px;" title="${escapeHtml(labels.protected)}">🔒 ${escapeHtml(labels.protected)}</span>`
      : "";

    let ttlBadgeHtml = "";
    if (item.expiresAt) {
      const msRemaining = Number(item.expiresAt) - Date.now();
      if (msRemaining <= 0) {
        ttlBadgeHtml = `<span style="background: rgba(239, 68, 68, 0.2); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.5); font-size: 10px; padding: 1px 6px; border-radius: 4px; font-weight: 700; display: inline-flex; align-items: center; gap: 3px;" title="${escapeHtml(labels.expires)}">⚠️ ${escapeHtml(labels.expires)}</span>`;
      } else {
        const totalSeconds = Math.max(1, Math.floor(msRemaining / 1000));
        let timeText = "";
        if (totalSeconds >= 86400) {
          // 1日以上: ◯日 ◯時間
          const days = Math.floor(totalSeconds / 86400);
          const remHours = Math.floor((totalSeconds % 86400) / 3600);
          timeText = `${days}${labels.day}${remHours > 0 ? " " + remHours + labels.hour : ""}`;
        } else if (totalSeconds >= 3600) {
          // 1時間以上 24時間未満: ◯時間
          const hours = Math.floor(totalSeconds / 3600);
          timeText = `${hours}${labels.hour}`;
        } else {
          // 1時間未満: 59分からカウントダウン（1分未満は1分）
          const minutes = Math.max(1, Math.floor(totalSeconds / 60));
          timeText = `${minutes}${labels.minute}`;
        }
        ttlBadgeHtml = `<span class="ttl-countdown-badge" style="background: rgba(245, 158, 11, 0.2); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.5); font-size: 10px; padding: 1px 6px; border-radius: 4px; font-weight: 700; display: inline-flex; align-items: center; gap: 3px;">⏳ ${escapeHtml(labels.remaining)} ${timeText}</span>`;
      }
    }

    let thumbHtml = "";
    if (hasPassword) {
      thumbHtml = `
        <div class="thumb format-badge" style="background: rgba(99, 102, 241, 0.12); color: #818cf8; border: 1px dashed rgba(99, 102, 241, 0.4); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;">
          <span style="font-size: 20px;">🔒</span>
          <span style="font-size: 9px; font-weight: 700; letter-spacing: 0.5px;">PROTECTED</span>
        </div>
      `;
    } else if (isImage) {
      // The original public image is its preview, including for locally restored rows.
      thumbHtml = `<img class="thumb" alt="" src="${escapeHtml(publicUrl)}" loading="lazy">`;
    } else if (isVideo) {
      thumbHtml = `<div class="thumb format-badge">VIDEO</div>`;
    } else {
      thumbHtml = `<div class="thumb format-badge">${escapeHtml(ext.toUpperCase() || "FILE")}</div>`;
    }

    const dateStr = item.LastModified ? new Date(item.LastModified).toLocaleDateString() : "";

    let storageTierHtml = "";
    let actionButtonsHtml = "";

    if (isFilebase) {
      const isFromS3 = Boolean(item.isFromS3);
      const isRpcPlacement = (item.metadata?.backend || item.metadata?.b) === "filebase_rpc";
      const isRpcPresent = isRpcPlacement && !Boolean(item.metadata?.unpinned);
      const isKuboPinned = item.metadata?.kuboStatus === "pinned";
      const kuboPlacementState = item.metadata?.kuboPlacementState || item.kuboPlacementState ||
        (isKuboPinned ? KUBO_PLACEMENT_STATE.PRESENT : KUBO_PLACEMENT_STATE.ABSENT);

      const fbBadgeHtml = isRpcPlacement
        ? `<span style="font-size: 10px; padding: 2px 7px; border-radius: 4px; background: ${isRpcPresent ? "rgba(34,197,94,0.15)" : "rgba(148,163,184,0.12)"}; color: ${isRpcPresent ? "#22c55e" : "#94a3b8"}; border: 1px solid ${isRpcPresent ? "rgba(34,197,94,0.4)" : "rgba(148,163,184,0.3)"}; font-weight: 600;">Filebase RPC: ${isRpcPresent ? (lang === "en" ? "stored" : "保持中") : (lang === "en" ? "released" : "未保持")}</span>`
        : isFromS3
        ? `<button type="button" class="unpin-file-btn" data-key="${escapeHtml(itemKey)}" data-s3key="${escapeHtml(item.s3Key || itemDisplayName)}" data-cid="${escapeHtml(itemCid || "")}" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(34,197,94,0.15); color: #22c55e; border: 1px solid rgba(34,197,94,0.4); font-weight: 600; display: inline-flex; align-items: center; gap: 3px;">${labels.filebaseStored}</button>`
        : `<span style="font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(148,163,184,0.12); color: #94a3b8; border: 1px dashed rgba(148,163,184,0.3); font-weight: 500; cursor: help;" title="${escapeHtml(labels.filebaseRemovedTooltip || "")}">${labels.filebaseRemoved}</span>`;

      let kuboBadgeHtml = "";
      if (!isKuboAutoPin) {
        kuboBadgeHtml = `<span class="kubo-badge-${escapeHtml(itemKey)}" style="font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(148,163,184,0.08); color: #64748b; border: 1px dashed rgba(148,163,184,0.25); font-weight: 500; cursor: not-allowed; display: inline-flex; align-items: center; gap: 3px;">${labels.kuboOff}</span>`;
      } else if (isKuboPinned) {
        kuboBadgeHtml = `<button type="button" class="kubo-unpin-manual-btn kubo-badge-${escapeHtml(itemKey)}" data-key="${escapeHtml(itemKey)}" data-cid="${escapeHtml(itemCid || "")}" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(168,85,247,0.15); color: #c084fc; border: 1px solid rgba(168,85,247,0.4); font-weight: 600; display: inline-flex; align-items: center; gap: 3px;">${labels.kuboStored}</button>`;
      } else if (kuboPlacementState === KUBO_PLACEMENT_STATE.PIN_REQUESTED || kuboPlacementState === KUBO_PLACEMENT_STATE.PINNING) {
        const stateText = kuboPlacementState === KUBO_PLACEMENT_STATE.PINNING
          ? (lang === "en" ? "Kubo: syncing" : "Kubo: 同期中")
          : (lang === "en" ? "Kubo: requested" : "Kubo: Pin要求済み");
        kuboBadgeHtml = `<button type="button" class="kubo-pin-manual-btn kubo-badge-${escapeHtml(itemKey)}" data-key="${escapeHtml(itemKey)}" data-cid="${escapeHtml(itemCid || "")}" data-placement-state="${escapeHtml(kuboPlacementState)}" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(56,189,248,0.12); color: #38bdf8; border: 1px solid rgba(56,189,248,0.35); font-weight: 600; display: inline-flex; align-items: center; gap: 3px;" title="${lang === "en" ? "Click to resume authoritative confirmation" : "クリックしてauthorityの確認を再開"}">⏳ ${stateText}</button>`;
      } else if (kuboPlacementState === KUBO_PLACEMENT_STATE.RETRYABLE) {
        kuboBadgeHtml = `<button type="button" class="kubo-pin-manual-btn kubo-badge-${escapeHtml(itemKey)}" data-key="${escapeHtml(itemKey)}" data-cid="${escapeHtml(itemCid || "")}" data-placement-state="RETRYABLE" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(245,158,11,0.12); color: #fbbf24; border: 1px solid rgba(245,158,11,0.35); font-weight: 600; display: inline-flex; align-items: center; gap: 3px;">↻ ${lang === "en" ? "Kubo: retry" : "Kubo: 再試行"}</button>`;
      } else if (itemCid) {
        kuboBadgeHtml = `<button type="button" class="kubo-pin-manual-btn kubo-badge-${escapeHtml(itemKey)}" data-key="${escapeHtml(itemKey)}" data-cid="${escapeHtml(itemCid || "")}" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(148,163,184,0.12); color: #94a3b8; border: 1px dashed rgba(148,163,184,0.3); font-weight: 500; display: inline-flex; align-items: center; gap: 3px;">${labels.kuboMissing}</button>`;
      }

      let driftingBadgeHtml = "";
      if (isDriftRow) driftingBadgeHtml = renderDriftAvailabilityBadge({ ...item, cid: itemCid }, labels, lang);

      storageTierHtml = `
        <div style="display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap;">
          ${fbBadgeHtml}
          ${kuboBadgeHtml}
          ${driftingBadgeHtml}
        </div>
      `;

      const r2CardDomainBadge = createCardDomainBadgeHtml(publicUrl, "r2-file-domain-badge");
      const r2CardTtlSelect = createCardTtlSelectHtml(item.expiresAt, "r2-file-ttl-select");
      actionButtonsHtml = `
        ${r2CardTtlSelect}
        ${r2CardDomainBadge}
        ${canUseCivitai ? `<button type="button" class="ghost-button civitai-r2-post-btn" data-url="${escapeHtml(publicUrl)}" data-name="${escapeHtml(itemDisplayName)}" style="color: #38bdf8; border-color: rgba(56, 189, 248, 0.4); ${hasPassword ? 'opacity: 0.35; cursor: not-allowed;' : ''}" title="${hasPassword ? 'パスワード保護中のファイルはCivitai連携不可' : 'Civitai の投稿画面を開く'}" ${hasPassword ? 'disabled' : ''}>🎨 Civitai</button>` : ""}
        <button type="button" class="ghost-button danger-button delete-r2-file-btn" data-key="${escapeHtml(itemKey)}" data-s3key="${escapeHtml(item.s3Key || itemDisplayName)}" data-cid="${escapeHtml(itemCid || "")}" data-origin="${isFromS3 ? '1' : '0'}">${item.entryKind === "local" ? (lang === "en" ? "Remove from list" : "一覧から退場") : labels.delete}</button>
      `;
    } else {
      const isFromS3 = Boolean(item.isFromS3);
      const isKuboPinned = item.metadata?.kuboStatus === "pinned";
      const kuboPlacementState = item.metadata?.kuboPlacementState || item.kuboPlacementState ||
        (isKuboPinned ? KUBO_PLACEMENT_STATE.PRESENT : KUBO_PLACEMENT_STATE.ABSENT);

      let r2BadgeHtml = "";
      if (isFromS3) {
        if (isKuboPinned) {
          // Kuboに保全済みなので、クリックして安全にR2実体を消去（容量解放）可能
          r2BadgeHtml = `<button type="button" class="unpin-r2-origin-btn" data-key="${escapeHtml(itemKey)}" data-s3key="${escapeHtml(item.s3Key || itemDisplayName)}" data-cid="${escapeHtml(itemCid || "")}" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(245,158,11,0.15); color: #f59e0b; border: 1px solid rgba(245,158,11,0.4); font-weight: 600; display: inline-flex; align-items: center; gap: 3px;" title="自宅Kuboに保全されているため、クリックしてR2実体を消去（容量解放）できます">${labels.r2Stored}</button>`;
        } else {
          // Kubo未保全のため、誤消去を防ぐ安全ロック（クリック不可）
          r2BadgeHtml = `<span style="font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(245,158,11,0.1); color: #f59e0b; border: 1px dashed rgba(245,158,11,0.3); font-weight: 500; cursor: not-allowed; display: inline-flex; align-items: center; gap: 3px;" title="${escapeHtml(labels.r2ProtectedTooltip)}">${labels.r2StoredProtected}</span>`;
        }
      } else {
        r2BadgeHtml = `<span style="font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(148,163,184,0.12); color: #94a3b8; border: 1px dashed rgba(148,163,184,0.3); font-weight: 500; cursor: help;" title="R2実体は解放済みで、自宅Kuboから配信されます">${labels.r2Removed}</span>`;
      }

      let kuboBadgeHtml = "";
      if (!isKuboAutoPin) {
        kuboBadgeHtml = `<span class="kubo-badge-${escapeHtml(itemKey)}" style="font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(148,163,184,0.08); color: #64748b; border: 1px dashed rgba(148,163,184,0.25); font-weight: 500; cursor: not-allowed; display: inline-flex; align-items: center; gap: 3px;">${labels.kuboOff}</span>`;
      } else if (isKuboPinned) {
        kuboBadgeHtml = `<button type="button" class="kubo-unpin-manual-btn kubo-badge-${escapeHtml(itemKey)}" data-key="${escapeHtml(itemKey)}" data-cid="${escapeHtml(itemCid || "")}" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(168,85,247,0.15); color: #c084fc; border: 1px solid rgba(168,85,247,0.4); font-weight: 600; display: inline-flex; align-items: center; gap: 3px;">${labels.kuboStored}</button>`;
      } else if (kuboPlacementState === KUBO_PLACEMENT_STATE.PIN_REQUESTED || kuboPlacementState === KUBO_PLACEMENT_STATE.PINNING) {
        const stateText = kuboPlacementState === KUBO_PLACEMENT_STATE.PINNING
          ? (lang === "en" ? "Kubo: syncing" : "Kubo: 同期中")
          : (lang === "en" ? "Kubo: requested" : "Kubo: Pin要求済み");
        kuboBadgeHtml = `<button type="button" class="kubo-pin-manual-btn kubo-badge-${escapeHtml(itemKey)}" data-key="${escapeHtml(itemKey)}" data-cid="${escapeHtml(itemCid || "")}" data-s3key="${escapeHtml(item.s3Key || itemDisplayName)}" data-provider="r2" data-placement-state="${escapeHtml(kuboPlacementState)}" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(56,189,248,0.12); color: #38bdf8; border: 1px solid rgba(56,189,248,0.35); font-weight: 600; display: inline-flex; align-items: center; gap: 3px;">⏳ ${stateText}</button>`;
      } else if (kuboPlacementState === KUBO_PLACEMENT_STATE.RETRYABLE) {
        kuboBadgeHtml = `<button type="button" class="kubo-pin-manual-btn kubo-badge-${escapeHtml(itemKey)}" data-key="${escapeHtml(itemKey)}" data-cid="${escapeHtml(itemCid || "")}" data-s3key="${escapeHtml(item.s3Key || itemDisplayName)}" data-provider="r2" data-placement-state="RETRYABLE" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(245,158,11,0.12); color: #fbbf24; border: 1px solid rgba(245,158,11,0.35); font-weight: 600; display: inline-flex; align-items: center; gap: 3px;">↻ ${lang === "en" ? "Kubo: retry" : "Kubo: 再試行"}</button>`;
      } else if (itemCid) {
        kuboBadgeHtml = `<button type="button" class="kubo-pin-manual-btn kubo-badge-${escapeHtml(itemKey)}" data-key="${escapeHtml(itemKey)}" data-cid="${escapeHtml(itemCid || "")}" data-s3key="${escapeHtml(item.s3Key || itemDisplayName)}" data-provider="r2" style="cursor: pointer; font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(148,163,184,0.12); color: #94a3b8; border: 1px dashed rgba(148,163,184,0.3); font-weight: 500; display: inline-flex; align-items: center; gap: 3px;">${labels.kuboMissing}</button>`;
      } else {
        kuboBadgeHtml = `<span class="r2-kubo-badge-placeholder kubo-badge-${escapeHtml(itemKey)}" data-key="${escapeHtml(itemKey)}" style="font-size: 10px; padding: 2px 7px; border-radius: 4px; background: rgba(148,163,184,0.08); color: #94a3b8; border: 1px dashed rgba(148,163,184,0.25); display: inline-flex; align-items: center; gap: 3px;">⏳ CID確認中...</span>`;
      }

      let r2DriftingBadgeHtml = "";
      const hasR2KuboRecord = isKuboPinned || item.metadata?.kuboStatus === "pinned" || item.kuboStatus === "pinned";
      if (isDriftRow) r2DriftingBadgeHtml = renderDriftAvailabilityBadge({ ...item, cid: itemCid }, labels, lang);

      storageTierHtml = `
        <div style="display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap;">
          ${r2BadgeHtml}
          ${kuboBadgeHtml}
          ${r2DriftingBadgeHtml}
        </div>
      `;

      const r2CardDomainBadge = createCardDomainBadgeHtml(publicUrl, "r2-file-domain-badge");
      const r2CardTtlSelect = createCardTtlSelectHtml(item.expiresAt, "r2-file-ttl-select");
      actionButtonsHtml = `
        ${r2CardTtlSelect}
        ${r2CardDomainBadge}
        ${canUseCivitai ? `<button type="button" class="ghost-button civitai-r2-post-btn" data-url="${escapeHtml(publicUrl)}" data-name="${escapeHtml(itemDisplayName)}" style="color: #38bdf8; border-color: rgba(56, 189, 248, 0.4); ${hasPassword ? 'opacity: 0.35; cursor: not-allowed;' : ''}" title="${hasPassword ? 'パスワード保護中のファイルはCivitai連携不可' : 'Civitai の投稿画面を開く'}" ${hasPassword ? 'disabled' : ''}>🎨 Civitai</button>` : ""}
        <button type="button" class="ghost-button danger-button delete-r2-file-btn" data-key="${escapeHtml(itemKey)}" data-s3key="${escapeHtml(item.s3Key || itemDisplayName)}" data-cid="${escapeHtml(itemCid || "")}" data-origin="${item.isFromS3 ? '1' : '0'}">${item.entryKind === "local" ? (lang === "en" ? "Remove from list" : "一覧から退場") : escapeHtml(dict.deleteNow)}</button>
      `;
    }

    const renameBtnHtml = `<button type="button" class="rename-file-btn" data-key="${escapeHtml(itemKey)}" data-displayname="${escapeHtml(itemDisplayName)}" data-s3key="${escapeHtml(item.s3Key || itemDisplayName)}" data-size="${escapeHtml(item.Size || 0)}" data-cid="${escapeHtml(itemCid || "")}" title="${escapeHtml(labels.rename)}" style="background: none; border: none; cursor: pointer; padding: 2px 4px; font-size: 14px; opacity: 0.8; transition: opacity 0.15; line-height: 1;">✏️</button>`;

    let cidBadgeHtml = "";
    if (itemCid) {
      const shortCid = itemCid.length > 12 ? `${itemCid.slice(0, 6)}...${itemCid.slice(-4)}` : itemCid;
      const indexerUrl = `https://cid.contact/cid/${encodeURIComponent(itemCid)}`;
      cidBadgeHtml = `
        <div style="display: inline-flex; align-items: center; gap: 3px;">
          <button type="button" class="copy-cid-btn" data-cid="${escapeHtml(itemCid)}" style="cursor: pointer; font-size: 10px; font-family: monospace; padding: 1px 6px; border-radius: 4px; background: rgba(56, 189, 248, 0.1); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); line-height: 1.4;" title="IPFS CID: ${escapeHtml(itemCid)} (クリックでコピー)">📦 ${escapeHtml(shortCid)} 📋</button>
          <a href="${escapeHtml(indexerUrl)}" target="_blank" rel="noopener noreferrer" style="font-size: 10px; padding: 1px 5px; border-radius: 4px; background: rgba(148, 163, 184, 0.1); color: #94a3b8; border: 1px solid rgba(148, 163, 184, 0.25); text-decoration: none; display: inline-flex; align-items: center; gap: 2px; line-height: 1.4;">${labels.nodeCheck}</a>
        </div>
      `;
    } else if (!isFilebase) {
      cidBadgeHtml = `
        <div class="r2-cid-badge-placeholder" data-key="${escapeHtml(itemKey)}" style="display: inline-flex; align-items: center; gap: 3px;">
          <span style="font-size: 10px; padding: 1px 6px; border-radius: 4px; background: rgba(56, 189, 248, 0.08); color: #38bdf8; border: 1px dashed rgba(56, 189, 248, 0.25); line-height: 1.4;">📦 CID計算中...</span>
        </div>
      `;
    }

    article.innerHTML = `
      <input type="checkbox" class="r2-file-checkbox" data-key="${escapeHtml(itemKey)}" style="width: 18px; height: 18px; cursor: pointer; accent-color: var(--accent); align-self: center; margin-right: 4px;">
      <a href="${escapeHtml(publicUrl)}" target="_blank" rel="noopener noreferrer" class="thumb-link" title="別タブで開く">
        ${thumbHtml}
      </a>
      <div class="item-details-col" style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px;">
        <!-- 上段: ファイル名 ＆ 容量・日時 -->
        <div class="item-details-row1" style="display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap;">
          <div class="item-name-group" style="display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">
            <span class="item-name" style="font-weight: 600; word-break: break-all;">${escapeHtml(itemDisplayName)}</span>
            ${renameBtnHtml}
            <span class="r2-wf-badge-placeholder" data-key="${escapeHtml(itemKey)}"></span>
            ${pwdBadgeHtml}
            ${locallyHiddenBadgeHtml}
          </div>
          <div class="item-meta item-basic-meta" style="color: var(--muted); font-size: 11px; display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">
            <span style="color: #94a3b8; font-weight: 600;">${formatBytes(item.Size || 0)}</span>
            <span style="opacity: 0.5;">•</span>
            <span>${escapeHtml(labels.updated)} ${escapeHtml(dateStr)}</span>
            ${ttlBadgeHtml ? `<span style="opacity: 0.5;">•</span>${ttlBadgeHtml}` : ""}
          </div>
        </div>
        <!-- 下段: 保管ステータス (FB/Kubo) ＆ CID・ノード確認 -->
        <div class="item-details-row2" style="display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap;">
          ${storageTierHtml ? `<div class="item-storage-tier" style="display: inline-flex;">${storageTierHtml}</div>` : ""}
          ${cidBadgeHtml ? `<div class="item-cid-group" style="display: inline-flex;">${cidBadgeHtml}</div>` : ""}
        </div>
      </div>
      <div class="result-actions" style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
        ${actionButtonsHtml}
      </div>
    `;

    r2FileList.append(article);

    if (isImage && !hasPassword) {
      const image = article.querySelector(".thumb-link img.thumb");
      const showPlaceholder = failedImage => {
        const fallback = document.createElement("div");
        fallback.className = "thumb format-badge";
        fallback.textContent = ext.toUpperCase() || "IMAGE";
        failedImage.replaceWith(fallback);
      };
      if (image && ext === "jxl") attachJxlPreviewFallback(image, { onFailure: showPlaceholder });
      else image?.addEventListener("error", event => showPlaceholder(event.currentTarget), { once: true });
    }

    if (isVideo && !hasPassword) {
      article.dataset.previewurl = publicUrl;
      const knownObjectId = item.objectId || item.metadata?.oid || item.metadata?.objectId;
      if (/^sha256:[0-9a-f]{64}$/.test(knownObjectId || "")) {
        article.dataset.objectid = knownObjectId;
        void showVideoPreview(article, knownObjectId);
      } else if (item.entryKind === "link" && hasAdminAccess()) {
        // Older presentation caches may lack ObjectId. Resolve only this Link;
        // thumbnail display never requires a managed-list Refresh.
        void objectIdForManagedLink(itemKey).then(objectId => {
          if (!article.isConnected || !managedController.getContents().includes(item)) return;
          item.objectId = objectId;
          item.metadata = { ...(item.metadata || {}), oid: objectId, objectId };
          saveLedgerToLocalStorage(item.storageProvider, managedController.getContents().filter(row => row.storageProvider === item.storageProvider));
          article.dataset.objectid = objectId;
          return showVideoPreview(article, objectId);
        }).catch(() => {});
      }
    }

    if (checkRemoteFileWf(item.Key)) {
      const placeholder = article.querySelector('.r2-wf-badge-placeholder');
      if (placeholder) {
        placeholder.innerHTML = `<span class="meta-badge" style="background: rgba(16, 185, 129, 0.15); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.4); font-size: 10px; padding: 1px 5px; border-radius: 4px; font-weight: 700; display: inline-flex; align-items: center; gap: 2px;" title="${escapeHtml(labels.workflow)}">🧬 WF</span>`;
      }
    }

  });

  if (visibleContents.some(item => item.isCached)) {
    const notice = document.createElement("p");
    notice.className = "item-meta";
    notice.setAttribute("role", "status");
    notice.textContent = lang === "en"
      ? "Showing the last observed list. Refresh to check the current state."
      : "前回確認した一覧を表示しています。更新で現在の状態を確認できます。";
    r2FileList.prepend(notice);
  }

  updateSelectedR2ActionButtonsState();
}

// --- 🌊 IPFS漂流ファイルの読み取り専用Gateway観測 ---
// Availability is refreshed only from the explicit managed-list Refresh action.
// It observes configured gateways; it never mutates Link or Placement state.
export async function auditDriftingFiles(contents, generation, deps) {
  const {
    hasAdminAccess,
    isDriftCandidate,
    isValidIpfsCid,
    managedController,
    ipfsAvailabilityRequest,
    ipfsAvailabilityByCid,
    IPFS_AVAILABILITY,
    redactSecrets,
  } = deps;
  if (!hasAdminAccess()) return;
  const cids = [...new Set((contents || []).filter(isDriftCandidate).map(item =>
    item.cid || item.contentCid || item.metadata?.contentCid || item.metadata?.c_cid
  ).filter(isValidIpfsCid))];
  for (let offset = 0; offset < cids.length; offset += 5) {
    if (!managedController.isCurrentObservation(generation)) return;
    const batch = cids.slice(offset, offset + 5);
    try {
      const result = await ipfsAvailabilityRequest(batch);
      for (const cid of batch) {
        const status = result?.results?.[cid]?.status;
        ipfsAvailabilityByCid.set(cid, Object.values(IPFS_AVAILABILITY).includes(status) ? status : IPFS_AVAILABILITY.UNAVAILABLE);
      }
    } catch (error) {
      for (const cid of batch) ipfsAvailabilityByCid.set(cid, IPFS_AVAILABILITY.UNAVAILABLE);
      safeConsole.warn("IPFS gateway availability check failed:", redactSecrets(error.message));
    }
  }
}

