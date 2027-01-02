/**
 * Pure helpers for automatic Full-DB search across `cartdetails` on Admin B2C Orders.
 */

export function classifyFullDbQuery(rawQuery = "") {
  const trimmed = String(rawQuery || "").trim();
  const clean = trimmed.replace(/^#/, "").trim();
  const digits = clean.replace(/\D/g, "");

  if (!clean) {
    return { kind: "none", trimmed: "", clean: "", digits: "", shouldAutoSearch: false };
  }
  if (/^\d{1,7}$/.test(clean)) {
    return { kind: "orderNumber", trimmed, clean, digits: clean, numericOrderNumber: Number(clean), shouldAutoSearch: true };
  }
  if (digits.length >= 10 && digits.length <= 13 && /^[\d\s+\-()]+$/.test(trimmed)) {
    const ten = digits.slice(-10);
    const variants = [...new Set([ten, `+91${ten}`, `91${ten}`, clean])].slice(0, 4);
    return { kind: "phone", trimmed, clean, digits: ten, phoneVariants: variants, shouldAutoSearch: true };
  }
  if (clean.length >= 12 && /^[a-zA-Z0-9_-]+$/.test(clean)) {
    return { kind: "idOrPayment", trimmed, clean, digits, shouldAutoSearch: true };
  }
  if (clean.length >= 3 && /[a-zA-Z]{2,}/.test(clean)) {
    return { kind: "name", trimmed, clean, digits, shouldAutoSearch: true, onlyWhenLocalEmpty: true };
  }
  return { kind: "none", trimmed, clean, digits, shouldAutoSearch: false };
}

/**
 * Title-cases words for Firestore prefix search (`userName >= cap && userName < cap + '\uf8ff'`).
 */
export function buildNamePrefixVariants(raw = "") {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return [];
  const cap = trimmed
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ""))
    .join(" ");
  return [...new Set([trimmed, cap])].filter(Boolean);
}

/**
 * Merges live date-range orders with older Full-DB search hits, preferring the live doc on ID collision.
 */
export function mergeFullDbOrders(liveOrders = [], fullDbOrders = []) {
  const byId = new Map();
  for (const ord of fullDbOrders || []) {
    if (!ord?.id) continue;
    byId.set(String(ord.id), { ...ord, _fromFullDb: true });
  }
  for (const ord of liveOrders || []) {
    if (!ord?.id) continue;
    byId.set(String(ord.id), ord);
  }
  return [...byId.values()];
}
