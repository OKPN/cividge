import { escapeHtml } from "../security/presentation.js";
import { loadLedgerFromLocalStorage } from "../managed/managed-cache.js";
import { getDomainCompatInfo } from "./domains.js";

export function createDomainHelpers(deps) {
  const {
    managedController,
    normalizeDeliveryProvider,
    getR2DomainList,
    getSelectedR2Domain,
    getAppLanguage,
    getStorageListLabels,
    r2DomainSelect,
    filebaseDomainSelect,
    quickDomainSelect,
    uploadProviderSelect,
    r2DomainDeleteBtn,
    filebaseDomainDeleteBtn,
    updateR2CompatibilityUi,
    updateFilebaseCompatibilityUi,
    updateDomainCompatBadgeUi,
  } = deps;
function normalizeHttpsOrigin(value) {
  try {
    const parsed = new URL((value || "").trim());
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) return "";
    if (parsed.pathname !== "/" || parsed.search || parsed.hash) return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

function getPublicDeliveryBase(provider = managedController.getActiveProvider(), canonicalBase = "") {
  const storageProvider = normalizeDeliveryProvider(provider);
  const canonical = normalizeHttpsOrigin(canonicalBase || getSelectedR2Domain(storageProvider));
  return canonical || (typeof window !== "undefined" ? window.location.origin.replace(/\/$/, "") : "");
}

function getPublicDeliveryUrl(name, provider = managedController.getActiveProvider(), canonicalBase = "") {
  if (!name) return "";
  const baseDomain = getPublicDeliveryBase(provider, canonicalBase);
  return baseDomain ? `${baseDomain}/${encodeURIComponent(name)}` : "";
}

// CID は内部の配信解決用メタデータであり、共有・コピーする URL には含めない。
// Filebase の静的互換レイヤーを有効にした場合だけ、公開側の origin を差し替える。
function getSelectedDeliveryUrl(result) {
  if (!result?.name) return "";
  const provider = result?.uploadedProvider === "filebase" ? "filebase" : "r2";
  return getPublicDeliveryUrl(result.name, provider);
}

// 🌐 各ファイルカード専用の固定配信ドメイン管理（プルダウン変更や他ファイル操作で絶対に釣られない完全独立）
function getFileStoredDomain(itemKey, itemDisplayName, rawAllowedHost) {
  // 1. rawKey に host:filename があればそのホストを絶対優先
  if (itemKey && itemKey.indexOf(":") > 0 && !itemKey.startsWith("blob_")) {
    const host = itemKey.split(":")[0].trim();
    if (host) return host.startsWith("http") ? host : `https://${host}`;
  }
  // 2. メタデータの allowedHost / d があれば絶対優先
  if (rawAllowedHost) {
    const host = rawAllowedHost.split(",")[0].trim();
    if (host) return host.startsWith("http") ? host : `https://${host}`;
  }
  // 3. ローカルに保存されている各カード固有キー（itemKey）の固定ドメイン
  try {
    const map = JSON.parse(localStorage.getItem("fileDomainMap") || "{}");
    if (itemKey && map[itemKey]) return map[itemKey];
  } catch (e) {}

  // 4. メタデータも固有キーも存在しない未設定アイテムのみ、現在選択されている配信ドメインを適用
  const current = getSelectedR2Domain();
  if (current) {
    return current;
  }

  return typeof window !== "undefined" ? window.location.origin : "";
}

function setFileStoredDomain(key, domain) {
  if (!key || !domain) return;
  try {
    const map = JSON.parse(localStorage.getItem("fileDomainMap") || "{}");
    map[key] = domain;
    localStorage.setItem("fileDomainMap", JSON.stringify(map));
  } catch (e) {}
}

// 🌐 各ファイルカード用の固定配信ドメインバッジ ＋ 別ドメイン追加（＋）ボタンHTML生成
function createCardDomainBadgeHtml(currentUrl, extraClass = "") {
  let currentDomain = "";
  try {
    currentDomain = new URL(currentUrl).hostname;
  } catch (e) {
    currentDomain = getSelectedR2Domain() ? new URL(getSelectedR2Domain()).hostname : "未設定";
  }

  let icon = "🌐 ";
  if (getDomainCompatInfo(currentDomain ? `https://${currentDomain}` : "").mode === "static_relay") icon = "⚡ ";
  else if (currentDomain.includes(".r2.dev")) icon = "📦 ";

  let clean = currentDomain;
  if (clean.length > 22) clean = clean.slice(0, 20) + "..";

  return `
    <div class="card-domain-badge-wrapper ${extraClass}" style="display: inline-flex; align-items: center; gap: 4px;">
      <button type="button" class="card-domain-badge copy-card-url-btn" data-url="${escapeHtml(currentUrl)}" title="クリックして配信 URL をコピー：${escapeHtml(currentUrl)}" style="height: 28px; font-size: 11px; max-width: 150px; background: rgba(56, 189, 248, 0.12); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 4px; padding: 0 7px; display: inline-flex; align-items: center; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;" target="_blank" rel="noopener noreferrer" href="${escapeHtml(currentUrl)}">
        ${icon}${escapeHtml(clean)}
      </button>
      <button type="button" class="ghost-button add-domain-alias-btn" title="このファイルの配信ドメインを増やして別カードを作成（同一CID）" style="height: 28px; width: 28px; min-width: 28px; padding: 0; font-size: 14px; font-weight: bold; color: #38bdf8; border-color: rgba(56, 189, 248, 0.4); display: inline-flex; align-items: center; justify-content: center; border-radius: 4px;">＋</button>
    </div>
  `;
}

// ⏳ 各ファイルカード用の有効期限プルダウンHTML生成（初期状態: 0 = 削除しない）
function createCardTtlSelectHtml(expiresAt = null, extraClass = "") {
  const labels = getStorageListLabels();
  const isEnglish = getAppLanguage() === "en";
  // 現在の残り秒数を計算
  let activeValue = "0";
  if (expiresAt && Number(expiresAt) > Date.now()) {
    const diffSec = Math.round((Number(expiresAt) - Date.now()) / 1000);
    // 近いプリセットを特定、またはカスタム残時間として扱う
    if (diffSec <= 3600) activeValue = "3600";
    else if (diffSec <= 43200) activeValue = "43200";
    else if (diffSec <= 86400) activeValue = "86400";
    else if (diffSec <= 259200) activeValue = "259200";
    else activeValue = "604800";
  }

  const options = [
    { val: "0", label: labels.neverDelete },
    { val: "3600", label: isEnglish ? "⏳ Delete after 1 hour" : "⏳ 1時間後に削除" },
    { val: "43200", label: isEnglish ? "⏳ Delete after 12 hours" : "⏳ 12時間後に削除" },
    { val: "86400", label: isEnglish ? "⏳ Delete after 24 hours" : "⏳ 24時間後に削除" },
    { val: "259200", label: isEnglish ? "⏳ Delete after 3 days" : "⏳ 3日後に削除" },
    { val: "604800", label: isEnglish ? "⏳ Delete after 7 days" : "⏳ 7日後に削除" },
  ];

  let optionsHtml = "";
  options.forEach(opt => {
    const isSelected = (opt.val === activeValue) ? "selected" : "";
    optionsHtml += `<option value="${opt.val}" ${isSelected}>${opt.label}</option>`;
  });

  return `
    <select class="card-ttl-switcher ${extraClass}" title="${isEnglish ? "Set automatic deletion time" : "ファイルの自動削除期限を設定・変更する"}" style="height: 28px; font-size: 11px; max-width: 135px; background: rgba(0,0,0,0.4); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 4px; padding: 0 4px; outline: none; cursor: pointer;">
      ${optionsHtml}
    </select>
  `;
}

function renderR2DomainSelect() {
  const r2Domains = getR2DomainList("r2");
  const filebaseDomains = getR2DomainList("filebase");
  const selectedR2Domain = getSelectedR2Domain("r2");
  const selectedFilebaseDomain = getSelectedR2Domain("filebase");

  const populateSelect = (selectElem, domains, selectedDomain, emptyText) => {
    if (!selectElem) return;
    selectElem.innerHTML = "";
    if (domains.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = emptyText;
      selectElem.append(opt);
      return;
    }
    domains.forEach(domain => {
      const opt = document.createElement("option");
      opt.value = domain;
      let icon = "🌐 ";
      if (getDomainCompatInfo(domain).mode === "static_relay") {
        icon = "⚡ ";
      } else if (domain.includes(".r2.dev")) {
        icon = "📦 ";
      }
      opt.textContent = `${icon}${domain}`;
      if (domain === selectedDomain) opt.selected = true;
      selectElem.append(opt);
    });
  };

  const isEnglish = getAppLanguage() === "en";
  populateSelect(r2DomainSelect, r2Domains, selectedR2Domain, isEnglish ? "-- No R2 delivery domain (add with ＋) --" : "-- R2 配信ドメインが未登録です (＋から追加) --");
  populateSelect(filebaseDomainSelect, filebaseDomains, selectedFilebaseDomain, isEnglish ? "-- No Filebase delivery domain (add with ＋) --" : "-- Filebase 配信ドメインが未登録です (＋から追加) --");
  const uploadProvider = uploadProviderSelect?.value || "r2";
  if (quickDomainSelect) quickDomainSelect.disabled = false;
  if (uploadProvider === "auto") {
    const autoDomains = [...new Set([...r2Domains, ...filebaseDomains])];
    const savedAuto = localStorage.getItem("autoSelectedDomain") || "";
    const selectedAuto = autoDomains.includes(savedAuto)
      ? savedAuto
      : (selectedR2Domain || selectedFilebaseDomain || autoDomains[0] || "");
    populateSelect(quickDomainSelect, autoDomains, selectedAuto,
      isEnglish ? "-- Configure a delivery domain --" : "-- 配信ドメインを設定してください --");
  } else {
    populateSelect(quickDomainSelect, uploadProvider === "filebase" ? filebaseDomains : r2Domains,
      uploadProvider === "filebase" ? selectedFilebaseDomain : selectedR2Domain,
      isEnglish ? "-- Configure a delivery domain --" : "-- 配信ドメインを設定してください --");
  }

  if (r2DomainDeleteBtn) {
    r2DomainDeleteBtn.disabled = r2Domains.length === 0;
  }
  if (filebaseDomainDeleteBtn) filebaseDomainDeleteBtn.disabled = filebaseDomains.length === 0;
  updateR2CompatibilityUi();
  updateFilebaseCompatibilityUi();
  updateDomainCompatBadgeUi("r2");
  updateDomainCompatBadgeUi("filebase");
}


  return {
    normalizeHttpsOrigin,
    getPublicDeliveryBase,
    getPublicDeliveryUrl,
    getSelectedDeliveryUrl,
    getFileStoredDomain,
    setFileStoredDomain,
    createCardDomainBadgeHtml,
    createCardTtlSelectHtml,
    renderR2DomainSelect,
  };
}
