const STATIC_RELAY_SUFFIXES = [".pages.dev", ".web.app", ".vercel.app", ".netlify.app"];

// Identifies known third-party static-hosting relay domains (non-custom zones)
// so new relay hosts can be added without scattering suffix checks across the app.
export function isStaticRelayHost(urlOrHost) {
  if (!urlOrHost) return false;
  let host = "";
  try {
    host = new URL(urlOrHost).hostname.toLowerCase();
  } catch (_) {
    host = String(urlOrHost).trim().toLowerCase().replace(/^\.+/, "");
  }
  return STATIC_RELAY_SUFFIXES.some(suffix => host.endsWith(suffix));
}

// The probe tests one selected static relay host, not merely any reachable Worker.
export function matchesSelectedRelayProbe(selectedUrl, response) {
  if (!response?.ok || !(response.headers?.get("content-type") || "").toLowerCase().includes("image/webp")) return false;
  let selected;
  let final;
  try {
    selected = new URL(selectedUrl);
    final = new URL(response.url);
  } catch (_) { return false; }
  const host = selected.hostname.toLowerCase();
  if (!isStaticRelayHost(host)) return true; // Direct custom-domain mode has no static relay identity.
  const match = /^\/r\/([^/]+)\/404-character\.webp$/.exec(final.pathname);
  if (!match || final.hostname.toLowerCase() === host) return false;
  const relayId = decodeURIComponent(match[1]).toLowerCase();
  const firstLabel = host.split(".")[0];
  if (relayId !== host && relayId !== firstLabel) return false;
  return response.headers.get("x-cividge-relay-host")?.toLowerCase() === host;
}
