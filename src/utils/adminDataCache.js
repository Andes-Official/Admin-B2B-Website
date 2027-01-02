// Unified in-memory + optional sessionStorage TTL cache with in-flight request deduplication.
// Strictly reduces Cloud Function invocations and Firestore reads while making repeat tab visits instant.

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const memoryCache = new Map(); // key -> { value, expiresAt, sessionKey }
const inflightRequests = new Map(); // key -> Promise
const trackedSessionKeys = new Set();

function readSessionEntry(sessionKey) {
  if (!sessionKey || typeof sessionStorage === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(sessionKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !("value" in parsed) || !("expiresAt" in parsed)) {
      return null;
    }
    if (Date.now() > Number(parsed.expiresAt)) {
      sessionStorage.removeItem(sessionKey);
      return null;
    }
    return { value: parsed.value, expiresAt: Number(parsed.expiresAt), sessionKey };
  } catch {
    return null;
  }
}

function writeSessionEntry(sessionKey, value, expiresAt) {
  if (!sessionKey || typeof sessionStorage === "undefined") return;
  try {
    trackedSessionKeys.add(sessionKey);
    sessionStorage.setItem(sessionKey, JSON.stringify({ value, expiresAt }));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function removeSessionEntry(sessionKey) {
  if (!sessionKey || typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.removeItem(sessionKey);
  } catch {
    // Ignore
  }
}

export function peekCached(key, { persistSession = false, sessionKey = null } = {}) {
  const now = Date.now();
  const entry = memoryCache.get(key);
  if (entry) {
    if (now <= entry.expiresAt) return entry.value;
    memoryCache.delete(key);
  }
  if (persistSession && sessionKey) {
    const sEntry = readSessionEntry(sessionKey);
    if (sEntry) {
      trackedSessionKeys.add(sessionKey);
      memoryCache.set(key, sEntry);
      return sEntry.value;
    }
  }
  return undefined;
}

export function setCached(key, value, { ttlMs = DEFAULT_TTL_MS, persistSession = false, sessionKey = null } = {}) {
  const expiresAt = Date.now() + Math.max(1, Number(ttlMs) || DEFAULT_TTL_MS);
  const resolvedSessionKey = persistSession ? sessionKey : null;
  memoryCache.set(key, { value, expiresAt, sessionKey: resolvedSessionKey });
  if (resolvedSessionKey) {
    writeSessionEntry(resolvedSessionKey, value, expiresAt);
  }
  return value;
}

export async function getOrFetchCached(
  key,
  fetcher,
  { ttlMs = DEFAULT_TTL_MS, force = false, persistSession = false, sessionKey = null } = {},
) {
  if (!force) {
    const hit = peekCached(key, { persistSession, sessionKey });
    if (hit !== undefined) return hit;
    const inflight = inflightRequests.get(key);
    if (inflight) return inflight;
  }

  const promise = Promise.resolve()
    .then(() => fetcher())
    .then((value) => {
      setCached(key, value, { ttlMs, persistSession, sessionKey });
      return value;
    })
    .finally(() => {
      if (inflightRequests.get(key) === promise) {
        inflightRequests.delete(key);
      }
    });

  inflightRequests.set(key, promise);
  return promise;
}

export function invalidateCache(keyOrPrefix) {
  if (!keyOrPrefix) return;
  for (const [key, entry] of memoryCache.entries()) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      if (entry?.sessionKey) removeSessionEntry(entry.sessionKey);
      memoryCache.delete(key);
    }
  }
  for (const key of Array.from(inflightRequests.keys())) {
    if (key === keyOrPrefix || key.startsWith(keyOrPrefix)) {
      inflightRequests.delete(key);
    }
  }
}

export function clearAllAdminDataCaches() {
  for (const entry of memoryCache.values()) {
    if (entry?.sessionKey) removeSessionEntry(entry.sessionKey);
  }
  for (const sessionKey of trackedSessionKeys) {
    removeSessionEntry(sessionKey);
  }
  trackedSessionKeys.clear();
  memoryCache.clear();
  inflightRequests.clear();
}

export const ADMIN_CACHE_KEYS = {
  SUBSCRIBERS: "admin:subscribers",
  PASS_HOLDERS: "admin:pass_holders",
  REVOKED_USERS: "admin:revoked_users",
  DEACTIVATION_AUDITS: "admin:deactivation_audits",
  STAFF_LIST: "admin:staff_list",
  STAFF_AUDIT: "admin:staff_audit",
  DELIVERY_OVERRIDES: "admin:delivery_overrides",
  STALL_CODES: "admin:stall_codes",
  PRICES_RAW: "admin:prices_raw",
  USERS_COUNT: "admin:users_count",
  COUPON_ORDERS: "admin:coupon_orders",
  CHECKLIST_STATIC: "admin:checklist_static:",
  CHECKLIST_DAY: "admin:checklist_day:",
};

export const ADMIN_SESSION_KEYS = {
  SUBSCRIBERS: "andes_b2b_subscribers_cache_v3",
};
