export function readCustomerDeepLinkParam(search = "") {
  try {
    const raw = new URLSearchParams(String(search || "")).get("customer") || "";
    return raw.trim();
  } catch {
    return "";
  }
}

export function stripCustomerDeepLinkParam(win = typeof window !== "undefined" ? window : null) {
  if (!win || !win.location || !win.history?.replaceState) return;
  try {
    const url = new URL(win.location.href);
    if (!url.searchParams.has("customer")) return;
    url.searchParams.delete("customer");
    win.history.replaceState(win.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // ignore history errors
  }
}

export function looksLikeFirebaseUid(val = "") {
  const s = String(val || "").trim();
  if (s.length < 18 || s.length > 40) return false;
  if (/[\s@]/.test(s)) return false;
  if (/^\+?\d{8,15}$/.test(s)) return false;
  return /^[A-Za-z0-9_-]+$/.test(s);
}

export function resolveSubscriberDrawerState({
  member = null,
  deepLinkCustomer = "",
  deepLinkDismissed = false,
  loading = false,
} = {}) {
  const hasDeepLink = Boolean(String(deepLinkCustomer || "").trim()) && !deepLinkDismissed;
  if (member) return { open: true, mode: "ready" };
  if (!hasDeepLink) return { open: false, mode: "closed" };
  if (loading) return { open: true, mode: "loading" };
  return { open: true, mode: "not_found" };
}
