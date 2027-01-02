/**
 * Canonical Reconciled Analytics Engine — Single Source of Truth
 * Powers Overview, 6-Tab Analytics, and Investor Relations with zero drift.
 *
 * Rules:
 * - Pure functions only: NEVER mutates input orders or writes to Firestore.
 * - All date/hour/weekday/month bucketing uses Asia/Kolkata (IST, UTC+05:30).
 * - Unmeasured metrics (e.g., rider SLA without real timestamps) return `null`.
 * - Cost/margin estimates without catalog `estCostInr` are marked `estimated: true`.
 */

import { extractOrderCoordinates, resolveActivatedArea } from "./puneAreas";
import { calculateB2bWeight } from "../metrics/shared/rateCard";
import { classifyOrderDelay } from "./delayClassification";
import { isWalkInOrder } from "./orderPricing";
import { getOrderPartialMeta, getOrderRevenueEvents, isTerminalOrderStatus as isPartialSafeTerminal } from "./partialDelivery";

export const IST_OFFSET_MS = 5.5 * 3600 * 1000;
export const DAY_MS = 86400 * 1000;

export const STORE_META = Object.freeze({
  "kothrud-dark-store": {
    id: "kothrud-dark-store",
    name: "Kothrud · Dark Store HQ",
    shortName: "Kothrud HQ",
    type: "dark_store",
  },
  "bhugaon-outlet": {
    id: "bhugaon-outlet",
    name: "Bhugaon · Retail Outlet",
    shortName: "Bhugaon Outlet",
    type: "outlet",
    status: "coming_soon",
    isComingSoon: true,
    launchDate: "2027-01-15",
    launchLabel: "Launching 15 Jan",
  },
});

export const CANONICAL_CHANNELS = Object.freeze([
  "App",
  "Institutional (B2B)",
  "Auto / Scheduled",
  "Bhugaon Outlet",
  "WhatsApp",
  "Website",
  "Call / Other",
]);

export const CANCELLATION_BUCKETS = Object.freeze([
  "Outside Service Area",
  "Duplicate Order",
  "Customer Unavailable",
  "SLA / Delay",
  "Test / Internal",
  "Other",
]);

export const WEEKDAY_LABELS = Object.freeze(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
export const HOUR_LABELS = Object.freeze(Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0")));

const EXCLUDED_TYPES = new Set(["issue", "rider_tracking", "abandoned"]);
const KNOWN_ACRONYMS = new Set(["b2b", "b2c", "hq", "qr", "id", "cod", "upi", "gst", "api", "sla", "otp"]);

const DEFAULT_COST_RATIOS = Object.freeze({
  "wash & fold": 0.42,
  "wash & iron": 0.46,
  "dry cleaning": 0.48,
  "steam ironing": 0.4,
  "footwear care": 0.5,
  "blankets & quilts": 0.46,
  curtains: 0.45,
  jeans: 0.44,
  sweater: 0.46,
  "shirt / pant": 0.45,
  "student laundry": 0.45,
  linen: 0.47,
  "hotel / airbnb": 0.48,
  default: 0.48,
});

const TEST_ORDER_PATTERN = /\b(test|testing|tester|qa|dummy|api[\s_-]*connector|sandbox|playwright|cypress|sample\s+order)\b/i;
const TEST_RIDER_EXACT = new Set([
  "andes test",
  "aryan gupta",
  "test rider",
  "pranays",
  "test",
  "dummy",
  "qa",
]);
const TEST_RIDER_PATTERN = /\b(andes[\s_-]*test|aryan[\s_-]*gupta|pranays|test|dummy|qa)\b/i;

const IGNORED_SERVICE_META = new Set([
  "selecteditemscount",
  "servicesconfirmed",
  "totalcost",
  "totalitems",
  "clothescount",
  "totalweight",
  "weightkg",
  "deliveryfee",
  "expressfee",
  "discount",
  "walletused",
  "subtotal",
]);

function largestRemainderPercents(items, getVal, total) {
  if (!total || total <= 0) return items.map(() => 0);
  const raw = items.map((it) => (Math.max(0, getVal(it)) / total) * 100);
  const floored = raw.map((v) => Math.floor(v));
  let remainder = 100 - floored.reduce((s, v) => s + v, 0);
  const order = raw
    .map((v, idx) => ({ idx, frac: v - floored[idx] }))
    .sort((a, b) => b.frac - a.frac);
  let k = 0;
  while (remainder > 0 && k < order.length) {
    if (getVal(items[order[k].idx]) > 0) {
      floored[order[k].idx] += 1;
      remainder -= 1;
    }
    k += 1;
  }
  return floored;
}

// ─── Time & Formatting Helpers (IST +05:30) ─────────────────────────────────

export function tsToMs(val) {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") {
    if (!Number.isFinite(val) || val <= 0) return null;
    // Heuristic: seconds vs milliseconds
    return val < 1e12 ? val * 1000 : val;
  }
  if (val instanceof Date) {
    const t = val.getTime();
    return Number.isFinite(t) && t > 0 ? t : null;
  }
  if (typeof val === "object") {
    if (typeof val.toDate === "function") {
      try {
        const d = val.toDate();
        const t = d?.getTime?.();
        return Number.isFinite(t) && t > 0 ? t : null;
      } catch {
        return null;
      }
    }
    const sec = typeof val.seconds === "number" ? val.seconds : typeof val._seconds === "number" ? val._seconds : null;
    if (sec !== null && Number.isFinite(sec) && sec > 0) {
      const ns = typeof val.nanoseconds === "number" ? val.nanoseconds : typeof val._nanoseconds === "number" ? val._nanoseconds : 0;
      return sec * 1000 + Math.floor(ns / 1e6);
    }
    return null;
  }
  if (typeof val === "string") {
    const s = val.trim();
    if (!s || s === "—" || s === "null" || s === "undefined") return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const parsed = Date.parse(`${s}T00:00:00+05:30`);
      return Number.isFinite(parsed) ? parsed : null;
    }
    const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (dmy) {
      const [, d, m, y] = dmy;
      const parsed = Date.parse(`${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}T00:00:00+05:30`);
      return Number.isFinite(parsed) ? parsed : null;
    }
    const parsed = Date.parse(s);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function msToIstDay(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function msToIstHour(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms + IST_OFFSET_MS).getUTCHours();
}

/** Returns 0 = Mon ... 6 = Sun in IST */
export function msToIstWeekday(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const sunBased = new Date(ms + IST_OFFSET_MS).getUTCDay();
  return (sunBased + 6) % 7;
}

export function hasTimeComponent(val) {
  if (val === null || val === undefined || val === "") return false;
  if (typeof val === "number" || val instanceof Date) return true;
  if (typeof val === "object") {
    return typeof val.toDate === "function" || typeof val.seconds === "number" || typeof val._seconds === "number";
  }
  if (typeof val === "string") {
    return val.includes("T") || val.includes(":");
  }
  return false;
}

export function todayIstDay(nowMs = Date.now()) {
  return msToIstDay(nowMs);
}

export function addIstDays(dayStr, delta) {
  const base = Date.parse(`${dayStr}T12:00:00+05:30`);
  if (!Number.isFinite(base)) return dayStr;
  return msToIstDay(base + delta * DAY_MS);
}

export function dayDiffIst(fromDay, toDay) {
  const a = Date.parse(`${fromDay}T12:00:00+05:30`);
  const b = Date.parse(`${toDay}T12:00:00+05:30`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / DAY_MS);
}

const DAY_SHORT_FMT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
});

