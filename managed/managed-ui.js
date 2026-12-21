import { escapeHtml } from "../security/presentation.js";
import { classifyDriftCandidates, DRIFT_AVAILABILITY } from "../drift-policy.js";

export function createManagedUi(deps) {
  const {
    managedController,
    getAppLanguage,
    isValidIpfsCid,
    recalculateStorageUsage,
    renderR2DomainSelect,
    syncStorageLimitControl,
    renderCurrentStoragePage,
    updateSelectedR2ActionButtonsState,
    fetchAndRenderR2Files,
    storageTabAll,
    storageTabR2,
    storageTabFilebase,
    r2PrevPageBtn,
    r2NextPageBtn,
    r2PageInfo,
    r2PerPageSelect,
    autoFifoCheck,
    hiddenDriftNotice,
    showHiddenDriftBtn,
    getShowHiddenDriftItems,
    // state bridge
    setShowHiddenDriftItems,
    HIDDEN_DRIFT_LINKS_KEY,
    IPFS_AVAILABILITY,
    ipfsAvailabilityByCid,
    reloadR2FilesButton,
    autoFifoCheckbox,
    autoFifoLabel,
    r2PaginationControls,
  } = deps;
  const driftUiState = { get show() { return getShowHiddenDriftItems(); }, set show(v) { setShowHiddenDriftItems(v); } };
function getStorageListLabels() {
  if (getAppLanguage() !== "en") {
    return {
      all: "全", items: "件", updated: "更新日:", expires: "期限切れ", remaining: "残り",
      day: "日", hour: "時間", minute: "分", protected: "パスワード保護", passphrase: "合言葉:",
      filebaseStored: "☁️ Filebase: 保持中", filebaseRemoved: "☁️ Filebase: 未保持",
      filebaseRemovedTooltip: "Filebase実体は削除（アンピン）済みです。再保管するには元ファイルを再アップロードしてください",
      r2Stored: "⚡ R2: 保管中", r2StoredProtected: "⚡ R2: 保管中 (保護)", r2Removed: "⚡ R2: 未保持 (Kubo保全中)",
      r2ProtectedTooltip: "自宅Kuboに保全されるまで、誤消去を防ぐためR2実体は削除できません",
      kuboOff: "🏠 Kubo: 未設定", kuboStored: "🏠 Kubo: 保持中", kuboMissing: "🏠 Kubo: 未保持",
      ipfsDrifting: "🌊 IPFS: 漂流中 (未確認)", ipfsDriftingAlive: "🌊 IPFS: Gateway応答あり", ipfsDriftingMiss: "⚠️ 確認できず", ipfsDriftingNotFound: "⚠️ 確認Gatewayで未発見", delete: "削除", rename: "ファイル名を変更",
      nodeCheck: "🌐 ノード確認 ↗", workflow: "🧬 ワークフローあり", connectionError: "通信エラー:",
      neverDelete: "⏳ 削除しない（無期限）", deleteAfter: "後に削除",
    };
  }
  return {
    all: "All", items: "items", updated: "Updated:", expires: "Expired", remaining: "Remaining",
    day: "d", hour: "h", minute: "m", protected: "Password protected", passphrase: "Passphrase:",
    filebaseStored: "☁️ Filebase: Stored", filebaseRemoved: "☁️ Filebase: Unpinned",
    filebaseRemovedTooltip: "Object is unpinned from Filebase. Re-upload the original file to re-store.",
    r2Stored: "⚡ R2: Stored", r2StoredProtected: "⚡ R2: Stored (Locked)", r2Removed: "⚡ R2: Unstored (On Kubo)",
    r2ProtectedTooltip: "Cannot remove R2 object until it is pinned on your home Kubo node to prevent data loss.",
    kuboOff: "🏠 Kubo: Disabled", kuboStored: "🏠 Kubo: Pinned", kuboMissing: "🏠 Kubo: Not pinned",
    ipfsDrifting: "🌊 IPFS: Drifting (unchecked)", ipfsDriftingAlive: "🌊 IPFS: Gateway found content", ipfsDriftingMiss: "⚠️ Check unavailable", ipfsDriftingNotFound: "⚠️ Not found on checked gateways", delete: "Delete", rename: "Rename file",
    nodeCheck: "🌐 Check nodes ↗", workflow: "🧬 Workflow found", connectionError: "Connection error:",
    neverDelete: "⏳ Keep forever", deleteAfter: "delete after",
  };
}

function updateStorageTabsUi() {
  if (storageTabR2 && storageTabFilebase) {
    if (managedController.getView() === "filebase") {
      storageTabFilebase.style.border = "1px solid #38bdf8";
      storageTabFilebase.style.background = "rgba(56, 189, 248, 0.15)";
      storageTabFilebase.style.color = "#38bdf8";
      storageTabFilebase.style.fontWeight = "700";

      storageTabR2.style.border = "1px solid var(--border)";
      storageTabR2.style.background = "rgba(255, 255, 255, 0.04)";
      storageTabR2.style.color = "var(--muted)";
      storageTabR2.style.fontWeight = "600";

    } else if (managedController.getView() === "r2") {
      storageTabR2.style.border = "1px solid #f97316";
      storageTabR2.style.background = "rgba(249, 115, 22, 0.15)";
      storageTabR2.style.color = "#fb923c";
      storageTabR2.style.fontWeight = "700";

      storageTabFilebase.style.border = "1px solid var(--border)";
      storageTabFilebase.style.background = "rgba(255, 255, 255, 0.04)";
      storageTabFilebase.style.color = "var(--muted)";
      storageTabFilebase.style.fontWeight = "600";

    } else {
      for (const button of [storageTabR2, storageTabFilebase]) {
        button.style.border = "1px solid var(--border)";
        button.style.background = "rgba(255, 255, 255, 0.04)";
        button.style.color = "var(--muted)";
        button.style.fontWeight = "600";
      }
    }
  }
  if (storageTabAll) {
    storageTabAll.style.border = managedController.getView() === "all" ? "1px solid #a5b4fc" : "1px solid var(--border)";
    storageTabAll.style.background = managedController.getView() === "all" ? "rgba(165,180,252,0.15)" : "rgba(255,255,255,0.04)";
    storageTabAll.style.color = managedController.getView() === "all" ? "#c7d2fe" : "var(--muted)";
  }
  // Capacity and FIFO controls act on one provider, never on the All view.
  const usage = document.querySelector("#storageUsage");
  if (usage) usage.style.display = managedController.getView() === "all" ? "none" : "flex";
  if (autoFifoLabel) autoFifoLabel.style.display = managedController.getView() === "all" ? "none" : "inline-flex";
  const r2WarningBadge = document.querySelector("#r2BillingWarningBadge");
  if (r2WarningBadge) {
    r2WarningBadge.style.display = managedController.getView() !== "r2" ? "none" : "inline-flex";
  }
  syncAutoFifoControl();
}

function syncAutoFifoControl() {
  if (!autoFifoCheckbox || !autoFifoLabel) return;
  const isFilebase = managedController.getActiveProvider() === "filebase";
  // Filebase/R2 共に互換と安全マージンのため既定ON（明示的に OFF にされた場合のみ false）。
  const enabled = isFilebase
    ? localStorage.getItem("autoFifo") !== "false"
    : localStorage.getItem("r2AutoFifo") !== "false";
  autoFifoCheckbox.checked = enabled;
  const isEnglish = getAppLanguage() === "en";
  const labelText = isFilebase
    ? (isEnglish ? "📦 Filebase automatic capacity release (FIFO)" : "📦 Filebase 自動容量解放 (FIFO)")
    : (isEnglish ? "📦 R2 automatic capacity release (FIFO)" : "📦 R2 自動容量解放 (FIFO)");
  const titleText = isFilebase
    ? (isEnglish ? "When Filebase nears its storage limit, unpin old objects to make space while keeping their URLs." : "Filebase の容量上限に近づいたとき、古い実体をアンピンして空きを確保します（URLは維持）")
    : (isEnglish ? "When R2 nears its storage limit, delete old files to make space." : "R2 の容量上限に近づいたとき、古いファイルを削除して空きを確保します");
  autoFifoLabel.title = titleText;
  const text = autoFifoLabel.querySelector("span");
  if (text) text.textContent = labelText;
}

// 📄 ストレージ一覧 ページネーション描画 & UI更新
function updateStoragePaginationUI(totalItems) {
  if (!r2PaginationControls || !r2PageInfo || !r2PrevPageBtn || !r2NextPageBtn) return;
  const labels = getStorageListLabels();

  if (managedController.getPerPage() <= 0) {
    // 「すべて」表示
    managedController.clampPage(totalItems);
    r2PageInfo.textContent = getAppLanguage() === "en" ? `${labels.all} ${totalItems} ${labels.items}` : `${labels.all} ${totalItems} ${labels.items}`;
    r2PrevPageBtn.disabled = true;
    r2NextPageBtn.disabled = true;
    return;
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / managedController.getPerPage()));
  managedController.clampPage(totalItems);

  r2PageInfo.textContent = `${managedController.getPage()} / ${totalPages} (${totalItems}${getAppLanguage() === "en" ? ` ${labels.items}` : labels.items})`;
  r2PrevPageBtn.disabled = managedController.getPage() <= 1;
  r2NextPageBtn.disabled = managedController.getPage() >= totalPages;

  if (r2PerPageSelect) {
    r2PerPageSelect.value = String(managedController.getPerPage());
  }
}

