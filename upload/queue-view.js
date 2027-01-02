import { attachJxlPreviewFallback } from "../media/jxl-preview.js";
import { formatBytes, downloadUrl } from "../media/archive.js";
import { escapeHtml, safeMediaUrl } from "../security/presentation.js";
import { copyToClipboard } from "../ui/dialogs.js";
import { i18nDict } from "../ui/i18n.js";
import { openCivitaiIntent } from "../ui/url-palette.js";
import { canUseCivitaiPostIntent, projectedFinalUploadMedia } from "../ui/civitai-capability.js";

export function createQueueView(deps) {
  const {
    uploadState,
    fileList,
    dropzone,
    convertDownloadButton,
    uploadButton,
    uploadProviderSelect,
    enableZipCheck,
    fileCount,
    getUploadDestinationBusy,
    setUploadDestinationBusy,
    getUploadUiLocked,
    getAppLanguage,
    getConversionMode,
    isConversionEnabled,
    isFilenameChanged,
    isConversionCacheValid,
    isFilebaseConfigured,
    isR2Configured,
    hasAdminAccess,
    getSelectedDeliveryUrl,
    createComfyBadgeHtml,
    convertImage,
    uploadImage,
    registerKvCid,
    requestUploadDestination,
    resolveAutoUploadProvider,
    switchUrlDomain,
    renderCurrentStoragePage,
    setUiLock,
    updateRenamePreview,
    copyAllPromptsBtn,
  } = deps;

function render() {
  const r2Ok = isR2Configured();
  const fbOk = isFilebaseConfigured();
  const hasFiles = uploadState.getFiles().length > 0;
  if (fileCount) fileCount.textContent = `${uploadState.getFiles().length}件`;

  const isConvertOn = isConversionEnabled();
  const isRenameOn = isFilenameChanged();
  const isZipOn = enableZipCheck?.checked ?? false;
  const canProcessLocal = isConvertOn || isRenameOn || isZipOn;

  if (convertDownloadButton) {
    convertDownloadButton.disabled = !hasFiles || !canProcessLocal;
    convertDownloadButton.title = (!canProcessLocal && hasFiles)
      ? "画像変換・リネーム・ZIPまとめ保存がすべてオフのためダウンロード無効"
      : "";
  }
  if (uploadButton) uploadButton.disabled = getUploadUiLocked() || !hasFiles;

  if (dropzone) {
    dropzone.classList.toggle("has-files", hasFiles);
  }

  updateRenamePreview();

  if (fileList) {
    fileList.innerHTML = "";
    const lang = getAppLanguage();
    const dict = i18nDict[lang] || i18nDict.ja;

    uploadState.getFiles().forEach((file, index) => {
      try {
        const result = uploadState.getResults()[index];
        const item = document.createElement("article");
        item.className = "file-item unified-file-card";
        item.dataset.index = index;

        const originalExt = file.name ? file.name.split('.').pop().toLowerCase() : "";

        let previewSrc = "";
        if (result && result.previewUrl) {
          previewSrc = result.previewUrl;
        } else if ((file.type && file.type.startsWith("image/")) || originalExt === "jxl") {
          previewSrc = URL.createObjectURL(file);
        }

        const displayName = result ? result.name : file.name;
        const duplicateNoticeHtml = result?.duplicateOf
          ? `<div class="duplicate-upload-note" style="margin-top: 4px; font-size: 10.5px; color: #a5b4fc; line-height: 1.35;">♻️ 同一内容を検出: 再アップロードせず「${escapeHtml(result.duplicateOf)}」の別名URLを作成しました</div>`
          : "";

        let metaHtml = "";
        if (result && result.size) {
          if (result.isNonImage || !isConvertOn) {
            metaHtml = `${formatBytes(result.size)} · <span style="color: var(--muted);">${escapeHtml(dict.nonConverted || "非変換")}</span>`;
          } else {
            const diff = file.size - result.size;
            const savedRate = file.size ? Math.round((diff / file.size) * 100) : 0;
            let rateText = "";
            if (savedRate > 0) {
              rateText = `<span style="color: #22c55e; font-weight: bold;">${savedRate}% 削減</span>`;
            } else if (savedRate < 0) {
              rateText = `<span style="color: #f87171; font-weight: bold;">${Math.abs(savedRate)}% 増加</span>`;
            } else {
              rateText = `<span style="color: var(--muted);">±0%</span>`;
            }
            metaHtml = `${formatBytes(file.size)} ➔ <strong style="color: #fff;">${formatBytes(result.size)}</strong> (${rateText})`;
          }
        } else {
          metaHtml = `${formatBytes(file.size)} · <span style="color: var(--muted);">${escapeHtml(dict.statusWaiting || "待機中")}</span>`;
        }

        const hasPromptDetails = Boolean(file.metaStatus?.promptDetails?.prompt);
        const promptBtnHtml = hasPromptDetails
          ? `<button type="button" class="ghost-button copy-prompt-btn" data-index="${index}" style="height: 28px; font-size: 11px; padding: 0 8px; color: #fbbf24; border-color: rgba(251, 191, 36, 0.4); display: inline-flex; align-items: center; gap: 3px;" title="AIプロンプトをコピー">📝 ${escapeHtml(dict.copyPrompt || "プロンプトコピー")}</button>`
          : "";

        item.innerHTML = `
          <div class="card-thumb-area">
            ${previewSrc ? `<img class="thumb" src="${escapeHtml(safeMediaUrl(previewSrc))}" alt="" loading="lazy">` : `<div class="thumb format-badge">${escapeHtml(originalExt.toUpperCase() || "FILE")}</div>`}
          </div>
          <div class="card-main-area">
            <div class="card-title-row">
              <span class="file-name" title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</span>
            </div>
            <div class="card-meta-row">
              ${metaHtml}
            </div>
            ${createComfyBadgeHtml(file, result)}
            ${duplicateNoticeHtml}
          </div>
          <div class="card-actions-area item-actions-col" style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-left: auto;">
            ${promptBtnHtml}
            ${createCardActionHtml(file, result, index)}
            <button type="button" class="ghost-button delete-button danger-button" data-index="${index}" aria-label="削除" title="一覧から削除" style="min-width: 28px; height: 28px; padding: 0 6px; font-size: 14px; line-height: 1;">&times;</button>
          </div>
        `;
        fileList.append(item);
        const previewImage = item.querySelector("img.thumb");
        const previewExt = displayName.split(".").pop().toLowerCase();
        if (previewImage && previewExt === "jxl") {
          attachJxlPreviewFallback(previewImage, { onFailure: image => {
            const placeholder = document.createElement("div");
            placeholder.className = "thumb format-badge";
            placeholder.textContent = "JXL";
            image.replaceWith(placeholder);
          } });
        }
      } catch (err) {
        safeConsole.error("Card render error:", err);
      }
    });

    const totalPrompts = uploadState.getFiles().filter(f => f.metaStatus?.promptDetails?.prompt).length;
    if (copyAllPromptsBtn) {
      if (totalPrompts > 0) {
        copyAllPromptsBtn.style.display = "inline-flex";
        copyAllPromptsBtn.textContent = `📝 ${dict.copyAllPrompts || "プロンプト一括コピー"} (${totalPrompts})`;
      } else {
        copyAllPromptsBtn.style.display = "none";
      }
    }
  }
}

function createCardActionHtml(file, result, index) {
  const lang = getAppLanguage();
  const dict = i18nDict[lang] || i18nDict.ja;

  const isConvertOn = isConversionEnabled();
  const isRenameOn = isFilenameChanged();
  const canProcessLocal = isConvertOn || isRenameOn;
  const r2Ok = isR2Configured();
  const fbOk = isFilebaseConfigured();
  const upOk = r2Ok || fbOk;

  const dlBtnDisabled = (!canProcessLocal && !result) ? "disabled" : "";
  const dlBtnTitle = (!canProcessLocal && !result)
    ? "変換・リネームが両方オフのためダウンロード無効"
    : "ダウンロード";

  if (result && result.isUploading) {
    const pName = result.uploadingProvider === "filebase" ? "IPFS" : "R2";
    return `<span class="status-text saving" style="font-size: 11px;">${pName} UP中...</span>`;
  }

  const canUseCivitai = canUseCivitaiPostIntent(projectedFinalUploadMedia(file, result, getConversionMode()));
  const isProtected = Boolean(file.hasPassword || result?.hasPassword);
  const civitaiOk = upOk && canUseCivitai && !isProtected;
  const civitaiStyle = civitaiOk
    ? "color: #38bdf8; border-color: rgba(56, 189, 248, 0.4); font-size: 11px; padding: 0 8px; height: 28px;"
    : "opacity: 0.35; font-size: 11px; padding: 0 8px; height: 28px; cursor: not-allowed;";
  let civitaiBtnTitle = "リネームを無視して変換・5分間だけ一時保存し、Civitaiの投稿画面を開く";
  if (!upOk) civitaiBtnTitle = "ストレージ未接続のためCivitai連携不可";
  else if (isProtected) civitaiBtnTitle = "パスワード保護中のファイルはCivitai連携不可";

  if (result && result.isUploaded) {
    const isFb = result.uploadedProvider === "filebase";
    const deliveryUrl = getSelectedDeliveryUrl(result);
    const badgeHtml = isFb
      ? `<span style="font-size: 9.5px; font-weight: 700; color: #38bdf8; background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.4); padding: 1px 5px; border-radius: 4px;">🪐 IPFS</span>`
      : `<span style="font-size: 9.5px; font-weight: 700; color: #fb923c; background: rgba(249, 115, 22, 0.15); border: 1px solid rgba(249, 115, 22, 0.4); padding: 1px 5px; border-radius: 4px;">⚡ R2</span>`;

    const pwdBadge = result.hasPassword
      ? `<span class="password-badge" style="font-size: 9.5px; font-weight: 600; color: #818cf8; background: rgba(99, 102, 241, 0.15); border: 1px solid rgba(99, 102, 241, 0.3); padding: 1px 5px; border-radius: 4px;" title="パスワード保護中">🔒 保護</span>`
      : "";

    return `
      ${badgeHtml}
      ${pwdBadge}
      <input type="text" class="url-output" value="${escapeHtml(deliveryUrl)}" readonly style="width: 140px; font-size: 11px; height: 28px; padding: 0 6px; background: rgba(0,0,0,0.3); border: 1px solid rgba(56,189,248,0.4); color: #38bdf8; border-radius: 4px;" title="クリックで全選択＆コピー">
      <button type="button" class="ghost-button copy-button" style="font-size: 11px; padding: 0 8px; height: 28px;">${escapeHtml(dict.copyUrl || "コピー")}</button>
      <button type="button" class="ghost-button download-single-btn" data-index="${index}" style="font-size: 11px; padding: 0 8px; height: 28px;" title="${dlBtnTitle}" ${dlBtnDisabled}>📥 DL</button>
      ${canUseCivitai ? `<button type="button" class="ghost-button civitai-post-btn" data-index="${index}" data-url="${escapeHtml(deliveryUrl)}" data-name="${escapeHtml(result.name)}" style="${civitaiStyle}" title="${civitaiBtnTitle}" ${civitaiOk ? '' : 'disabled'}>🎨 Civitai</button>` : ""}
    `;
  }

  // The single upload action uses the explicit destination selector.
  return `
    <button type="button" class="ghost-button download-single-btn" data-index="${index}" style="font-size: 11px; padding: 0 8px; height: 28px;" title="${dlBtnTitle}" ${dlBtnDisabled}>📥 DL</button>
    <button type="button" class="ghost-button upload-single-btn" data-index="${index}" style="font-size: 11px; padding: 0 8px; height: 28px;" title="${escapeHtml(dict.uploadAction)}" ${getUploadUiLocked() ? 'disabled' : ''}>${escapeHtml(dict.uploadAction)}</button>
    ${canUseCivitai ? `<button type="button" class="ghost-button civitai-post-btn" data-index="${index}" style="${civitaiStyle}" title="${civitaiBtnTitle}" ${civitaiOk ? '' : 'disabled'}>🎨 Civitai</button>` : ""}
  `;
}

copyAllPromptsBtn?.addEventListener("click", async () => {
  const promptList = uploadState.getFiles()
    .filter(f => f?.metaStatus?.promptDetails?.prompt)
    .map(f => {
      const p = f.metaStatus.promptDetails;
      let text = `【${f.name}】\n${p.prompt}`;
      if (p.negativePrompt) text += `\nNegative prompt: ${p.negativePrompt}`;
      if (p.params) text += `\n${p.params}`;
      return text;
    });
  if (promptList.length > 0) {
    const textToCopy = promptList.join("\n\n" + "=".repeat(30) + "\n\n");
    await copyToClipboard(textToCopy, copyAllPromptsBtn, "📋 全プロンプトコピー完了!");
  }
});

// ファイルリストイベント委譲
fileList?.addEventListener("click", async (event) => {
  const target = event.target;
  if (target.matches("input.url-output")) { target.select(); return; }
  const card = target.closest(".unified-file-card");
  if (!card) return;

  const index = Number(target.dataset.index ?? card.dataset.index);

  // 0. プロンプト個別コピーボタン
  const promptBtn = target.closest(".copy-prompt-btn");
  if (promptBtn) {
    const idx = Number(promptBtn.dataset.index ?? card.dataset.index);
    const f = uploadState.getFiles()[idx];
    const p = f?.metaStatus?.promptDetails;
    if (p && p.prompt) {
      let copyText = p.prompt;
      if (p.negativePrompt) copyText += `\nNegative prompt: ${p.negativePrompt}`;
      await copyToClipboard(copyText, promptBtn, "📋 コピー完了!");
    }
    return;
  }

  // 1. 削除ボタン
  if (target.classList.contains("delete-button")) {
    if (!isNaN(index) && index >= 0 && index < uploadState.getFiles().length) {
      const removedResult = uploadState.getResults()[index];
      if (removedResult) {
        if (removedResult.url) URL.revokeObjectURL(removedResult.url);
        if (removedResult.previewUrl) URL.revokeObjectURL(removedResult.previewUrl);
      }
      uploadState.removeAt(index);
      render();
    }
    return;
  }

  // 2. 単体ダウンロード
  if (target.classList.contains("download-single-btn")) {
    if (isNaN(index) || index < 0 || index >= uploadState.getFiles().length) return;
    const file = uploadState.getFiles()[index];
    let result = uploadState.getResults()[index];

    target.disabled = true;
    target.textContent = "...";
    try {
      if (!result || !isConversionCacheValid()) {
        if (result && result.url) URL.revokeObjectURL(result.url);
        if (result && result.previewUrl) URL.revokeObjectURL(result.previewUrl);
        result = await convertImage(file, index);
        uploadState.setResult(index, result);
      }
      downloadUrl(result.url, result.name);
    } catch (e) {
      safeConsole.error(e);
      alert("ダウンロードに失敗しました: " + e.message);
    } finally {
      target.disabled = false;
      target.textContent = "📥 DL";
      render();
    }
    return;
  }

  // 3. 単体アップロード (☁️ UP: BYOC準拠・選択中ストレージへ自動アップロード)
  if (target.classList.contains("upload-single-btn")) {
    if (isNaN(index) || index < 0 || index >= uploadState.getFiles().length) return;
    if (getUploadDestinationBusy()) return;
    setUploadDestinationBusy(true);
    const file = uploadState.getFiles()[index];
    let result = uploadState.getResults()[index];

    target.disabled = true;
    target.textContent = "UP中...";
    try {
      setUiLock(true);
      const rawProvider = uploadProviderSelect?.value || "r2";
      const targetProvider = rawProvider === "auto" ? resolveAutoUploadProvider(file) : rawProvider;
      const destination = await requestUploadDestination(targetProvider);
      if (!destination) return;
      setUiLock(true);
      if (!result || !isConversionCacheValid()) {
        if (result && result.url) URL.revokeObjectURL(result.url);
        if (result && result.previewUrl) URL.revokeObjectURL(result.previewUrl);
        result = await convertImage(file, index);
        uploadState.setResult(index, result);
      }
      const success = await uploadImage(result, destination.provider, null, { deliveryDomain: destination.domain });
      if (success) {
        renderCurrentStoragePage();
      }
    } catch (e) {
      safeConsole.error(e);
      alert("アップロードに失敗しました: " + e.message);
    } finally {
      setUploadDestinationBusy(false);
      setUiLock(false);
      render();
    }
    return;
  }

  // 3.5 Civitai 転送
  if (target.classList.contains("civitai-post-btn")) {
    if (isNaN(index) || index < 0 || index >= uploadState.getFiles().length) return;
    const file = uploadState.getFiles()[index];
    let result = uploadState.getResults()[index];

    // すでにアップロード済みの場合は直接開く
    if (result && result.isUploaded && result.proxyUrl) {
      openCivitaiIntent(result.proxyUrl, result.name);
      return;
    }

    // 🛡️ ポップアップブロック回避：クリック直後に空タブを先行オープン
    let preloadWindow = null;
    try {
      preloadWindow = window.open("about:blank", "_blank");
      if (preloadWindow) {
        preloadWindow.document.write(`
          <!DOCTYPE html>
          <html>
          <head><meta charset="utf-8"><title>🎨 Civitai 転送準備中...</title></head>
          <body style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;background:#0f172a;color:#f8fafc;text-align:center;padding:20px;">
            <div style="font-size:42px;margin-bottom:16px;">🎨</div>
            <h2 style="margin:0 0 8px 0;font-size:20px;font-weight:700;">Civitai 転送準備中...</h2>
            <p style="margin:0;color:#94a3b8;font-size:14px;max-width:380px;line-height:1.5;">画像を高速変換＆アップロードしています。<br>完了後に自動で Civitai の投稿画面が開きます。</p>
          </body>
          </html>
        `);
      }
    } catch (e) {
      safeConsole.warn("Preload window failed:", e);
    }

    target.disabled = true;
    target.textContent = "転送準備中...";
    try {
      if (!result || !isConversionCacheValid()) {
        if (result && result.url) URL.revokeObjectURL(result.url);
        if (result && result.previewUrl) URL.revokeObjectURL(result.previewUrl);
        result = await convertImage(file, index);
        uploadState.setResult(index, result);
      }
      const targetProvider = isR2Configured() ? "r2" : "filebase";
      const success = await uploadImage(result, targetProvider, null, {
        // Civitai は intent を開いた時点でメディアを取り込むため、ここは共有用ではなく短期の踏み台にする。
        ttlSeconds: 5 * 60,
        civitaiTemporary: true,
      });
      if (success && result.proxyUrl) {
        renderCurrentStoragePage();
        openCivitaiIntent(result.proxyUrl, result.name, preloadWindow);
      } else {
        if (preloadWindow && !preloadWindow.closed) preloadWindow.close();
      }
    } catch (e) {
      safeConsole.error(e);
      if (preloadWindow && !preloadWindow.closed) preloadWindow.close();
      alert("Civitai 転送準備に失敗しました: " + e.message);
    } finally {
      render();
    }
    return;
  }

  // 4. URL コピー
  const copyBtn = target.closest(".copy-button");
  if (copyBtn) {
    const inputEl = card.querySelector(".url-output");
    const result = uploadState.getResults()[index];
    // 共有URLは常に選択中の配信ドメインとファイル名で構築する。CIDを含む
    // 内部リレーURLや、アップロード時に残った古いドメインはコピーしない。
    let urlToCopy = getSelectedDeliveryUrl(result) || inputEl?.value?.trim() || result?.proxyUrl || "";

    if (inputEl) {
      inputEl.value = urlToCopy;
      inputEl.select();
    }
    if (result && urlToCopy) result.proxyUrl = urlToCopy;
    await copyToClipboard(urlToCopy, copyBtn);
    return;
  }
});

// 🌐 変換結果カード内のドメイン着せ替えセレクト変更
fileList?.addEventListener("change", (e) => {
  if (e.target.classList.contains("result-card-domain-select")) {
    const card = e.target.closest(".unified-file-card");
    const index = Number(card?.dataset?.index);
    const newDomain = e.target.value;
    const inputEl = card?.querySelector(".url-output");
    const result = uploadState.getResults()[index];

    if (inputEl && newDomain) {
      const updatedUrl = switchUrlDomain(inputEl.value, newDomain);
      inputEl.value = updatedUrl;
      if (result) result.proxyUrl = updatedUrl;
      // Civitai ボタンの URL も更新
      const civitaiBtn = card?.querySelector(".civitai-post-btn");
      if (civitaiBtn) civitaiBtn.dataset.url = updatedUrl;

      // 🌐 [INV-PEER-LINKS-EQUIVALENT] KV台帳に登録済みの場合は allowedHost も非同期で自動更新（host:filename キーで照会）
      if (result && result.name && hasAdminAccess()) {
        registerKvCid(
          result.kvKey || result.name,
          result.ipfsCid || "",
          result.size || 0,
          result.mime || "",
          result.name,
          result.password || "",
          null,
          result.ttl || 0,
          result.expiresAt || null,
          false,
          null,
          newDomain
        ).catch(err => safeConsole.warn("Failed to update allowedHost on domain change:", err));
      }
    }
  }
});

// 🌐 R2/Filebaseファイル一覧カード内のイベント処理（TTL変更など）

  return { render, createCardActionHtml };
}
