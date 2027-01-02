import { ListObjectsV2Command, HeadObjectCommand } from "@aws-sdk/client-s3";
import { observeMissingFilebaseCids } from "./filebase-cid-observation.js";
import { localEntryIdentity, getRetiredLocalEntries, loadLedgerFromLocalStorage } from "./managed-cache.js";
import { isWorkerDerivedR2Key } from "../media-utils.js";
import { safeConsole } from "../security/diagnostics.js";
import { KUBO_PLACEMENT_STATE, resolveKuboPlacementState } from "../kubo-placement.js";

export async function fetchManagedProviderContents(
  requestedProvider,
  canonicalKvFiles,
  fetchGeneration,
  cleanupExpiredCivitaiTransfers,
  deps,
) {
  const {
    managedController,
    getS3Client,
    getBucketName,
    isFilebaseConfigured,
    isR2Configured,
    hasAdminAccess,
    r2FileList,
    getSelectedR2Domain,
    getStoredIpfsCid,
    storeIpfsCid,
    storeR2Hash,
    isValidIpfsCid,
    getCivitaiTemporaryTransfer,
    cleanupExpiredCivitaiTransferItems,
    checkKuboOnline,
    getKuboPinnedCids,
    getIpfsCidFromS3Response,
  } = deps;

  if (!managedController.isCurrentObservation(fetchGeneration)) return [];

  const isFilebase = requestedProvider === "filebase";
  const s3 = getS3Client(requestedProvider);
  const bucketName = getBucketName(requestedProvider);
  const providerLabel = isFilebase ? "Filebase (IPFS)" : "Cloudflare R2";
  const isStorageConfigured = isFilebase ? isFilebaseConfigured() : isR2Configured();
  const hasKvAccess = hasAdminAccess();

  // 🌟 ストレージ未設定、かつ KV台帳連携もない場合のみオンボーディングカードを描画。
  // KV台帳連携がある場合は、S3秘密鍵が端末に入っていなくてもKV台帳ビュー（閲覧・共有専用）として一覧を表示！
  if ((!isStorageConfigured || !s3 || !bucketName) && !hasKvAccess) return [];

  const isViewerMode = (!isStorageConfigured || !s3 || !bucketName) && hasKvAccess;
  if (!managedController.getContents().length) r2FileList.innerHTML = `<span class="status-text saving" style="padding: 18px; display: block;">${providerLabel}${isViewerMode ? " (KV台帳モード)" : ""} ファイル一覧を取得中...</span>`;

  try {
    let s3RawList = [];
    if (s3 && bucketName) {
      let continuationToken;
      do {
        const response = await s3.send(new ListObjectsV2Command({
          Bucket: bucketName,
          MaxKeys: 1000,
          ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
        }));
        s3RawList.push(...(response.Contents || []).map(item => ({
          Key: item.Key,
          Size: item.Size || 0,
          LastModified: item.LastModified,
        })));
        if (response.IsTruncated && !response.NextContinuationToken) {
          throw new Error("S3一覧の続きが取得できません");
        }
        continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
      } while (continuationToken);
    }

    if (!managedController.isCurrentObservation(fetchGeneration)) return [];
    let contents = [];
    const baseDomain = (getSelectedR2Domain(requestedProvider) || (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/$/, "");

    if (isFilebase) {
      // 🪐 Filebase (IPFS) モード: S3実体とKV名札をスマートマッチング

      const s3KeyToItem = new Map();
      const s3CidToItem = new Map();
      for (const s3Item of s3RawList) {
        s3KeyToItem.set(s3Item.Key, s3Item);
        const cid = getStoredIpfsCid(s3Item.Key);
        if (cid) s3CidToItem.set(cid, s3Item);
      }

      const kvFiles = canonicalKvFiles.map(item => ({ ...item, metadata: { ...item.metadata } }));

      // KV アイテムの CID 補完と S3 実体キーの紐付け学習
      for (const kvItem of kvFiles) {
        if (!kvItem.metadata) kvItem.metadata = {};
        if (!kvItem.metadata.cid) {
          kvItem.metadata.cid = getStoredIpfsCid(kvItem.name);
        }
        const recordedS3Key = kvItem.metadata.s3Key;
        const cid = kvItem.metadata.cid;
        if (cid) {
          if (recordedS3Key) {
            storeIpfsCid(recordedS3Key, cid);
            if (s3KeyToItem.has(recordedS3Key)) {
              s3CidToItem.set(cid, s3KeyToItem.get(recordedS3Key));
            }
          }
          if (s3KeyToItem.has(kvItem.name)) {
            s3CidToItem.set(cid, s3KeyToItem.get(kvItem.name));
          }
        }
      }

      const consumedS3Keys = new Set();

      // 1. KV に登録されている名前（公開URL名）を最優先でリスト構築
      // ドメイン付き正規キー（host:filename）を優先処理し、同一ドメインの重複を排除
      kvFiles.sort((a, b) => (b.name.includes(":") ? 1 : 0) - (a.name.includes(":") ? 1 : 0));
      const seenDomainFiles = new Set();

      for (const kvItem of kvFiles) {
        const rawKey = kvItem.name;
        // hostname:filename の形式（別ドメイン個別キー）なら表示ファイル名を抽出
        const colonIdx = rawKey.indexOf(":");
        const displayName = (colonIdx > 0 && !rawKey.startsWith("blob_"))
          ? rawKey.substring(colonIdx + 1)
          : rawKey;

        const itemDomain = (colonIdx > 0 ? rawKey.split(":")[0] : (kvItem.metadata?.d || kvItem.metadata?.allowedHost || "")).toLowerCase().trim();
        const domainFileKey = `${itemDomain}:${displayName}`;
        if (itemDomain && seenDomainFiles.has(domainFileKey)) {
          continue; // 同一ドメインかつ同一ファイル名の重複カードを排除
        }
        if (itemDomain) seenDomainFiles.add(domainFileKey);

        const kvCid = kvItem.metadata?.cid || getStoredIpfsCid(rawKey) || getStoredIpfsCid(displayName);
        const recordedS3Key = kvItem.metadata?.s3Key;

        // 🪐 Filebase タブ: R2 ストレージ専用レコードは除外する [INV-FRONT-DOMAIN-STORAGE-SCOPE]
        const projectedBackend = kvItem.metadata?.backend || kvItem.metadata?.b;
        const isExplicitFilebase = projectedBackend === "filebase" || projectedBackend === "filebase_rpc";
        const isExplicitR2 = kvItem.metadata?.backend === "r2" || kvItem.metadata?.b === "r2";

        if (isExplicitR2) {
          continue;
        }
        if (!isExplicitFilebase) {
          const hasMatchingS3 = s3KeyToItem.has(recordedS3Key) || s3KeyToItem.has(rawKey) || s3KeyToItem.has(displayName);
          if (!kvCid && !hasMatchingS3) {
            continue;
          }
        }

        let matchedS3 = null;
        if (recordedS3Key && s3KeyToItem.has(recordedS3Key)) {
          matchedS3 = s3KeyToItem.get(recordedS3Key);
        } else if (s3KeyToItem.has(rawKey)) {
          matchedS3 = s3KeyToItem.get(rawKey);
        } else if (s3KeyToItem.has(displayName)) {
          matchedS3 = s3KeyToItem.get(displayName);
        } else if (kvCid && s3CidToItem.has(kvCid)) {
          matchedS3 = s3CidToItem.get(kvCid);
        }

        if (matchedS3) {
          consumedS3Keys.add(matchedS3.Key);
          contents.push({
            storageProvider: "filebase",
            Key: displayName,
            rawKey: rawKey,
            entryKind: "link",
            s3Key: matchedS3.Key,
            Size: matchedS3.Size || kvItem.metadata?.size || 0,
            LastModified: matchedS3.LastModified || (kvItem.metadata?.lastModified ? new Date(kvItem.metadata.lastModified) : null),
            isFromS3: true,
            cid: kvCid || getStoredIpfsCid(matchedS3.Key),
            password: kvItem.metadata?.password || null,
            passwordHash: kvItem.metadata?.passwordHash || null,
            expiresAt: kvItem.metadata?.expiresAt || getCivitaiTemporaryTransfer("filebase", matchedS3.Key)?.expiresAt || null,
            ttl: kvItem.metadata?.ttl || 0,
            civitaiTemporary: Boolean(kvItem.metadata?.civitaiTemporary || kvItem.metadata?.ct || getCivitaiTemporaryTransfer("filebase", matchedS3.Key)),
            metadata: kvItem.metadata || {},
          });
          if (kvCid) {
            storeIpfsCid(rawKey, kvCid);
            storeIpfsCid(displayName, kvCid);
            storeIpfsCid(matchedS3.Key, kvCid);
          }
        } else {
          // S3 に実体がない（アンピン後など）
          contents.push({
            storageProvider: "filebase",
            Key: displayName,
            rawKey: rawKey,
            entryKind: "link",
            s3Key: null,
            Size: kvItem.metadata?.size || 0,
            LastModified: kvItem.metadata?.lastModified ? new Date(kvItem.metadata.lastModified) : null,
            isFromS3: false,
            cid: kvCid,
            password: kvItem.metadata?.password || null,
            passwordHash: kvItem.metadata?.passwordHash || null,
            expiresAt: kvItem.metadata?.expiresAt || getCivitaiTemporaryTransfer("filebase", rawKey)?.expiresAt || null,
            ttl: kvItem.metadata?.ttl || 0,
            civitaiTemporary: Boolean(kvItem.metadata?.civitaiTemporary || kvItem.metadata?.ct || getCivitaiTemporaryTransfer("filebase", rawKey)),
            metadata: kvItem.metadata || {},
          });
          if (kvCid) {
            storeIpfsCid(rawKey, kvCid);
            storeIpfsCid(displayName, kvCid);
          }
        }
      }

      // 2. S3 にあるが KV に未登録のアイテムを追加
      const retiredLocalEntries = getRetiredLocalEntries(requestedProvider);
      for (const s3Item of s3RawList) {
        // Content-addressed physical objects without a projected Link are
        // pending Placement observations, never Managed Link cards.
        if (s3Item.Key.startsWith("objects/")) continue;
        if (!consumedS3Keys.has(s3Item.Key) && !retiredLocalEntries.has(s3Item.Key)) {
          contents.push({
            storageProvider: "filebase",
            entryKind: "local",
            Key: s3Item.Key,
            s3Key: s3Item.Key,
            Size: s3Item.Size || 0,
            LastModified: s3Item.LastModified,
            isFromS3: true,
            cid: getStoredIpfsCid(s3Item.Key),
            expiresAt: getCivitaiTemporaryTransfer("filebase", s3Item.Key)?.expiresAt || null,
            civitaiTemporary: Boolean(getCivitaiTemporaryTransfer("filebase", s3Item.Key)),
            metadata: {},
          });
        }
      }
    } else {
      // ⚡ Cloudflare R2 モード: S3 実体と KV エイリアスを結合して各ドメインのカードを構築
      const s3KeyToItem = new Map();
      for (const s3Item of s3RawList) {
        s3KeyToItem.set(s3Item.Key, s3Item);
      }

      const kvFiles = canonicalKvFiles.map(item => ({ ...item, metadata: { ...item.metadata } }));

      const consumedS3Keys = new Set();
      const processedPhysicalKeys = new Set();

      // 1. R2 に属する KV レコード（ドメイン別エイリアスを含む）を走査してカード化
      kvFiles.sort((a, b) => (b.name.includes(":") ? 1 : 0) - (a.name.includes(":") ? 1 : 0));
      const seenR2DomainFiles = new Set();
      const cleanHostFn = (val) => String(val || "").trim().toLowerCase().replace(/^https?:\/\//, "").split('/')[0].split(':')[0];

      for (const kvItem of kvFiles) {
        const rawKey = kvItem.name;
        if (!rawKey || rawKey.startsWith("blob_")) continue;

        const colonIdx = rawKey.indexOf(":");
        const displayName = (colonIdx > 0)
          ? rawKey.substring(colonIdx + 1)
          : rawKey;

        const rawDomainVal = colonIdx > 0 ? rawKey.split(":")[0] : (kvItem.metadata?.d || kvItem.metadata?.allowedHost || baseDomain || "");
        const itemDomain = cleanHostFn(rawDomainVal);
        const domainFileKey = `${itemDomain}:${displayName}`;
        if (itemDomain && seenR2DomainFiles.has(domainFileKey)) {
          continue; // 同一ドメインかつ同一ファイル名の重複カードを排除
        }
        if (itemDomain) seenR2DomainFiles.add(domainFileKey);

        const kvCid = kvItem.metadata?.cid || kvItem.metadata?.c || kvItem.value || getStoredIpfsCid(rawKey) || getStoredIpfsCid(displayName) || "";
        const isExplicitFilebase = kvItem.metadata?.backend === "filebase" || kvItem.metadata?.b === "filebase";
        if (isExplicitFilebase) {
          continue; // 🚨 [INV-FRONT-DOMAIN-STORAGE-SCOPE] Filebase レコードは絶対に R2 一覧に混入させない！
        }

        const isExplicitR2 = kvItem.metadata?.backend === "r2" || kvItem.metadata?.b === "r2";
        const hasIpfsCid = Boolean(kvCid && isValidIpfsCid(kvCid));
        if (hasIpfsCid && !isExplicitR2) continue; // Filebase 専用レコードのみ除外

        const recordedS3Key = kvItem.metadata?.s3Key || kvItem.metadata?.k_s3;
        let matchedS3 = null;
        if (recordedS3Key && s3KeyToItem.has(recordedS3Key)) {
          matchedS3 = s3KeyToItem.get(recordedS3Key);
        } else if (s3KeyToItem.has(rawKey)) {
          matchedS3 = s3KeyToItem.get(rawKey);
        } else if (s3KeyToItem.has(displayName)) {
          matchedS3 = s3KeyToItem.get(displayName);
        }

        // R2 明示レコード、または R2 バケット内の実体とマッチするレコードのみ対象（Viewerモード時もIPFS CID持ちは除外）
        const isR2Record = isExplicitR2 || Boolean(matchedS3) || (isViewerMode && !isExplicitFilebase && !hasIpfsCid);
        if (!isR2Record) continue;

        if (matchedS3) {
          consumedS3Keys.add(matchedS3.Key);
          processedPhysicalKeys.add(matchedS3.Key);
        }
        if (recordedS3Key) processedPhysicalKeys.add(recordedS3Key);
        processedPhysicalKeys.add(displayName);

        const rawCandidate = kvItem.metadata?.contentCid || kvItem.metadata?.c_cid || getStoredIpfsCid(matchedS3 ? matchedS3.Key : displayName) || (hasIpfsCid ? kvCid : null);
        const itemContentCid = isValidIpfsCid(rawCandidate) ? rawCandidate : null;
        if (itemContentCid) {
          storeIpfsCid(displayName, itemContentCid);
          storeR2Hash(displayName, itemContentCid);
          if (matchedS3) {
            storeIpfsCid(matchedS3.Key, itemContentCid);
            storeR2Hash(matchedS3.Key, itemContentCid);
          }
        }

        contents.push({
          storageProvider: "r2",
          entryKind: "link",
          Key: displayName,
          rawKey: rawKey,
          s3Key: matchedS3 ? matchedS3.Key : (recordedS3Key || displayName),
          Size: (matchedS3 && matchedS3.Size) || kvItem.metadata?.size || kvItem.metadata?.s || 0,
          LastModified: (matchedS3 && matchedS3.LastModified) || (kvItem.metadata?.lastModified ? new Date(kvItem.metadata.lastModified) : null),
          isFromS3: Boolean(matchedS3),
          cid: itemContentCid,
          contentCid: itemContentCid,
          password: kvItem.metadata?.password || null,
          passwordHash: kvItem.metadata?.passwordHash || null,
          expiresAt: kvItem.metadata?.expiresAt || (kvItem.metadata?.e ? kvItem.metadata.e * 1000 : null) || getCivitaiTemporaryTransfer("r2", matchedS3 ? matchedS3.Key : displayName)?.expiresAt || null,
          ttl: kvItem.metadata?.ttl || 0,
          civitaiTemporary: Boolean(kvItem.metadata?.civitaiTemporary || kvItem.metadata?.ct || getCivitaiTemporaryTransfer("r2", matchedS3 ? matchedS3.Key : displayName)),
          metadata: kvItem.metadata || {},
        });
      }

      // 2. R2 バケットに存在するが KV に未登録の物理ファイルを追加＆自動KV同期
      const retiredLocalEntries = getRetiredLocalEntries(requestedProvider);
      for (const s3Item of s3RawList) {
        if (s3Item.Key.startsWith("objects/")) continue;
        if (isWorkerDerivedR2Key(s3Item.Key)) continue;
        if (!consumedS3Keys.has(s3Item.Key) && !processedPhysicalKeys.has(s3Item.Key) && !retiredLocalEntries.has(s3Item.Key)) {
          const rawS3Cid = getStoredIpfsCid(s3Item.Key);
          const s3Cid = isValidIpfsCid(rawS3Cid) ? rawS3Cid : null;
          contents.push({
            storageProvider: "r2",
            entryKind: "local",
            Key: s3Item.Key,
            rawKey: s3Item.Key,
            s3Key: s3Item.Key,
            Size: s3Item.Size || 0,
            LastModified: s3Item.LastModified,
            isFromS3: true,
            cid: s3Cid,
            contentCid: s3Cid,
            password: null,
            passwordHash: null,
            expiresAt: getCivitaiTemporaryTransfer("r2", s3Item.Key)?.expiresAt || null,
            ttl: 0,
            civitaiTemporary: Boolean(getCivitaiTemporaryTransfer("r2", s3Item.Key)),
            metadata: {},
          });
          // [INV-DELIVERY-SINGLE-LOOKUP] [INV-READ-IS-SIDE-EFFECT-FREE] 未同期ファイルを画面表示時に裏で勝手に registerKvCid() 連打して
          // 書き込み上限枠（1日1,000回）を自爆枯渇させる過保護コードを完全排除。未登録ファイルは表示のみに留める。
        }
      }
    }

    // A physical-list observation may update a local entry's presence, but it
    // cannot silently retire that UI entry. Only retireManagedEntry can do so.
    const observedLocalIds = new Set(contents.filter(item => item.entryKind === "local").map(localEntryIdentity));
    const retiredLocalEntries = getRetiredLocalEntries(requestedProvider);
    for (const cached of loadLedgerFromLocalStorage(requestedProvider)) {
      if (cached.entryKind !== "local") continue;
      const identity = localEntryIdentity(cached);
      if (!identity || retiredLocalEntries.has(identity) || observedLocalIds.has(identity)) continue;
      contents.push({ ...cached, isFromS3: false });
      observedLocalIds.add(identity);
    }

    // Civitai転送専用の踏み台は、利用者が押す「更新」の時だけ後始末する。
    // 起動・タブ切替・再描画では削除しないため、通常の一覧更新に追加の書き込みはない。
    if (cleanupExpiredCivitaiTransfers) {
      const nowMs = Date.now();
      const expiredCivitaiItems = contents
        .filter(item => item.civitaiTemporary && item.expiresAt && nowMs > Number(item.expiresAt))
        .slice(0, 20);
      if (expiredCivitaiItems.length > 0) {
        const cleanedKeys = await cleanupExpiredCivitaiTransferItems(expiredCivitaiItems, contents, s3, bucketName, requestedProvider);
        if (cleanedKeys.size > 0) {
          contents = contents.filter(item => !cleanedKeys.has(item.rawKey || item.Key));
        }
      }
    }

    // ⏳ 期限切れアイテムの一覧非表示化
    // [INV-DELIVERY-SINGLE-LOOKUP] [INV-READ-IS-SIDE-EFFECT-FREE] 画面表示・閲覧時に裏で勝手に cleanupExpiredStorageItems() を
    // 発火させて deleteKvCid() 連打（書き込み枠浪費）を行う副作用を完全撤去。
    // 画面上での非表示フィルタリングのみを行う。公開GETはread-onlyであり、
    // Link回収とPlacement解放は明示的なlifecycle mutationだけが行う。
    if (contents.length > 0) {
      const nowMs = Date.now();
      const expiredKeySet = new Set(
        contents.filter(item => item.expiresAt && nowMs > Number(item.expiresAt)).map(i => i.rawKey || i.Key)
      );
      if (expiredKeySet.size > 0) {
        contents = contents.filter(i => !expiredKeySet.has(i.rawKey || i.Key));
      }
    }

    // [INV-DELIVERY-SINGLE-LOOKUP] [INV-READ-IS-SIDE-EFFECT-FREE] 一覧更新時の Passive FIFO 自動発火（ensureStorageCapacityFilebase）を完全撤去。
    // 一覧画面を開いただけで勝手にアンピン＆KV書き込み連打が走る副作用の密輸を根絶。
    // FIFO による容量解放はアップロード時（uploadFiles）の容量不足判定時のみ実行する。

    // （※ 自宅 Kubo 遅延マイグレーションは一覧描画後に実行します）

    if (!managedController.isCurrentObservation(fetchGeneration)) return [];
    if (contents.length === 0) return [];

    // 🏠 Kubo の連携設定とオンライン状態を事前チェック（未設定時・オフライン時のUI制御用）
    const isKuboAutoPin = localStorage.getItem("kuboAutoPin") !== "false";
    let isKuboOnline = false;
    let actualKuboPinnedSet = null;
    if (isKuboAutoPin) {
      const checkRes = await checkKuboOnline(800);
      isKuboOnline = checkRes.online;
      if (isKuboOnline) {
        // 🏠 Kubo がオンラインの場合、現在の実際の Pin リストを取得して KV 側の誤認（Pin されていないのに保持中表示）を訂正
        actualKuboPinnedSet = await getKuboPinnedCids(2500);
      }
    }

    // 更新日時の降順ソート
    contents.sort((a, b) => new Date(b.LastModified || 0) - new Date(a.LastModified || 0));

    // Capacity display is derived from the committed shared snapshot.

    // 🔗 同一 CID 状態統合（CID State Unification） & 実体 Kubo 状態同期:
    // IPFSでは同一CID＝同一実体。同じCIDを持つ別名ファイル同士で Filebase保持状態・Kubo保持状態を完全同期
    if (contents.length > 0) {
      const cidStatusMap = new Map();
      for (const item of contents) {
        const c = item.contentCid || item.cid || getStoredIpfsCid(item.Key) || (item.s3Key ? getStoredIpfsCid(item.s3Key) : null);
        if (!c) continue;

        // Kuboがオンラインかつ実Pinリストが取得できている場合、実際のKubo実態を優先（手元表示を自動同期）
        if (actualKuboPinnedSet) {
          const reallyPinnedOnKubo = actualKuboPinnedSet.has(c);
          if (item.metadata) {
            if (reallyPinnedOnKubo) {
              item.metadata.kuboPlacementState = KUBO_PLACEMENT_STATE.PRESENT;
            } else if (![KUBO_PLACEMENT_STATE.PIN_REQUESTED, KUBO_PLACEMENT_STATE.PINNING].includes(resolveKuboPlacementState(item))) {
              item.metadata.kuboPlacementState = KUBO_PLACEMENT_STATE.ABSENT;
            }
          }
        }

        const current = cidStatusMap.get(c) || { hasS3: false, isKuboPinned: false };
        if (item.isFromS3) current.hasS3 = true;
        if (resolveKuboPlacementState(item) === KUBO_PLACEMENT_STATE.PRESENT) current.isKuboPinned = true;
        cidStatusMap.set(c, current);
      }

      // 同一CIDの全アイテムに統合ステータスを伝播
      for (const item of contents) {
        const c = item.contentCid || item.cid || getStoredIpfsCid(item.Key) || (item.s3Key ? getStoredIpfsCid(item.s3Key) : null);
        if (!c || !cidStatusMap.has(c)) continue;
        const unified = cidStatusMap.get(c);
        if (isFilebase) {
          item.isFromS3 = unified.hasS3;
        }
        if (!item.metadata) item.metadata = {};
        if (unified.isKuboPinned) {
          item.metadata.kuboPlacementState = KUBO_PLACEMENT_STATE.PRESENT;
        } else if (![KUBO_PLACEMENT_STATE.PIN_REQUESTED, KUBO_PLACEMENT_STATE.PINNING, KUBO_PLACEMENT_STATE.RETRYABLE].includes(resolveKuboPlacementState(item))) {
          item.metadata.kuboPlacementState = KUBO_PLACEMENT_STATE.ABSENT;
        }
        delete item.metadata.kuboStatus;
      }
    }

    if (isFilebase && s3 && bucketName) {
      const current = () => managedController.isCurrentObservation(fetchGeneration);
      await observeMissingFilebaseCids(contents, {
        cachedCid: getStoredIpfsCid,
        validCid: isValidIpfsCid,
        isCurrent: current,
        headCid: async key => getIpfsCidFromS3Response(await s3.send(new HeadObjectCommand({ Bucket: bucketName, Key: key }))),
        onResolved: (key, cid, rows) => {
          storeIpfsCid(key, cid);
          for (const row of rows) {
            storeIpfsCid(row.rawKey || row.Key, cid);
            storeIpfsCid(row.Key, cid);
          }
        },
      });
    }

    // 全件キャッシュとページネーションUI更新
    if (!managedController.isCurrentObservation(fetchGeneration)) return [];
    return contents;
  } catch (error) {
    if (!managedController.isCurrentObservation(fetchGeneration)) return [];
    throw error;
  }
}

export async function cleanupExpiredCivitaiTransferItems(
  expiredItems,
  provider,
  { normalizeDeliveryProvider, deleteKvCid, requestAuthorizedRelease, clearCivitaiTemporaryTransfer },
) {
  const cleanedKeys = new Set();
  const targetProvider = normalizeDeliveryProvider(provider);

  for (const item of expiredItems) {
    const key = item.rawKey || item.Key;
    const s3Key = item.s3Key || item.Key;
    if (!key) continue;

    // 🛡️ ストレージ分離ガード: 現在開いているストレージ（provider）とアイテムの所属が不一致なら絶対にKV削除しない
    const itemProvider = item.storageProvider;
    if (itemProvider !== "r2" && itemProvider !== "filebase") continue;
    if (itemProvider !== targetProvider) {
      continue;
    }

    try {
      const deleted = await deleteKvCid(key, item.metadata?.g);
      await requestAuthorizedRelease(deleted?.objectRef, "civitai-temporary").catch(error => {
        safeConsole.warn("Civitai lifecycle release deferred:", error);
      });
      clearCivitaiTemporaryTransfer(provider, s3Key);
      clearCivitaiTemporaryTransfer(provider, key);
      cleanedKeys.add(key);
    } catch (err) {
      safeConsole.warn("Civitai temporary transfer cleanup failed:", key, err);
    }
  }
  return cleanedKeys;
}

// ⏳ 有効期限切れストレージアイテムの安全な回収（最後のリンクなら S3 実体も削除）
export async function cleanupExpiredStorageItems(
  expiredItems,
  provider,
  { normalizeDeliveryProvider, deleteKvCid, requestAuthorizedRelease },
) {
  const cleanedKeys = new Set();
  const targetProvider = normalizeDeliveryProvider(provider);

  for (const item of expiredItems) {
    const key = item.rawKey || item.Key;
    if (!key) continue;

    // 🛡️ ストレージ分離ガード: 現在開いているストレージ（provider）とアイテムの所属が不一致なら絶対にKV削除しない
    const itemProvider = item.storageProvider;
    if (itemProvider !== "r2" && itemProvider !== "filebase") continue;
    if (itemProvider !== targetProvider) {
      continue;
    }

    try {
      safeConsole.log(`⏳ 期限切れLinkを回収: ${key}`);
      const deleted = await deleteKvCid(key, item.metadata?.g);
      await requestAuthorizedRelease(deleted?.objectRef, "expiry").catch(error => {
        safeConsole.warn("Expiry lifecycle release deferred:", error);
      });
      cleanedKeys.add(key);
    } catch (err) {
      safeConsole.warn("Expired storage item cleanup failed:", key, err);
    }
  }
  return cleanedKeys;
}
