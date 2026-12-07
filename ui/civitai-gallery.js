import { escapeHtml, safeHttpUrl } from "../security/presentation.js";
import { safeConsole } from "../security/diagnostics.js";
import { i18nDict } from "./i18n.js";
import { detectCivitaiMediaExtension, projectCivitaiDirectUrl } from "./civitai-capability.js";

// 🎨 Civitai クリエイター・ギャラリー管理（app.js から切り出し）。
// 状態（civitaiGalleryState / civitaiPaletteFiles）はこの factory のクロージャが持ち、
// app.js 側へは getter と操作関数だけを返す。civitaiPromptsMap はアップロード側と
// 共有する素のオブジェクトなので、参照をそのまま受け取る。
export function createCivitaiGallery({ civitaiGalleryList, civitaiLoadMoreBtn, civitaiMarkReadBtn, civitaiNewBadge, civitaiProfileLink, civitaiUserDeleteBtn, civitaiUserSelect, civitaiUsername, statusText, civitaiPromptsMap, getAppLanguage, renderUrlPalette }) {
const civitaiGalleryState = {
  scopeKey: "",
  items: [],
  nextPages: {},
};
let civitaiPaletteFiles = []; // パレット用キャッシュ

// --- 🎨 Civitai クリエイター・ギャラリー管理 ---

const CIVITAI_RESERVED_SCOPES = new Set(["__ALL__", "__NEW__"]);

function isCivitaiReservedScope(value) {
  return CIVITAI_RESERVED_SCOPES.has(String(value || "").trim());
}

function getCivitaiUserList() {
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem("civitaiUserList") || "[]");
  } catch (e) {
    list = [];
  }
  if (!Array.isArray(list)) list = [];
  // __ALL__ / __NEW__ はクリエイター名ではなく、プルダウンの内部的な表示範囲。
  // 旧版が選択状態を誤ってリストへ混ぜた場合も、ここで静かに掃除する。
  const cleaned = [...new Set(list
    .filter(value => typeof value === "string")
    .map(value => value.trim())
    .filter(value => value && !isCivitaiReservedScope(value)))];
  if (cleaned.length !== list.length || cleaned.some((value, index) => value !== list[index])) {
    list = cleaned;
    localStorage.setItem("civitaiUserList", JSON.stringify(list));
  }
  const legacy = (localStorage.getItem("civitaiUsername") || "").trim();
  if (legacy && !isCivitaiReservedScope(legacy) && !list.includes(legacy)) {
    list.unshift(legacy);
    localStorage.setItem("civitaiUserList", JSON.stringify(list));
  }
  return list;
}

function saveCivitaiUserList(list) {
  localStorage.setItem("civitaiUserList", JSON.stringify(list));
}

function getCurrentCivitaiUser() {
  const list = getCivitaiUserList();
  if (list.length === 0) return "";
  const saved = (localStorage.getItem("civitaiUsername") || "").trim();
  // Migrate the former standalone "New only" button setting into the selector.
  if (saved === "__ALL__" && localStorage.getItem("civitaiShowNewOnly") === "true") {
    localStorage.setItem("civitaiUsername", "__NEW__");
    localStorage.removeItem("civitaiShowNewOnly");
    return "__NEW__";
  }
  if (saved === "__ALL__" || saved === "__NEW__" || list.includes(saved)) {
    return saved;
  }
  return "__ALL__";
}

function getCivitaiLastSeenMap() {
  try {
    return JSON.parse(localStorage.getItem("civitaiLastSeenMap") || "{}");
  } catch (e) {
    return {};
  }
}

function saveCivitaiLastSeenMap(map) {
  localStorage.setItem("civitaiLastSeenMap", JSON.stringify(map));
}

function updateCivitaiStatus() {
  const username = getCurrentCivitaiUser();
  if (civitaiProfileLink) {
    const isSingleUser = username && username !== "__ALL__" && username !== "__NEW__";
    civitaiProfileLink.href = isSingleUser ? `https://civitai.com/user/${encodeURIComponent(username)}/images` : "https://civitai.com";
  }
  return Boolean(username);
}

