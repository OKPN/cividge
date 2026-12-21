import { attachJxlPreviewFallback } from "../media/jxl-preview.js";
import { safeConsole } from "../security/diagnostics.js";
import { i18nDict } from "./i18n.js";
import { copyToClipboard } from "./dialogs.js";

export function openCivitaiIntent(mediaUrl, title = "", existingWindow = null) {
  if (!mediaUrl) return;
  const intentUrl = `https://civitai.com/intent/post?mediaUrl=${encodeURIComponent(mediaUrl)}${title ? `&title=${encodeURIComponent(title)}` : ""}`;
  if (existingWindow && !existingWindow.closed) {
    try {
      existingWindow.location.href = intentUrl;
      return;
    } catch (e) {
      safeConsole.warn("Failed to redirect existing window:", e);
    }
  }
  window.open(intentUrl, "_blank", "noopener,noreferrer");
}

export function initUrlPalette(deps) {
  const {
    paletteList,
    composerTextarea,
    templateSelect,
    saveTemplateButton,
    deleteTemplateButton,
    insertUrlTagButton,
    clearComposerButton,
    copyComposerTextButton,
    defaultTemplates,
    loadTemplates,
    getSelectedR2Domain,
    getPaletteFiles,
    getCivitaiPaletteFiles,
    getAppLanguage,
  } = deps;

  // URL 生成ヘルパー
  function getPublicUrl(key) {
    const domain = getSelectedR2Domain();
    return domain ? `${domain.replace(/\/$/, "")}/${encodeURIComponent(key)}` : key;
  }

  // パレット描画
  function renderUrlPalette() {
    if (!paletteList) return;
    paletteList.innerHTML = "";

    const allPaletteFiles = [...getPaletteFiles(), ...getCivitaiPaletteFiles()];

    if (allPaletteFiles.length === 0) {
      paletteList.innerHTML = `<span style="font-size: 11px; color: var(--muted); padding: 8px;">R2 ストレージまたはCivitaiのメディアがありません。</span>`;
      return;
    }

    allPaletteFiles.forEach(file => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = file.isCivitai ? "palette-chip civitai-palette-chip" : "palette-chip";
      btn.dataset.url = file.url;
      btn.title = `${file.key} (クリックでURL挿入)`;
      btn.style.position = "relative";

      const ext = file.key ? file.key.split('.').pop().toLowerCase() : "";
      const isVideo = file.isVideo || ["mp4", "webm", "ogv", "mov", "m4v"].includes(ext);
      const isImage = !isVideo && (file.previewUrl || ["jpg", "jpeg", "png", "webp", "gif", "avif", "jxl"].includes(ext) || file.isCivitai);

      if (isVideo) {
        const video = document.createElement("video");
        video.src = `${file.url}#t=0.5`;
        video.preload = "metadata";
        video.muted = true;
        video.playsInline = true;
        video.setAttribute("referrerpolicy", "no-referrer");
        video.style.width = "100%";
        video.style.height = "100%";
        video.style.objectFit = "cover";
        video.style.pointerEvents = "none";
        btn.append(video);
      } else if (isImage) {
        const img = document.createElement("img");
        img.src = file.previewUrl || file.url;
        img.alt = "";
        img.loading = "lazy";
        img.setAttribute("referrerpolicy", "no-referrer");
        btn.append(img);
      } else {
        btn.className += " format-badge";
        btn.textContent = ext.toUpperCase() || "FILE";
      }

      if (file.isCivitai) {
        const badge = document.createElement("span");
        badge.className = "palette-chip-badge";
        badge.textContent = "🎨";
        btn.append(badge);
      }

      btn.addEventListener("click", () => {
        insertUrlToComposer(file.url);
      });

      paletteList.append(btn);
      if (isImage && ext === "jxl") {
        attachJxlPreviewFallback(btn.querySelector("img"), { onFailure: image => {
          image.remove();
          btn.classList.add("format-badge");
          btn.textContent = "JXL";
        } });
      }
    });
  }

  function insertUrlToComposer(url) {
    if (!composerTextarea) return;
    const text = composerTextarea.value;
    if (text.includes("{url}")) {
      const idx = text.indexOf("{url}");
      composerTextarea.value = text.replace("{url}", url);
      const newPos = idx + url.length;
      composerTextarea.focus();
      composerTextarea.setSelectionRange(newPos, newPos);
    } else {
      const start = composerTextarea.selectionStart;
      const end = composerTextarea.selectionEnd;
      const before = text.substring(0, start);
      const after = text.substring(end);

      composerTextarea.value = `${before}${url}\n${after}`;
      composerTextarea.focus();
      composerTextarea.selectionStart = composerTextarea.selectionEnd = start + url.length + 1;
    }
  }

  // テキスト作成支援のイベント
  templateSelect?.addEventListener("change", () => {
    const val = templateSelect.value;
    if (!val) {
      if (deleteTemplateButton) deleteTemplateButton.style.display = "none";
      return;
    }

    if (val === "__new__") {
      if (deleteTemplateButton) deleteTemplateButton.style.display = "none";
      return;
    }

    const selectedOpt = templateSelect.selectedOptions[0];
    if (selectedOpt && composerTextarea) {
      composerTextarea.value = selectedOpt.dataset.text || "";
    }

    const isDefault = Object.keys(defaultTemplates).includes(val);
    if (deleteTemplateButton) {
      deleteTemplateButton.style.display = isDefault ? "none" : "inline-flex";
    }
  });

  saveTemplateButton?.addEventListener("click", () => {
    const lang = getAppLanguage();
    const dict = i18nDict[lang] || i18nDict.ja;
    const text = composerTextarea?.value || "";

    if (!text.trim()) {
      alert(dict.promptEmptyNotice);
      return;
    }

    const name = prompt(dict.promptNameInput);
    if (!name || !name.trim()) return;

    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem("composerTemplates") || "{}");
    } catch (e) {
      saved = {};
    }

    const key = "tpl_" + Date.now();
    saved[key] = { name: name.trim(), text };
    localStorage.setItem("composerTemplates", JSON.stringify(saved));
    loadTemplates(key);
    alert(dict.promptSaveSuccess.replace("{name}", name.trim()));
  });

  deleteTemplateButton?.addEventListener("click", () => {
    const lang = getAppLanguage();
    const dict = i18nDict[lang] || i18nDict.ja;
    const val = templateSelect?.value;
    if (!val || Object.keys(defaultTemplates).includes(val) || val === "__new__") return;

    const opt = templateSelect.selectedOptions[0];
    const name = opt ? opt.textContent : "";

    if (!confirm(dict.promptDeleteConfirm.replace("{name}", name))) return;

    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem("composerTemplates") || "{}");
    } catch (e) {
      saved = {};
    }

    delete saved[val];
    localStorage.setItem("composerTemplates", JSON.stringify(saved));
    loadTemplates();
  });

  insertUrlTagButton?.addEventListener("click", () => {
    if (!composerTextarea) return;
    const start = composerTextarea.selectionStart ?? composerTextarea.value.length;
    const end = composerTextarea.selectionEnd ?? composerTextarea.value.length;
    const text = composerTextarea.value;
    const insertText = "{url}";
    composerTextarea.value = text.substring(0, start) + insertText + text.substring(end);
    composerTextarea.focus();
    const nextPos = start + insertText.length;
    composerTextarea.setSelectionRange(nextPos, nextPos);
  });

  clearComposerButton?.addEventListener("click", () => {
    if (composerTextarea) composerTextarea.value = "";
  });

  copyComposerTextButton?.addEventListener("click", async () => {
    if (!composerTextarea) return;
    await copyToClipboard(composerTextarea.value, copyComposerTextButton);
  });

  return { getPublicUrl, renderUrlPalette, insertUrlToComposer };
}
