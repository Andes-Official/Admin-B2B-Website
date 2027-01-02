export const OVERVIEW_SNAP_STORAGE_KEY = "andes_overview_snap_v2";
export const LAST_PORTAL_TARGET_KEY = "andes_last_portal_target_v1";
export const OVERVIEW_SNAP_MAX_AGE_MS = 4 * 60 * 60 * 1000;
const OVERVIEW_SNAP_MAX_ENTRIES = 6;

const AGGREGATE_DATA_KEYS = [
  "meta",
  "kpis",
  "stores",
  "channels",
  "exceptions",
  "dailySeries",
  "hourlySeries",
  "hourlyMeta",
  "cx",
];

function safeGetStorage() {
  if (typeof globalThis === "undefined") return null;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function isPeriodKeyCompatibleWithMeta(periodKey, meta) {
  const key = String(periodKey || "").trim();
  if (!key) return false;
  if (meta?.isAllTime === true) {
    return key === "all";
  }
  if (/^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}$/.test(key) && meta?.start && meta?.end) {
    return `${meta.start}|${meta.end}` === key;
  }
  return true;
}

export function buildOverviewSnapKey({ uid, storeId, periodKey }) {
  return `${String(uid || "").trim()}|${String(storeId || "all").trim()}|${String(periodKey || "").trim()}`;
}

function readAllSnapshots() {
  const storage = safeGetStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(OVERVIEW_SNAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function pickAggregateData(data) {
  if (!data || typeof data !== "object") return null;
  const clean = {};
  for (const key of AGGREGATE_DATA_KEYS) {
    if (data[key] !== undefined) {
      clean[key] = data[key];
    }
  }
  return clean;
}

export function readOverviewSnapshot({ uid, storeId, periodKey, nowMs = Date.now() }) {
  const safeUid = String(uid || "").trim();
  if (!safeUid) return null;
  const key = buildOverviewSnapKey({ uid: safeUid, storeId, periodKey });
  const all = readAllSnapshots();
  const entry = all[key];
  if (!entry || typeof entry !== "object") return null;
  if (String(entry.uid || "") !== safeUid) return null;
  const savedAt = Number(entry.savedAt || 0);
  if (!Number.isFinite(savedAt) || savedAt <= 0 || nowMs - savedAt > OVERVIEW_SNAP_MAX_AGE_MS) {
    return null;
  }
  const cleanData = pickAggregateData(entry.data);
  if (!cleanData || !cleanData.kpis || !cleanData.meta) return null;
  if (!isPeriodKeyCompatibleWithMeta(periodKey, cleanData.meta)) return null;
  return {
    data: cleanData,
    openIssuesCount: Math.max(0, Number(entry.openIssuesCount || 0)),
    savedAt,
  };
}

export function writeOverviewSnapshot({
  uid,
  storeId,
  periodKey,
  data,
  openIssuesCount = 0,
  nowMs = Date.now(),
}) {
  const safeUid = String(uid || "").trim();
  if (!safeUid) return false;
  const cleanData = pickAggregateData(data);
  if (!cleanData || !cleanData.kpis || !cleanData.meta) return false;
  if (!isPeriodKeyCompatibleWithMeta(periodKey, cleanData.meta)) return false;
  const storage = safeGetStorage();
  if (!storage) return false;

  const key = buildOverviewSnapKey({ uid: safeUid, storeId, periodKey });
  const all = readAllSnapshots();
  all[key] = {
    uid: safeUid,
    data: cleanData,
    openIssuesCount: Math.max(0, Number(openIssuesCount || 0)),
    savedAt: nowMs,
  };

  // Prune expired and enforce LRU max entry limit
  const validEntries = Object.entries(all)
    .filter(([, v]) => v && typeof v === "object" && nowMs - Number(v.savedAt || 0) <= OVERVIEW_SNAP_MAX_AGE_MS)
    .sort((a, b) => Number(b[1].savedAt || 0) - Number(a[1].savedAt || 0))
    .slice(0, OVERVIEW_SNAP_MAX_ENTRIES);

  const trimmed = {};
  for (const [k, v] of validEntries) {
    trimmed[k] = v;
  }

  try {
    storage.setItem(OVERVIEW_SNAP_STORAGE_KEY, JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}

export function clearOverviewSnapshots() {
  const storage = safeGetStorage();
  if (!storage) return;
  try {
    storage.removeItem(OVERVIEW_SNAP_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function readLastPortalTarget() {
  const storage = safeGetStorage();
  if (!storage) return "";
  try {
    const val = storage.getItem(LAST_PORTAL_TARGET_KEY);
    return typeof val === "string" ? val.trim() : "";
  } catch {
    return "";
  }
}

export function writeLastPortalTarget(tabKey) {
  const safeKey = String(tabKey || "").trim();
  if (!safeKey) return;
  const storage = safeGetStorage();
  if (!storage) return;
  try {
    storage.setItem(LAST_PORTAL_TARGET_KEY, safeKey);
  } catch {
    // ignore storage errors
  }
}

export function clearLastPortalTarget() {
  const storage = safeGetStorage();
  if (!storage) return;
  try {
    storage.removeItem(LAST_PORTAL_TARGET_KEY);
  } catch {
    // ignore storage errors
  }
}
