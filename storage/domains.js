import { classifyRelayProbe } from "../relay-compat.js";
import { loadLedgerFromLocalStorage } from "../managed/managed-cache.js";
import { safeConsole } from "../security/diagnostics.js";
import { showCustomAlert } from "../ui/dialogs.js";

// --- 🌐 配信ドメイン互換レイヤ検証＆排他ガードユーティリティ [INV-FRONT-DOMAIN-STORAGE-SCOPE] ---
const DOMAIN_COMPAT_STORAGE_KEY = "cividge_domain_compat_flags_v2";

function normalizeDomainKey(domainUrl) {
  return String(domainUrl || "").trim().replace(/\/$/, "");
}

function showDomainAddForm(form, input) {
  if (!form) return;
  form.style.display = "flex";
  if (input) {
    input.value = "";
    input.focus();
  }
}

export function getDomainCompatFlags() {
  try {
    return JSON.parse(localStorage.getItem(DOMAIN_COMPAT_STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

export function getDomainCompatInfo(domainUrl) {
  const key = normalizeDomainKey(domainUrl);
  if (!key) return { hasCompatLayer: false, mode: "none" };
  const flags = getDomainCompatFlags();
  const entry = flags[key];
  if (!entry || !entry.hasCompatLayer) return { hasCompatLayer: false, mode: "none" };
  return { hasCompatLayer: true, mode: entry.mode || "worker_direct" };
}

export function setDomainCompatFlag(domainUrl, hasCompatLayer, mode = "none") {
  const key = normalizeDomainKey(domainUrl);
  if (!key) return;
  const flags = getDomainCompatFlags();
  flags[key] = {
    hasCompatLayer: Boolean(hasCompatLayer),
    mode: hasCompatLayer ? (mode || "worker_direct") : "none",
    lastTested: Date.now(),
  };
  localStorage.setItem(DOMAIN_COMPAT_STORAGE_KEY, JSON.stringify(flags));
}

/**
 * 配信ドメインが Cividge 互換レイヤ（Worker）に接続されているかを検証
 * Worker の組み込み看板画像 /404-character.webp への HEAD プローブ
 */
export async function verifyDomainCompatLayer(domainUrl) {
  const cleanUrl = normalizeDomainKey(domainUrl);
  if (!cleanUrl) return false;
  const probeUrl = `${cleanUrl}/404-character.webp`;

  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 4000); // 4秒タイムアウト

  try {
    const res = await fetch(probeUrl, {
      method: "HEAD",
      signal: ctrl.signal,
      cache: "no-store",
    });
    clearTimeout(tid);

    const probe = classifyRelayProbe(cleanUrl, res);
    setDomainCompatFlag(cleanUrl, probe.ok, probe.mode);
    return probe.ok;
  } catch (e) {
    clearTimeout(tid);
    setDomainCompatFlag(cleanUrl, false, "none");
    return false;
  }
}

export function initDomainManagement(deps) {
  const {
    normalizeDeliveryProvider,
    getSelectedR2Domain,
    getR2DomainList,
    saveR2DomainList,
    setSelectedR2Domain,
    renderR2DomainSelect,
    updateR2Status,
    render,
    renderCurrentStoragePage,
    managedController,
    r2DomainCompatBadge,
    filebaseDomainCompatBadge,
    r2DomainSelect, r2DomainAddBtn, r2DomainDeleteBtn, r2DomainAddForm, r2DomainNewInput, r2DomainNewSaveBtn, r2DomainNewCancelBtn, r2DomainTestBtn,
    filebaseDomainSelect, filebaseDomainAddBtn, filebaseDomainDeleteBtn, filebaseDomainAddForm, filebaseDomainNewInput, filebaseDomainNewSaveBtn, filebaseDomainNewCancelBtn, filebaseDomainTestBtn,
  } = deps;

  function ensureSharedInBothLists(domainUrl, preferredProvider) {
    const clean = normalizeDomainKey(domainUrl);
    if (!clean) return;
    for (const p of ["r2", "filebase"]) {
      const list = getR2DomainList(p);
      if (!list.includes(clean)) {
        list.push(clean);
        saveR2DomainList(list, p);
      }
      if (p !== preferredProvider && !getSelectedR2Domain(p)) {
        setSelectedR2Domain(clean, p);
      }
    }
  }

  /**
   * ドメインのステータスバッジを描画
   */
  function updateDomainCompatBadgeUi(provider) {
    const storageProvider = normalizeDeliveryProvider(provider);
    const isFilebase = storageProvider === "filebase";
    const badgeElem = isFilebase ? filebaseDomainCompatBadge : r2DomainCompatBadge;
    if (!badgeElem) return;

    const currentDomain = getSelectedR2Domain(storageProvider);
    if (!currentDomain) {
      badgeElem.style.display = "none";
      return;
    }

    const info = getDomainCompatInfo(currentDomain);

    badgeElem.style.display = "inline-flex";
    if (info.hasCompatLayer) {
      badgeElem.textContent = info.mode === "static_relay"
        ? "⚡ 静的リレー接続済（両ストレージ共通）"
        : "🟢 互換レイヤ接続済（両ストレージ共通）";
      badgeElem.style.background = "rgba(34, 197, 94, 0.15)";
      badgeElem.style.color = "#22c55e";
      badgeElem.style.border = "1px solid rgba(34, 197, 94, 0.4)";
    } else {
      badgeElem.textContent = "⚠️ 直結・未検証モード（ストレージ排他設定）";
      badgeElem.style.background = "rgba(245, 158, 11, 0.15)";
      badgeElem.style.color = "#f59e0b";
      badgeElem.style.border = "1px solid rgba(245, 158, 11, 0.4)";
    }
  }

  function bindDomainTestButton(provider, testBtn) {
    const storageProvider = normalizeDeliveryProvider(provider);
    testBtn?.addEventListener("click", async () => {
      const current = getSelectedR2Domain(storageProvider);
      if (!current) {
        await showCustomAlert("テスト対象のドメインが選択されていません。", "ℹ️ ドメイン検証");
        return;
      }
      const origText = testBtn.textContent;
      testBtn.disabled = true;
      testBtn.textContent = "検証中...";
      try {
        const isCompat = await verifyDomainCompatLayer(current);
        if (isCompat) {
          ensureSharedInBothLists(current, storageProvider);
          renderR2DomainSelect();
          updateDomainCompatBadgeUi("r2");
          updateDomainCompatBadgeUi("filebase");
          await showCustomAlert(`🟢 検証成功！\nドメイン「${current}」は Cividge 互換レイヤ（Worker）に正常に接続されています。\nR2 と Filebase の両ストレージで共通利用されます。`, "✅ 接続合格");
        } else {
          updateDomainCompatBadgeUi(storageProvider);
          await showCustomAlert(`⚠️ 直結・未接続モード\nドメイン「${current}」から Cividge Worker の応答が確認できませんでした。\n\n・直結モードとして単一ストレージでのみ利用可能です（両ストレージでの同一ドメイン登録はブロックされます）。\n・もし Worker を設定済みの場合は、Cloudflare の Custom Domain や DNS 反映をお待ちください。`, "⚠️ 検証結果");
        }
      } finally {
        testBtn.disabled = false;
        testBtn.textContent = origText;
      }
    });
  }

  async function handleAddNewDomain(provider, input, form) {
    const storageProvider = normalizeDeliveryProvider(provider);
    const raw = input?.value?.trim() || "";
    if (!raw) return;

    let formatted = normalizeDomainKey(raw);
    if (!/^https?:\/\//i.test(formatted)) {
      formatted = "https://" + formatted;
    }
    const cleanHost = formatted.replace(/^https?:\/\//, "").split("/")[0].split(":")[0].toLowerCase();
    const otherProvider = storageProvider === "r2" ? "filebase" : "r2";

    // Probe first: Worker-backed Link domains are shared equivalently across R2 and Filebase.
    const isCompat = await verifyDomainCompatLayer(formatted);

    if (!isCompat) {
      // 🛡️ [INV-FRONT-DOMAIN-STORAGE-SCOPE] 直結・未検証ドメインのみストレージ間で排他に保つ
      try {
        const otherLedger = loadLedgerFromLocalStorage(otherProvider) || [];
        const foreignFiles = otherLedger.filter(f => {
          const key = (f.rawKey || f.Key || f.name || "").toLowerCase();
          if (!key.startsWith(`${cleanHost}:`)) return false;
          const b = f.metadata?.backend || f.metadata?.b || f.backend;
          return b === otherProvider;
        });
        if (foreignFiles.length > 0) {
          await showCustomAlert(
            `🚫 登録拒否: このドメイン（${cleanHost}）には、過去に ${otherProvider.toUpperCase()} で登録されたファイルがまだ ${foreignFiles.length} 件台帳に残っています。\n\nURLの衝突やすり替わり事故を防ぐため、該当ファイルを全削除しない限り、${storageProvider.toUpperCase()} で再利用することはできません。`,
            "⚠️ ドメイン宗派替え防止ロック"
          );
          return;
        }
      } catch (e) {
        safeConsole.warn("Local ledger check error during domain add:", e);
      }

      const otherDomainList = getR2DomainList(otherProvider).map(d => d.replace(/^https?:\/\//, "").split("/")[0].split(":")[0].toLowerCase());
      if (otherDomainList.includes(cleanHost)) {
        await showCustomAlert(
          `🚫 このドメイン（${cleanHost}）は互換レイヤの接続テストに合格していません。\n\nファイルの上書き消滅や衝突事故を防ぐため、R2 と Filebase の両方に同一の直結ドメインを登録することはできません。\nWorker にカスタムドメインを設定して [テスト] に合格するか、別々のドメインを指定してください。`,
          "⚠️ ストレージ排他ガード"
        );
        return;
      }

      const list = getR2DomainList(storageProvider);
      if (!list.includes(formatted)) {
        list.push(formatted);
        saveR2DomainList(list, storageProvider);
      }
    } else {
      ensureSharedInBothLists(formatted, storageProvider);
    }

    setSelectedR2Domain(formatted, storageProvider);
    renderR2DomainSelect();
    updateR2Status();
    updateDomainCompatBadgeUi("r2");
    updateDomainCompatBadgeUi("filebase");
    render();
    if (storageProvider === normalizeDeliveryProvider(managedController.getActiveProvider())) renderCurrentStoragePage();
    if (form) form.style.display = "none";
  }

  function bindDomainManager(provider, select, addBtn, deleteBtn, form, input, saveBtn, cancelBtn, label) {
    const storageProvider = normalizeDeliveryProvider(provider);
    addBtn?.addEventListener("click", () => showDomainAddForm(form, input));
    cancelBtn?.addEventListener("click", () => { if (form) form.style.display = "none"; });
    saveBtn?.addEventListener("click", () => handleAddNewDomain(storageProvider, input, form));
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleAddNewDomain(storageProvider, input, form);
      } else if (e.key === "Escape" && form) {
        form.style.display = "none";
      }
    });

    deleteBtn?.addEventListener("click", async () => {
      const current = getSelectedR2Domain(storageProvider);
      if (!current) return;
      const cleanHost = current.replace(/^https?:\/\//, "").split("/")[0].split(":")[0].toLowerCase();
      const otherProvider = storageProvider === "r2" ? "filebase" : "r2";
      const isSharedCompat = getDomainCompatInfo(current).hasCompatLayer;
      const checkOther = isSharedCompat || getR2DomainList(otherProvider).includes(current);

      // 🛡️ 残存ファイル保護ロック（共通ドメインの場合は両ストレージを確認）
      try {
        const currentLedger = loadLedgerFromLocalStorage(storageProvider) || [];
        const otherLedger = checkOther ? (loadLedgerFromLocalStorage(otherProvider) || []) : [];
        const activeFiles = [...currentLedger, ...otherLedger].filter(f =>
          (f.rawKey || f.Key || f.name || "").toLowerCase().startsWith(`${cleanHost}:`)
        );
        if (activeFiles.length > 0) {
          await showCustomAlert(
            `⚠️ このドメイン（${cleanHost}）で配信中のファイルがまだ ${activeFiles.length} 件存在します。\n\nドメイン設定を削除すると、これらはアクセス不能（404）になります。\nドメインを削除する前に、該当ファイルを削除するか別ドメインへ移してください。`,
            "⚠️ 配信中ファイル保護ロック"
          );
          return;
        }
      } catch (e) {
        safeConsole.warn("Local ledger check error during domain delete:", e);
      }

      const confirmLabel = isSharedCompat ? "共通" : label;
      if (!confirm(`選択中の${confirmLabel}配信ドメイン「${current}」を削除しますか？`)) return;
      if (isSharedCompat) {
        for (const p of ["r2", "filebase"]) {
          const nextList = getR2DomainList(p).filter(d => d !== current);
          saveR2DomainList(nextList, p);
          if (getSelectedR2Domain(p) === current) {
            setSelectedR2Domain(nextList[0] || "", p);
          }
        }
      } else {
        const nextList = getR2DomainList(storageProvider).filter(d => d !== current);
        saveR2DomainList(nextList, storageProvider);
        setSelectedR2Domain(nextList[0] || "", storageProvider);
      }
      renderR2DomainSelect();
      updateR2Status();
      updateDomainCompatBadgeUi("r2");
      updateDomainCompatBadgeUi("filebase");
      render();
      if (storageProvider === normalizeDeliveryProvider(managedController.getActiveProvider())) renderCurrentStoragePage();
    });
  }

  bindDomainManager("r2", r2DomainSelect, r2DomainAddBtn, r2DomainDeleteBtn, r2DomainAddForm, r2DomainNewInput, r2DomainNewSaveBtn, r2DomainNewCancelBtn, "R2 ");
  bindDomainManager("filebase", filebaseDomainSelect, filebaseDomainAddBtn, filebaseDomainDeleteBtn, filebaseDomainAddForm, filebaseDomainNewInput, filebaseDomainNewSaveBtn, filebaseDomainNewCancelBtn, "Filebase ");
  bindDomainTestButton("r2", r2DomainTestBtn);
  bindDomainTestButton("filebase", filebaseDomainTestBtn);

  return { updateDomainCompatBadgeUi, verifyDomainCompatLayer };
}
