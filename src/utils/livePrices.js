import { collection, getDocs } from "firebase/firestore";
import { db } from "../firebase";
import { ADMIN_CACHE_KEYS, getOrFetchCached, invalidateCache } from "./adminDataCache";

const PRICES_TTL_MS = 10 * 60 * 1000;
const norm = (s) => String(s || "").toLowerCase().replace(/_regular$/i, "").replace(/\s+/g, " ").trim();

let normalizedPriceMap = null;
let normalizedSourceRef = null;

/**
 * Shared cached fetch of raw `prices` documents (10 min TTL) so Analytics,
 * Order Editor, Investors, CreateOrderLinkModal, Dark Store lanes, PlanEditor,
 * and `loadLivePrices` all reuse the exact same Firestore read.
 */
export async function loadPricesDocs({ force = false } = {}) {
  return getOrFetchCached(
    ADMIN_CACHE_KEYS.PRICES_RAW,
    async () => {
      const snap = await getDocs(collection(db, "prices"));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    { ttlMs: PRICES_TTL_MS, force },
  );
}

export function invalidatePricesCache() {
  normalizedPriceMap = null;
  normalizedSourceRef = null;
  invalidateCache(ADMIN_CACHE_KEYS.PRICES_RAW);
}

// Current selling prices from the `prices` collection, keyed by lower-cased service name.
export async function loadLivePrices({ force = false } = {}) {
  const docs = await loadPricesDocs({ force });
  if (!force && normalizedPriceMap && normalizedSourceRef === docs) return normalizedPriceMap;

  const map = {};
  const put = (name, d) => {
    const piece = Number(d.rateByPiece ?? d.rateByPair) || 0;
    const kg = Number(d.rateByKg) || 0;
    if (name && (piece > 0 || kg > 0)) map[norm(name)] = { piece, kg };
  };
  docs.forEach((d) => {
    put(d.serviceName, d);
    (Array.isArray(d.subServices) ? d.subServices : []).forEach((s) => {
      if (!s || typeof s !== "object") return;
      if (s.name) {
        put(s.name, s);
        if (d.serviceName) put(`${d.serviceName} (${s.name})`, s);
      }
      if (s.serviceName) {
        put(s.serviceName, s);
        if (d.serviceName) put(`${d.serviceName} (${s.serviceName})`, s);
      }
    });
  });
  normalizedSourceRef = docs;
  normalizedPriceMap = map;
  return map;
}

/**
 * Fills service lines that have no price yet (order not weighed/billed, nothing
 * stored on the order) with the current catalog rate x pieces. Lines are flagged
 * `estimated` and `fromCatalog`; real amounts are never touched.
 */
export function fillFromCatalog(order, prices) {
  if (!order || !prices || !Array.isArray(order.serviceBreakdown)) return order;
  let changed = false;
  const lines = order.serviceBreakdown.map((line) => {
    if (Number(line.amount) > 0) return line;
    const p = prices[norm(line.name)];
    if (!p) return line;
    const qty = Number(line.quantity) || 0;
    const amount = p.piece > 0 ? p.piece * qty : 0;
    if (!(amount > 0)) return line;
    changed = true;
    return { ...line, amount: Math.round(amount), unitRate: line.unitRate || p.piece, estimated: true, fromCatalog: true };
  });
  return changed ? { ...order, serviceBreakdown: lines } : order;
}
