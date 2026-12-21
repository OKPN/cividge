import { GATEWAY_REGION_LABELS, gatewayRegionLabel, gatewayEditorSummary, normalizeGatewayEndpoint, normalizeGatewaySettings } from "../ipfs-gateway.js";
import { showCustomAlert } from "./dialogs.js";

export function createGatewaySettings(deps) {
  const {
    getGatewayDraft,
    setGatewayDraft,
    setGatewayDraftSaved,
    getGatewayDraftSaved,
    gatewayConfigRequest,
    getAppLanguage,
    hasAdminAccess,
    i18nDict,
    publicGatewayAdd,
    publicGatewayList,
    publicGatewayLoad,
    publicGatewayMode,
    publicGatewayRegion,
    publicGatewaySave,
    publicGatewaySelected,
    publicGatewayStatus,
    publicGatewayUrl,
  } = deps;
  const gatewayState = {
    get draft() { return getGatewayDraft(); },
    set draft(v) { setGatewayDraft(v); },
    get saved() { return getGatewayDraftSaved(); },
    set saved(v) { setGatewayDraftSaved(v); },
  };
function updateGatewayDraft(settings) {
  gatewayState.draft = normalizeGatewaySettings(settings);
  gatewayState.saved = false;
  renderGatewaySettings();
}

function renderGatewaySettings() {
  if (!publicGatewayMode || !publicGatewaySelected || !publicGatewayList) return;
  const settings = gatewayState.draft;
  const isEn = getAppLanguage() === "en";
  const summary = document.querySelector("#publicGatewaySummary");
  if (summary) summary.textContent = gatewayEditorSummary(settings, gatewayState.saved, getAppLanguage());
  if (publicGatewayStatus) publicGatewayStatus.textContent = gatewayState.saved
    ? (isEn ? "Worker setting loaded/saved. Changes may take time to reach all regions." : "Worker設定を読込・保存済み。全地域への反映には時間がかかる場合があります。")
    : (isEn ? "Draft only. Save to apply to delivery." : "編集中。配信へ反映するには保存してください。");
  publicGatewayMode.value = settings.mode;
  const addingRegion = publicGatewayRegion.value || "global";
  publicGatewayRegion.replaceChildren(...Object.keys(GATEWAY_REGION_LABELS).map(region =>
    new Option(gatewayRegionLabel(region, getAppLanguage()), region)));
  publicGatewayRegion.value = addingRegion;
  publicGatewaySelected.replaceChildren();
  for (const endpoint of settings.endpoints) {
    const option = new Option(`${gatewayRegionLabel(endpoint.region, getAppLanguage())} · ${endpoint.url}${endpoint.enabled ? "" : " (off)"}`, endpoint.url);
    option.disabled = !endpoint.enabled;
    publicGatewaySelected.add(option);
  }
  publicGatewaySelected.value = settings.selectedUrl;
  publicGatewaySelected.disabled = settings.mode !== "manual" || !settings.endpoints.some(item => item.enabled);

  publicGatewayList.replaceChildren();
  if (!settings.endpoints.length) {
    const empty = document.createElement("span");
    empty.textContent = isEn ? "No public Gateway is configured." : "公開Gatewayが設定されていません。";
    publicGatewayList.append(empty);
  }
  for (const endpoint of settings.endpoints) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:7px;flex-wrap:wrap";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = endpoint.enabled;
    toggle.setAttribute("aria-label", `${endpoint.url} enabled`);
    toggle.addEventListener("change", () => {
      const current = structuredClone(gatewayState.draft);
      const entry = current.endpoints.find(item => item.url === endpoint.url);
      if (entry) entry.enabled = toggle.checked;
      if (!current.endpoints.some(item => item.enabled && item.url === current.selectedUrl)) {
        current.selectedUrl = current.endpoints.find(item => item.enabled)?.url || "";
      }
      updateGatewayDraft(current);
    });
    const label = document.createElement("span");
    label.textContent = endpoint.url;
    label.style.cssText = "overflow-wrap:anywhere;flex:1";
    const regionSelect = document.createElement("select");
    regionSelect.setAttribute("aria-label", `${endpoint.url} region`);
    for (const region of Object.keys(GATEWAY_REGION_LABELS)) {
      regionSelect.add(new Option(gatewayRegionLabel(region, getAppLanguage()), region));
    }
    regionSelect.value = endpoint.region;
    regionSelect.addEventListener("change", () => {
      const current = structuredClone(gatewayState.draft);
      current.endpoints.find(item => item.url === endpoint.url).region = regionSelect.value;
      updateGatewayDraft(current);
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "ghost-button";
    remove.textContent = isEn ? "Remove" : "削除";
    remove.addEventListener("click", () => {
      const current = structuredClone(gatewayState.draft);
      current.endpoints = current.endpoints.filter(item => item.url !== endpoint.url);
      if (current.selectedUrl === endpoint.url) current.selectedUrl = current.endpoints.find(item => item.enabled)?.url || "";
      updateGatewayDraft(current);
    });
    row.append(toggle, label, regionSelect, remove);
    publicGatewayList.append(row);
  }
}

publicGatewayMode?.addEventListener("change", () => {
  const settings = structuredClone(gatewayState.draft);
  settings.mode = publicGatewayMode.value;
  if (settings.mode === "manual" && !settings.selectedUrl) settings.selectedUrl = settings.endpoints.find(item => item.enabled)?.url || "";
  updateGatewayDraft(settings);
});
publicGatewaySelected?.addEventListener("change", () => {
  const settings = structuredClone(gatewayState.draft);
  settings.selectedUrl = publicGatewaySelected.value;
  updateGatewayDraft(settings);
});
publicGatewayAdd?.addEventListener("click", async () => {
  try {
    const endpoint = normalizeGatewayEndpoint(publicGatewayUrl.value, publicGatewayRegion.value);
    const settings = structuredClone(gatewayState.draft);
    if (settings.endpoints.some(item => item.url === endpoint.url)) throw new Error("Gateway is already registered");
    settings.endpoints.push(endpoint);
    if (!settings.selectedUrl) settings.selectedUrl = endpoint.url;
    updateGatewayDraft(settings);
    publicGatewayUrl.value = "";
  } catch (error) {
    await showCustomAlert(error.message, "IPFS Public Gateway");
  }
});

publicGatewayLoad?.addEventListener("click", async () => {
  try {
    gatewayState.draft = normalizeGatewaySettings(await gatewayConfigRequest("GET"));
    gatewayState.saved = true;
    renderGatewaySettings();
  } catch (error) {
    await showCustomAlert(error.message, "IPFS Public Gateway");
  }
});
publicGatewaySave?.addEventListener("click", async () => {
  try {
    gatewayState.draft = normalizeGatewaySettings(await gatewayConfigRequest("PUT", gatewayState.draft));
    gatewayState.saved = true;
    renderGatewaySettings();
  } catch (error) {
    await showCustomAlert(error.message, "IPFS Public Gateway");
  }
});

  return { updateGatewayDraft, renderGatewaySettings };
}