const MONTH_LABEL_FMT = new Intl.DateTimeFormat("en-IN", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function fmtDayShort(dayStr) {
  if (!dayStr) return "";
  const d = new Date(`${dayStr}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return dayStr;
  return DAY_SHORT_FMT.format(d);
}

export function monthKeyFromDay(dayStr) {
  return /^\d{4}-\d{2}/.test(String(dayStr || "")) ? String(dayStr).slice(0, 7) : "";
}

export function shiftMonthKey(monthKey, deltaMonths) {
  if (!/^\d{4}-\d{2}$/.test(String(monthKey || ""))) return "";
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function formatMonthLabel(monthKey) {
  if (!/^\d{4}-\d{2}$/.test(String(monthKey || ""))) return String(monthKey || "");
  const [y, m] = monthKey.split("-").map(Number);
  return MONTH_LABEL_FMT.format(new Date(Date.UTC(y, m - 1, 15)));
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function roundPct(num, den) {
  return den > 0 ? round1((num / den) * 100) : 0;
}

function firstPositive(...values) {
  for (const v of values) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

function extractAddressText(order) {
  if (!order) return "";
  if (typeof order.address === "string" && order.address.trim()) return order.address.trim();
  if (typeof order.deliveryAddress === "string" && order.deliveryAddress.trim()) return order.deliveryAddress.trim();
  if (order.deliveryAddress && typeof order.deliveryAddress === "object") {
    return [order.deliveryAddress.scAddress, order.deliveryAddress.area, order.deliveryAddress.scCity, order.deliveryAddress.scZip]
      .filter(Boolean)
      .join(", ");
  }
  if (order.location && typeof order.location === "object") {
    return [order.location.address, order.location.scAddress, order.location.area, order.location.city, order.location.pincode]
      .filter(Boolean)
      .join(", ");
  }
  return String(order.userEnteredAddress || order.customerAddress || "").trim();
}

function normalizePhone10(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function lower(v) {
  return String(v || "").trim().toLowerCase();
}

function titleWord(word) {
  const l = word.toLowerCase();
  if (KNOWN_ACRONYMS.has(l)) return l.toUpperCase();
  return l.charAt(0).toUpperCase() + l.slice(1);
}

// ─── Canonical Classification & Normalization Helpers ───────────────────────

/**
 * Infers which physical facility fulfilled an order without mutating it.
 */
export function inferStoreId(order) {
  if (!order || typeof order !== "object") return "kothrud-dark-store";
  const explicit = String(order.storeId || order.facilityId || order.fulfillmentStoreId || order.store_id || "").trim();
  if (explicit && !["all", "default", "hq"].includes(explicit.toLowerCase())) {
    if (/bhugaon/i.test(explicit)) return "bhugaon-outlet";
    if (/kothrud|dark[-_ ]?store/i.test(explicit)) return "kothrud-dark-store";
    return explicit.toLowerCase();
  }
  return "kothrud-dark-store";
}

export function getStoreDisplay(storeId) {
  if (STORE_META[storeId]) return STORE_META[storeId];
  const label = String(storeId || "kothrud-dark-store")
    .replace(/[_-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map(titleWord)
    .join(" ");
  return { id: storeId, name: label, shortName: label, type: "outlet" };
}

/**
 * Flags obvious test / internal / QA orders so executive KPIs stay honest.
 */
export function isTestOrder(order) {
  if (!order || typeof order !== "object") return false;
  if (order.isTestOrder === true || order.isTest === true || order.testOrder === true || order.isDemo === true) return true;
  if (order.isTestOrder === false && order.isTest !== true && order.testOrder !== true && order.isDemo !== true) return false;
  if (order.environment === "test" || order.environment === "staging") return true;

  const text = [
    order.customerName,
    order.userName,
    order.email,
    order.userEmail,
    order.customerEmail,
    order.note,
    order.notes,
    order.internalNote,
    order.internalNotes,
    order.adminNote,
    order.adminNotes,
    order.description,
    order.comment,
    Array.isArray(order.tags) ? order.tags.join(" ") : "",
  ]
    .filter(Boolean)
    .join(" ");

  const phoneRaw = String(order.customerNumber || order.userMobile || order.phoneNumber || order.phone || "").replace(/\D/g, "");
  const phone10 = phoneRaw.length > 10 ? phoneRaw.slice(-10) : phoneRaw;
  if (phoneRaw && (/^0{8,}$/.test(phoneRaw) || /^9{10}$/.test(phone10) || /^123456789/.test(phone10))) return true;

  if (!text) return false;
  if (/\+test@/i.test(text)) return true;
  if (/test\s*order\s*\(\s*₹?\s*1\s*\)/i.test(text)) return true;
  const amt = Number(order.totalCost ?? order.amount ?? order.totalAmount ?? -1);
  if (amt === 1 && /\btest\b/i.test(`${text} ${order.service || ""}`)) return true;
  return TEST_ORDER_PATTERN.test(text);
}

/**
 * Merges duplicate rider spellings (e.g. "Maruti" / "Maruti1" -> "Maruti").
 */
export function canonicalRiderName(raw) {
  const trimmed = String(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!trimmed) return "";

  const l = trimmed.toLowerCase();
  if (/^maruti\s*\d*$/.test(l)) return "Maruti";
  if (l === "assigned rider") return "Assigned Rider";

  return trimmed
    .split(" ")
    .filter(Boolean)
    .map(titleWord)
    .join(" ");
}

/**
 * Flags internal / test rider accounts.
 */
export function isTestRider(raw) {
  const name = String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!name) return false;
  if (TEST_RIDER_EXACT.has(name)) return true;
  return TEST_RIDER_PATTERN.test(name);
}

/**
 * Deduplicates messy service labels (including Jeans / Sweater variants).
 */
export function canonicalServiceName(raw) {
  let cleaned = String(raw || "")
    .replace(/_(regular|instant|premium|kg|piece|pcs)$/i, "")
    .replace(/\s*[-–—]\s*[\d.]+\s*kg\s*(\([^)]*\))?/gi, "")
    .replace(/\(\s*in\s+processing\s*\)/gi, "")
    .replace(/\((wash|iron|steam iron|dry clean|dryclean|regular|instant|premium)\)/gi, "")
    .replace(/^\d+\s*[x×]\s*/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "Other";
  const compactMeta = cleaned.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (IGNORED_SERVICE_META.has(compactMeta)) return "Other";
  if (/other\s*[-–—]?\s*0\s*kg/i.test(cleaned)) return "Other";

  // Clean leading garment/weight counts like "35 Clothes Wash & Iron" or "7.7 Kg Wash & Fold – 28 Clothes"
  cleaned = cleaned
    .replace(/^\d+(?:\.\d+)?\s*(?:kg|kgs|clothes|cloth|pcs|pc|pieces|piece|items?|pairs?)\s+/i, "")
    .replace(/\s*[-–—]\s*\d+\s*(?:clothes|cloth|pcs|pc|pieces|piece|items?|pairs?)\s*$/i, "")
    .replace(/^\d+\s+(?=[A-Za-z])/, "")
    .trim();
  // Collapse consecutive duplicate phrases (e.g. "Clothing Donation Clothing Donation")
  cleaned = cleaned.replace(/\b(.{3,}?)\s+\1\b/gi, "$1").trim();
  const l = cleaned.toLowerCase().replace(/\s+(piece|pcs|kg)$/i, "").trim();

  if (/^wash\s*(&|and)?\s*fold/.test(l)) return "Wash & Fold";
  if (/^wash\s*(&|and)?\s*(steam\s*)?iron/.test(l)) return "Wash & Iron";
  if (/dry\s*clean/.test(l)) return "Dry Cleaning";
  if (/^jeans?\b|\bdenim\s+jeans?\b/.test(l)) return "Jeans";
  if (/^sweaters?\b|\bwoolen\s+sweater\b/.test(l)) return "Sweater";
  if (/bed\s*sheets?/i.test(l)) return "Bedsheet";
  if (/^shirt\s*[/&]\s*pant/.test(l) || l === "shirt pant") return "Shirt / Pant";
  if (/^(shoe|sneaker|loafer|footwear)/.test(l)) return "Footwear Care";
  if (/(blanket|quilt|comforter|duvet|razai)/.test(l)) return "Blankets & Quilts";
  if (/^curtains?/.test(l)) return "Curtains";
  if (/^(steam\s+)?iron(ing)?$/.test(l)) return "Steam Ironing";
  if (l === "student laundry" || l === "student_laundry") return "Student Laundry";
  if (l === "linen") return "Linen";
  if (l === "hotel / airbnb" || l === "airbnb") return "Hotel / Airbnb";
  if (/^\d+(\s*\+\s*\d+\s*more)?$/.test(l)) return "Other";
  if (l === "totalcost" || l.startsWith("cancelled on")) return "Other";

  return cleaned
    .split(" ")
    .filter(Boolean)
    .map(titleWord)
    .join(" ");
}

function buildCatalogCostMap(catalog) {
  const map = new Map();
  const list = Array.isArray(catalog) ? catalog : Array.isArray(catalog?.services) ? catalog.services : [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rawName = item.serviceName || item.name || "";
    const canon = canonicalServiceName(rawName);
    const estCostInr = Number(item.estCostInr ?? item.costPerUnit ?? item.unitCost);
    const marginPct = Number(item.estMarginPct ?? item.marginPct);
    const price = Number(item.regularPrice ?? item.price ?? item.rate);
    if (Number.isFinite(estCostInr) && estCostInr > 0) {
      map.set(canon.toLowerCase(), { estCostInr, price: Number.isFinite(price) && price > 0 ? price : null, estimated: false });
    } else if (Number.isFinite(marginPct) && marginPct > 0 && marginPct < 100) {
      map.set(canon.toLowerCase(), { costRatio: 1 - marginPct / 100, estimated: false });
    }
    if (Array.isArray(item.subServices)) {
      for (const sub of item.subServices) {
        const subCanon = canonicalServiceName(sub?.name || "");
        const subCost = Number(sub?.estCostInr);
        if (subCanon && Number.isFinite(subCost) && subCost > 0) {
          map.set(subCanon.toLowerCase(), { estCostInr: subCost, price: Number(sub?.price) || null, estimated: false });
        }
      }
    }
  }
  return map;
}

/**
 * Estimates processing + fulfillment cost for a single order line/service.
 * Joins `estCostInr` from `catalog` if present; otherwise marks `estimated: true`.
 */
export function lookupServiceCostEstimate({ serviceName, revenue = 0, weightKg = 0, quantity = 0, catalogMap = null }) {
  const key = canonicalServiceName(serviceName).toLowerCase();
  const entry = catalogMap?.get(key);
  if (entry) {
    if (entry.estCostInr > 0) {
      const units = weightKg > 0 ? weightKg : quantity > 0 ? quantity : entry.price ? revenue / entry.price : 1;
      const cost = Math.round(Math.min(revenue > 0 ? revenue * 1.1 : entry.estCostInr * units, entry.estCostInr * Math.max(1, units)));
      return { cost, estimated: false };
    }
    if (entry.costRatio > 0) {
      return { cost: Math.round(revenue * entry.costRatio), estimated: false };
    }
  }
  const ratio = DEFAULT_COST_RATIOS[key] ?? DEFAULT_COST_RATIOS.default;
  return { cost: Math.round(revenue * ratio), estimated: true };
}

/**
 * Maps free-text cancellation reasons into exactly 6 clean buckets.
 * Flags invalid "delivery done" / "drop done" entries under "Other" with a warning.
 */
export function bucketCancellationReason(raw) {
  const trimmed = String(raw || "").replace(/\s+/g, " ").trim();
  if (!trimmed) {
    return { bucket: "Other", warning: null, raw: "Not recorded" };
  }
  const l = trimmed.toLowerCase();

  // Never let invalid completion strings inflate real customer cancellation buckets
  if (/(delivery\s*done|drop\s*done|order\s*delivered|already\s*delivered|completed\s*successfully)/i.test(l)) {
    return {
      bucket: "Other",
      warning: "Invalid cancellation reason (contains delivery/drop done)",
      raw: trimmed,
    };
  }
  if (/\b(test|testing|qa|dummy|internal|demo|dev|trial)\b/i.test(l)) {
    return { bucket: "Test / Internal", warning: null, raw: trimmed };
  }
  if (/(outside|out\s+of\s+area|non[\s-]?service|not\s+service|serviceable|pincode|radius|too\s+far|location\s+not|zone\s+not|area\s+not|out\s+of\s+zone|out\s+of\s+coverage)/i.test(l)) {
    return { bucket: "Outside Service Area", warning: null, raw: trimmed };
  }
  if (/(duplicate|double|twice|already\s+placed|repeat\s+order|by\s+mistake|accidental|wrong\s+order|error\s+booking)/i.test(l)) {
    return { bucket: "Duplicate Order", warning: null, raw: trimmed };
  }
  if (/(delay|late|sla|too\s+long|wait|no\s+rider|rider\s+not|rider\s+delay|slot\s+miss|missed|turnaround|slow|time\s+issue)/i.test(l)) {
    return { bucket: "SLA / Delay", warning: null, raw: trimmed };
  }
  if (/(unavailable|not\s+available|no\s+response|not\s+pick|not\s+answer|unreachable|busy|out\s+of\s+town|denied|refus|changed\s+mind|customer\s+cancel|switch\s*off|wrong\s+number|not\s+interested|price|expensive|cost)/i.test(l)) {
    return { bucket: "Customer Unavailable", warning: null, raw: trimmed };
  }
  return { bucket: "Other", warning: null, raw: trimmed };
}

/**
 * Pure UI Title Case formatter. NEVER write this back to Firestore!
 */
export function formatUiStatus(raw) {
  const s = String(raw || "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return "Pending";
  const l = s.toLowerCase();

  if (l === "delivered at next door" || l === "delivered" || l === "completed") return "Delivered";
  if (l === "ready for delivery") return "Ready for Delivery";
  if (l === "out for delivery" || l === "delivery partner on the way") return "Out for Delivery";
  if (l === "reached laundry facility" || l === "reached store" || l === "at store" || l === "in store") return "At Dark Store";
  if (l === "pickup on the way" || l === "rider on the way") return "Pickup On the Way";
  if (l === "pickup pending" || l === "pending pickup") return "Pickup Pending";
  if (l === "pickup done" || l === "picked up" || l === "order picked up") return "Picked Up";
  if (l === "cancelled" || l === "canceled") return "Cancelled";
  if (l === "pending") return "Pending";
  if (l === "processing" || l === "in progress" || l === "active") return "Processing";
  if (l === "confirmed" || l === "paid") return "Confirmed";

  return s.split(" ").filter(Boolean).map(titleWord).join(" ");
}

function resolvePrimaryServiceName(order) {
  const b2bLabels = {
    STUDENT_LAUNDRY: "Student Laundry",
    INDIVIDUAL_STUDENT: "Student Laundry",
    LINEN: "Linen",
    AIRBNB: "Hotel / Airbnb",
  };
  if (order.type && order.type !== "regular") {
    return b2bLabels[order.category] || canonicalServiceName(order.category || order.type);
  }
  if (Array.isArray(order.serviceBreakdown) && order.serviceBreakdown.length > 0) {
    let best = null;
    for (const line of order.serviceBreakdown) {
      const name = canonicalServiceName(line?.name || "");
      if (name === "Other") continue;
      const amt = Number(line?.amount) || 0;
      if (!best || amt > best.amount) best = { name, amount: amt };
    }
    if (best) return best.name;
  }
  if (Array.isArray(order.services) && order.services.length > 0) {
    let best = null;
    for (const line of order.services) {
      const name = canonicalServiceName(line?.serviceName || line?.name || "");
      if (name === "Other") continue;
      const amt = Number(line?.totalCost ?? line?.totalPrice ?? line?.amount ?? line?.subtotal) || 0;
      if (!best || amt > best.amount) best = { name, amount: amt };
    }
    if (best) return best.name;
  }
  if (typeof order.service === "string" && order.service.trim()) {
    const first = order.service.split("+")[0].trim();
    return canonicalServiceName(first);
  }
  return "Other";
}

function classifyChannel(order, b2b, storeId) {
  if (b2b) return "Institutional (B2B)";
  const rawCh = [order.channel, order.selectionSource, order.location?.selectionSource, order.orderChannel, order.source]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (storeId === "bhugaon-outlet") {
    return "Bhugaon Outlet";
  }
  if (/\b(whatsapp|wa)\b/.test(rawCh)) return "WhatsApp";
  if (/\b(website|web|landing)\b/.test(rawCh)) return "Website";
  if (/\b(auto|scheduled|gps|recurring|subscription)\b/.test(rawCh)) return "Auto / Scheduled";
  if (/\b(call|phone|manual|admin)\b/.test(rawCh)) return "Call / Other";
  if (/\b(app|map|tap|search|cartdetails|android|ios)\b/.test(rawCh)) return "App";
  return "Call / Other";
}

function extractRiderRaw(order) {
  return (
    order.deliveryRiderName ||
    order.pickupRiderName ||
    order.riderName ||
    (typeof order.rider === "string" ? order.rider : order.rider?.name || order.rider?.riderName) ||
    order.assignedRiderName ||
    (order.riderId ? String(order.riderId) : "") ||
    ""
  );
}

function extractPaymentInfo(order) {
  const pm = lower(order.paymentMethodOnDelivery || order.paymentMethod || order.payment?.paymentMethodLabel || "");
  const gw = lower(order.paymentGateway || order.payment?.paymentGateway || "");
  const rawPayStatus = lower(order.paymentStatus || order.payment?.paymentStatus || "");
  const hasPhonePe =
    pm.includes("phonepe") ||
    gw.includes("phonepe") ||
    Boolean(order.phonepeTransactionId || order.phonePeTransactionId || order.paymentData?.phonePeTransactionId);
  const hasUpi =
    hasPhonePe ||
    pm.includes("upi") ||
    pm.includes("qr") ||
    pm.includes("gpay") ||
    pm.includes("paytm") ||
    pm.includes("online") ||
    Boolean(order.upi || order.upiRef);

  const partialMeta =
    order.partialMeta && typeof order.partialMeta === "object" && order.partialMeta.hasExplicitSplitDue !== undefined
      ? order.partialMeta
      : getOrderPartialMeta(order);
  const hasExplicitDue = partialMeta.hasExplicitSplitDue && partialMeta.amountDue > 0;
  const isPaid = !hasExplicitDue && Boolean(
    partialMeta.isFullyPaid ||
      order.isPaid === true ||
      order.payment?.isPaid === true ||
      order.paymentDoneOnDelivery === true ||
      order.paymentRecordedAt ||
      ["paid", "completed", "success", "captured"].includes(rawPayStatus) ||
      (Number(order.paidAmount) > 0 && Number(order.paidAmount) >= firstPositive(order.totalCost, order.amount, 1))
  );

  let methodLabel = "Pending";
  if (hasPhonePe) methodLabel = "PhonePe";
  else if (pm.includes("upi") || pm.includes("qr") || order.upi || order.upiRef) methodLabel = "UPI";
  else if (pm.includes("wallet")) methodLabel = "Wallet";
  else if (pm.includes("cash") || pm.includes("cod")) methodLabel = "Cash";
  else if (pm.includes("card")) methodLabel = "Card";
  else if (pm.includes("online") || pm.includes("zoho") || pm.includes("razorpay")) methodLabel = pm.includes("zoho") ? "Zoho" : pm.includes("razorpay") ? "Razorpay" : "Online";
  else if (isPaid) methodLabel = "Paid";
  else if (hasExplicitDue) methodLabel = "Part Paid";

  return {
    paid: isPaid,
    isPartPaid: hasExplicitDue,
    amountPaid: partialMeta.amountPaid,
    amountDue: partialMeta.amountDue,
    moneySplitLabel: partialMeta.moneySplitLabel,
    paymentStatusLabel: hasExplicitDue
      ? `Part Paid (₹${Math.round(partialMeta.amountDue).toLocaleString("en-IN")} due)`
      : isPaid
        ? (hasUpi ? "UPI Paid" : "Paid")
        : rawPayStatus === "failed"
          ? "Failed"
          : "Unpaid",
    methodLabel,
    isUpi: hasUpi,
  };
}

function resolveZone(order) {
  const explicit = String(order.zone || order.area || "").trim();
  const addr = extractAddressText(order);
  const coords = extractOrderCoordinates(order);
  const resolved = resolveActivatedArea({
    areaKey: explicit,
    text: addr,
    lat: coords?.lat ?? null,
    lng: coords?.lng ?? null,
    allowStoreHqFallback: false,
  });
  if (resolved) return resolved;
  const pinMatch = `${explicit} ${addr}`.match(/\b(41\d{4})\b/);
  if (pinMatch) return `PIN ${pinMatch[1]}`;
  if (explicit && explicit.length <= 28) return explicit;
  return "Unmapped Zone";
}

function normalizeIssueRecord(raw, nowMs) {
  if (!raw || typeof raw !== "object") return null;
  const createdMs = tsToMs(raw.createdAtRaw || raw.createdAt || raw.date);
  const dayStr = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || "")) ? raw.date : msToIstDay(createdMs) || todayIstDay(nowMs);
  const st = lower(raw.resolveStatus || raw.status);
  const resolved = st === "resolved" || st === "closed" || Boolean(tsToMs(raw.resolvedAt));
  const rawCause = String(raw.issueType || raw.category || raw.typeLabel || raw.reason || "").trim();
  const rootCause = rawCause && rawCause.toLowerCase() !== "issue" ? rawCause : String(raw.service || raw.title || "General Complaint").split("—")[0].trim().slice(0, 40) || "General Complaint";
  const severity = lower(raw.severity || (raw.flagged ? "critical" : "normal"));
  return {
    id: String(raw.id || `${dayStr}_${rootCause}`),
    dayStr,
    resolved,
    severity: severity === "critical" || severity === "high" ? severity : "normal",
    rootCause,
    storeId: inferStoreId(raw),
    customerName: String(raw.customerName || raw.reportedBy || "Customer").trim(),
    description: String(raw.service || raw.description || raw.title || raw.issue || "").trim(),
    orderId: String(raw.orderId || raw.linkedOrder || "").trim(),
  };
}

const NORMALIZED_ROW_CACHE = new WeakMap();
const OVERVIEW_ROW_CACHE = new WeakMap();

function getCachedNormalizedRow(o, nowMs, todayStr) {
  const minuteBucket = Math.floor(nowMs / 60000);
  const cached = NORMALIZED_ROW_CACHE.get(o);
  if (cached && cached.todayStr === todayStr && cached.minuteBucket === minuteBucket) {
    return cached.row;
  }
  const row = normalizeOrderRow(o, nowMs, todayStr, { overviewOnly: false });
  NORMALIZED_ROW_CACHE.set(o, { todayStr, minuteBucket, row });
  return row;
}

function getCachedOverviewRow(o, nowMs, todayStr) {
  const minuteBucket = Math.floor(nowMs / 60000);
  const cached = OVERVIEW_ROW_CACHE.get(o);
  if (cached && cached.todayStr === todayStr && cached.minuteBucket === minuteBucket) {
    return cached.row;
  }
  const row = normalizeOrderRow(o, nowMs, todayStr, { overviewOnly: true });
  OVERVIEW_ROW_CACHE.set(o, { todayStr, minuteBucket, row });
  return row;
}

function normalizeOrderRow(o, nowMs, todayStr, { overviewOnly = false } = {}) {
  const b2b = Boolean(
    o.type === "student" ||
      o.type === "linen" ||
      o.type === "airbnb" ||
      o.source === "b2b" ||
      o.source === "manager_b2b" ||
      o.source === "hostels" ||
      (o.category && ["STUDENT_LAUNDRY", "LINEN", "AIRBNB"].includes(o.category))
  );

  const rawStatus = String(o.rawStatus || o.status || o.orderStatus || "pending");
  const stLower = lower(rawStatus);
  const zoneLower = lower(o.zoneStatus || "");
  const isCancelled =
    o.status === "Cancelled" ||
    stLower === "cancelled" ||
    stLower === "canceled" ||
    stLower === "rejected" ||
    stLower === "refunded";
  const deliveredMs = tsToMs(o.deliveredAt || o.deliveryOtpVerifiedAt || o.completedAt);
  const isPartialOrder = stLower.includes("partial") || zoneLower.includes("partial");
  const isDelivered =
    !isCancelled &&
    !isPartialOrder &&
    (isPartialSafeTerminal(o) ||
      o.status === "Delivered" ||
      o.status === "Completed" ||
      stLower === "delivered" ||
      stLower === "delivered_at_next_door" ||
      stLower === "completed" ||
      zoneLower === "delivered" ||
      zoneLower === "delivered_at_next_door" ||
      zoneLower === "completed" ||
      Boolean(deliveredMs));
  const isOpen = !isCancelled && !isDelivered;

  const isPickedUp =
    !isCancelled &&
    (isDelivered ||
      Boolean(o.pickupOtpVerified || o.pickupOtpVerifiedAt || o.pickedUpAt || o.reachedStoreAt) ||
      /picked|reached|at_store|in_store|processing|wash|dry|iron|fold|pack|ready|out for delivery|delivery partner/.test(stLower));

  const createdRaw = o.createdAtRaw || o.createdAt || o.orderTimestamp || o.orderDate || o.date || o.scheduledPickupDate;
  const createdMs = tsToMs(createdRaw);
  const createdHasTime = hasTimeComponent(o.createdAt || o.createdAtRaw || o.orderTimestamp);
  const dayStr = /^\d{4}-\d{2}-\d{2}$/.test(String(o.date || "")) ? o.date : msToIstDay(createdMs);
  if (!dayStr) return null;

  const dropDayRaw = typeof o.dropDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(o.dropDate)
    ? o.dropDate.slice(0, 10)
    : typeof o.deliveryDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(o.deliveryDate)
      ? o.deliveryDate.slice(0, 10)
      : (() => {
          const rawDrop = String(o.dropDate || o.deliveryDate || "").trim();
          // Avoid V8 Date.parse("31 Dec") defaulting to year 2001!
          if (!rawDrop || (!/\b20\d{2}\b/.test(rawDrop) && /\b\d{1,2}\s+[A-Za-z]{3}\b/.test(rawDrop))) return "";
          return msToIstDay(tsToMs(rawDrop));
        })();
  const promisedMs =
    tsToMs(o.promisedDeliveryAt || o.promisedAt || o.slaDeadline || o.slaDueAt) ||
    (dropDayRaw ? Date.parse(`${dropDayRaw}T23:59:59+05:30`) : null);

  const isWalkIn = isWalkInOrder(o);
  const partialMeta = o.partialMeta || getOrderPartialMeta(o);
  const isReadyOrOfd =
    !isCancelled &&
    !isDelivered &&
    (partialMeta.isPartReady ||
      partialMeta.isPartDelivered ||
      o.partialDeliveryReady === true ||
      stLower.includes("ready for delivery") ||
      stLower.includes("ready_for_delivery") ||
      stLower.includes("out for delivery") ||
      stLower.includes("out_for_delivery") ||
      stLower.includes("delivery partner on the way") ||
      zoneLower === "ready_for_delivery" ||
      zoneLower === "out_for_delivery");

  const delayInfo = b2b || isWalkIn
    ? { isOperationalDelay: false, isStuckLegacy: false }
    : classifyOrderDelay(o, { referenceDay: todayStr, nowMs });
  const isOverdue = Boolean(isOpen && !b2b && !isWalkIn && delayInfo.isOperationalDelay);
  const isStuckLegacy = Boolean(isOpen && !b2b && !isWalkIn && delayInfo.isStuckLegacy);

  // Stop double-discounting: o.amount / o.totalCost from Firestore is often ALREADY post-discount.
  const hasExplicitZeroOverride =
    (o.manualAmountOverride === true && (
      o.totalCost === 0 || o.totalCost === "0" ||
      o.total === 0 || o.total === "0" ||
      o.amount === 0 || o.amount === "0"
    )) ||
    ((o.totalCost === 0 || o.totalCost === "0") && Boolean(o.paymentUpdatedAt));
  const rawNetCandidate = hasExplicitZeroOverride
    ? 0
    : firstPositive(
        o.amount,
        o.totalCost,
        o.totalAmount,
        o.finalAmount,
        o.paymentData?.totalWithFee,
        o.paidAmount
      );
  const rawOrig = Number(o.originalTotalCost ?? o.subtotal ?? 0) || 0;
  const rawDiscField = Math.max(0, Number(o.discount ?? o.couponDiscount ?? o.discountAmount ?? 0) || 0);
  const explicitDiscountOnly = o.discount !== undefined && o.couponDiscount === undefined && rawOrig <= 0;
  const alreadyDiscounted =
    !explicitDiscountOnly &&
    rawNetCandidate > 0 &&
    ((rawOrig > rawNetCandidate && rawDiscField > 0) ||
      (o.breakdown?.total !== undefined && Math.abs(Number(o.breakdown.total) - rawNetCandidate) <= 1) ||
      (o.couponDiscount !== undefined && o.amount !== undefined));

  let gross = rawNetCandidate;
  let discount = 0;
  let net = rawNetCandidate;
  if (alreadyDiscounted) {
    discount = rawOrig > rawNetCandidate ? Math.max(0, rawOrig - rawNetCandidate) : rawDiscField;
    gross = rawOrig > rawNetCandidate ? rawOrig : rawNetCandidate + discount;
    net = rawNetCandidate;
  } else {
    gross = rawNetCandidate || rawOrig;
    discount = rawDiscField;
    net = Math.max(0, gross - discount);
  }
  // Keep exact float precision on B2B fixed-monthly (Hostel 99) batches; aggregate rounds once.
  if (!b2b) {
    gross = Math.round(gross);
    discount = Math.round(discount);
    net = Math.round(net);
  }

  const roomOrdersWeight = Array.isArray(o.roomOrders)
    ? o.roomOrders.reduce((s, r) => s + (Number(r?.weightKg ?? r?.weight) || 0), 0)
    : 0;
  const breakdownWeight = Array.isArray(o.serviceBreakdown)
    ? o.serviceBreakdown.reduce((s, l) => s + (Number(l?.weight) || 0), 0)
    : 0;
  const b2bCalcWeight = b2b && Array.isArray(o.items || o.itemsList)
    ? calculateB2bWeight(o.items || o.itemsList, o.client || o.property || "")
    : 0;
  const weightKg = firstPositive(
    o.weight,
    o.kg,
    o.weightKg,
    o.totalWeight,
    o.internalWeightKg,
    o.clothesWeightKg,
    o.riderRecordedWeightKg,
    o.hostelTotalWeightKg,
    roomOrdersWeight,
    breakdownWeight,
    b2bCalcWeight
  );
  const quantity = firstPositive(o.items, o.clothesCount, o.totalItems, o.clothes);
  const isWeighed = o.weightPending === true ? false : (o.isWeighed !== undefined ? Boolean(o.isWeighed) : weightKg > 0 || !b2b);

  const storeId = inferStoreId(o);
  const storeMeta = getStoreDisplay(storeId);
  const serviceName = overviewOnly ? "" : resolvePrimaryServiceName(o);
  const channel = classifyChannel(o, b2b, storeId);
  const riderRaw = overviewOnly ? "" : extractRiderRaw(o);
  const riderName = overviewOnly ? "" : canonicalRiderName(riderRaw);
  const riderIsTest = overviewOnly ? false : isTestRider(riderRaw);
  const payment = extractPaymentInfo(o);
  const cancelInfo = isCancelled ? bucketCancellationReason(o.cancellationReason || o.cancelReason || o.reason) : null;
  const isTest = isTestOrder(o);

  const phone = normalizePhone10(o.customerNumber || o.userMobile || o.userPhone || o.phoneNumber || o.customerPhone || "");
  const customerName = String(b2b ? o.property || o.partnerName || o.customerName || "B2B Client" : o.customerName || o.userName || "Customer").trim();
  const customerKey = b2b
    ? `b2b:${lower(o.property || customerName)}`
    : phone && phone !== "nocontact" && !/^0+$/.test(phone)
      ? `p:${phone}`
      : `n:${lower(customerName)}`;

  const orderId = String(o.canonicalOrderId || o.globalOrderNumber || o.orderId || o.orderNumber || o.id || "").trim();
  const docId = String(o.id || o.orderId || orderId).trim();

  const isRewash = Boolean(o.isRewash || o.rewash || (Number(o.rewashCount) || 0) > 0 || lower(o.service).includes("rewash"));
  const planIdLower = lower(o.planId || o.subscriptionPlanId);
  const isPerksPlan = lower(o.planKind) === "perks" || planIdLower === "andes_pass" || planIdLower.startsWith("andes_pass");
  const isSubscription = !isPerksPlan && Boolean(
    o.source === "subscription_form" || o.type === "subscription" || o.isSubscription === true || o.subscriptionOrder === true || o.usesSubscription === true || o.subscriptionId || (o.planId && !isPerksPlan)
  );
  const isPass = Boolean(
    o.isPassOrder ||
      o.passApplied ||
      o.andesPassApplied ||
      o.andesPass ||
      o.passPlanId ||
      o.passCovered ||
      o.passActive ||
      o.hasAndesPass ||
      o.passId ||
      o.passSnapshot ||
      o.breakdown?.pass ||
      o.orderPerks ||
      Number(o.passSteamIroningDiscount) > 0 ||
      isPerksPlan
  );

  // Revenue eligibility matches Manager Dashboard:
  // - B2B: non-cancelled batches
  // - B2C: Ready for Delivery | Out for Delivery | Delivered (non-cancelled, non-rewash, non-subscription;
  //   test-order filtering is controlled by excludeTestOrders in cleanAll so excludeTestOrders: false works).
  const isRevenueEligible = b2b
    ? !isCancelled
    : Boolean(!isCancelled && !isRewash && !isSubscription && (isDelivered || isReadyOrOfd));

  const effectiveRevNet = !b2b && partialMeta.trips.length > 0 && !partialMeta.prepaid && !isDelivered && !isReadyOrOfd
    ? partialMeta.tripsPaidSum
    : net;
  const revEvents =
    !overviewOnly && !b2b && partialMeta.trips.length > 0 && !partialMeta.prepaid
      ? getOrderRevenueEvents(o, {
          total: net,
          isEligible: isRevenueEligible,
          defaultRevDay: isDelivered && deliveredMs ? msToIstDay(deliveredMs) : dayStr,
          isDelivered,
          isFinalReadyOrOfd: Boolean(isReadyOrOfd && !partialMeta.isPartDelivered),
          isFullyPaid: payment.paid,
        })
      : null;

  const onTimeEligible = Boolean(isDelivered && deliveredMs && promisedMs);
  const onTime = onTimeEligible ? deliveredMs <= promisedMs : null;

  return {
    docId,
    orderId,
    dayStr,
    createdMs: createdMs || tsToMs(dayStr),
    createdHasTime,
    deliveredMs,
    promisedMs,
    dropDay: dropDayRaw || "",
    b2b,
    status: rawStatus,
    uiStatus: formatUiStatus(rawStatus),
    isDelivered,
    isCancelled,
    isOpen,
    isOverdue,
    isStuckLegacy,
    isWalkIn,
    isReadyOrOfd,
    isRevenueEligible,
    partialMeta,
    revEvents,
    effectiveRevNet,
    isWeighed,
    isPickedUp,
    isInProcessing: isOpen && isPickedUp,
    gross,
    discount,
    net,
    weightKg: Math.round(weightKg * 100) / 100,
    quantity: Math.round(quantity),
    storeId,
    storeName: storeMeta.name,
    storeShortName: storeMeta.shortName,
    serviceName,
    channel,
    riderRaw,
    riderName,
    riderIsTest,
    payment,
    cancelInfo,
    isTest,
    isRewash,
    isSubscription,
    isPass,
    customerName,
    customerKey,
    phone,
    zone: overviewOnly ? "" : resolveZone(o),
    source: String(o.acquisitionSource || o.customerAcquisitionSource || channel || "Other").trim(),
    onTimeEligible,
    onTime,
  };
}

// ─── Main Reconciled Analytics Builder ──────────────────────────────────────

export function computeCanonicalAnalytics({
  orders = [],
  catalog = [],
  complaints = [],
  issues = [],
  periodDays = 30,
  customFrom = null,
  customTo = null,
  storeId = "all",
  service = "all",
  channel = "all",
  excludeTestOrders = true,
  excludeTestRiders = true,
  mode = "full",
  nowMs = Date.now(),
} = {}) {
  const todayStr = todayIstDay(nowMs);
  const isOverviewMode = mode === "overview" && (!service || service === "all");
  const catalogMap = isOverviewMode ? null : buildCatalogCostMap(catalog);

  // Separate real orders from embedded issue docs (non-mutating)
  const rawOrderDocs = [];
  const issueMap = new Map();

  for (const doc of orders || []) {
    if (!doc || doc.isB2bRoomSync || doc.deleted === true || doc.isDeleted === true) continue;
    if (doc.type === "issue" || doc.category === "ISSUES") {
      const norm = normalizeIssueRecord(doc, nowMs);
      if (norm) issueMap.set(norm.id, norm);
      continue;
    }
    if (EXCLUDED_TYPES.has(doc.type) || doc.status === "Abandoned" || lower(doc.rawStatus) === "abandoned") continue;
    rawOrderDocs.push(doc);
  }
  for (const doc of [...(complaints || []), ...(issues || [])]) {
    const norm = normalizeIssueRecord(doc, nowMs);
    if (norm && !issueMap.has(norm.id)) issueMap.set(norm.id, norm);
  }
  const allIssues = Array.from(issueMap.values());

  // Normalize every order row once (WeakMap cached by object ref + IST day + minute bucket)
  const normalizedAll = rawOrderDocs
    .map((o) => (isOverviewMode ? getCachedOverviewRow(o, nowMs, todayStr) : getCachedNormalizedRow(o, nowMs, todayStr)))
    .filter(Boolean);

  // Apply global toggle filter for test orders ONLY.
  // Never drop real customer orders from revenue/customer KPIs just because of a test rider name.
  const testRidersExcludedCount =
    !isOverviewMode && excludeTestRiders
      ? normalizedAll.filter((r) => r.riderIsTest && (!excludeTestOrders || !r.isTest)).length
      : 0;
  const cleanAll = normalizedAll.filter((r) => {
    if (excludeTestOrders && r.isTest) return false;
    return true;
  });

  // Count test orders excluded BEFORE filtering
  const testOrdersExcludedCount = excludeTestOrders ? normalizedAll.filter((r) => r.isTest).length : 0;

  // Collect filter dropdown options from cleanAll
  const availableServices = isOverviewMode ? [] : Array.from(new Set(cleanAll.map((r) => r.serviceName))).sort();
  const availableChannels = [...CANONICAL_CHANNELS];
  const availableStores = Array.from(new Set(["kothrud-dark-store", "bhugaon-outlet", ...cleanAll.map((r) => r.storeId)])).map(
    (id) => getStoreDisplay(id)
  );

  // Apply store, service, channel filters
  const scopedAll = cleanAll.filter((r) => {
    if (storeId && storeId !== "all" && r.storeId !== storeId) return false;
    if (service && service !== "all" && r.serviceName !== service) return false;
    if (channel && channel !== "all" && r.channel !== channel) return false;
    return true;
  });

  // Resolve IST date window
  const earliestDay = scopedAll.reduce((min, r) => (r.dayStr < min ? r.dayStr : min), todayStr);
  let start = todayStr;
  let end = todayStr;
  let isAllTime = false;
  if (customFrom && customTo && customFrom <= customTo) {
    start = customFrom;
    end = customTo > todayStr ? todayStr : customTo;
  } else if (periodDays === "mtd") {
    start = `${todayStr.slice(0, 7)}-01`;
    end = todayStr;
  } else if (periodDays === "all" || periodDays === 0 || periodDays === null) {
    start = earliestDay;
    end = todayStr;
    isAllTime = true;
  } else {
    const n = Math.max(1, Number(periodDays) || 30);
    end = todayStr;
    start = addIstDays(todayStr, -(n - 1));
  }
  const spanDays = Math.max(1, dayDiffIst(start, end) + 1);
  const prevEnd = addIstDays(start, -1);
  const prevStart = addIstDays(prevEnd, -(spanDays - 1));

  // Consistent delivery-day revenue recognition across ALL non-all-time windows
  // (1d, MTD, 3d, 7d, 30d, 90d, custom) so 1d <= MTD <= 3d <= 7d holds monotonically.
  // Manual backdated cleanups (>=3d late) anchor to dropDay/dayStr so they never
  // inflate Today/MTD yet remain included in 30d/All totals.
  const isManualBackdatedRow = (r) => {
    if (!r.isDelivered || !r.deliveredMs) return false;
    const delDay = msToIstDay(r.deliveredMs);
    const baseline = r.dropDay || r.dayStr;
    if (!delDay || !baseline) return false;
    return dayDiffIst(baseline, delDay) >= 3;
  };
  const delDayOf = (r) => {
    if (r.b2b || !r.isDelivered) return r.dayStr;
    if (r.deliveredMs) {
      return isManualBackdatedRow(r) ? (r.dropDay || r.dayStr) : msToIstDay(r.deliveredMs);
    }
    return r.dayStr;
  };
  const revDayOf = (r) => {
    if (r.b2b) return r.dayStr;
    if (r.isDelivered) return delDayOf(r);
    return r.dayStr;
  };
  const inWindow = (day, winStart, winEnd) => Boolean(day && day >= winStart && day <= winEnd);

  const periodRows = scopedAll.filter((r) => inWindow(r.dayStr, start, end));
  const prevRows = isAllTime ? [] : scopedAll.filter((r) => inWindow(r.dayStr, prevStart, prevEnd));

  const deliveredRows = isAllTime
    ? scopedAll.filter((r) => r.isDelivered)
    : scopedAll.filter((r) => r.isDelivered && inWindow(delDayOf(r), start, end));
  const revenueRows = isAllTime
    ? scopedAll.filter((r) => r.isRevenueEligible)
    : scopedAll.filter((r) => r.isRevenueEligible && inWindow(revDayOf(r), start, end));
  const cancelledRows = periodRows.filter((r) => r.isCancelled);
  const openRows = periodRows.filter((r) => r.isOpen);
  const overdueRows = openRows.filter((r) => r.isOverdue);
  const stuckLegacyRows = openRows.filter((r) => r.isStuckLegacy);

  const prevRevenueRows = isAllTime
    ? []
    : scopedAll.filter((r) => r.isRevenueEligible && inWindow(revDayOf(r), prevStart, prevEnd));

  // Reconciled Headline KPIs — exact sum of revenueRows so B2C + B2B === Net Revenue identically
  const grossRevenueRaw = revenueRows.reduce((s, r) => s + r.gross, 0);
  const discountsRaw = revenueRows.reduce((s, r) => s + r.discount, 0);
  const netRevenueRaw = revenueRows.reduce((s, r) => s + r.net, 0);
  const b2bRevRows = revenueRows.filter((r) => r.b2b);
  const b2cRevRows = revenueRows.filter((r) => !r.b2b);
  const b2bDelivered = deliveredRows.filter((r) => r.b2b);
  const b2cDelivered = deliveredRows.filter((r) => !r.b2b);
  const b2bRevenue = Math.round(b2bRevRows.reduce((s, r) => s + r.net, 0));
  const b2cRevenue = Math.round(b2cRevRows.reduce((s, r) => s + r.net, 0));
  const netRevenue = b2cRevenue + b2bRevenue;
  const grossRevenue = Math.round(grossRevenueRaw);
  const discounts = Math.round(discountsRaw);
  const deliveredWeightKg = round1(revenueRows.reduce((s, r) => s + r.weightKg, 0));
  const totalDeliveredWeightKg = round1(deliveredRows.reduce((s, r) => s + r.weightKg, 0));

  // Single authoritative Revenue per kg formula used everywhere!
  const revPerKg = deliveredWeightKg > 0 ? Math.round(netRevenue / deliveredWeightKg) : 0;

  const ordersPlaced = periodRows.length;
  const ordersDelivered = deliveredRows.length;
  const ordersOpen = openRows.length;
  const ordersCancelled = cancelledRows.length;
  const ordersOverdue = overdueRows.length;
  const ordersStuckLegacy = stuckLegacyRows.length;

  const paidDeliveredCount = deliveredRows.filter((r) => r.payment.paid).length;
  // Unpaid Due strictly counts truly DELIVERED B2C orders (weighed, unpaid or part-due > 0)
  // so Unpaid Delivered matches the Ledger "Unpaid" filter 1-to-1.
  const isUnpaidOrderRow = (r) =>
    !r.b2b &&
    !r.payment.paid &&
    (r.partialMeta?.hasExplicitSplitDue ? r.partialMeta.amountDue > 0 : r.net > 0) &&
    r.isWeighed !== false;
  const unpaidDeliveredRows = b2cDelivered.filter(isUnpaidOrderRow);
  const unpaidDeliveredAmount = Math.round(
    unpaidDeliveredRows.reduce((s, r) => s + (r.partialMeta?.hasExplicitSplitDue ? r.partialMeta.amountDue : r.net), 0)
  );
  const unpaidActiveDeliveryRows = b2cRevRows.filter((r) => !r.isDelivered && isUnpaidOrderRow(r));
  const unpaidActiveDeliveryAmount = Math.round(
    unpaidActiveDeliveryRows.reduce((s, r) => s + (r.partialMeta?.hasExplicitSplitDue ? r.partialMeta.amountDue : r.net), 0)
  );
  const paidB2cDeliveredCount = b2cDelivered.filter((r) => r.payment.paid).length;
  const zeroOrPlanB2cDeliveredCount = Math.max(0, b2cDelivered.length - paidB2cDeliveredCount - unpaidDeliveredRows.length);
  const deliveredBreakdown = {
    total: ordersDelivered,
    paidB2c: paidB2cDeliveredCount,
    unpaidB2c: unpaidDeliveredRows.length,
    zeroOrPlanB2c: zeroOrPlanB2cDeliveredCount,
    b2b: b2bDelivered.length,
  };

  const prevNetRevenue = Math.round(prevRevenueRows.reduce((s, r) => s + r.net, 0));
  const prevOrdersPlaced = prevRows.length;
  const prevPeriodDeltaPct =
    !isAllTime && prevNetRevenue > 0 ? round1(((netRevenue - prevNetRevenue) / prevNetRevenue) * 100) : null;
  const ordersDeltaPct =
    !isAllTime && prevOrdersPlaced > 0 ? round1(((ordersPlaced - prevOrdersPlaced) / prevOrdersPlaced) * 100) : null;

  // Customer acquisition / repeat (B2C first delivered order across full history — single O(N) pass)
  const firstB2cByCustomer = new Map();
  const customerActivityMonths = isOverviewMode ? null : new Map();
  for (const r of scopedAll) {
    if (r.b2b || !r.isDelivered) continue;
    const prev = firstB2cByCustomer.get(r.customerKey);
    if (
      !prev ||
      r.dayStr < prev.dayStr ||
      (r.dayStr === prev.dayStr && (r.createdMs || 0) < (prev.createdMs || 0))
    ) {
      firstB2cByCustomer.set(r.customerKey, r);
    }
    if (customerActivityMonths) {
      const mk = monthKeyFromDay(r.dayStr);
      let set = customerActivityMonths.get(r.customerKey);
      if (!set) {
        set = new Set();
        customerActivityMonths.set(r.customerKey, set);
      }
      set.add(mk);
    }
  }
  const activeB2cCustomersSet = new Set(b2cDelivered.map((r) => r.customerKey));
  const newCustomerOrders = [...firstB2cByCustomer.values()].filter((r) => r.dayStr >= start && r.dayStr <= end);
  let repeatCustomers = 0;
  for (const key of activeB2cCustomersSet) {
    const first = firstB2cByCustomer.get(key);
    if (first && first.dayStr < start) repeatCustomers += 1;
  }

  // Issues scoped to store + period
  const periodIssues = allIssues.filter((iss) => {
    if (storeId && storeId !== "all" && iss.storeId !== storeId) return false;
    return iss.dayStr >= start && iss.dayStr <= end;
  });
  const openIssuesNow = allIssues.filter((iss) => {
    if (storeId && storeId !== "all" && iss.storeId !== storeId) return false;
    return !iss.resolved;
  });
  const rewashCount = periodRows.filter((r) => r.isRewash).length;
  const invalidCancelWarnings = cancelledRows.filter((r) => Boolean(r.cancelInfo?.warning));

  // Daily Series + 7-Day Trailing Forecast
  const chartDays = Math.min(spanDays, 180);
  const seriesStart = spanDays > 180 ? addIstDays(end, -179) : start;
  const dailyMap = new Map();
  for (let i = 0; i < chartDays; i++) {
    const day = addIstDays(seriesStart, i);
    dailyMap.set(day, { day, label: fmtDayShort(day), placed: 0, delivered: 0, cancelled: 0, netRevenue: 0, weightKg: 0 });
  }
  for (const r of periodRows) {
    const slot = dailyMap.get(r.dayStr);
    if (!slot) continue;
    slot.placed += 1;
    if (r.isCancelled) {
      slot.cancelled += 1;
    }
  }
  for (const r of deliveredRows) {
    const slot = dailyMap.get(delDayOf(r));
    if (slot) slot.delivered += 1;
  }
  for (const r of revenueRows) {
    const slot = dailyMap.get(revDayOf(r));
    if (!slot) continue;
    slot.netRevenue += r.net;
    slot.weightKg = round1(slot.weightKg + r.weightKg);
  }
  const dailySeries = Array.from(dailyMap.values()).map((d) => ({ ...d, netRevenue: Math.round(d.netRevenue) }));

  // 24-hour IST intraday series (for 1d view & intraday pacing)
  let untimedCount = 0;
  const hourlyMap = new Map(
    Array.from({ length: 24 }, (_, hour) => [
      hour,
      {
        hour,
        label: `${String(hour).padStart(2, "0")}:00`,
        day: `${end} · ${String(hour).padStart(2, "0")}:00 IST`,
        placed: 0,
        delivered: 0,
        cancelled: 0,
        netRevenue: 0,
        weightKg: 0,
      },
    ])
  );
  for (const r of periodRows) {
    if (!r.createdHasTime) {
      untimedCount += 1;
      continue;
    }
    const h = msToIstHour(r.createdMs);
    const slot = h !== null ? hourlyMap.get(h) : null;
    if (!slot) {
      untimedCount += 1;
      continue;
    }
    slot.placed += 1;
    if (r.isDelivered) {
      slot.delivered += 1;
      slot.netRevenue += r.net;
      slot.weightKg = round1(slot.weightKg + r.weightKg);
    } else if (r.isCancelled) {
      slot.cancelled += 1;
    }
  }
  const hourlySeries = Array.from(hourlyMap.values());
  const hourlyHasData = hourlySeries.some((h) => h.placed > 0 || h.delivered > 0);

  // 7-Channel Breakdown (keep placed/cancelled from periodRows; align delivered & revenue to headline KPIs)
  const channelMap = new Map(
    CANONICAL_CHANNELS.map((ch) => [ch, { channel: ch, placed: 0, delivered: 0, cancelled: 0, weightKg: 0, netRevenue: 0 }])
  );
  for (const r of periodRows) {
    const entry = channelMap.get(r.channel) || channelMap.get("Call / Other");
    entry.placed += 1;
    if (r.isCancelled) entry.cancelled += 1;
  }
  for (const r of deliveredRows) {
    const entry = channelMap.get(r.channel) || channelMap.get("Call / Other");
    entry.delivered += 1;
  }
  for (const r of revenueRows) {
    const entry = channelMap.get(r.channel) || channelMap.get("Call / Other");
    entry.weightKg = round1(entry.weightKg + r.weightKg);
    entry.netRevenue += r.net;
  }
  const channelsSorted = Array.from(channelMap.values())
    .map((c) => ({ ...c, netRevenue: Math.round(c.netRevenue) }))
    .sort((a, b) => b.netRevenue - a.netRevenue || b.placed - a.placed);
  const channelTotalRev = channelsSorted.reduce((s, c) => s + c.netRevenue, 0);
  const channelShares = largestRemainderPercents(channelsSorted, (c) => c.netRevenue, channelTotalRev);
  const channels = channelsSorted.map((c, idx) => ({
    ...c,
    sharePct: channelShares[idx],
    revPerKg: c.weightKg > 0 ? Math.round(c.netRevenue / c.weightKg) : 0,
  }));

  // Cancellation 6-Bucket Breakdown
  const cancelMap = new Map(CANCELLATION_BUCKETS.map((b) => [b, { bucket: b, count: 0, warnings: 0 }]));
  for (const r of cancelledRows) {
    const b = r.cancelInfo?.bucket || "Other";
    const entry = cancelMap.get(b) || cancelMap.get("Other");
    entry.count += 1;
    if (r.cancelInfo?.warning) entry.warnings += 1;
  }
  const cancellations = Array.from(cancelMap.values()).sort((a, b) => b.count - a.count);

  // Customer Experience / Issues Breakdown (needed by Overview)
  const rootCauseMap = new Map();
  for (const iss of periodIssues) {
    const key = iss.rootCause || "General Complaint";
    if (!rootCauseMap.has(key)) rootCauseMap.set(key, { cause: key, total: 0, open: 0, resolved: 0 });
    const e = rootCauseMap.get(key);
    e.total += 1;
    if (iss.resolved) e.resolved += 1;
    else e.open += 1;
  }
  const cx = {
    totalIssues: periodIssues.length,
    openIssues: periodIssues.filter((i) => !i.resolved).length,
    openIssuesAllTime: openIssuesNow.length,
    resolvedIssues: periodIssues.filter((i) => i.resolved).length,
    issueRatePct: roundPct(periodIssues.length, ordersDelivered),
    rewashCount,
    rewashRatePct: roundPct(rewashCount, ordersDelivered),
    byRootCause: Array.from(rootCauseMap.values()).sort((a, b) => b.total - a.total),
  };

  // Store Facility Split (always includes both flagship facilities — needed by Overview)
  const storeAggMap = new Map([
    ["kothrud-dark-store", { ...STORE_META["kothrud-dark-store"], placed: 0, delivered: 0, open: 0, overdue: 0, cancelled: 0, weightKg: 0, revenue: 0, paidCount: 0 }],
    ["bhugaon-outlet", { ...STORE_META["bhugaon-outlet"], placed: 0, delivered: 0, open: 0, overdue: 0, cancelled: 0, weightKg: 0, revenue: 0, paidCount: 0 }],
  ]);
  const ensureStore = (sid) => {
    if (!storeAggMap.has(sid)) {
      const meta = getStoreDisplay(sid);
      storeAggMap.set(sid, { ...meta, placed: 0, delivered: 0, open: 0, overdue: 0, cancelled: 0, weightKg: 0, revenue: 0, paidCount: 0 });
    }
    return storeAggMap.get(sid);
  };
  for (const r of periodRows) {
    const st = ensureStore(r.storeId);
    st.placed += 1;
    if (r.isCancelled) {
      st.cancelled += 1;
    } else if (!r.isDelivered) {
      st.open += 1;
      if (r.isOverdue) st.overdue += 1;
    }
  }
  for (const r of deliveredRows) {
    const st = ensureStore(r.storeId);
    st.delivered += 1;
    if (r.payment.paid) st.paidCount += 1;
  }
  for (const r of revenueRows) {
    const st = ensureStore(r.storeId);
    st.weightKg = round1(st.weightKg + r.weightKg);
    st.revenue += r.net;
  }
  const stores = Array.from(storeAggMap.values()).map((st) => {
    const rev = Math.round(st.revenue);
    return {
      ...st,
      revenue: rev,
      revPerKg: st.weightKg > 0 ? Math.round(rev / st.weightKg) : 0,
      paidSharePct: roundPct(st.paidCount, st.delivered),
    };
  });

  // Priority Exceptions Queue (verdict-first for Overview)
  const exceptions = [];
  if (ordersOverdue > 0) {
    exceptions.push({
      id: "overdue",
      severity: "critical",
      title: `${ordersOverdue} overdue open order${ordersOverdue === 1 ? "" : "s"}`,
      detail: "Past promised drop date and not yet marked delivered.",
      target: "ledger-overdue",
      actionLabel: "Inspect orders",
    });
  }
  if (openIssuesNow.length > 0) {
    const highCount = openIssuesNow.filter((i) => i.severity === "critical" || i.severity === "high").length;
    exceptions.push({
      id: "issues",
      severity: highCount > 0 ? "critical" : "warning",
      title: `${openIssuesNow.length} open customer issue${openIssuesNow.length === 1 ? "" : "s"}`,
      detail: highCount > 0 ? `${highCount} marked high or critical priority.` : "Pending support resolution.",
      target: "issues",
      actionLabel: "Open issues",
    });
  }
  const outsideCancels = cancellations.find((c) => c.bucket === "Outside Service Area")?.count || 0;
  if (outsideCancels > 0) {
    exceptions.push({
      id: "outside-area",
      severity: "warning",
      title: `${outsideCancels} cancellation${outsideCancels === 1 ? "" : "s"} outside service area`,
      detail: "Potential coverage gap in high-demand Pune pockets.",
      target: "zones",
      actionLabel: "View zones",
    });
  }
  if (unpaidDeliveredRows.length > 0) {
    exceptions.push({
      id: "unpaid",
      severity: "warning",
      title: `${unpaidDeliveredRows.length} delivered order${unpaidDeliveredRows.length === 1 ? "" : "s"} unpaid`,
      detail: `₹${unpaidDeliveredAmount.toLocaleString("en-IN")} awaiting collection reconciliation.`,
      target: "ledger-unpaid",
      actionLabel: "Reconcile",
    });
  }
  if (invalidCancelWarnings.length > 0) {
    exceptions.push({
      id: "bad-cancel",
      severity: "info",
      title: `${invalidCancelWarnings.length} invalid cancel reason${invalidCancelWarnings.length === 1 ? "" : "s"} flagged`,
      detail: 'Contains "delivery done" / "drop done" text; isolated under Other.',
      target: "leakage",
      actionLabel: "Audit leakage",
    });
  }

  if (isOverviewMode) {
    return {
      meta: {
        start,
        end,
        prevStart,
        prevEnd,
        spanDays,
        isAllTime,
        todayStr,
        timezone: "Asia/Kolkata",
        testOrdersExcludedCount,
        testRidersExcludedCount: 0,
        invalidCancelReasonsCount: invalidCancelWarnings.length,
        availableServices: [],
        availableChannels,
        availableStores,
      },
      kpis: {
        ordersPlaced,
        ordersDelivered,
        ordersOpen,
        ordersCancelled,
        ordersOverdue,
        ordersStuckLegacy,
        deliveryRatePct: Math.min(100, roundPct(ordersDelivered, ordersPlaced)),
        cancelRatePct: roundPct(ordersCancelled, ordersPlaced),
        grossRevenue,
        discounts,
        netRevenue,
        aovOverall: ordersDelivered > 0 ? Math.round(netRevenue / ordersDelivered) : 0,
        aovB2C: b2cDelivered.length > 0 ? Math.round(b2cRevenue / b2cDelivered.length) : 0,
        deliveredWeightKg,
        totalDeliveredWeightKg,
        revPerKg,
        paidSharePct: roundPct(paidDeliveredCount, ordersDelivered),
        unpaidDeliveredCount: unpaidDeliveredRows.length,
        unpaidDeliveredAmount,
        unpaidActiveDeliveryCount: unpaidActiveDeliveryRows.length,
        unpaidActiveDeliveryAmount,
        deliveredBreakdown,
        b2cRevenue,
        b2bRevenue,
        prevNetRevenue,
        prevOrdersPlaced,
        prevPeriodDeltaPct,
        ordersDeltaPct,
        activeCustomers: activeB2cCustomersSet.size,
        newCustomers: newCustomerOrders.length,
        repeatCustomers,
        repeatSharePct: roundPct(repeatCustomers, activeB2cCustomersSet.size),
      },
      dailySeries,
      hourlySeries,
      hourlyMeta: { untimedCount, hasTimedData: hourlyHasData },
      forecast7d: [],
      channels,
      cancellations,
      sankey: { nodes: [], links: [], conserved: true },
      heatmap: {
        data: [],
        max: 0,
        weekdayLabels: [...WEEKDAY_LABELS],
        hourLabels: [...HOUR_LABELS],
        missingHourCount: 0,
      },
      waterfall: { items: [], netMargin: 0, marginPct: 0, hasEstimatedCosts: false },
      cohorts: [],
      services: [],
      sources: [],
      subscriptions: {
        planRedemptions: 0,
        redeemingCustomers: 0,
        redeemedWeightKg: 0,
        passOrders: 0,
        passCustomers: 0,
        byService: [],
      },
      cx,
      riders: [],
      riderReconciliationRows: [],
      zones: [],
      stores,
      monthlySeries: [],
      exceptions,
      ledgerRows: [],
    };
  }

  // 14-day moving average forecast with damped weekend multiplier computed from scopedAll so 1d/3d stay accurate
  const fcStart = addIstDays(end, -13);
  const fcMap = new Map();
  for (let i = 0; i < 14; i++) {
    const day = addIstDays(fcStart, i);
    fcMap.set(day, { day, placed: 0, netRevenue: 0 });
  }
  for (const r of scopedAll) {
    const slot = fcMap.get(r.dayStr);
    if (!slot) continue;
    slot.placed += 1;
    if (r.isDelivered) slot.netRevenue += r.net;
  }
  const trailing = Array.from(fcMap.values());
  const trailLen = trailing.length;
  const avgDailyOrders = trailLen > 0 ? trailing.reduce((s, d) => s + d.placed, 0) / trailLen : 0;
  const avgDailyRev = trailLen > 0 ? trailing.reduce((s, d) => s + d.netRevenue, 0) / trailLen : 0;
  const wkndDays = trailing.filter((d) => {
    const wd = msToIstWeekday(Date.parse(`${d.day}T12:00:00+05:30`));
    return wd === 5 || wd === 6;
  });
  const wkdyDays = trailing.filter((d) => {
    const wd = msToIstWeekday(Date.parse(`${d.day}T12:00:00+05:30`));
    return wd !== 5 && wd !== 6;
  });
  let weekendMult = 1;
  if (wkndDays.length >= 2 && wkdyDays.length >= 3) {
    const wkndAvg = wkndDays.reduce((s, d) => s + d.placed, 0) / wkndDays.length;
    const wkdyAvg = wkdyDays.reduce((s, d) => s + d.placed, 0) / wkdyDays.length;
    if (wkdyAvg > 0) weekendMult = Math.max(0.7, Math.min(1.5, wkndAvg / wkdyAvg));
  }
  const forecast7d = Array.from({ length: 7 }, (_, i) => {
    const day = addIstDays(end, i + 1);
    const wd = msToIstWeekday(Date.parse(`${day}T12:00:00+05:30`));
    const mult = wd === 5 || wd === 6 ? weekendMult : 1;
    return {
      day,
      label: fmtDayShort(day),
      predictedOrders: Math.max(0, Math.round(avgDailyOrders * mult)),
      predictedRevenue: Math.max(0, Math.round(avgDailyRev * mult)),
      isForecast: true,
    };
  });

  // Order Leakage Sankey (STRICT conservation using placed cohort so delivered-from-prior-day never breaks conservation)
  const cohortDeliveredCount = periodRows.filter((r) => r.isDelivered).length;
  const awaitingPickupCount = openRows.filter((r) => !r.isPickedUp).length;
  const inProcessingCount = openRows.filter((r) => r.isPickedUp).length;
  const pickedUpCount = cohortDeliveredCount + inProcessingCount;
  const sankeyLinks = [];
  const sankeyNodeSet = new Set();
  const addLink = (source, target, value) => {
    const v = Math.max(0, Math.round(value));
    if (v <= 0) return;
    sankeyNodeSet.add(source);
    sankeyNodeSet.add(target);
    sankeyLinks.push({ source, target, value: v });
  };
  if (ordersPlaced > 0) {
    addLink("Placed", "Picked Up", pickedUpCount);
    addLink("Placed", "Awaiting Pickup", awaitingPickupCount);
    for (const c of cancellations) {
      if (c.count > 0) addLink("Placed", `Cancelled: ${c.bucket}`, c.count);
    }
    addLink("Picked Up", "Delivered", cohortDeliveredCount);
    addLink("Picked Up", "In Processing", inProcessingCount);
  }
  const sankey = {
    nodes: Array.from(sankeyNodeSet).map((name) => ({ name })),
    links: sankeyLinks,
    conserved:
      ordersPlaced === awaitingPickupCount + ordersCancelled + pickedUpCount &&
      pickedUpCount === cohortDeliveredCount + inProcessingCount,
  };

  // 24×7 Day×Hour IST Demand Heatmap ([hour 0..23, day 0..6, count])
  const heatGrid = Array.from({ length: 7 }, () => Array(24).fill(0));
  let missingHourCount = 0;
  for (const r of periodRows) {
    if (!r.createdHasTime || !r.createdMs) {
      missingHourCount += 1;
      continue;
    }
    const wd = msToIstWeekday(r.createdMs);
    const hr = msToIstHour(r.createdMs);
    if (wd !== null && hr !== null) heatGrid[wd][hr] += 1;
  }
  const heatmapData = [];
  let heatmapMax = 0;
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const val = heatGrid[d][h];
      if (val > heatmapMax) heatmapMax = val;
      heatmapData.push([h, d, val]);
    }
  }
  const heatmap = {
    data: heatmapData,
    max: heatmapMax,
    weekdayLabels: [...WEEKDAY_LABELS],
    hourLabels: [...HOUR_LABELS],
    missingHourCount,
  };

  // Services Breakdown & Unit Economics Cost Join (revenue aligned with kpis.netRevenue / revenueRows)
  const serviceMap = new Map();
  const ensureSvc = (name) => {
    if (!serviceMap.has(name)) {
      serviceMap.set(name, {
        service: name,
        placed: 0,
        delivered: 0,
        weightKg: 0,
        revenue: 0,
        estCost: 0,
        estimated: false,
      });
    }
    return serviceMap.get(name);
  };
  let totalEstCost = 0;
  let anyEstimatedCost = false;
  for (const r of periodRows) {
    ensureSvc(r.serviceName).placed += 1;
  }
  for (const r of deliveredRows) {
    ensureSvc(r.serviceName).delivered += 1;
  }
  for (const r of revenueRows) {
    const s = ensureSvc(r.serviceName);
    const costInfo = lookupServiceCostEstimate({
      serviceName: r.serviceName,
      revenue: r.net,
      weightKg: r.weightKg,
      quantity: r.quantity,
      catalogMap,
    });
    s.weightKg = round1(s.weightKg + r.weightKg);
    s.revenue += r.net;
    s.estCost += costInfo.cost;
    if (costInfo.estimated) {
      s.estimated = true;
      anyEstimatedCost = true;
    }
    totalEstCost += costInfo.cost;
  }
  const services = Array.from(serviceMap.values())
    .map((s) => ({
      ...s,
      estProfit: s.revenue - s.estCost,
      marginPct: s.revenue > 0 ? round1(((s.revenue - s.estCost) / s.revenue) * 100) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue || b.placed - a.placed);

  // Unit Economics Waterfall
  const netMargin = netRevenue - totalEstCost;
  const waterfall = {
    items: [
      { label: "Gross Revenue", value: grossRevenue, type: "total" },
      { label: "Discounts", value: -discounts, type: "delta" },
      { label: "Est. Processing & Rider Cost", value: -totalEstCost, type: "delta" },
      { label: "Net Margin", value: netMargin, type: "result" },
    ],
    netMargin,
    marginPct: netRevenue > 0 ? round1((netMargin / netRevenue) * 100) : 0,
    hasEstimatedCosts: anyEstimatedCost,
  };

  // 4-Month Retention Cohort Grid (IST YYYY-MM × Month 0..+3)
  const endMonthKey = monthKeyFromDay(end);
  const currentMonthKey = monthKeyFromDay(todayStr);
  const cohortMonths = [-3, -2, -1, 0].map((offset) => shiftMonthKey(endMonthKey, offset));
  const membersByCohortMonth = new Map();
  for (const entry of firstB2cByCustomer.entries()) {
    const mk = monthKeyFromDay(entry[1].dayStr);
    let bucket = membersByCohortMonth.get(mk);
    if (!bucket) {
      bucket = [];
      membersByCohortMonth.set(mk, bucket);
    }
    bucket.push(entry);
  }
  const cohorts = cohortMonths.map((mk) => {
    const members = membersByCohortMonth.get(mk) || [];
    const size = members.length;
    const cells = [0, 1, 2, 3].map((offset) => {
      const targetMk = shiftMonthKey(mk, offset);
      if (targetMk > currentMonthKey) return { offset, monthKey: targetMk, count: null, pct: null };
      if (size === 0) return { offset, monthKey: targetMk, count: 0, pct: 0 };
      if (offset === 0) return { offset, monthKey: targetMk, count: size, pct: 100 };
      let back = 0;
      for (const [custKey] of members) {
        if (customerActivityMonths.get(custKey)?.has(targetMk)) back += 1;
      }
      return { offset, monthKey: targetMk, count: back, pct: roundPct(back, size) };
    });
    return { monthKey: mk, label: formatMonthLabel(mk), size, cells };
  });

  // Acquisition Sources (first delivered B2C orders in period)
  const srcMap = new Map();
  for (const first of newCustomerOrders) {
    const key = first.source || "Other";
    if (!srcMap.has(key)) srcMap.set(key, { source: key, customers: 0, revenue: 0 });
    const entry = srcMap.get(key);
    entry.customers += 1;
    entry.revenue += first.net;
  }
  const sources = Array.from(srcMap.values()).sort((a, b) => b.customers - a.customers || b.revenue - a.revenue);

  // Subscriptions & Andes Pass Summary
  const subRows = b2cDelivered.filter((r) => r.isSubscription);
  const passRows = b2cDelivered.filter((r) => r.isPass);
  const subBySvcMap = new Map();
  for (const r of subRows) {
    if (!subBySvcMap.has(r.serviceName)) subBySvcMap.set(r.serviceName, { service: r.serviceName, orders: 0, weightKg: 0 });
    const entry = subBySvcMap.get(r.serviceName);
    entry.orders += 1;
    entry.weightKg = round1(entry.weightKg + r.weightKg);
  }
  const subscriptions = {
    planRedemptions: subRows.length,
    redeemingCustomers: new Set(subRows.map((r) => r.customerKey)).size,
    redeemedWeightKg: round1(subRows.reduce((s, r) => s + r.weightKg, 0)),
    passOrders: passRows.length,
    passCustomers: new Set(passRows.map((r) => r.customerKey)).size,
    byService: Array.from(subBySvcMap.values()).sort((a, b) => b.orders - a.orders),
  };

  // Riders Performance Table (excludeTestRiders filters table rows ONLY, never orders!)
  const riderMap = new Map();
  const unassignedBucket = {
    name: "Unassigned / Walk-in (B2C)",
    isReconciliation: true,
    isTest: false,
    placed: 0,
    delivered: 0,
    open: 0,
    cancelled: 0,
    weightKg: 0,
    revenue: 0,
    slaSampleSize: 0,
    onTimeCount: 0,
    onTimePct: null,
  };
  const b2bBucket = {
    name: "Institutional (B2B)",
    isReconciliation: true,
    isTest: false,
    placed: 0,
    delivered: 0,
    open: 0,
    cancelled: 0,
    weightKg: 0,
    revenue: 0,
    slaSampleSize: 0,
    onTimeCount: 0,
    onTimePct: null,
  };
  const accumulateRiderRow = (entry, r) => {
    entry.placed += 1;
    if (r.isDelivered) {
      entry.delivered += 1;
      if (r.onTimeEligible) {
        entry.slaSampleSize += 1;
        if (r.onTime) entry.onTimeCount += 1;
      }
    } else if (r.isCancelled) {
      entry.cancelled += 1;
    } else {
      entry.open += 1;
    }
    if (r.isRevenueEligible) {
      entry.weightKg = round1(entry.weightKg + r.weightKg);
      entry.revenue += r.net;
    }
  };
  for (const r of periodRows) {
    if (r.b2b) {
      accumulateRiderRow(b2bBucket, r);
      continue;
    }
    if (!r.riderName || (excludeTestRiders && r.riderIsTest)) {
      accumulateRiderRow(unassignedBucket, r);
      continue;
    }
    if (!riderMap.has(r.riderName)) {
      riderMap.set(r.riderName, {
        name: r.riderName,
        isTest: r.riderIsTest,
        placed: 0,
        delivered: 0,
        open: 0,
        cancelled: 0,
        weightKg: 0,
        revenue: 0,
        slaSampleSize: 0,
        onTimeCount: 0,
      });
    }
    accumulateRiderRow(riderMap.get(r.riderName), r);
  }
  const riders = Array.from(riderMap.values())
    .map((r) => ({
      ...r,
      revenue: Math.round(r.revenue),
      onTimePct: r.slaSampleSize > 0 ? roundPct(r.onTimeCount, r.slaSampleSize) : null,
    }))
    .sort((a, b) => b.delivered - a.delivered || b.placed - a.placed);
  const riderReconciliationRows = [
    ...(unassignedBucket.placed > 0 || unassignedBucket.revenue > 0
      ? [{ ...unassignedBucket, revenue: Math.round(unassignedBucket.revenue) }]
      : []),
    ...(b2bBucket.placed > 0 || b2bBucket.revenue > 0
      ? [{ ...b2bBucket, revenue: Math.round(b2bBucket.revenue) }]
      : []),
  ];

  // Pune Zone / Area Split
  const zoneMap = new Map();
  for (const r of periodRows) {
    if (!zoneMap.has(r.zone)) {
      zoneMap.set(r.zone, { zone: r.zone, placed: 0, delivered: 0, revenue: 0, cancelled: 0, outsideAreaCancels: 0 });
    }
    const z = zoneMap.get(r.zone);
    z.placed += 1;
    if (r.isDelivered) {
      z.delivered += 1;
      z.revenue += r.net;
    } else if (r.isCancelled) {
      z.cancelled += 1;
      if (r.cancelInfo?.bucket === "Outside Service Area") z.outsideAreaCancels += 1;
    }
  }
  const zones = Array.from(zoneMap.values())
    .map((z) => ({ ...z, cancelRatePct: roundPct(z.cancelled, z.placed) }))
    .sort((a, b) => b.placed - a.placed || b.revenue - a.revenue);

  // Monthly Trajectory (all-time respecting toggles + store/service/channel)
  const monthlyMap = new Map();
  for (const r of scopedAll) {
    const mk = monthKeyFromDay(r.dayStr);
    if (!mk) continue;
    if (!monthlyMap.has(mk)) {
      monthlyMap.set(mk, {
        monthKey: mk,
        label: formatMonthLabel(mk),
        ordersPlaced: 0,
        ordersDelivered: 0,
        b2cRevenue: 0,
        b2bRevenue: 0,
        totalRevenue: 0,
        weightKg: 0,
        customers: new Set(),
      });
    }
    const m = monthlyMap.get(mk);
    m.ordersPlaced += 1;
    if (r.isDelivered) {
      m.ordersDelivered += 1;
      m.customers.add(r.customerKey);
    }
    if (r.isRevenueEligible) {
      m.totalRevenue += r.net;
      if (r.b2b) m.b2bRevenue += r.net;
      else m.b2cRevenue += r.net;
      m.weightKg = round1(m.weightKg + r.weightKg);
    }
  }
  const monthlySeries = Array.from(monthlyMap.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((m) => {
      const b2bRev = Math.round(m.b2bRevenue);
      const b2cRev = Math.round(m.b2cRevenue);
      const tot = b2cRev + b2bRev;
      return {
        monthKey: m.monthKey,
        label: m.label,
        ordersPlaced: m.ordersPlaced,
        ordersDelivered: m.ordersDelivered,
        b2cRevenue: b2cRev,
        b2bRevenue: b2bRev,
        totalRevenue: tot,
        weightKg: m.weightKg,
        revPerKg: m.weightKg > 0 ? Math.round(tot / m.weightKg) : 0,
        activeCustomers: m.customers.size,
        b2cSharePct: roundPct(b2cRev, tot),
        b2bSharePct: roundPct(b2bRev, tot),
      };
    });

  // Master Order Ledger Rows (newest first)
  const ledgerRows = [...periodRows]
    .sort((a, b) => (b.createdMs || 0) - (a.createdMs || 0) || b.dayStr.localeCompare(a.dayStr))
    .map((r) => ({
      docId: r.docId,
      orderId: r.orderId,
      customerName: r.customerName,
      phone: r.phone,
      channel: r.channel,
      service: r.serviceName,
      storeId: r.storeId,
      storeShortName: r.storeShortName,
      dayStr: r.dayStr,
      weightKg: r.weightKg,
      gross: r.gross,
      discount: r.discount,
      net: r.net,
      status: r.status,
      uiStatus: r.uiStatus,
      isDelivered: r.isDelivered,
      isCancelled: r.isCancelled,
      isOpen: r.isOpen,
      isOverdue: r.isOverdue,
      isStuckLegacy: r.isStuckLegacy,
      isWalkIn: r.isWalkIn,
      isRevenueEligible: r.isRevenueEligible,
      isWeighed: r.isWeighed,
      createdMs: r.createdMs || 0,
      paymentMethod: r.payment.methodLabel,
      paymentStatus: r.payment.paymentStatusLabel,
      isUpi: r.payment.isUpi,
      paid: r.payment.paid,
      isPartPaid: Boolean(r.payment.isPartPaid),
      amountPaid: r.payment.amountPaid || 0,
      amountDue: r.payment.amountDue || 0,
      moneySplitLabel: r.payment.moneySplitLabel || "",
      partReadyLabel: r.partialMeta?.partReadyLabel || "",
      riderName: r.riderName || "Unassigned",
      zone: r.zone,
      isTest: r.isTest,
      b2b: r.b2b,
      cancelBucket: r.cancelInfo?.bucket || "",
      cancelWarning: r.cancelInfo?.warning || "",
    }));

  return {
    meta: {
      start,
      end,
      prevStart,
      prevEnd,
      spanDays,
      isAllTime,
      todayStr,
      timezone: "Asia/Kolkata",
      testOrdersExcludedCount,
      testRidersExcludedCount,
      invalidCancelReasonsCount: invalidCancelWarnings.length,
      availableServices,
      availableChannels,
      availableStores,
    },
    kpis: {
      ordersPlaced,
      ordersDelivered,
      ordersOpen,
      ordersCancelled,
      ordersOverdue,
      ordersStuckLegacy,
      deliveryRatePct: Math.min(100, roundPct(ordersDelivered, ordersPlaced)),
      cancelRatePct: roundPct(ordersCancelled, ordersPlaced),
      grossRevenue,
      discounts,
      netRevenue,
      aovOverall: ordersDelivered > 0 ? Math.round(netRevenue / ordersDelivered) : 0,
      aovB2C: b2cDelivered.length > 0 ? Math.round(b2cRevenue / b2cDelivered.length) : 0,
      deliveredWeightKg,
      totalDeliveredWeightKg,
      revPerKg,
      paidSharePct: roundPct(paidDeliveredCount, ordersDelivered),
      unpaidDeliveredCount: unpaidDeliveredRows.length,
      unpaidDeliveredAmount,
      unpaidActiveDeliveryCount: unpaidActiveDeliveryRows.length,
      unpaidActiveDeliveryAmount,
      deliveredBreakdown,
      b2cRevenue,
      b2bRevenue,
      prevNetRevenue,
      prevOrdersPlaced,
      prevPeriodDeltaPct,
      ordersDeltaPct,
      activeCustomers: activeB2cCustomersSet.size,
      newCustomers: newCustomerOrders.length,
      repeatCustomers,
      repeatSharePct: roundPct(repeatCustomers, activeB2cCustomersSet.size),
    },
    dailySeries,
    hourlySeries,
    hourlyMeta: { untimedCount, hasTimedData: hourlyHasData },
    forecast7d,
    channels,
    cancellations,
    sankey,
    heatmap,
    waterfall,
    cohorts,
    services,
    sources,
    subscriptions,
    cx,
    riders,
    riderReconciliationRows,
    zones,
    stores,
    monthlySeries,
    exceptions,
    ledgerRows,
  };
}

// ─── Formula-Injection-Safe Export Helpers ──────────────────────────────────

export function csvSafeCell(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  let s = String(value ?? "");
  const trimmedStart = s.trimStart();
  if (/^[=+\-@\t\r]/.test(trimmedStart)) {
    s = `'${s}`;
  }
  return `"${s.replaceAll('"', '""')}"`;
}

export function buildCsvContent(headers, rows) {
  const lines = [headers, ...rows].map((row) => row.map(csvSafeCell).join(","));
  return `\uFEFF${lines.join("\r\n")}`;
}

export function downloadCsv(filename, headers, rows) {
  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeXml(value) {
  let s = String(value ?? "");
  if (typeof value !== "number" && /^[=+\-@\t\r]/.test(s.trimStart())) {
    s = `'${s}`;
  }
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function downloadExcelXls(filename, sheetName, headers, rows) {
  const safeSheet = escapeXml(String(sheetName || "Sheet1").slice(0, 31));
  const headerCells = headers.map((h) => `<th>${escapeXml(h)}</th>`).join("");
  const bodyRows = rows
    .map(
      (r) =>
        `<tr>${r
          .map((cell) =>
            typeof cell === "number" && Number.isFinite(cell)
              ? `<td style="mso-number-format:'0.##';">${cell}</td>`
              : `<td>${escapeXml(cell)}</td>`
          )
          .join("")}</tr>`
    )
    .join("");
  const html = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8" /><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>${safeSheet}</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--></head><body><table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table></body></html>`;
  const blob = new Blob([html], { type: "application/vnd.ms-excel;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".xls") ? filename : `${filename}.xls`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