function renderCivitaiUserSelect(unreadUsers = new Set()) {
  if (!civitaiUserSelect) return;
  const list = getCivitaiUserList();
  const currentUser = getCurrentCivitaiUser();
  const lang = getAppLanguage();
  const dict = i18nDict[lang] || i18nDict.ja;

  if (list.length === 0) {
    const noCreatorText = dict.civitaiNoCreator || "(未登録 - ＋から追加)";
    civitaiUserSelect.innerHTML = `<option value="" style="background-color: #1a1c23; color: var(--muted);">${escapeHtml(noCreatorText)}</option>`;
  } else {
    const allLabel = dict.civitaiAllCreators || "🌐 すべて (新着順)";
    const isAllSelected = (currentUser === "__ALL__" || !currentUser);
    const isNewOnlySelected = currentUser === "__NEW__";
    const hasAnyUnread = unreadUsers.size > 0;
    const allPrefix = hasAnyUnread ? "🔴 " : "";
    const allOption = `<option value="__ALL__" style="background-color: #1a1c23; color: #38bdf8; font-weight: bold;"${isAllSelected ? " selected" : ""}>${allPrefix}${escapeHtml(allLabel)}</option>`;
    const newOnlyLabel = dict.civitaiNewOnly || "✨ 新着のみ";
    const newOnlyOption = `<option value="__NEW__" style="background-color: #1a1c23; color: #fbbf24; font-weight: bold;"${isNewOnlySelected ? " selected" : ""}>${hasAnyUnread ? "🔴 " : ""}${escapeHtml(newOnlyLabel)}</option>`;

    const userOptions = list.map(u => {
      const isUnread = unreadUsers.has(u);
      const prefix = isUnread ? "🔴 👤 " : "👤 ";
      const suffix = isUnread ? (lang === "en" ? " (New)" : " (新着)") : "";
      const selected = (u === currentUser && !isAllSelected) ? " selected" : "";
      return `<option value="${escapeHtml(u)}" style="background-color: #1a1c23; color: #f8fafc;"${selected}>${prefix}${escapeHtml(u)}${suffix}</option>`;
    }).join("");

    civitaiUserSelect.innerHTML = allOption + newOnlyOption + userOptions;
  }

  if (civitaiUserDeleteBtn) {
    const canDelete = Boolean(currentUser && currentUser !== "__ALL__" && currentUser !== "__NEW__");
    civitaiUserDeleteBtn.disabled = !canDelete;
    civitaiUserDeleteBtn.style.opacity = canDelete ? "1" : "0.35";
    civitaiUserDeleteBtn.style.cursor = canDelete ? "pointer" : "not-allowed";
  }

  updateCivitaiStatus();
}

let isCheckingCivitaiUnread = false;
async function checkAllCivitaiCreatorsUnread() {
  if (isCheckingCivitaiUnread) return;
  isCheckingCivitaiUnread = true;
  try {
    const list = getCivitaiUserList();
    const lastSeenMap = getCivitaiLastSeenMap();
    const unreadSet = new Set();

    await Promise.all(list.map(async (user) => {
      const lastSeenId = Number(lastSeenMap[user] || 0);
      if (!lastSeenId) return;
      try {
        const res = await fetch(`https://civitai.com/api/v1/images?username=${encodeURIComponent(user)}&limit=1&sort=Newest&browsingLevel=127&nsfw=true&_t=${Date.now()}`);
        if (!res.ok) return;
        const data = await res.json();
        const latestItem = data.items && data.items[0];
        if (latestItem && Number(latestItem.id) > lastSeenId) {
          unreadSet.add(user);
        }
      } catch (e) {
        // network skip
      }
    }));

    renderCivitaiUserSelect(unreadSet);
  } catch (err) {
    safeConsole.debug("Civitai unread check skipped:", err);
  } finally {
    isCheckingCivitaiUnread = false;
  }
}

function getCachedCivitaiInspection(itemId) {
  try {
    const store = JSON.parse(localStorage.getItem("civitaiWfMap") || "{}");
    const entry = store[itemId];
    if (entry && typeof entry === "object" && typeof entry.ext === "string" && entry.ext) {
      return {
        wf: Boolean(entry.wf),
        ext: entry.ext,
        url: typeof entry.url === "string" ? entry.url : "",
      };
    }
  } catch (_) {}
  return null;
}

