// Classifies a /404-character.webp probe response purely from HTTP response facts
// (final URL shape + X-Cividge-Relay-Host echo), without hardcoding relay domain suffixes.
export function classifyRelayProbe(selectedUrl, response) {
  if (!response?.ok || !(response.headers?.get("content-type") || "").toLowerCase().includes("image/webp")) {
    return { ok: false, mode: "none" };
  }
  let selected;
  let final;
  try {
    selected = new URL(selectedUrl);
    final = new URL(response.url);
  } catch (_) {
    return { ok: false, mode: "none" };
  }
  const host = selected.hostname.toLowerCase();
  const finalHost = final.hostname.toLowerCase();
  if (response.headers.get("x-cividge-relay-host")?.toLowerCase() !== host) {
    return { ok: false, mode: "none" };
  }
  if (finalHost === host && final.pathname === "/404-character.webp") {
    return { ok: true, mode: "worker_direct" };
  }
  if (finalHost !== host) {
    const match = /^\/r\/([^/]+)\/404-character\.webp$/.exec(final.pathname);
    if (match && decodeURIComponent(match[1]).toLowerCase() === host) {
      return { ok: true, mode: "static_relay" };
    }
  }
  return { ok: false, mode: "none" };
}

// The probe tests one selected host, not merely any reachable Worker.
export function matchesSelectedRelayProbe(selectedUrl, response) {
  return classifyRelayProbe(selectedUrl, response).ok;
}
