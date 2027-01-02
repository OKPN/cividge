import { tokenDigest } from "../security/diagnostics.js";
import { quotePosixShell, quotePowerShell } from "../security/presentation.js";
import { i18nDict } from "./i18n.js";
import { copyToClipboard, showCustomConfirm } from "./dialogs.js";

// --- 🚀 外部投稿 / Windows「送る」連携ロジック ---
export function initUploadApiSettings({
  getCustomKvWorkerUrl,
  getR2DomainList,
  getSelectedR2Domain,
  normalizeHttpsOrigin,
  getAppLanguage,
  r2DomainSelect,
  kvWorkerUrl,
}) {
  const uploadStorageSelect = document.querySelector("#uploadStorageSelect");
  const uploadReturnDomainSelect = document.querySelector("#uploadReturnDomainSelect");
  const uploadNamingRuleSelect = document.querySelector("#uploadNamingRuleSelect");
  const dedicatedUploadApiUrlInput = document.querySelector("#dedicatedUploadApiUrl");
  const uploadApiTokenInput = document.querySelector("#uploadApiToken");
  const uploadTokenNotice = document.querySelector("#uploadTokenNotice");
  const copyUploadApiUrlBtn = document.querySelector("#copyUploadApiUrlBtn");
  const copyCurlCmdBtn = document.querySelector("#copyCurlCmdBtn");
  const downloadSendToBatBtn = document.querySelector("#downloadSendToBatBtn");
  const downloadSharexBtn = document.querySelector("#downloadSharexBtn");

  // 外部投稿は、利用者自身が設定した Worker だけを対象にする。
  function getDedicatedUploadEndpoint() {
    const customWorkerUrl = getCustomKvWorkerUrl();
    if (!customWorkerUrl) return "";
    const baseDomain = customWorkerUrl.replace(/\/api\/cividge-kv\/?$/, "").replace(/\/$/, "");
    return `${baseDomain}/api/upload`;
  }

  // 選択中の投稿先ストレージ種別を取得 ("filebase" | "r2")
  function getSelectedUploadStorage() {
    return uploadStorageSelect?.value || "filebase";
  }

  // 外部投稿は管理 API トークンを流用せず、投稿専用 credential だけを使う。
  // 保存先は接続中の Worker endpoint ごとに分ける。localStorage は UI の
  // recoverable cache であり、credential の authority ではない。
  function getUploadTokenStorageKey(endpoint = getDedicatedUploadEndpoint()) {
    if (!endpoint) return "";
    try {
      return "uploadApiToken:" + new URL(endpoint).origin;
    } catch (_) {
      return "";
    }
  }

  function getUploadApiToken() {
    const storageKey = getUploadTokenStorageKey();
    return (uploadApiTokenInput?.value || (storageKey ? localStorage.getItem(storageKey) : "") || "").trim();
  }

  function loadUploadApiTokenForCurrentWorker() {
    if (!uploadApiTokenInput) return;
    const storageKey = getUploadTokenStorageKey();
    uploadApiTokenInput.value = storageKey ? (localStorage.getItem(storageKey) || "") : "";
    isUploadTokenVerified = false;
  }

  // 外部投稿用プルダウンの選択肢を更新
  function populateUploadReturnDomainSelect() {
    if (!uploadReturnDomainSelect) return;
    const currentVal = uploadReturnDomainSelect.value;
    const domains = getR2DomainList(getSelectedUploadStorage());

    uploadReturnDomainSelect.innerHTML = "";
    domains.forEach(d => {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = d;
      uploadReturnDomainSelect.appendChild(opt);
    });

    if (currentVal && domains.includes(currentVal)) {
      uploadReturnDomainSelect.value = currentVal;
    } else if (uploadReturnDomainSelect.options.length > 0) {
      uploadReturnDomainSelect.selectedIndex = 0;
    }
  }

  // 選択された返却配信ドメインを取得
  function getSelectedUploadReturnDomain() {
    if (uploadReturnDomainSelect && uploadReturnDomainSelect.value) {
      return normalizeHttpsOrigin(uploadReturnDomainSelect.value);
    }
    return normalizeHttpsOrigin(getSelectedR2Domain(getSelectedUploadStorage()));
  }

  // 外部投稿用 URL。秘密情報はクエリへ含めず Authorization ヘッダーだけで渡す。
  function getDedicatedUploadFullUrl() {
    const endpoint = getDedicatedUploadEndpoint();
    const selectedDomain = getSelectedUploadReturnDomain();
    const selectedStorage = getSelectedUploadStorage();
    const namingRule = uploadNamingRuleSelect?.value || "original";

    if (!endpoint) return "";

    const url = new URL(endpoint);
    if (selectedStorage) {
      url.searchParams.set("storage", selectedStorage);
    }
    if (selectedDomain) {
      url.searchParams.set("domain", selectedDomain);
    }
    if (namingRule) {
      url.searchParams.set("naming", namingRule);
    }
    return url.toString();
  }

  const uploadTokenStatusBadge = document.querySelector("#uploadTokenStatusBadge");
  let isUploadTokenVerified = false;
  let uploadTokenVerifyTimer = null;

  async function getStoredUploadTokenVerification(token, endpoint) {
    try {
      const raw = JSON.parse(localStorage.getItem("uploadTokenVerifiedState") || "null");
      if (raw?.token) localStorage.removeItem("uploadTokenVerifiedState");
      if (raw && raw.tokenDigest === await tokenDigest(token) && raw.endpoint === endpoint) {
        return Boolean(raw.verified);
      }
    } catch (_) {}
    return null;
  }

  async function setStoredUploadTokenVerification(token, endpoint, verified) {
    try {
      if (token && endpoint) {
        localStorage.setItem("uploadTokenVerifiedState", JSON.stringify({ tokenDigest: await tokenDigest(token), endpoint, verified: Boolean(verified) }));
      } else {
        localStorage.removeItem("uploadTokenVerifiedState");
      }
    } catch (_) {}
  }

  // 🔑 Worker と通信して UPLOAD_TOKEN の正誤を検証（Local-First: キャッシュ優先）
  async function verifyUploadToken({ force = false } = {}) {
    const token = getUploadApiToken();
    const endpoint = getDedicatedUploadEndpoint();
    const dict = i18nDict[getAppLanguage()] || i18nDict.ja;

    if (!endpoint) {
      if (uploadTokenStatusBadge) {
        uploadTokenStatusBadge.innerHTML = `<span style="color: var(--muted);">${dict.uploadTokenStatusNeedWorker}</span>`;
      }
      isUploadTokenVerified = false;
      setStoredUploadTokenVerification("", "", false);
      updateDedicatedUploadApiUI();
      return;
    }

    if (!token) {
      if (uploadTokenStatusBadge) {
        uploadTokenStatusBadge.innerHTML = `<span style="color: var(--muted);">${dict.uploadTokenStatusUnknown}</span>`;
      }
      isUploadTokenVerified = false;
      setStoredUploadTokenVerification("", "", false);
      updateDedicatedUploadApiUI();
      return;
    }

    // 🚀 [INV-LOCAL-FIRST-UI] 手元キャッシュがある場合は通信を完全スキップ（0回）
    if (!force) {
      const cachedStatus = await getStoredUploadTokenVerification(token, endpoint);
      if (token !== getUploadApiToken() || endpoint !== getDedicatedUploadEndpoint()) return;
      if (cachedStatus !== null) {
        isUploadTokenVerified = cachedStatus;
        if (uploadTokenStatusBadge) {
          uploadTokenStatusBadge.innerHTML = cachedStatus
            ? `<span style="color: #22c55e; font-weight: 600;">${dict.uploadTokenStatusValid}</span>`
            : `<span style="color: #ef4444; font-weight: 600;">${dict.uploadTokenStatusInvalid}</span>`;
        }
        updateDedicatedUploadApiUI();
        return;
      }
    }

    if (uploadTokenStatusBadge) {
      uploadTokenStatusBadge.innerHTML = `<span style="color: #f59e0b;">${dict.uploadTokenStatusChecking}</span>`;
    }

    try {
      const res = await fetch(endpoint, {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${token}`,
        },
      });

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (token !== getUploadApiToken() || endpoint !== getDedicatedUploadEndpoint()) return;
        if (data.valid || data.success) {
          if (uploadTokenStatusBadge) {
            uploadTokenStatusBadge.innerHTML = `<span style="color: #22c55e; font-weight: 600;">${dict.uploadTokenStatusValid}</span>`;
          }
          isUploadTokenVerified = true;
          setStoredUploadTokenVerification(token, endpoint, true);
        } else {
          if (uploadTokenStatusBadge) {
            uploadTokenStatusBadge.innerHTML = `<span style="color: #ef4444; font-weight: 600;">${dict.uploadTokenStatusInvalid}</span>`;
          }
          isUploadTokenVerified = false;
          setStoredUploadTokenVerification(token, endpoint, false);
        }
      } else {
        if (uploadTokenStatusBadge) {
          uploadTokenStatusBadge.innerHTML = `<span style="color: #ef4444; font-weight: 600;">${dict.uploadTokenStatusInvalid}</span>`;
        }
        isUploadTokenVerified = false;
        setStoredUploadTokenVerification(token, endpoint, false);
      }
    } catch (err) {
      if (uploadTokenStatusBadge) {
        uploadTokenStatusBadge.innerHTML = `<span style="color: #ef4444;">⚠️ 通信エラー</span>`;
      }
      isUploadTokenVerified = false;
    }

    updateDedicatedUploadApiUI();
  }

  function scheduleUploadTokenVerify(delayMs = 400) {
    if (uploadTokenVerifyTimer) clearTimeout(uploadTokenVerifyTimer);
    uploadTokenVerifyTimer = setTimeout(() => {
      verifyUploadToken({ force: true });
    }, delayMs);
  }

  // UIの同期・トークン未設定＆不一致ガード
  function updateDedicatedUploadApiUI() {
    if (!dedicatedUploadApiUrlInput) return;
    const token = getUploadApiToken();
    const hasToken = Boolean(token);
    const hasEndpoint = Boolean(getDedicatedUploadEndpoint());

    dedicatedUploadApiUrlInput.value = getDedicatedUploadFullUrl();

    if (uploadTokenNotice) {
      if (!hasEndpoint) {
        uploadTokenNotice.style.display = "block";
        uploadTokenNotice.innerHTML = "⚠️ <strong>KV Worker URL が必要です:</strong> 「クラウドストレージ接続設定」で、自分の KV Worker URL を保存してください。";
      } else if (!hasToken) {
        uploadTokenNotice.style.display = "block";
        uploadTokenNotice.innerHTML = "⚠️ <strong>投稿用 API トークンが必要です:</strong> Worker に設定した <code>UPLOAD_TOKEN</code> または <code>TEST_UPLOAD_TOKEN</code> を入力すると、URLコピー・curl例・Windows「送る」登録を利用できます。";
      } else if (!isUploadTokenVerified) {
        uploadTokenNotice.style.display = "block";
        uploadTokenNotice.innerHTML = "❌ <strong>トークンが Worker と一致していません:</strong> 入力されたトークンでは認証に失敗しました。Worker の <code>UPLOAD_TOKEN</code> または <code>TEST_UPLOAD_TOKEN</code> と完全一致しているか確認してください。";
      } else {
        uploadTokenNotice.style.display = "none";
      }
    }

    const isReady = isUploadTokenVerified && hasEndpoint;
    if (copyUploadApiUrlBtn) copyUploadApiUrlBtn.disabled = !isReady;
    if (copyCurlCmdBtn) copyCurlCmdBtn.disabled = !isReady;
    if (downloadSendToBatBtn) downloadSendToBatBtn.disabled = !isReady;
    if (downloadSharexBtn) downloadSharexBtn.disabled = !isReady;
  }

  uploadStorageSelect?.addEventListener("change", () => {
    populateUploadReturnDomainSelect();
    updateDedicatedUploadApiUI();
  });
  uploadReturnDomainSelect?.addEventListener("change", updateDedicatedUploadApiUI);
  r2DomainSelect?.addEventListener("change", () => {
    populateUploadReturnDomainSelect();
    updateDedicatedUploadApiUI();
  });
  kvWorkerUrl?.addEventListener("change", () => {
    loadUploadApiTokenForCurrentWorker();
    updateDedicatedUploadApiUI();
    scheduleUploadTokenVerify(100);
  });
  if (uploadNamingRuleSelect) {
    uploadNamingRuleSelect.value = localStorage.getItem("uploadNamingRule") || "original";
    uploadNamingRuleSelect.addEventListener("change", () => {
      localStorage.setItem("uploadNamingRule", uploadNamingRuleSelect.value);
      updateDedicatedUploadApiUI();
    });
  }
  if (uploadApiTokenInput) {
    loadUploadApiTokenForCurrentWorker();
    // [INV-DELIVERY-SINGLE-LOOKUP] 入力中はローカル保存とUI更新のみ。文字入力ごとの通信連打を完全排除
    uploadApiTokenInput.addEventListener("input", () => {
      const token = uploadApiTokenInput.value.trim();
      const storageKey = getUploadTokenStorageKey();
      if (storageKey) {
        if (token) localStorage.setItem(storageKey, token);
        else localStorage.removeItem(storageKey);
      }
      updateDedicatedUploadApiUI();
    });
    // 入力完了時（change）のみ検証を発火
    uploadApiTokenInput.addEventListener("change", () => {
      scheduleUploadTokenVerify(100);
    });
  }

  // 起動時: 手元キャッシュを活用して即時反映（通信ゼロ）
  setTimeout(() => {
    populateUploadReturnDomainSelect();
    verifyUploadToken({ force: false });
  }, 100);

  copyUploadApiUrlBtn?.addEventListener("click", async () => {
    const token = getUploadApiToken();
    if (!token) {
      alert("⚠️ 投稿用 API トークンが未入力です。\nWorker に設定した UPLOAD_TOKEN または TEST_UPLOAD_TOKEN を入力してください。");
      return;
    }
    const fullUrl = getDedicatedUploadFullUrl();
    await copyToClipboard(fullUrl, copyUploadApiUrlBtn, "📋 コピー完了!");
  });

  copyCurlCmdBtn?.addEventListener("click", async () => {
    const token = getUploadApiToken();
    if (!token) {
      alert("⚠️ 投稿用 API トークンが未入力です。\nWorker に設定した UPLOAD_TOKEN または TEST_UPLOAD_TOKEN を入力してください。");
      return;
    }
    const endpoint = getDedicatedUploadEndpoint();
    const selectedDomain = getSelectedUploadReturnDomain();
    const selectedStorage = getSelectedUploadStorage();
    const namingRule = uploadNamingRuleSelect?.value || "original";

    const url = new URL(endpoint);
    if (selectedStorage) {
      url.searchParams.set("storage", selectedStorage);
    }
    if (selectedDomain) {
      url.searchParams.set("domain", selectedDomain);
    }
    if (namingRule) {
      url.searchParams.set("naming", namingRule);
    }

    let curlCmd = `curl -X POST ${quotePosixShell(url.toString())}`;
    curlCmd += ` \\\n  -H ${quotePosixShell(`Authorization: Bearer ${token}`)}`;
    curlCmd += ` \\\n  -H "X-Upload-Filename: image.webp"`;
    curlCmd += ` \\\n  -H "Content-Type: application/octet-stream"`;
    curlCmd += ` \\\n  --data-binary "@/path/to/image.webp"`;

    await copyToClipboard(curlCmd, copyCurlCmdBtn, "💻 コピー完了!");
  });

  downloadSendToBatBtn?.addEventListener("click", async () => {
    const token = getUploadApiToken();
    if (!token) {
      alert("⚠️ 投稿用 API トークンが未入力です。Worker の UPLOAD_TOKEN または TEST_UPLOAD_TOKEN を入力してから登録してください。");
      return;
    }
    if (!isUploadTokenVerified) {
      alert("⚠️ 投稿用 API トークンが Worker と一致していません。正しい UPLOAD_TOKEN または TEST_UPLOAD_TOKEN を入力してください。");
      return;
    }

    const dict = i18nDict[getAppLanguage()] || i18nDict.ja;
    const confirmed = await showCustomConfirm(
      dict.sendToSecurityConfirm || "この BAT ファイルには投稿専用トークンが平文で含まれます。共有しないでください。",
      dict.sendToSecurityTitle || "🔐 個人専用バッチを生成しますか？",
      dict.sendToSecurityProceed || "理解して生成",
      dict.btnCancel || "キャンセル",
    );
    if (!confirmed) return;

    const endpoint = getDedicatedUploadEndpoint();
    const selectedDomain = getSelectedUploadReturnDomain();
    const selectedStorage = getSelectedUploadStorage();
    const namingRule = uploadNamingRuleSelect?.value || "original";

    const url = new URL(endpoint);
    if (selectedStorage) {
      url.searchParams.set("storage", selectedStorage);
    }
    if (selectedDomain) {
      url.searchParams.set("domain", selectedDomain);
    }
    if (namingRule) {
      url.searchParams.set("naming", namingRule);
    }

    const endpointUrlStr = url.toString();
    const escapedToken = quotePowerShell(token);

    // ファイル名を「(選んだアドレス)にアップロード.bat」に命名
    let domainHost = "";
    try {
      const parsed = new URL(selectedDomain.startsWith("http") ? selectedDomain : `https://${selectedDomain}`);
      domainHost = parsed.hostname || selectedDomain;
    } catch (e) {
      domainHost = selectedDomain || "Cividge";
    }
    const storagePrefix = selectedStorage === "r2" ? "R2_" : "IPFS_";
    const batFileName = `${storagePrefix}${domainHost}にアップロード.bat`;

    const batContent = `<# :
@echo off
chcp 65001 >nul
set "BAT_PATH=%~f0"
set "BAT_ARGS="
:loop
if "%~1"=="" goto :endloop
if defined BAT_ARGS (set "BAT_ARGS=%BAT_ARGS%|||%~1") else (set "BAT_ARGS=%~1")
shift
goto :loop
:endloop
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$s=[System.IO.File]::ReadAllText($env:BAT_PATH, [System.Text.Encoding]::UTF8); & ([ScriptBlock]::Create($s))"
exit /b
#>

$endpoint = ${quotePowerShell(endpointUrlStr)}
$token = ${escapedToken}
$batPath = $env:BAT_PATH
$rawArgs = $env:BAT_ARGS

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# 1. 引数なし（ダブルクリック時）: SendTo フォルダへ自動登録
if (-not $rawArgs) {
    $sendtoDir = [Environment]::GetFolderPath([Environment+SpecialFolder]::SendTo)
    $dest = Join-Path $sendtoDir "${batFileName}"
    
    try {
        Copy-Item -Path $batPath -Destination $dest -Force
        [System.Windows.Forms.MessageBox]::Show("【登録完了】\`n\`n✅ Windows の「送る」メニューに「${batFileName}」を登録しました！\`n\`n投稿先ストレージ: ${selectedStorage.ToUpper()}\`n返却配信アドレス: ${selectedDomain}\`n\`nエクスプローラーで画像や動画を右クリック ➜「送る」➜「${batFileName}」で即座に投稿・短縮URLコピーが可能です。\`n\`n※解除・削除したい場合: Win+R ➜ shell:sendto から本ファイルを削除してください。", "登録完了 - ${batFileName}", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information)
    } catch {
        [System.Windows.Forms.MessageBox]::Show("⚠️ 登録に失敗しました: " + $_.Exception.Message, "エラー", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Error)
    }
    exit
}

# 2. 引数あり: アップロード処理
$files = $rawArgs -split '\\|\\|\\|'
$urls = @()
$errors = @()

foreach ($f in $files) {
    if (Test-Path $f -PathType Leaf) {
        $curlArgs = @('-s', '-X', 'POST')
        if ($token) {
            $curlArgs += @('-H', ('Authorization: Bearer ' + $token))
        }
        $fileName = [System.IO.Path]::GetFileName($f)
        $curlArgs += @('-H', ('X-Upload-Filename: ' + $fileName))
        $curlArgs += @('-H', 'Content-Type: application/octet-stream')
        $curlArgs += @('--data-binary', ('@' + $f), $endpoint)
        
        try {
            $raw = & curl.exe @curlArgs
            $json = $raw | ConvertFrom-Json
            if ($json.success -and $json.url) {
                $urls += $json.url
            } else {
                $err = if ($json.error) { $json.error } else { $raw }
                $errors += ([System.IO.Path]::GetFileName($f) + ': ' + $err)
            }
        } catch {
            $errors += ([System.IO.Path]::GetFileName($f) + ': ' + $_.Exception.Message)
        }
    }
}

if ($urls.Count -gt 0) {
    $clip = $urls -join [Environment]::NewLine
    [System.Windows.Forms.Clipboard]::SetText($clip)
    $notify = New-Object System.Windows.Forms.NotifyIcon
    $notify.Icon = [System.Drawing.SystemIcons]::Information
    $notify.Visible = $true
    $msg = if ($urls.Count -eq 1) { "URL (${selectedDomain}) をコピーしました！" } else { "$($urls.Count)件のURL (${selectedDomain}) をコピーしました！" }
    $notify.ShowBalloonTip(4000, "Cividge アップロード完了", $msg, [System.Windows.Forms.ToolTipIcon]::Info)
    Start-Sleep -Seconds 2
    $notify.Dispose()
}

if ($errors.Count -gt 0) {
    $errMsg = $errors -join [Environment]::NewLine
    [System.Windows.Forms.MessageBox]::Show("一部またはすべてのアップロードに失敗しました:\`n" + $errMsg, "Cividge アップロードエラー", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Warning)
}
`;

    const crlfContent = "\uFEFF" + batContent.replace(/\r?\n/g, "\r\n");
    const blob = new Blob([crlfContent], { type: "application/bat;charset=utf-8" });
    const downloadUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = downloadUrl;
    a.download = batFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 10000);
  });

  downloadSharexBtn?.addEventListener("click", async () => {
    const token = getUploadApiToken();
    if (!token) {
      alert("⚠️ 投稿用 API トークンが未入力です。Worker の UPLOAD_TOKEN または TEST_UPLOAD_TOKEN を入力してからダウンロードしてください。");
      return;
    }
    if (!isUploadTokenVerified) {
      alert("⚠️ 投稿用 API トークンが Worker と一致していません。正しい UPLOAD_TOKEN または TEST_UPLOAD_TOKEN を入力してください。");
      return;
    }

    const dict = i18nDict[getAppLanguage()] || i18nDict.ja;
    const confirmed = await showCustomConfirm(
      dict.sharexSecurityConfirm || "この .sxcu ファイルには投稿専用の UPLOAD_TOKEN が平文で含まれます。自分の端末・アカウントだけで保管・使用してください。\n\nメール、チャット、Discord、Git リポジトリ、共有フォルダへ渡してはいけません。\n他人に渡すと、あなたのストレージに画像を勝手にアップロードされる危険があります。\n紛失・共有した場合は、Worker の UPLOAD_TOKEN を再発行してください。",
      dict.sharexSecurityTitle || "🔐 ShareX 設定ファイルを生成しますか？",
      dict.sharexSecurityProceed || "理解してダウンロード",
      dict.btnCancel || "キャンセル",
    );
    if (!confirmed) return;

    const endpoint = getDedicatedUploadEndpoint();
    const selectedDomain = getSelectedUploadReturnDomain();
    const selectedStorage = getSelectedUploadStorage();
    const namingRule = uploadNamingRuleSelect?.value || "original";

    if (!endpoint) {
      alert("⚠️ 投稿APIエンドポイントが未設定です。KV Worker URL を設定してください。");
      return;
    }

    const url = new URL(endpoint);
    if (selectedStorage) {
      url.searchParams.set("storage", selectedStorage);
    }
    if (selectedDomain) {
      url.searchParams.set("domain", selectedDomain);
    }
    if (namingRule) {
      url.searchParams.set("naming", namingRule);
    }

    let domainHost = "";
    try {
      const parsed = new URL(selectedDomain.startsWith("http") ? selectedDomain : `https://${selectedDomain}`);
      domainHost = parsed.hostname || selectedDomain;
    } catch (e) {
      domainHost = selectedDomain || "Cividge";
    }
    const storageLabel = selectedStorage === "r2" ? "R2" : "Filebase";

    const sxcuConfig = {
      Version: "15.0.0",
      Name: `Cividge (${storageLabel} - ${domainHost} - ${namingRule})`,
      DestinationType: "ImageUploader, TextUploader, FileUploader",
      RequestMethod: "POST",
      RequestURL: url.toString(),
      Headers: {
        Authorization: `Bearer ${token}`,
      },
      Body: "MultipartFormData",
      FileFormName: "file",
      URL: "{json:url}",
      ErrorMessage: "{json:error}",
    };

    const jsonString = JSON.stringify(sxcuConfig, null, 2);
    const blob = new Blob([jsonString], { type: "application/json;charset=utf-8" });
    const downloadUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = downloadUrl;
    a.download = `Cividge_${storageLabel}_${domainHost}_${namingRule}.sxcu`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 10000);
  });
}