async function readCivitaiPrefixBytes(res, maxBytes = 131072) {
  if (!res.body?.getReader) {
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf, 0, Math.min(buf.byteLength, maxBytes));
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const needed = maxBytes - total;
      const slice = value.byteLength > needed ? value.subarray(0, needed) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (total >= maxBytes) break;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

async function checkCivitaiItemWf(item) {
  if (!item || !item.url) return { wf: false, ext: "", url: "" };

  const cached = getCachedCivitaiInspection(item.id);
  if (cached && cached.url) {
    return {
      wf: cached.wf,
      ext: cached.ext,
      url: cached.url,
    };
  }

  try {
    // Simple GET without a custom Range header avoids the CORS OPTIONS preflight
    // that image.civitai.com rejects with 301, while streaming only the prefix.
    const res = await fetch(item.url);
    if (res.ok || res.status === 206) {
      const bytes = await readCivitaiPrefixBytes(res, 131072);
      const ext = detectCivitaiMediaExtension(bytes, res.headers.get("content-type") || "");
      const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      const hasWf = (text.includes('"nodes"') && text.includes('"links"')) ||
                    (text.includes('"inputs"') && text.includes('"class_type"')) ||
                    text.includes('"workflow"');
      const canonicalUrl = projectCivitaiDirectUrl(res.url || item.url, ext);
      let store = {};
      try {
        store = JSON.parse(localStorage.getItem("civitaiWfMap") || "{}");
      } catch (_) {}
      store[item.id] = { wf: hasWf, ext, url: canonicalUrl };
      localStorage.setItem("civitaiWfMap", JSON.stringify(store));
      return {
        wf: hasWf,
        ext,
        url: canonicalUrl,
      };
    }
  } catch (err) {
    safeConsole.debug("Civitai WF check skipped:", err);
  }
  return {
    wf: cached?.wf || false,
    ext: cached?.ext || "",
    url: cached ? projectCivitaiDirectUrl(item.url, cached.ext) : item.url,
  };
}

function civitaiRequestUrl(url) {
  const requestUrl = new URL(url, window.location.origin);
  requestUrl.searchParams.set("_t", String(Date.now()));
  return requestUrl.toString();
}

function getCachedCivitaiGalleryItems(scopeKey) {
  try {
    const raw = localStorage.getItem(`civitaiGalleryCache_${scopeKey}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (_) {}
  return [];
}

function saveCachedCivitaiGalleryItems(scopeKey, items) {
  try {
    if (Array.isArray(items) && items.length > 0) {
      localStorage.setItem(`civitaiGalleryCache_${scopeKey}`, JSON.stringify(items.slice(0, 100)));
    }
  } catch (_) {}
}

function mergeCivitaiItems(existingItems, incomingItems) {
  const byId = new Map(existingItems.map(item => [String(item.id), item]));
  incomingItems.forEach(item => byId.set(String(item.id), item));
  return [...byId.values()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

async function fetchAndRenderCivitaiGallery({ loadMore = false, refresh = true } = {}) {
  if (!civitaiGalleryList) return;

function createCivitaiStatsHtml(stats) {
  if (!stats) return "";
  const hearts = Math.max(0, Number(stats.heartCount) || 0);
  const likes = Math.max(0, Number(stats.likeCount) || 0);
  const laughs = Math.max(0, Number(stats.laughCount) || 0);
  const cries = Math.max(0, Number(stats.cryCount) || 0);
  const comments = Math.max(0, Number(stats.commentCount) || 0);
  const total = hearts + likes + laughs + cries + comments;
  if (total === 0) return "";

  const badges = [];
  if (hearts > 0) {
    badges.push(`<span style="display: inline-flex; align-items: center; gap: 3px; color: #f43f5e; background: rgba(244, 63, 94, 0.12); padding: 1px 6px; border-radius: 10px; border: 1px solid rgba(244, 63, 94, 0.25); font-size: 10.5px;" title="ハート: ${hearts}">❤️ <strong>${hearts.toLocaleString()}</strong></span>`);
  }
  if (likes > 0) {
    badges.push(`<span style="display: inline-flex; align-items: center; gap: 3px; color: #38bdf8; background: rgba(56, 189, 248, 0.12); padding: 1px 6px; border-radius: 10px; border: 1px solid rgba(56, 189, 248, 0.25); font-size: 10.5px;" title="いいね: ${likes}">👍 <strong>${likes.toLocaleString()}</strong></span>`);
  }
  if (laughs > 0) {
    badges.push(`<span style="display: inline-flex; align-items: center; gap: 3px; color: #fbbf24; background: rgba(251, 191, 36, 0.12); padding: 1px 6px; border-radius: 10px; border: 1px solid rgba(251, 191, 36, 0.25); font-size: 10.5px;" title="笑い: ${laughs}">😂 <strong>${laughs.toLocaleString()}</strong></span>`);
  }
  if (cries > 0) {
    badges.push(`<span style="display: inline-flex; align-items: center; gap: 3px; color: #94a3b8; background: rgba(148, 163, 184, 0.12); padding: 1px 6px; border-radius: 10px; border: 1px solid rgba(148, 163, 184, 0.25); font-size: 10.5px;" title="泣き: ${cries}">😢 <strong>${cries.toLocaleString()}</strong></span>`);
  }
  if (comments > 0) {
    badges.push(`<span style="display: inline-flex; align-items: center; gap: 3px; color: #a78bfa; background: rgba(167, 139, 250, 0.12); padding: 1px 6px; border-radius: 10px; border: 1px solid rgba(167, 139, 250, 0.25); font-size: 10.5px;" title="コメント: ${comments}">💬 <strong>${comments.toLocaleString()}</strong></span>`);
  }

  return `<div class="civitai-stats-row" style="display: flex; gap: 6px; align-items: center; margin-top: 5px; flex-wrap: wrap;">${badges.join("")}</div>`;
}

  const lang = getAppLanguage();
  const dict = i18nDict[lang] || i18nDict.ja;
  const list = getCivitaiUserList();
  const username = getCurrentCivitaiUser() || "__ALL__";
  const isNewOnlyScope = username === "__NEW__";
  const isAll = username === "__ALL__" || isNewOnlyScope;
  const scopeKey = `${isNewOnlyScope ? "new" : (isAll ? "all" : "user")}:${isAll ? list.join("|") : username}`;

  if (list.length === 0) {
    civitaiGalleryState.items = [];
    civitaiGalleryState.nextPages = {};
    civitaiGalleryState.scopeKey = "";
    if (civitaiLoadMoreBtn) civitaiLoadMoreBtn.style.display = "none";
    civitaiGalleryList.innerHTML = `<span class="item-meta" style="padding: 18px; color: var(--muted); text-align: center; display: block;">${escapeHtml(dict.civitaiEmptyDesc || "Civitai クリエイターが登録されていません。「＋」ボタンから気になるクリエイター名を追加してください。")}</span>`;
    return;
  }

  const hasCachedScope = civitaiGalleryState.scopeKey === scopeKey;
  if (!loadMore && (!hasCachedScope || civitaiGalleryState.items.length === 0)) {
    const stored = getCachedCivitaiGalleryItems(scopeKey);
    if (stored.length > 0) {
      civitaiGalleryState.items = stored;
      civitaiGalleryState.scopeKey = scopeKey;
    }
  }
  if (loadMore && !hasCachedScope) loadMore = false;

  const hasExistingItems = civitaiGalleryState.items.length > 0;
  if (!hasExistingItems && (refresh || loadMore || !hasCachedScope)) {
    const loadingMsg = loadMore
      ? (dict.civitaiLoadingMore || "過去の投稿を読み込み中…")
      : (isAll
        ? (lang === "en" ? "Fetching newest posts from all creators..." : "登録クリエイター全員の新着を取得中...")
        : `Civitai からメディアを取得中 (${escapeHtml(username)})...`);
    civitaiGalleryList.innerHTML = `<span class="status-text" style="padding: 18px;">${escapeHtml(loadingMsg)}</span>`;
  }

  let fetchWarning = "";
  try {
    if (refresh || loadMore || !hasCachedScope) {
      if (isAll) {
        const usersToFetch = loadMore
          ? list.filter(u => civitaiGalleryState.nextPages[u])
          : list;
        const fetches = usersToFetch.map(async (u) => {
          const pageUrl = loadMore
            ? civitaiGalleryState.nextPages[u]
            : `https://civitai.com/api/v1/images?username=${encodeURIComponent(u)}&limit=25&sort=Newest&browsingLevel=127&nsfw=true`;
          if (!pageUrl) return [];
          try {
            const res = await fetch(civitaiRequestUrl(pageUrl));
            if (!res.ok) return [];
            const data = await res.json();
            civitaiGalleryState.nextPages[u] = data.metadata?.nextPage || null;
            return (data.items || []).map(it => ({ ...it, _creator: u }));
          } catch (e) {
            return [];
          }
        });
        const results = await Promise.all(fetches);
        const incoming = results.flat();
        if (incoming.length > 0 || !loadMore) {
          const newMerged = mergeCivitaiItems(
            loadMore ? civitaiGalleryState.items : [],
            incoming,
          );
          if (newMerged.length > 0) {
            civitaiGalleryState.items = newMerged;
            civitaiGalleryState.scopeKey = scopeKey;
            saveCachedCivitaiGalleryItems(scopeKey, newMerged);
          }
        }
      } else {
        const pageUrl = loadMore
          ? civitaiGalleryState.nextPages[username]
          : `https://civitai.com/api/v1/images?username=${encodeURIComponent(username)}&limit=50&sort=Newest&browsingLevel=127&nsfw=true`;
        if (pageUrl) {
          try {
            const res = await fetch(civitaiRequestUrl(pageUrl));
            if (!res.ok) {
              if (civitaiGalleryState.items.length > 0) {
                fetchWarning = `⚠️ Civitai API が一時的に過負荷 (${res.status} ${res.statusText}) のため、前回のキャッシュを表示しています。`;
              } else {
                throw new Error(`HTTP ${res.status} ${res.statusText}`);
              }
            } else {
              const data = await res.json();
              civitaiGalleryState.nextPages[username] = data.metadata?.nextPage || null;
              const newMerged = mergeCivitaiItems(
                loadMore ? civitaiGalleryState.items : [],
                (data.items || []).map(it => ({ ...it, _creator: username })),
              );
              civitaiGalleryState.items = newMerged;
              civitaiGalleryState.scopeKey = scopeKey;
              saveCachedCivitaiGalleryItems(scopeKey, newMerged);
            }
          } catch (err) {
            if (civitaiGalleryState.items.length > 0) {
              fetchWarning = `⚠️ Civitai API 通信障害 (${err.message})。前回のキャッシュを表示しています。`;
            } else {
              throw err;
            }
          }
        }
      }
    }
    const items = civitaiGalleryState.items;

    // 新着判定
    const lastSeenMap = getCivitaiLastSeenMap();
    let newItemsCount = 0;

    if (!isAll) {
      const lastSeenId = Number(lastSeenMap[username] || 0);
      const newestId = items.length > 0 ? Number(items[0].id) : 0;
      if (lastSeenId === 0) {
        newItemsCount = items.length;
      } else if (newestId > lastSeenId) {
        newItemsCount = items.filter(it => Number(it.id) > lastSeenId).length;
      }
    } else {
      list.forEach(u => {
        const lastSeenId = Number(lastSeenMap[u] || 0);
        const uItems = items.filter(it => (it._creator || it.username || "") === u);
        if (lastSeenId === 0) {
          newItemsCount += uItems.length;
        } else {
          newItemsCount += uItems.filter(it => Number(it.id) > lastSeenId).length;
        }
      });
    }

    if (newItemsCount > 0) {
      if (civitaiNewBadge) {
        civitaiNewBadge.textContent = `🔴 ${(dict.civitaiNewBadge || "{count}件の新着").replace("{count}", newItemsCount)}`;
        civitaiNewBadge.style.display = "inline-flex";
      }
      if (civitaiMarkReadBtn) {
        civitaiMarkReadBtn.style.display = "inline-flex";
        civitaiMarkReadBtn.onclick = () => {
          // The API result is sorted by publication time, whereas unread state uses
          // Civitai IDs. Store the largest ID we received for each creator so one
          // click reliably acknowledges every displayed new item.
          const updatedLastSeenMap = getCivitaiLastSeenMap();
          const creatorsToMark = isAll ? list : [username];
          creatorsToMark.forEach((creator) => {
            const highestSeenId = items
              .filter(item => (item._creator || item.username || "") === creator)
              .reduce((highest, item) => Math.max(highest, Number(item.id) || 0), 0);
            if (highestSeenId > 0) updatedLastSeenMap[creator] = highestSeenId;
          });
          saveCivitaiLastSeenMap(updatedLastSeenMap);
          fetchAndRenderCivitaiGallery({ refresh: false });
        };
      }
    } else {
      if (civitaiNewBadge) civitaiNewBadge.style.display = "none";
      if (civitaiMarkReadBtn) civitaiMarkReadBtn.style.display = "none";
    }

    const hasMore = isAll
      ? list.some(u => Boolean(civitaiGalleryState.nextPages[u]))
      : Boolean(civitaiGalleryState.nextPages[username]);
    if (civitaiLoadMoreBtn) {
      civitaiLoadMoreBtn.style.display = hasMore ? "inline-flex" : "none";
      civitaiLoadMoreBtn.disabled = !hasMore;
      civitaiLoadMoreBtn.textContent = dict.civitaiLoadMore || "↓ 過去の投稿をさらに読み込む";
      civitaiLoadMoreBtn.onclick = () => fetchAndRenderCivitaiGallery({ loadMore: true });
    }

    const visibleItems = isNewOnlyScope
      ? items.filter(item => Number(item.id) > Number(lastSeenMap[item._creator || item.username || ""] || 0))
      : items;

    civitaiPaletteFiles = visibleItems.map(item => {
      const isVideo = item.type === "video";
      const cachedInspection = getCachedCivitaiInspection(item.id);
      const directUrl = safeHttpUrl(cachedInspection?.url || projectCivitaiDirectUrl(item.url, cachedInspection?.ext || ""));
      if (!directUrl) return;
      const rawPreviewBase = safeHttpUrl(item.url) || directUrl;
      const previewSrc = isVideo ? directUrl : (rawPreviewBase.includes("/original=true/") ? rawPreviewBase.replace("/original=true/", "/width=450/") : directUrl);
      return {
        key: `Civitai ID:${item.id}`,
        url: directUrl,
        previewUrl: previewSrc,
        isVideo,
        isCivitai: true,
      };
    });
    renderUrlPalette();

    civitaiGalleryList.className = "result-list civitai-grid";
    civitaiGalleryList.innerHTML = "";
    if (visibleItems.length === 0) {
      const emptyText = isNewOnlyScope
        ? (dict.civitaiNoNewItems || "新着の投稿はありません。")
        : (lang === "en" ? "No media posts found on Civitai." : "Civitai に投稿されたメディアが見つかりませんでした。");
      civitaiGalleryList.innerHTML = `<span class="item-meta" style="padding: 18px; text-align: center;">${escapeHtml(emptyText)}</span>`;
      return;
    }

    visibleItems.forEach(item => {
      const itemCreator = item._creator || item.username || "";
      const lastSeenId = Number(lastSeenMap[itemCreator] || 0);
      const isNewItem = (lastSeenId > 0 && Number(item.id) > lastSeenId);
      const article = document.createElement("article");
      article.className = "civitai-card";

      const isVideo = item.type === "video";
      const cachedInspection = getCachedCivitaiInspection(item.id);
      const directUrl = safeHttpUrl(cachedInspection?.url || projectCivitaiDirectUrl(item.url, cachedInspection?.ext || ""));
      if (!directUrl) return;
      const safeItemUrl = safeHttpUrl(item.url) || directUrl;
      const civitaiPostPageUrl = `https://civitai.com/images/${encodeURIComponent(String(item.id))}`;

      let thumbHtml = "";
      if (isVideo) {
        thumbHtml = `
          <video src="${escapeHtml(directUrl)}" preload="metadata" muted playsinline loop style="pointer-events: none;"></video>
          <div class="civitai-video-play-indicator">▶</div>
        `;
      } else {
        const previewSrc = safeItemUrl.includes("/original=true/") ? safeItemUrl.replace("/original=true/", "/width=450/") : directUrl;
        thumbHtml = `<img alt="" src="${escapeHtml(previewSrc)}" loading="lazy">`;
      }

      const dateStr = item.createdAt ? new Date(item.createdAt).toLocaleDateString() : "";
      const dimensions = item.width && item.height ? `${item.width}×${item.height}` : "";

      const creatorTagHtml = itemCreator
        ? `<button type="button" class="civitai-creator-tag" data-username="${escapeHtml(itemCreator)}" title="${escapeHtml(itemCreator)} の投稿だけに絞り込む">👤 ${escapeHtml(itemCreator)}</button>`
        : `<span></span>`;

      const civitaiPrompt = item.meta?.prompt;
      if (civitaiPrompt) {
        civitaiPromptsMap[item.id] = civitaiPrompt;
      }

      const promptBtnHtml = civitaiPrompt
        ? `<button type="button" class="ghost-button civitai-prompt-btn" data-id="${escapeHtml(String(item.id))}" style="height: 30px; font-size: 11px; padding: 0 8px; color: #fbbf24; border-color: rgba(251, 191, 36, 0.4); display: inline-flex; align-items: center; gap: 3px;" title="生成プロンプトをコピー">📝 ${escapeHtml(dict.civitaiPrompt || "プロンプト")}</button>`
        : "";

      article.innerHTML = `
        <div class="civitai-card-media-wrap" style="position: relative; width: 100%; aspect-ratio: 3 / 4; background: #090a0f; overflow: hidden;">
          <a href="${escapeHtml(directUrl)}" target="_blank" rel="noopener noreferrer" class="civitai-card-media" title="直リンクを表示">
            ${thumbHtml}
          </a>
          <div class="civitai-card-overlay-top">
            ${creatorTagHtml}
            <div class="civitai-card-badges-col">
              ${isNewItem ? `<span class="civitai-new-item-badge" style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(239, 68, 68, 0.9); backdrop-filter: blur(4px); color: #fff; border: 1px solid rgba(239, 68, 68, 0.5); font-weight: bold; box-shadow: 0 2px 4px rgba(0,0,0,0.3);">✨ NEW</span>` : ""}
              ${isVideo ? `<span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(14, 165, 233, 0.9); backdrop-filter: blur(4px); color: #fff; font-weight: bold; box-shadow: 0 2px 4px rgba(0,0,0,0.3);">🎬 VIDEO</span>` : ""}
              <span class="civitai-wf-badge-placeholder" data-id="${escapeHtml(String(item.id))}"></span>
              ${item.nsfwLevel && item.nsfwLevel !== "None" ? `<span style="font-size: 10px; padding: 2px 6px; border-radius: 4px; background: rgba(244, 63, 94, 0.9); backdrop-filter: blur(4px); color: #fff; font-weight: bold; box-shadow: 0 2px 4px rgba(0,0,0,0.3);">${escapeHtml(item.nsfwLevel)}</span>` : ""}
            </div>
          </div>
        </div>
        <div class="civitai-card-body">
          <div class="civitai-card-meta-row">
            <span class="item-id">#${escapeHtml(String(item.id))}</span>
            <span style="font-size: 10.5px;">${escapeHtml(dateStr)} ${dimensions ? `· ${escapeHtml(dimensions)}` : ""}</span>
          </div>
          <div class="civitai-card-stats">
            ${createCivitaiStatsHtml(item.stats)}
          </div>
          <div class="civitai-card-actions">
            ${promptBtnHtml}
            <button type="button" class="ghost-button civitai-copy-btn" data-url="${escapeHtml(directUrl)}" style="flex: 1; height: 30px; font-size: 11px; padding: 0 8px; justify-content: center;">📋 ${escapeHtml(dict.copyUrl || "URLコピー")}</button>
            <a href="${escapeHtml(civitaiPostPageUrl)}" target="_blank" rel="noopener noreferrer" class="ghost-button civitai-post-link" style="height: 30px; font-size: 11px; padding: 0 8px; text-decoration: none; display: inline-flex; align-items: center; justify-content: center;" title="Civitai で投稿の編集・削除・確認を行う">Civitai ↗</a>
          </div>
        </div>
      `;

      if (isVideo) {
        const videoEl = article.querySelector("video");
        if (videoEl) {
          article.addEventListener("mouseenter", () => {
            videoEl.play().catch(() => {});
          });
          article.addEventListener("mouseleave", () => {
            videoEl.pause();
          });
        }
      }

      civitaiGalleryList.append(article);

      checkCivitaiItemWf(item).then(inspection => {
        if (inspection?.wf) {
          const badgePlaceholder = article.querySelector('.civitai-wf-badge-placeholder');
          if (badgePlaceholder) {
            badgePlaceholder.innerHTML = '<span class="meta-badge" style="background: rgba(16, 185, 129, 0.9); backdrop-filter: blur(4px); color: #fff; border: 1px solid rgba(16, 185, 129, 0.6); font-size: 9.5px; padding: 2px 6px; border-radius: 4px; font-weight: 600; box-shadow: 0 2px 4px rgba(0,0,0,0.3);" title="ComfyUIワークフローが完全な形で含まれています。">🧬 WF</span>';
          }
        }
        const canonicalUrl = safeHttpUrl(inspection?.url || "");
        if (canonicalUrl && canonicalUrl !== directUrl) {
          const copyBtnEl = article.querySelector(".civitai-copy-btn");
          if (copyBtnEl) copyBtnEl.dataset.url = canonicalUrl;
          const mediaLinkEl = article.querySelector(".civitai-card-media");
          if (mediaLinkEl) mediaLinkEl.href = canonicalUrl;
          const paletteEntry = civitaiPaletteFiles.find(entry => entry && entry.key === `Civitai ID:${item.id}`);
          if (paletteEntry) {
            paletteEntry.url = canonicalUrl;
            renderUrlPalette();
          }
        }
      });
    });

    if (fetchWarning) {
      const banner = document.createElement("div");
      banner.className = "civitai-warning-banner";
      banner.style.cssText = "grid-column: 1 / -1; padding: 10px 14px; background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 8px; color: #fbbf24; font-size: 12px; margin-bottom: 8px; display: flex; align-items: center; justify-content: space-between;";
      const msgSpan = document.createElement("span");
      msgSpan.textContent = fetchWarning;
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "ghost-button";
      closeBtn.style.cssText = "height: 24px; font-size: 11px; padding: 0 8px; color: #fbbf24; border-color: rgba(245, 158, 11, 0.4); margin-left: 8px;";
      closeBtn.textContent = "✕";
      closeBtn.addEventListener("click", () => banner.remove());
      banner.append(msgSpan, closeBtn);
      civitaiGalleryList.prepend(banner);
    }

    // ✨ 案A: 「新着のみ」または個別クリエイターで画面に表示されたアイテムを自動既読化
    // （現在の画面ではそのまま閲覧でき、次回「更新」を押した時や次回アクセス時に表示されなくなる）
    if (visibleItems.length > 0) {
      const updatedLastSeen = getCivitaiLastSeenMap();
      let hasUpdate = false;
      const targetCreators = (!isAll) ? [username] : (isNewOnlyScope ? list : []);
      targetCreators.forEach(creator => {
        const creatorItems = visibleItems.filter(it => (it._creator || it.username || "") === creator);
        if (creatorItems.length > 0) {
          const highest = creatorItems.reduce((max, it) => Math.max(max, Number(it.id) || 0), 0);
          const current = Number(updatedLastSeen[creator] || 0);
          if (highest > current) {
            updatedLastSeen[creator] = highest;
            hasUpdate = true;
          }
        }
      });
      if (hasUpdate) {
        saveCivitaiLastSeenMap(updatedLastSeen);
      }
    }

    checkAllCivitaiCreatorsUnread();

  } catch (err) {
    safeConsole.error("Civitai gallery fetch error:", err);
    if (civitaiGalleryState.items.length === 0) {
      civitaiGalleryList.innerHTML = `<span class="item-meta error" style="padding: 18px; color: var(--danger);">Civitai ギャラリーの取得に失敗しました: ${escapeHtml(err.message)}</span>`;
    } else {
      const existingBanner = civitaiGalleryList.querySelector(".civitai-warning-banner");
      if (!existingBanner) {
        const banner = document.createElement("div");
        banner.className = "civitai-warning-banner";
        banner.style.cssText = "grid-column: 1 / -1; padding: 10px 14px; background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 8px; color: #fbbf24; font-size: 12px; margin-bottom: 8px; display: flex; align-items: center; justify-content: space-between;";
        const msgSpan = document.createElement("span");
        msgSpan.textContent = `⚠️ Civitai API 通信障害 (${err.message})。前回のキャッシュを表示しています。`;
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "ghost-button";
        closeBtn.style.cssText = "height: 24px; font-size: 11px; padding: 0 8px; color: #fbbf24; border-color: rgba(245, 158, 11, 0.4); margin-left: 8px;";
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", () => banner.remove());
        banner.append(msgSpan, closeBtn);
        civitaiGalleryList.prepend(banner);
      }
    }
  }
}

function getCivitaiPaletteFiles() {
  return civitaiPaletteFiles;
}

return { fetchAndRenderCivitaiGallery, getCivitaiLastSeenMap, getCivitaiUserList, getCurrentCivitaiUser, getCivitaiPaletteFiles, renderCivitaiUserSelect, saveCivitaiLastSeenMap, saveCivitaiUserList, updateCivitaiStatus };
}
