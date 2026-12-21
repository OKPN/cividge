import { S3Client, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { escapeHtml } from "../security/presentation.js";
import { redactSecrets } from "../security/diagnostics.js";
import { copyToClipboard } from "./dialogs.js";

// 🚀 初回オンボーディング（設定・接続案内カード）の描画
export function renderStorageOnboardingCard(deps) {
  const {
    r2FileList,
    managedController,
    getAppLanguage,
    getSelectedR2Domain,
    getR2DomainList,
    saveR2DomainList,
    setSelectedR2Domain,
    renderR2DomainSelect,
    saveR2SettingsAuto,
    updateR2Status,
    fetchAndRenderR2Files,
    filebaseBucket,
    filebaseApiKey,
    filebaseSecretKey,
    r2AccountId,
    r2BucketName,
    r2AccessKeyId,
    r2SecretAccessKey,
    kvWorkerUrl,
    adminApiToken,
  } = deps;
  if (!r2FileList) return;

  const isFb = managedController.getActiveProvider() === "filebase";
  const isEnglish = getAppLanguage() === "en";
  // R2 CORS の案内文（日本語版）で展開するため、翻訳オブジェクトを
  // 構築する前に確定させる。
  const frontendOrigin = (typeof window !== "undefined" ? window.location.origin : "https://your-app.pages.dev").replace(/\/$/, "");
  const onboarding = isEnglish ? {
    title: `Connect ${isFb ? "🪐 Filebase (IPFS)" : "⚡ Cloudflare R2"} to get started`,
    intro: "Connect your KV Worker first, then use a dedicated pages.dev relay as the public delivery URL. This keeps the URL you share separate from the delivery backend.",
    kvStep: "STEP 1: KV Registry Worker (required: short URLs, expiry, and protection)",
    kvIntro: "Deploy the <code>kv-worker</code> to your own Cloudflare account for short URLs, expiry, password gates, and safe edge-cached delivery.",
    kvAfterDeploy: "Enter the Worker URL issued after deployment and the ADMIN_TOKEN you configured.",
    kvUrl: "KV Registry Worker URL", connectKv: "🔌 Save and connect KV",
    kvSetupGuide: "First-time Worker setup from GitHub",
    kvSetupIntro: "Only needed when you have not deployed your own Worker yet. Keep the API tokens private; do not commit them.",
    kvClone: "Clone or update the Worker source",
    kvUpdateComment: "# later updates: git pull --ff-only",
    kvNamespace: "Create a KV namespace and copy its id into wrangler.toml",
    kvSecrets: "Register the secrets (enter the same ADMIN_API_TOKEN below)",
    kvDeploy: "Deploy, then copy the Workers URL shown by Wrangler",
    storageStep: `STEP 2: ${isFb ? "🪐 Filebase (IPFS) and custom delivery edge" : "⚡ Cloudflare R2 and custom delivery edge"}`,
    storageIntro: isFb ? "The default Worker URL can already deliver IPFS files as delivery-domain/file-name. To use a dedicated delivery URL, deploy Pages or configure a Worker custom domain, then enter that URL." : "The default Worker URL can already deliver files. To use a dedicated delivery URL, deploy Pages or configure a Worker custom domain, then enter that URL.",
    pagesGuide: "Create a public pages.dev relay (required for public sharing)",
    pagesIntro: "This is the board-facing URL. It is a static redirect layer: it has no storage credentials, KV binding, or application Function.",
    pagesTemplate: "Copy the matching relay template and set its backend origin",
    pagesCopyComment: "# copy _redirects.template into an empty folder as _redirects",
    pagesOriginComment: "# replace the placeholder with your delivery backend URL",
    pagesDeploy: "Deploy the relay directory as its own Pages project",
    pagesLastStep: "Enter the resulting <code>https://my-content-cache.pages.dev</code> below as the public / delivery domain.",
    filebaseCorsSummary: "Filebase bucket CORS setup (once after connecting)",
    filebaseCorsBody: "CORS is required for browser uploads and IPFS CID lookup. After connecting to Filebase, open <strong>Cloud Storage Settings</strong> above and run <strong>⚙️ Configure CORS</strong> once in the Filebase (IPFS) section. No manual JSON is required.",
    r2CorsSummary: "R2 bucket CORS setup (required for browser access)",
    r2CorsBody: "In Cloudflare Dashboard → R2 → your bucket → <strong>Settings</strong> → <strong>CORS Policy</strong> → Edit, paste and save the policy below.<br>The first URL is the frontend URL currently opening this app (<code>${escapeHtml(frontendOrigin)}</code>), not the delivery domain.",
    deliveryDomain: "Public / delivery domain", requiredWorkerDomain: "(required: public pages.dev relay URL)",
    filebaseBucket: "Filebase bucket name", r2Bucket: "R2 bucket name",
    locked: "🔒 Complete and verify Step 1 before entering these fields", connectStorage: `💾 Save and connect ${isFb ? "Filebase" : "R2"}`,
    copiedCors: "📋 CORS policy copied",
    adminToken: "Admin API Token", required: "(required)",
  } : {
    title: `${isFb ? "🪐 Filebase (IPFS)" : "⚡ Cloudflare R2"} へ接続して開始しましょう`,
    intro: "まず KV 台帳 Worker を接続し、公開・配信URLには専用の pages.dev リレーを登録します。掲示板へ貼るURLと実際の配信バックエンドを分ける構成です。",
    kvStep: "STEP 1: KV 台帳 Worker 連携 (必須: 高速短縮URL・時限削除・保護)",
    kvIntro: "短縮URL・時限削除・パスワード保護・安全なエッジキャッシュ配信を行うため、各自の Cloudflare に <code>kv-worker</code> をデプロイします。",
    kvAfterDeploy: "デプロイ後に発行された Worker URL と設定した ADMIN_TOKEN を入力してください。",
    kvUrl: "KV 台帳 Worker URL", connectKv: "🔌 保存して KV に接続",
    kvSetupGuide: "GitHub から初回セットアップする",
    kvSetupIntro: "自分用の Worker をまだデプロイしていない場合だけ実行します。APIトークンは秘密情報なので、Gitへコミット・共有しないでください。",
    kvClone: "Worker ソースを取得／更新する",
    kvUpdateComment: "# 更新時: git pull --ff-only",
    kvNamespace: "KV 名前空間を作成し、表示された id を wrangler.toml へ貼る",
    kvSecrets: "秘密値を登録する（下欄へ入力する ADMIN_API_TOKEN と同じ値を設定）",
    kvDeploy: "デプロイ後、Wrangler が表示した Workers URL をコピーする",
    storageStep: `STEP 2: ${isFb ? "🪐 Filebase (IPFS) & 独自配信エッジ設定" : "⚡ Cloudflare R2 & 独自配信エッジ設定"}`,
    storageIntro: isFb ? "初期値の Worker URL のままでも、IPFSファイルを「配信ドメイン/ファイル名」で配信できます。独自の配信 URL に変えたい場合は Pages のデプロイまたは Worker の独自ドメイン設定後、その URL を入力してください。" : "初期値の Worker URL のままでもファイルを配信できます。独自の配信 URL に変えたい場合は Pages のデプロイまたは Worker の独自ドメイン設定後、その URL を入力してください。",
    pagesGuide: "公開用 pages.dev リレーを作る（公開・掲示板運用では必須）",
    pagesIntro: "掲示板へ貼る公開URLです。静的リダイレクトだけを行い、ストレージ資格情報・KV・Functionは持ちません。",
    pagesTemplate: "対応するリレーテンプレートをコピーし、配信バックエンドURLを設定する",
    pagesCopyComment: "# _redirects.template を空フォルダ内の _redirects としてコピー",
    pagesOriginComment: "# プレースホルダーを自分の配信バックエンドURLへ置換",
    pagesDeploy: "そのフォルダを専用の Pages プロジェクトとしてデプロイする",
    pagesLastStep: "発行された <code>https://my-content-cache.pages.dev</code> を下の「公開・配信ドメイン」へ入力",
    filebaseCorsSummary: "Filebase バケットの CORS 設定（接続後に一度だけ）",
    filebaseCorsBody: "ブラウザからアップロードし、IPFS CID を取得するため CORS が必要です。Filebase への接続が成功したら、画面上部の <strong>☁️ クラウドストレージ接続設定</strong> を開き、Filebase (IPFS) 欄の <strong>⚙️ CORS自動設定</strong> を一度実行してください。手動で JSON を貼り付ける必要はありません。",
    r2CorsSummary: "R2 バケットの CORS 設定（ブラウザから接続するため必須）",
    r2CorsBody: `Cloudflare Dashboard → R2 → 対象バケット → <strong>Settings</strong> → <strong>CORS Policy</strong> → Edit に、次を貼り付けて保存してください。<br>先頭の URL は、現在このアプリを開いているフロントエンド URL（<code>${escapeHtml(frontendOrigin)}</code>）です。配信ドメインではありません。`,
    deliveryDomain: "公開・配信ドメイン", requiredWorkerDomain: "(必須: 公開用 pages.dev リレーURL)",
    filebaseBucket: "Filebase バケット名", r2Bucket: "R2 バケット名",
    locked: "🔒 STEP 1 の接続確認後に入力できます", connectStorage: `💾 保存して ${isFb ? "Filebase" : "R2"} に接続`,
    copiedCors: "📋 CORS 設定をコピーしました",
    adminToken: "Admin API Token", required: "(必須)",
  };
  const currentDomain = getSelectedR2Domain() || (typeof window !== "undefined" ? window.location.origin : "");
  const fbBucketVal = (localStorage.getItem("filebaseBucket") || filebaseBucket?.value || "").trim();
  const fbKeyVal = (localStorage.getItem("filebaseApiKey") || filebaseApiKey?.value || "").trim();
  const fbSecretVal = (localStorage.getItem("filebaseSecretKey") || filebaseSecretKey?.value || "").trim();

  const r2AccountVal = (localStorage.getItem("r2AccountId") || r2AccountId?.value || "").trim();
  const r2BucketVal = (localStorage.getItem("r2BucketName") || r2BucketName?.value || "").trim();
  const r2KeyVal = (localStorage.getItem("r2AccessKeyId") || r2AccessKeyId?.value || "").trim();
  const r2SecretVal = (localStorage.getItem("r2SecretAccessKey") || r2SecretAccessKey?.value || "").trim();

  const kvUrlVal = (localStorage.getItem("kvWorkerUrl") || kvWorkerUrl?.value || "").trim();
  const adminTokenVal = (localStorage.getItem("adminApiToken") || adminApiToken?.value || "").trim();
  const hasKv = Boolean(kvUrlVal && adminTokenVal);

  // 接続テストに通るか、または既に有効な認証情報が保存されている場合は STEP 2 を利用可能にする
  const kvConnected = (sessionStorage.getItem("onboardingKvConnected") === "true") || hasKv;
  const kvSuccessMessage = sessionStorage.getItem("onboardingKvSuccessMessage") || (hasKv ? (isEnglish ? "✅ Connected to KV Worker" : "✅ KV Worker 接続済み") : "");
  // R2 の S3 API をブラウザから直接呼ぶため、CORS では「配信先」ではなく
  // このフロントエンドを開いている Origin を許可する。
  const r2CorsOrigins = [...new Set([frontendOrigin, "http://127.0.0.1:5173", "http://localhost:5173"])];
  const r2CorsPolicy = JSON.stringify([{
    AllowedOrigins: r2CorsOrigins,
    AllowedMethods: ["GET", "HEAD", "PUT", "POST", "DELETE"],
    AllowedHeaders: ["*"],
    ExposeHeaders: ["ETag", "Content-Length", "Content-Type"],
    MaxAgeSeconds: 3600,
  }], null, 2);

  r2FileList.innerHTML = `
    <div class="storage-onboarding-card">
      <div class="onboarding-header">
        <div>
          <h3 class="onboarding-title">✨ ${onboarding.title}</h3>
          <p class="onboarding-desc">${onboarding.intro}</p>
        </div>
      </div>

      <!-- ステップガイド＆入力フォーム -->
      <div class="onboarding-step-grid">
        <!-- STEP 1: cividge-kv-worker デプロイ & 連携案内 -->
        <div class="onboarding-step-box">
          <span class="onboarding-step-badge" style="background: rgba(245, 158, 11, 0.2); color: #f59e0b;">${onboarding.kvStep}</span>
          <div style="font-size: 11.5px; color: var(--muted); line-height: 1.5;">
            ${onboarding.kvIntro}
            <details class="onboarding-guide-details">
              <summary>${onboarding.kvSetupGuide}</summary>
              <p style="margin: 8px 0;">${onboarding.kvSetupIntro}</p>
              <ol>
                <li><strong>${onboarding.kvClone}</strong>
                  <pre><code>git clone https://github.com/OKPN/cividge-kv-worker.git
cd cividge-kv-worker
${onboarding.kvUpdateComment}</code></pre>
                </li>
                <li><strong>${onboarding.kvNamespace}</strong>
                  <pre><code>npx wrangler login
npx wrangler kv namespace create CIVIDGE_KV</code></pre>
                </li>
                <li><strong>${onboarding.kvSecrets}</strong>
                  <pre><code>npx wrangler secret put ADMIN_API_TOKEN
npx wrangler secret put UPLOAD_TOKEN</code></pre>
                </li>
                <li><strong>${onboarding.kvDeploy}</strong>
                  <pre><code>npx wrangler deploy</code></pre>
                </li>
              </ol>
            </details>
            ${onboarding.kvAfterDeploy}
          </div>

          <div class="onboarding-input-field">
            <label>${onboarding.kvUrl} <span style="color: #ef4444; font-weight: bold;">${isEnglish ? "(required)" : "(必須)"}</span></label>
            <input type="text" id="obKvUrl" placeholder="例: https://cividge-kv-worker.yourname.workers.dev" value="${escapeHtml(kvUrlVal)}">
          </div>
          <div class="onboarding-input-field">
            <label>${onboarding.adminToken} <span style="color: #ef4444; font-weight: bold;">${onboarding.required}</span></label>
            <input type="password" id="obAdminToken" placeholder="${isEnglish ? "e.g. your-secret-token" : "例: your-secret-token"}">
          </div>
          <div class="onboarding-step-action">
            <span id="obKvStatus" class="onboarding-step-status" style="color: ${kvSuccessMessage ? "#4ade80" : "#fcd34d"};">${escapeHtml(kvSuccessMessage)}</span>
            <button type="button" class="ghost-button" id="obKvConnectBtn">${onboarding.connectKv}</button>
          </div>
        </div>

        <!-- STEP 2: ストレージ認証情報 (R2またはFilebase個別画面) -->
        <div class="onboarding-step-box">
          <span class="onboarding-step-badge" style="background: ${isFb ? 'rgba(56, 189, 248, 0.2); color: #38bdf8;' : 'rgba(249, 115, 22, 0.2); color: #fb923c;'}">
            ${onboarding.storageStep}
          </span>
          <div style="font-size: 11.5px; color: var(--muted); line-height: 1.5; margin-bottom: 8px;">
            ${onboarding.storageIntro}
            <details class="onboarding-guide-details">
              <summary>${onboarding.pagesGuide}</summary>
              <p style="margin: 8px 0;">${onboarding.pagesIntro}</p>
              <ol>
                <li><strong>${onboarding.pagesTemplate}</strong>
                  <pre><code>git clone https://github.com/OKPN/cividge.git
cd cividge/compatibility-layer/${isFb ? "filebase" : "r2"}
mkdir ../../my-content-cache
cp _redirects.template ../../my-content-cache/_redirects
${onboarding.pagesCopyComment}
${onboarding.pagesOriginComment}: __${isFb ? "FILEBASE" : "R2"}_COMPATIBILITY_ORIGIN__</code></pre>
                </li>
                <li><strong>${onboarding.pagesDeploy}</strong>
                  <pre><code>cd ../../my-content-cache
npx wrangler login
npx wrangler pages deploy . --project-name=my-content-cache</code></pre>
                </li>
                <li>${onboarding.pagesLastStep}</li>
              </ol>
            </details>
            ${isFb ? `
            <details class="onboarding-guide-details" style="margin-top: 8px;">
              <summary>${onboarding.filebaseCorsSummary}</summary>
              <p style="margin: 8px 0;">${onboarding.filebaseCorsBody}</p>
            </details>` : ""}
            ${isFb ? "" : `
            <details class="onboarding-guide-details" style="margin-top: 8px;">
              <summary>${onboarding.r2CorsSummary}</summary>
              <p style="margin: 8px 0;">${onboarding.r2CorsBody}</p>
              <pre style="margin: 0; padding: 9px; overflow: auto; border-radius: 6px; background: rgba(0,0,0,.38); font-size: 10px; line-height: 1.4; white-space: pre-wrap;"><code>${escapeHtml(r2CorsPolicy)}</code></pre>
              <button type="button" class="ghost-button" id="obCopyR2CorsBtn" style="margin-top: 8px; font-size: 11px;">📋 CORS 設定をコピー</button>
            </details>`}
          </div>

          <fieldset id="obStorageStep" ${kvConnected ? "" : "disabled"} style="border: 0; padding: 0; margin: 0; min-width: 0; opacity: ${kvConnected ? "1" : "0.5"};">
          ${isFb ? `
          <!-- Filebase 専用設定フォーム -->
          <div id="obFbFields" style="display: flex; flex-direction: column; gap: 8px;">
            <div class="onboarding-input-field">
              <label>${onboarding.deliveryDomain} <span style="color: #ef4444; font-weight: bold;">${onboarding.requiredWorkerDomain}</span></label>
              <input type="text" id="obDomainInput" placeholder="例: https://my-media.pages.dev" value="${escapeHtml(currentDomain)}">
            </div>
            <div class="onboarding-input-field">
              <label>${onboarding.filebaseBucket}</label>
              <input type="text" id="obFbBucket" placeholder="例: my-ipfs-bucket" value="${escapeHtml(fbBucketVal)}">
            </div>
            <div class="onboarding-input-field">
              <label>Filebase API Key (Access Key)</label>
              <input type="text" id="obFbKey" placeholder="例: E39D98762...">
            </div>
            <div class="onboarding-input-field">
              <label>Filebase Secret Key</label>
              <input type="password" id="obFbSecret" placeholder="例: WkH18302...">
            </div>
          </div>
          ` : `
          <!-- R2 専用設定フォーム -->
          <div id="obR2Fields" style="display: flex; flex-direction: column; gap: 8px;">
            <div class="onboarding-input-field">
              <label>${onboarding.deliveryDomain} <span style="color: #ef4444; font-weight: bold;">${onboarding.requiredWorkerDomain}</span></label>
              <input type="text" id="obR2DomainInput" placeholder="例: https://my-media.pages.dev" value="${escapeHtml(currentDomain)}">
            </div>
            <div class="onboarding-input-field">
              <label>Cloudflare Account ID</label>
              <input type="text" id="obR2Account" placeholder="例: 0123456789abcdef..." value="${escapeHtml(r2AccountVal)}">
            </div>
            <div class="onboarding-input-field">
              <label>${onboarding.r2Bucket}</label>
              <input type="text" id="obR2Bucket" placeholder="例: my-bucket" value="${escapeHtml(r2BucketVal)}">
            </div>
            <div class="onboarding-input-field">
              <label>Access Key ID</label>
              <input type="text" id="obR2Key" placeholder="例: c8a1928374...">
            </div>
            <div class="onboarding-input-field">
              <label>Secret Access Key</label>
              <input type="password" id="obR2Secret" placeholder="例: 99f87654...">
            </div>
          </div>
          `}
          </fieldset>
          <div class="onboarding-step-action">
            <span id="obStorageStatus" class="onboarding-step-status">${kvConnected ? "" : onboarding.locked}</span>
            <button type="button" class="primary-button" id="obStorageConnectBtn" ${kvConnected ? "" : "disabled"}>${onboarding.connectStorage}</button>
          </div>
        </div>
      </div>
    </div>
  `;

  // Restore secrets as input properties, never as serialized HTML attributes.
  for (const [id, value] of [["obAdminToken", adminTokenVal], ["obFbKey", fbKeyVal], ["obFbSecret", fbSecretVal],
    ["obR2Key", r2KeyVal], ["obR2Secret", r2SecretVal]]) {
    const input = document.querySelector(`#${id}`);
    if (input) input.value = value;
  }
  const copyR2CorsButton = document.querySelector("#obCopyR2CorsBtn");
  copyR2CorsButton?.addEventListener("click", async () => {
    await copyToClipboard(r2CorsPolicy, copyR2CorsButton, onboarding.copiedCors);
  });

  const readDraftDomain = () => {
    const input = isFb ? document.querySelector("#obDomainInput") : document.querySelector("#obR2DomainInput");
    const value = input?.value?.trim().replace(/\/$/, "") || "";
    return value && !/^https?:\/\//i.test(value) ? `https://${value}` : value;
  };

  // 接続テスト成功後だけ、下書きを通常設定と localStorage に確定する。
  const saveStorageDraft = () => {
    const domain = readDraftDomain();
    if (domain) {
      const list = getR2DomainList();
      if (!list.includes(domain)) {
        list.push(domain);
        saveR2DomainList(list);
      }
      setSelectedR2Domain(domain);
      renderR2DomainSelect();
    }
    if (isFb) {
      const fbBucketInput = document.querySelector("#obFbBucket");
      const fbKeyInput = document.querySelector("#obFbKey");
      const fbSecretInput = document.querySelector("#obFbSecret");
      if (filebaseBucket && fbBucketInput) filebaseBucket.value = fbBucketInput.value.trim();
      if (filebaseApiKey && fbKeyInput) filebaseApiKey.value = fbKeyInput.value.trim();
      if (filebaseSecretKey && fbSecretInput) filebaseSecretKey.value = fbSecretInput.value.trim();
    } else {
      const r2AccInput = document.querySelector("#obR2Account");
      const r2BktInput = document.querySelector("#obR2Bucket");
      const r2KeyInput = document.querySelector("#obR2Key");
      const r2SecInput = document.querySelector("#obR2Secret");
      if (r2AccountId && r2AccInput) r2AccountId.value = r2AccInput.value.trim();
      if (r2BucketName && r2BktInput) r2BucketName.value = r2BktInput.value.trim();
      if (r2AccessKeyId && r2KeyInput) r2AccessKeyId.value = r2KeyInput.value.trim();
      if (r2SecretAccessKey && r2SecInput) r2SecretAccessKey.value = r2SecInput.value.trim();
    }

    saveR2SettingsAuto();
    updateR2Status();
  };

  const obKvConnectBtn = document.querySelector("#obKvConnectBtn");
  const obKvStatus = document.querySelector("#obKvStatus");
  const obStorageConnectBtn = document.querySelector("#obStorageConnectBtn");
  const obStorageStatus = document.querySelector("#obStorageStatus");

  obKvConnectBtn?.addEventListener("click", async () => {
    const rawKvUrl = document.querySelector("#obKvUrl")?.value?.trim().replace(/\/$/, "") || "";
    const kvUrl = rawKvUrl && !/^https?:\/\//i.test(rawKvUrl) ? `https://${rawKvUrl}` : rawKvUrl;
    const adminTok = document.querySelector("#obAdminToken")?.value?.trim() || "";

    if (!kvUrl || !adminTok) {
      if (obKvStatus) obKvStatus.textContent = "⚠️ Worker URL と Admin API Token を入力してください。";
      return;
    }
    const apiEndpoint = kvUrl.endsWith("/api/cividge-kv") ? kvUrl : `${kvUrl}/api/cividge-kv`;
    const originalText = obKvConnectBtn.textContent;
    obKvConnectBtn.disabled = true;
    obKvConnectBtn.textContent = "🔄 KV 接続を確認中...";
    if (obKvStatus) obKvStatus.textContent = "";
    try {
      const response = await fetch(apiEndpoint, { headers: { Authorization: `Bearer ${adminTok}` } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await response.json();
      if (kvWorkerUrl) kvWorkerUrl.value = kvUrl;
      if (adminApiToken) adminApiToken.value = adminTok;
      // 初回は同じ Worker をそのまま配信エッジとして利用できる。
      // 利用者が既に選んだ独自ドメインがある場合は上書きしない。
      if (!getSelectedR2Domain()) {
        const workerDeliveryDomain = kvUrl.replace(/\/api\/cividge-kv\/?$/, "");
        const domains = getR2DomainList();
        if (!domains.includes(workerDeliveryDomain)) {
          domains.push(workerDeliveryDomain);
          saveR2DomainList(domains);
        }
        setSelectedR2Domain(workerDeliveryDomain);
        renderR2DomainSelect();
      }
      saveR2SettingsAuto();
      updateR2Status();
      sessionStorage.setItem("onboardingKvConnected", "true");
      sessionStorage.setItem("onboardingKvSuccessMessage", "✅ KV 接続に成功しました。STEP 2 を入力できます。");
      renderStorageOnboardingCard(deps);
    } catch (error) {
      if (obKvStatus) obKvStatus.textContent = `⚠️ KV 接続に失敗しました: ${redactSecrets(error.message)}`;
      obKvConnectBtn.disabled = false;
      obKvConnectBtn.textContent = originalText;
    }
  });

  obStorageConnectBtn?.addEventListener("click", async () => {
    const domain = readDraftDomain();
    const bucket = (isFb ? document.querySelector("#obFbBucket") : document.querySelector("#obR2Bucket"))?.value?.trim() || "";
    const accessKey = (isFb ? document.querySelector("#obFbKey") : document.querySelector("#obR2Key"))?.value?.trim() || "";
    const secretKey = (isFb ? document.querySelector("#obFbSecret") : document.querySelector("#obR2Secret"))?.value?.trim() || "";
    const accountId = isFb ? "" : (document.querySelector("#obR2Account")?.value?.trim() || "");
    if (!domain || !bucket || !accessKey || !secretKey || (!isFb && !accountId)) {
      if (obStorageStatus) obStorageStatus.textContent = "⚠️ 公開・配信ドメインとストレージ認証情報をすべて入力してください。";
      return;
    }
    const client = new S3Client(isFb ? {
      region: "us-east-1", endpoint: "https://s3.filebase.io", forcePathStyle: true,
      credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
    } : {
      region: "auto", endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
    });
    const originalText = obStorageConnectBtn.textContent;
    obStorageConnectBtn.disabled = true;
    obStorageConnectBtn.textContent = "🔄 ストレージ接続を確認中...";
    if (obStorageStatus) obStorageStatus.textContent = "";
    try {
      await client.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }));
      saveStorageDraft();
      managedController.resetPage();
      await fetchAndRenderR2Files();
      if (r2FileList) {
        const notice = document.createElement("div");
        notice.className = "storage-connection-success";
        notice.textContent = `✅ ${isFb ? "Filebase" : "Cloudflare R2"} への接続に成功しました。設定を保存し、ファイル一覧を読み込みました。`;
        notice.style.cssText = "margin: 0 0 12px; padding: 10px 12px; border: 1px solid rgba(74, 222, 128, 0.45); border-radius: 7px; background: rgba(22, 163, 74, 0.12); color: #86efac; font-size: 12px;";
        r2FileList.prepend(notice);
      }
    } catch (error) {
      if (obStorageStatus) obStorageStatus.textContent = `⚠️ ${isFb ? "Filebase" : "R2"} 接続に失敗しました: ${redactSecrets(error.message)}`;
      obStorageConnectBtn.disabled = false;
      obStorageConnectBtn.textContent = originalText;
    }
  });
}
