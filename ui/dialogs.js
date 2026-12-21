import { safeConsole } from "../security/diagnostics.js";

export async function copyToClipboard(text, button = null) {
  if (!text) {
    if (button) {
      const orig = button.textContent;
      button.textContent = "URLなし";
      button.classList.add("danger-button");
      setTimeout(() => {
        button.textContent = orig;
        button.classList.remove("danger-button");
      }, 1500);
    }
    return false;
  }
  let copied = false;
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch (err) {
    safeConsole.warn("navigator.clipboard failed, trying execCommand fallback:", err);
  }

  if (!copied) {
    try {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.top = "-9999px";
      textArea.style.left = "-9999px";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      copied = document.execCommand("copy");
      document.body.removeChild(textArea);
    } catch (fallbackErr) {
      safeConsole.error("execCommand copy failed:", fallbackErr);
    }
  }

  if (button) {
    const orig = button.textContent;
    button.textContent = copied ? "コピー完了!" : "コピー失敗";
    button.classList.add(copied ? "good" : "danger-button");
    setTimeout(() => {
      button.textContent = orig;
      button.classList.remove("good", "danger-button");
    }, 1500);
  }
  return copied;
}

/**
 * 画面中央に表示するカスタム確認モーダル（ブラウザ最上部alert/confirmの代替）
 * @param {string} message - 表示メッセージ
 * @param {string} title - モーダル見出し
 * @param {string} okText - OKボタンのテキスト
 * @param {string} cancelText - キャンセルボタンのテキスト
 * @returns {Promise<boolean>} - OKならtrue、キャンセルならfalse
 */
export function showCustomConfirm(message, title = "確認", okText = "OK", cancelText = "キャンセル") {
  return new Promise((resolve) => {
    const modal = document.getElementById("centerAppModal");
    const titleEl = document.getElementById("centerAppModalTitle");
    const bodyEl = document.getElementById("centerAppModalBody");
    const okBtn = document.getElementById("centerAppModalOkBtn");
    const cancelBtn = document.getElementById("centerAppModalCancelBtn");

    if (!modal || !bodyEl || !okBtn || !cancelBtn) {
      resolve(confirm(message));
      return;
    }

    titleEl.textContent = title;
    bodyEl.textContent = message;
    bodyEl.style.whiteSpace = "pre-line";
    okBtn.textContent = okText;
    cancelBtn.textContent = cancelText;
    cancelBtn.style.display = "inline-flex";

    modal.style.display = "grid";

    const cleanup = (res) => {
      modal.style.display = "none";
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      modal.removeEventListener("click", onBackdrop);
      resolve(res);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };

    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    modal.addEventListener("click", onBackdrop);
  });
}

/**
 * 画面中央に表示するカスタム通知モーダル（OKボタンのみ）
 * @param {string} message - 表示メッセージ
 * @param {string} title - モーダル見出し
 * @returns {Promise<void>}
 */
export function showCustomAlert(message, title = "お知らせ") {
  return new Promise((resolve) => {
    const modal = document.getElementById("centerAppModal");
    const titleEl = document.getElementById("centerAppModalTitle");
    const bodyEl = document.getElementById("centerAppModalBody");
    const okBtn = document.getElementById("centerAppModalOkBtn");
    const cancelBtn = document.getElementById("centerAppModalCancelBtn");

    if (!modal || !bodyEl || !okBtn) {
      alert(message);
      resolve();
      return;
    }

    titleEl.textContent = title;
    bodyEl.textContent = message;
    okBtn.textContent = "OK";
    if (cancelBtn) cancelBtn.style.display = "none";

    modal.style.display = "grid";

    const cleanup = () => {
      modal.style.display = "none";
      okBtn.removeEventListener("click", onOk);
      modal.removeEventListener("click", onBackdrop);
      resolve();
    };

    const onOk = () => cleanup();
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup();
    };

    okBtn.addEventListener("click", onOk);
    modal.addEventListener("click", onBackdrop);
  });
}
