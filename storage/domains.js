import { matchesSelectedRelayProbe } from "../relay-compat.js";
import { loadLedgerFromLocalStorage } from "../managed/managed-cache.js";
import { safeConsole } from "../security/diagnostics.js";
import { showCustomAlert } from "../ui/dialogs.js";

// --- 🌐 配信ドメイン互換レイヤ検証＆排他ガードユーティリティ [INV-FRONT-006] ---
const DOMAIN_COMPAT_STORAGE_KEY = "cividge_domain_compat_flags_v2";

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

export function setDomainCompatFlag(domainUrl, hasCompatLayer) {
  if (!domainUrl) return;
  const flags = getDomainCompatFlags();
  flags[domainUrl] = {
    hasCompatLayer: Boolean(hasCompatLayer),
    lastTested: Date.now(),
  };
  localStorage.setItem(DOMAIN_COMPAT_STORAGE_KEY, JSON.stringify(flags));
}

/**
 * 配信ドメインが Cividge 互換レイヤ（Worker）に接続されているかを検証
 * Worker の組み込み看板画像 /404-character.webp への HEAD プローブ
 */
export async function verifyDomainCompatLayer(domainUrl) {
  if (!domainUrl) return false;
  const cleanUrl = domainUrl.replace(/\/$/, "");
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

    const isWorker = matchesSelectedRelayProbe(cleanUrl, res);
    setDomainCompatFlag(domainUrl, isWorker);
    return isWorker;
  } catch (e) {
    clearTimeout(tid);
    setDomainCompatFlag(domainUrl, false);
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
    r2DomainMirrorContainer,
    filebaseDomainMirrorContainer,
    r2DomainMirrorCheck,
    filebaseDomainMirrorCheck,
    r2DomainSelect, r2DomainAddBtn, r2DomainDeleteBtn, r2DomainAddForm, r2DomainNewInput, r2DomainNewSaveBtn, r2DomainNewCancelBtn, r2DomainTestBtn,
    filebaseDomainSelect, filebaseDomainAddBtn, filebaseDomainDeleteBtn, filebaseDomainAddForm, filebaseDomainNewInput, filebaseDomainNewSaveBtn, filebaseDomainNewCancelBtn, filebaseDomainTestBtn,
  } = deps;

  /**
   * ドメインのステータスバッジを描画
   */
  function updateDomainCompatBadgeUi(provider) {
    const storageProvider = normalizeDeliveryProvider(provider);
    const isFilebase = storageProvider === "filebase";
    const badgeElem = isFilebase ? filebaseDomainCompatBadge : r2DomainCompatBadge;
    const mirrorContainer = isFilebase ? filebaseDomainMirrorContainer : r2DomainMirrorContainer;
    const mirrorCheck = isFilebase ? filebaseDomainMirrorCheck : r2DomainMirrorCheck;
    if (!badgeElem) return;

    const currentDomain = getSelectedR2Domain(storageProvider);
    if (!currentDomain) {
      badgeElem.style.display = "none";
      if (mirrorContainer) mirrorContainer.style.display = "none";
      return;
    }

    const flags = getDomainCompatFlags();
    const info = flags[currentDomain];

    badgeElem.style.display = "inline-flex";
    if (info && info.hasCompatLayer) {
      badgeElem.textContent = "🟢 互換レイヤ接続済（両ストレージ併用可能）";
      badgeElem.style.background = "rgba(34, 197, 94, 0.15)";
      badgeElem.style.color = "#22c55e";
      badgeElem.style.border = "1px solid rgba(34, 197, 94, 0.4)";

      if (mirrorContainer && mirrorCheck) {
        mirrorContainer.style.display = "inline-flex";
        const otherProvider = storageProvider === "r2" ? "filebase" : "r2";
        const otherList = getR2DomainList(otherProvider);
        mirrorCheck.checked = otherList.includes(currentDomain);
      }
    } else {
      badgeElem.textContent = "⚠️ 直結・未検証モード（ストレージ排他設定）";
      badgeElem.style.background = "rgba(245, 158, 11, 0.15)";
      badgeElem.style.color = "#f59e0b";
      badgeElem.style.border = "1px solid rgba(245, 158, 11, 0.4)";

      if (mirrorContainer) {
        mirrorContainer.style.display = "none";
      }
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
        updateDomainCompatBadgeUi(storageProvider);
        if (isCompat) {
          await showCustomAlert(`🟢 検証成功！\nドメイン「${current}」は Cividge 互換レイヤ（Worker）に正常に接続されています。\nR2 と Filebase の両ストレージで安全に併用可能です。`, "✅ 接続合格");
        } else {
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

    let formatted = raw.replace(/\/$/, "");
    if (!/^https?:\/\//i.test(formatted)) {
      formatted = "https://" + formatted;
    }
    const cleanHost = formatted.replace(/^https?:\/\//, "").split("/")[0].split(":")[0].toLowerCase();

    // 🛡️ ロック1: 【宗派替え事故防止】他方ストレージのファイルが台帳に残っていないかチェック
    const otherProvider = storageProvider === "r2" ? "filebase" : "r2";
    try {
      // 🚀 [INV-CORE-005] 手元台帳キャッシュから照合（kv.list 全件走査ゼロ化）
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

    // 🛡️ ロック2: 【ストレージ排他ガード】他方ストレージにすでに同じドメインがある場合、互換レイヤ検証に合格必須
    const otherDomainList = getR2DomainList(otherProvider).map(d => d.replace(/^https?:\/\//, "").split("/")[0].split(":")[0].toLowerCase());
    if (otherDomainList.includes(cleanHost)) {
      const isCompat = await verifyDomainCompatLayer(formatted);
      if (!isCompat) {
        await showCustomAlert(
          `🚫 このドメイン（${cleanHost}）は互換レイヤの接続テストに合格していません。\n\nファイルの上書き消滅や衝突事故を防ぐため、R2 と Filebase の両方に同一の直結ドメインを登録することはできません。\nWorker にカスタムドメインを設定して [テスト] に合格するか、別々のドメインを指定してください。`,
          "⚠️ ストレージ排他ガード"
        );
        return;
      }
    }

    // 自動接続テスト実行（非同期）
    verifyDomainCompatLayer(formatted).then(() => {
      updateDomainCompatBadgeUi(storageProvider);
    });

    const list = getR2DomainList(storageProvider);
    if (!list.includes(formatted)) {
      list.push(formatted);
      saveR2DomainList(list, storageProvider);
    }
    setSelectedR2Domain(formatted, storageProvider);
    renderR2DomainSelect();
    updateR2Status();
    updateDomainCompatBadgeUi(storageProvider);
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

      // 🛡️ ロック2: 【残存ファイル消し忘れ防止】このドメインに紐づくファイルが台帳に残っていないかチェック
      try {
        // 🚀 [INV-CORE-005] 手元台帳キャッシュから照合（kv.list 全件走査ゼロ化）
        const currentLedger = loadLedgerFromLocalStorage(storageProvider) || [];
        const activeFiles = currentLedger.filter(f => (f.rawKey || f.Key || f.name || "").toLowerCase().startsWith(`${cleanHost}:`));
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

      if (!confirm(`選択中の${label}配信ドメイン「${current}」を削除しますか？`)) return;
      const nextList = getR2DomainList(storageProvider).filter(d => d !== current);
      saveR2DomainList(nextList, storageProvider);
      setSelectedR2Domain(nextList[0] || "", storageProvider);
      renderR2DomainSelect();
      updateR2Status();
      updateDomainCompatBadgeUi(storageProvider);
      render();
      if (storageProvider === normalizeDeliveryProvider(managedController.getActiveProvider())) renderCurrentStoragePage();
    });
  }

  function bindDomainMirrorCheckbox(provider, mirrorCheck) {
    const storageProvider = normalizeDeliveryProvider(provider);
    const otherProvider = storageProvider === "r2" ? "filebase" : "r2";
    const otherLabel = otherProvider === "r2" ? "R2" : "Filebase";

    mirrorCheck?.addEventListener("change", async () => {
      const currentDomain = getSelectedR2Domain(storageProvider);
      if (!currentDomain) return;
      const cleanHost = currentDomain.replace(/^https?:\/\//, "").split("/")[0].split(":")[0].toLowerCase();
      const otherList = getR2DomainList(otherProvider);

      if (mirrorCheck.checked) {
        if (!otherList.includes(currentDomain)) {
          otherList.push(currentDomain);
          saveR2DomainList(otherList, otherProvider);
          if (!getSelectedR2Domain(otherProvider)) {
            setSelectedR2Domain(currentDomain, otherProvider);
          }
          renderR2DomainSelect();
          updateR2Status();
          updateDomainCompatBadgeUi(otherProvider);
        }
      } else {
        // 🛡️ ロック: 他方ストレージでこのドメインに紐づくファイルが台帳に残っていないかチェック
        try {
          // 🚀 [INV-CORE-005] 手元台帳キャッシュから照合（kv.list 全件走査ゼロ化）
          const otherLedger = loadLedgerFromLocalStorage(otherProvider) || [];
          const foreignFiles = otherLedger.filter(f => {
            const key = (f.rawKey || f.Key || f.name || "").toLowerCase();
            if (!key.startsWith(`${cleanHost}:`)) return false;
            const b = f.metadata?.backend || f.metadata?.b || f.backend;
            return b === otherProvider;
          });
          if (foreignFiles.length > 0) {
            await showCustomAlert(
              `⚠️ ${otherLabel} 側にこのドメイン（${cleanHost}）で配信中のファイルがまだ ${foreignFiles.length} 件存在します。\n\n登録を解除するとそれらがアクセス不能（404）になります。\n該当ファイルを削除するか別ドメインに移してから解除してください。`,
              "⚠️ 配信中ファイル保護ロック"
            );
            mirrorCheck.checked = true;
            return;
          }
        } catch (e) {
          safeConsole.warn("Local ledger check error during domain unmirror:", e);
        }

        const nextList = otherList.filter(d => d !== currentDomain);
        saveR2DomainList(nextList, otherProvider);
        if (getSelectedR2Domain(otherProvider) === currentDomain) {
          setSelectedR2Domain(nextList[0] || "", otherProvider);
        }
        renderR2DomainSelect();
        updateR2Status();
        updateDomainCompatBadgeUi(otherProvider);
      }
    });
  }

  bindDomainManager("r2", r2DomainSelect, r2DomainAddBtn, r2DomainDeleteBtn, r2DomainAddForm, r2DomainNewInput, r2DomainNewSaveBtn, r2DomainNewCancelBtn, "R2 ");
  bindDomainManager("filebase", filebaseDomainSelect, filebaseDomainAddBtn, filebaseDomainDeleteBtn, filebaseDomainAddForm, filebaseDomainNewInput, filebaseDomainNewSaveBtn, filebaseDomainNewCancelBtn, "Filebase ");
  bindDomainTestButton("r2", r2DomainTestBtn);
  bindDomainTestButton("filebase", filebaseDomainTestBtn);
  bindDomainMirrorCheckbox("r2", r2DomainMirrorCheck);
  bindDomainMirrorCheckbox("filebase", filebaseDomainMirrorCheck);

  return { updateDomainCompatBadgeUi, verifyDomainCompatLayer };
}