// ◀ 前へ
r2PrevPageBtn?.addEventListener("click", () => {
  if (managedController.getPage() > 1) {
    managedController.previousPage();
    renderCurrentStoragePage();
  }
});

// ▶ 次へ
r2NextPageBtn?.addEventListener("click", () => {
  const visibleCount = getVisibleManagedContents().length;
  const totalPages = Math.max(1, Math.ceil(visibleCount / (managedController.getPerPage() || 1)));
  if (managedController.getPage() < totalPages) {
    managedController.nextPage(visibleCount);
    renderCurrentStoragePage();
  }
});

// 表示件数変更
r2PerPageSelect?.addEventListener("change", (e) => {
  managedController.setPerPage(parseInt(e.target.value, 10));
  localStorage.setItem("storagePerPage", String(managedController.getPerPage()));
  renderCurrentStoragePage();
});

function getVisibleManagedContents() {
  const rows = managedController.visible();
  if (driftUiState.show) return rows;
  const hidden = getHiddenDriftLinks();
  const driftKeys = new Set(classifyDriftCandidates(rows).map(getDriftLinkIdentity));
  return rows.filter(item => !driftKeys.has(getDriftLinkIdentity(item)) || !hidden.has(getDriftLinkIdentity(item)));
}

function getDriftLinkIdentity(item) {
  const cid = item?.cid || item?.contentCid || item?.metadata?.contentCid || item?.metadata?.c_cid || "";
  const linkKey = item?.rawKey || item?.Key || "";
  return isValidIpfsCid(cid) && linkKey ? `${cid}|${linkKey}` : "";
}

function getHiddenDriftLinks() {
  try {
    const value = JSON.parse(localStorage.getItem(HIDDEN_DRIFT_LINKS_KEY) || "[]");
    return new Set(Array.isArray(value) ? value.filter(item => typeof item === "string") : []);
  } catch { return new Set(); }
}

function saveHiddenDriftLinks(hidden) {
  localStorage.setItem(HIDDEN_DRIFT_LINKS_KEY, JSON.stringify([...hidden]));
}

function isDriftCandidate(item) {
  const identity = getDriftLinkIdentity(item);
  return Boolean(identity) && classifyDriftCandidates(managedController.getContents())
    .some(candidate => getDriftLinkIdentity(candidate) === identity);
}

function countHiddenDriftLinks() {
  const hidden = getHiddenDriftLinks();
  const current = new Set(classifyDriftCandidates(managedController.visible()).map(getDriftLinkIdentity));
  return [...hidden].filter(key => current.has(key)).length;
}

function renderDriftAvailabilityBadge(item, labels, lang) {
  const cid = item.cid || item.contentCid || item.metadata?.contentCid || item.metadata?.c_cid;
  const status = ipfsAvailabilityByCid.get(cid);
  const isMissing = status === IPFS_AVAILABILITY.NOT_FOUND;
  const isFound = status === IPFS_AVAILABILITY.AVAILABLE;
  const text = isMissing ? labels.ipfsDriftingNotFound : isFound ? labels.ipfsDriftingAlive
    : status === IPFS_AVAILABILITY.UNAVAILABLE ? labels.ipfsDriftingMiss : labels.ipfsDrifting;
  const color = isMissing ? "#f87171" : isFound ? "#38bdf8" : "#fbbf24";
  const background = isMissing ? "rgba(239,68,68,.15)" : isFound ? "rgba(56,189,248,.15)" : "rgba(245,158,11,.15)";
  const title = lang === "en"
    ? "This is a gateway observation only; IPFS content may still exist elsewhere."
    : "確認対象Gatewayでの観測です。IPFSネットワーク全体から消えたことを示すものではありません。";
  return `<span class="drifting-availability-badge" data-cid="${escapeHtml(cid)}" title="${escapeHtml(title)}" style="font-size:10px;padding:2px 7px;border-radius:4px;background:${background};color:${color};border:1px solid ${color};font-weight:600;display:inline-flex;align-items:center;gap:3px;">${text}</span>`;
}

function selectManagedStorageView(view) {
  managedController.selectView(view);
  if (view !== "all") {
    localStorage.setItem("activeStorageTab", view);
    syncStorageLimitControl();
    renderR2DomainSelect(view);
  }
  updateStorageTabsUi();
  recalculateStorageUsage(managedController.getActiveProvider());
  renderCurrentStoragePage();
  updateSelectedR2ActionButtonsState();
}

storageTabAll?.addEventListener("click", () => selectManagedStorageView("all"));
storageTabR2?.addEventListener("click", () => {
  selectManagedStorageView("r2");
});

storageTabFilebase?.addEventListener("click", () => {
  selectManagedStorageView("filebase");
});

reloadR2FilesButton?.addEventListener("click", () => {
  managedController.resetPage();
  fetchAndRenderR2Files({ forceRefresh: true, cleanupExpiredCivitaiTransfers: true });
});


  return {
    getStorageListLabels,
    updateStorageTabsUi,
    syncAutoFifoControl,
    updateStoragePaginationUI,
    getVisibleManagedContents,
    getDriftLinkIdentity,
    getHiddenDriftLinks,
    saveHiddenDriftLinks,
    isDriftCandidate,
    countHiddenDriftLinks,
    renderDriftAvailabilityBadge,
    selectManagedStorageView,
  };
}
