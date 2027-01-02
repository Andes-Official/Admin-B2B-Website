import { ORDER_CATEGORIES, ORDER_CHANNELS, ORDER_STATUSES, ORDER_TYPES, normalizeOrderStatus } from "../constants/orders";
import { getCategoryForProperty } from "../data/hostelOrders";
import { getTodayString } from "./dateUtils";
import { ITEM_RATE_MAP, STUDENT_RATE_PER_KG, HOSTEL_99_MONTHLY_REVENUE, calculateBatchRevenue, calculateB2bWeight, calculateLinenWeight } from "../config/orderRateCard";
import { normalizePhone, isPlaceholderPhone } from "./phoneUtils";
import { detectAcquisitionSource, normalizeOrderChannel } from "../api/customerAcquisitionApi";
import { getOrderPartialMeta } from "./partialDelivery";

export function getDaysInMonthForDate(dateStr) {
  if (!dateStr || typeof dateStr !== "string") {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  }
  const dStr = dateStr.split("T")[0];
  const parts = dStr.split(/[-/]/);
  if (parts.length >= 2) {
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    if (!isNaN(year) && !isNaN(month) && month >= 1 && month <= 12) {
      return new Date(year, month, 0).getDate();
    }
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
}

export function isHostel99Property(property) {
  const p = String(property || "").trim().toLowerCase();
  return p.includes("hostel 99") || p.includes("hostel99") || p.startsWith("99");
}

// --- ADDED ALIASES HERE TO FIX CASE SENSITIVITY AND DUPLICATES ---
export const CANONICAL_PROPERTY_NAMES = {
  // Archid
  archid: "Archid",
  "archid hostel": "Archid",

  // Aakansha
  aakansha: "Aakansha",
  akansha: "Aakansha",
  "aakansha hostel": "Aakansha",
  "aakansha hostel kothurd": "Aakansha",
  "aakansha hostel kothrud": "Aakansha",

  // Adarsha
  adarsha: "Adarsha",
  adarsa: "Adarsha",
  "adarsha hostel": "Adarsha",
  "adarsa hostel": "Adarsha",
  "adarsha hostel bhavdan": "Adarsha",
  "adarsa hostel bhavdan": "Adarsha",
  "adarsha hostel bavdhan": "Adarsha",
  "adarsa hostel bavdhan": "Adarsha",

  // Aaradhana
  aardhana: "Aaradhana",
  ardhana: "Aaradhana",
  "aardhana hostel": "Aaradhana",
  aaradhana: "Aaradhana",
  "aaradhana hostel": "Aaradhana",
  "aaradhana hostel bhavdan": "Aaradhana",
  "aaradhana hostel bavdhan": "Aaradhana",
  "aardhana hostel bhavdan": "Aaradhana",

  // Curie
  curie: "Curie",
  "curie hostel": "Curie",
  "curie hostel sb road": "Curie",

  // Gurukul
  gurukul: "Gurukul",
  "gurukul hostel": "Gurukul",
  "gurukul hostel bhavdan": "Gurukul",
  "gurukul hostel bavdhan": "Gurukul",

  // Keerti
  kirti: "Keerti",
  "kirti hostel": "Keerti",
  keerti: "Keerti",
  "keerti hostel": "Keerti",
  "keerti hostel karve nagar": "Keerti",

  // Meera
  meera: "Meera",
  "meera hostel": "Meera",
  "meera hostel karve nagar": "Meera",

  // Plato
  plato: "Plato",
  "plato hostel": "Plato",
  "plato hostel viman nagar": "Plato",

  // Samriddhi
  samridhi: "Samriddhi",
  "samridhi hostel": "Samriddhi",
  samriddhi: "Samriddhi",
  "samriddhi hostel": "Samriddhi",

  // Samshrushti
  samshrushti: "Samshrushti",
  "samshrushti hostel": "Samshrushti",
  samshursti: "Samshrushti",
  "samshursti hostel": "Samshrushti",
  "samshursti hostel karve nagar": "Samshrushti",
  "samshrushti hostel karve nagar": "Samshrushti",
  samsrushti: "Samshrushti",
  "samsrushti hostel": "Samshrushti",

  // Tara
  tara: "Tara",
  "tara hostel": "Tara",
  "tara hostel kothurd": "Tara",
  "tara hostel kothrud": "Tara",

  // Tulsi
  tulsi: "Tulsi",
  "tulsi hostel": "Tulsi",
  "tulsi boys hostel": "Tulsi",
  "tulsi hostel bhavdan": "Tulsi",
  "tulsi hostel bavdhan": "Tulsi",

  // Orchid
  orchid: "Orchid",
  "orchid hostel": "Orchid",

  // Other properties - all Hostel 99 branches combined
  hostel99: "Hostel 99",
  "hostel 99": "Hostel 99",
  "hostel99 koregaon park": "Hostel 99",
  "hostel 99 koregaon park": "Hostel 99",
  "hostel99 yerwada 1": "Hostel 99",
  "hostel99 yerwada 2": "Hostel 99",
  "hostel 99 no-88": "Hostel 99",
  "hostel99 no. 88": "Hostel 99",
  "hostel99 no.88": "Hostel 99",
  "hostel99 no88": "Hostel 99",
  "hostel99 no 88": "Hostel 99",
  "hostel 99 no. 88": "Hostel 99",
  "hostel 99 no 88": "Hostel 99",
  "hostel 99 no88": "Hostel 99",
  "hostel 99 no-3": "Hostel 99",
  "hostel99 no. 3": "Hostel 99",
  "hostel99 no.3": "Hostel 99",
  "hostel99 no3": "Hostel 99",
  "hostel99 no 3": "Hostel 99",
  "hostel 99 no. 3": "Hostel 99",
  "hostel 99 no 3": "Hostel 99",
  "hostel 99 no3": "Hostel 99",
  "hostel 99 n0 3": "Hostel 99",
  "hostel 99 n03": "Hostel 99",
  "hostel99 n0 3": "Hostel 99",
  "hostel99 n03": "Hostel 99",
  "hostel 99 - 3": "Hostel 99",
  "hostel 99 - 88": "Hostel 99",
  "hostel 99 - 4": "Hostel 99",
  "hostel 99 no-4": "Hostel 99",
  "hostel 99 no 4": "Hostel 99",
  "hostel99 no-4": "Hostel 99",
  "hostel99 no 4": "Hostel 99",
  "hostel99 no. 4": "Hostel 99",
  "one 8": "One 8",
  "one8": "One 8",
  "one 8 hostel": "One 8",
  "zolo stays": "Zolo stays",
  "zolostays": "Zolo stays",
  "zolo stay": "Zolo stays",
  "regular customers": "Regular Customers",
  issues: "Issues",
  "airbnb viman nagar": "Airbnb Viman Nagar",
  "airbnb viman nagar ": "Airbnb Viman Nagar",
  "airbnb viman nagar, pune": "Airbnb Viman Nagar",
  "treebo trend hotel": "Treebo Trend Hotel",
  "treebo trend hotel camp": "Treebo Trend Hotel",
};

// getTodayString imported from ./dateUtils

export function normalizeDate(raw) {
  if (!raw) return getTodayString();
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    // Check for DD/MM/YYYY or DD-MM-YYYY
    const dmyMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (dmyMatch) {
      const [, day, month, year] = dmyMatch;
      return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    }
    // Check for YYYY-MM-DD or YYYY-MM-DD...
    const ymdMatch = trimmed.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    if (ymdMatch) {
      const [, year, month, day] = ymdMatch;
      return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    }
    if (trimmed.includes("T")) return trimmed.split("T")[0];
    const d = new Date(trimmed);
    if (!isNaN(d.getTime())) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
    return trimmed;
  }
  
  let d;
  if (raw && typeof raw.seconds === "number") {
    d = new Date(raw.seconds * 1000);
  } else if (raw?.toDate) {
    d = raw.toDate();
  } else if (raw instanceof Date) {
    d = raw;
  } else if (typeof raw === "number") {
    d = new Date(raw);
  } else {
    return getTodayString();
  }

  // Use local time, not UTC
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function normalizeNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function firstPositiveNumber(...values) {
  for (const value of values) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }

  return 0;
}

const SORTED_PROPERTY_ENTRIES = Object.entries(CANONICAL_PROPERTY_NAMES).sort((a, b) => b[0].length - a[0].length);

function firstValidPhone(...candidates) {
  for (let i = 0; i < candidates.length; i += 1) {
    const raw = candidates[i];
    if (!raw) continue;
    const p = normalizePhone(raw);
    if (p && !isPlaceholderPhone(p)) return p;
  }
  return "";
}

export function normalizePropertyName(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "Unknown Property";

  if (isHostel99Property(trimmed)) return "Hostel 99";

  // This converts whatever the user typed to lowercase (e.g. "Tulsi Hostel" -> "tulsi hostel")
  const collapsed = trimmed.replace(/\s+/g, " ").toLowerCase();
  const alphanumeric = collapsed.replace(/[^a-z0-9 ]/g, "").trim();

  // If exact match is found in our dictionary above, return canonical name
  if (CANONICAL_PROPERTY_NAMES[collapsed]) return CANONICAL_PROPERTY_NAMES[collapsed];
  if (CANONICAL_PROPERTY_NAMES[alphanumeric]) return CANONICAL_PROPERTY_NAMES[alphanumeric];

  // Try matching prefix if property name starts with a known key (hoisted pre-sorted entries)
  for (let i = 0; i < SORTED_PROPERTY_ENTRIES.length; i += 1) {
    const [key, canonical] = SORTED_PROPERTY_ENTRIES[i];
    if (collapsed.startsWith(key) || alphanumeric.startsWith(key)) {
      return canonical;
    }
  }

  return trimmed.split(" ").map((part) => part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : part).join(" ");
}

function normalizeDetails(rawOrder) {
  if (rawOrder.details && typeof rawOrder.details === "object" && !Array.isArray(rawOrder.details)) {
    return rawOrder.details;
  }

  if (rawOrder.partnerItems && typeof rawOrder.partnerItems === "object") {
    return rawOrder.partnerItems;
  }

  if (Array.isArray(rawOrder.items)) {
    const details = {};
    rawOrder.items.forEach((it) => {
      const name = it?.name || it?.title;
      const qty = Number(it?.qty ?? it?.quantity ?? it?.count ?? 0);
      if (name && qty > 0) {
        details[name] = (details[name] || 0) + qty;
      }
    });
    if (Object.keys(details).length > 0) return details;
  }

  return {};
}

function inferCategoryFromProperty(property) {
  const normalizedProperty = String(property || "").trim().toLowerCase();

  if (!normalizedProperty) return ORDER_CATEGORIES.STUDENT_LAUNDRY;
  if (normalizedProperty === "regular customers") return ORDER_CATEGORIES.B2C_RETAIL;
  if (normalizedProperty === "issues") return ORDER_CATEGORIES.ISSUES;
  if (normalizedProperty.includes("airbnb") || normalizedProperty.includes("hotel")) return ORDER_CATEGORIES.AIRBNB;
  if (
    normalizedProperty.includes("one 8") ||
    normalizedProperty.includes("one8") ||
    normalizedProperty.includes("zolo")
  ) {
    return ORDER_CATEGORIES.LINEN;
  }

  return getCategoryForProperty(property)?.key || ORDER_CATEGORIES.STUDENT_LAUNDRY;
}

function getTypeForCategory(category) {
  if (category === ORDER_CATEGORIES.LINEN) return ORDER_TYPES.LINEN;
  if (category === ORDER_CATEGORIES.B2C_RETAIL) return ORDER_TYPES.REGULAR;
  if (category === ORDER_CATEGORIES.AIRBNB) return ORDER_TYPES.AIRBNB;
  if (category === ORDER_CATEGORIES.ISSUES) return ORDER_TYPES.ISSUE;
  return ORDER_TYPES.STUDENT;
}

function getWebsitePropertyCandidate(rawOrder) {
  return (
    rawOrder.property
    || rawOrder.propertyName
    || rawOrder.partner
    || rawOrder.partnerName
    || rawOrder.partnername
    || rawOrder.hostel
    || rawOrder.hostelName
    || rawOrder.hotelName
  );
}

const CART_SERVICE_ALIASES = {
  "Wash & Fold_regular": "Wash & Fold",
  "Loafers/Sneakers_regular": "Loafers/Sneakers",
};

function normalizeCartServiceName(rawName) {
  if (!rawName) return "Regular Service";
  const alias = CART_SERVICE_ALIASES[rawName];
  if (alias) return alias;
  return rawName.replace(/_regular$/i, "").trim();
}

function mapCartSelectionSource(source) {
  if (!source) return ORDER_CHANNELS.APP;
  const normalized = String(source).toLowerCase();
  if (normalized.includes("whatsapp") || normalized.includes("wa")) return ORDER_CHANNELS.WHATSAPP;

  // App sources
  if (
    normalized.includes("map") || 
    normalized.includes("tap") || 
    normalized.includes("app") || 
    normalized.includes("search") // catches "search_result"
  ) return ORDER_CHANNELS.APP;
  
  if (normalized.includes("gps") || normalized.includes("auto")) return ORDER_CHANNELS.APP;
  if (normalized.includes("website")) return ORDER_CHANNELS.WEBSITE;
  if (normalized.includes("call")) return ORDER_CHANNELS.CALL;
  if (normalized.includes("outlet")) return ORDER_CHANNELS.OUTLET;
  if (normalized.includes("student")) return ORDER_CHANNELS.STUDENT;
  
  // Default fallback
  return ORDER_CHANNELS.APP;
}

function buildCartServiceBreakdown(rawOrder) {
  const services = rawOrder.services || {};
  const perKgDetails = rawOrder.perKgDetails || rawOrder.perKg || {};
  const ratesMap = rawOrder.serviceRates && typeof rawOrder.serviceRates === "object" ? rawOrder.serviceRates : {};
  const costsMap = rawOrder.serviceItemCosts && typeof rawOrder.serviceItemCosts === "object" ? rawOrder.serviceItemCosts : {};
  const unitsMap = rawOrder.serviceUnits && typeof rawOrder.serviceUnits === "object" ? rawOrder.serviceUnits : {};
  const normKey = (raw) =>
    normalizeCartServiceName(String(raw || ""))
      .replace(/_(regular|instant|premium|express|deal|piece)$/i, "")
      .replace(/_/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const isKgByNameOrUnit = (name, unitRaw) => {
    const u = String(unitRaw || "").toLowerCase().trim();
    if (u === "kg" || u === "kilo" || u === "kilogram") return true;
    if (u === "piece" || u === "pc" || u === "pcs" || u === "pair" || u === "item") return false;
    const n = String(name || "").toLowerCase().replace(/_/g, " ");
    return (
      n.includes("wash & fold") ||
      n.includes("wash and fold") ||
      n.includes("wash & iron") ||
      n.includes("wash and iron") ||
      n.includes("wash & steam iron") ||
      n.includes("wash and steam iron") ||
      n.includes("wash & dry") ||
      n.includes("wash and dry")
    );
  };
  const lookupMapVal = (m, rawName, nk) => {
    if (m[rawName] !== undefined) return normalizeNumber(m[rawName]);
    for (const [k, v] of Object.entries(m)) {
      if (normKey(k) === nk) return normalizeNumber(v);
    }
    return 0;
  };
  const breakdownMap = new Map();

  // Build breakdown item index (supports both nested rawOrder.breakdown.* and legacy top-level rawOrder.perKg/perPiece)
  const rawBdPerKg = Array.isArray(rawOrder.breakdown?.perKg?.items)
    ? rawOrder.breakdown.perKg.items
    : Array.isArray(rawOrder.perKg?.items)
      ? rawOrder.perKg.items
      : [];
  const rawBdPerPiece = Array.isArray(rawOrder.breakdown?.perPiece?.items)
    ? rawOrder.breakdown.perPiece.items
    : Array.isArray(rawOrder.perPiece?.items)
      ? rawOrder.perPiece.items
      : [];
  const bdKgByKey = new Map();
  const bdPcByKey = new Map();
  rawBdPerKg.forEach((it) => {
    const nk = normKey(it?.name || it?.serviceName || it?.service);
    if (nk) bdKgByKey.set(nk, it);
  });
  rawBdPerPiece.forEach((it) => {
    const nk = normKey(it?.name || it?.serviceName || it?.service);
    if (nk) bdPcByKey.set(nk, it);
  });

  const IGNORED_SERVICE_META_KEYS = new Set([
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
    "walletamountused",
    "gst",
    "tax",
    "subtotal",
    "grandtotal",
  ]);
  const isMetaServiceKey = (rawKey) => {
    const compact = String(rawKey || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    return !compact || IGNORED_SERVICE_META_KEYS.has(compact);
  };

  if (Array.isArray(services)) {
    services.forEach((item, idx) => {
      if (!item || typeof item !== "object") return;
      const rawName = item.name || item.service || item.serviceName || `Service ${idx + 1}`;
      if (isMetaServiceKey(rawName)) return;
      const name = normalizeCartServiceName(rawName);
      const nk = normKey(name);
      const pk = perKgDetails[rawName] || perKgDetails[name] || {};
      const bdKg = bdKgByKey.get(nk);
      const bdPc = bdPcByKey.get(nk);
      const unitHint = item.unit || item.unitName || unitsMap[rawName] || unitsMap[name] || (bdKg ? "kg" : bdPc ? "piece" : "");
      const isKg = isKgByNameOrUnit(name, unitHint);
      const weight = isKg
        ? normalizeNumber(item.weight ?? item.kg ?? bdKg?.weight ?? pk.weight ?? 0)
        : 0;
      const explicitQty = item.quantity ?? item.pieces ?? item.qty ?? pk.count;
      // For kg-based services without an explicit cloth count, do not invent a fake 1 pcs selection flag.
      const qty = isKg
        ? normalizeNumber(explicitQty ?? 0)
        : normalizeNumber(explicitQty ?? 1);
      const rate = normalizeNumber(
        item.rate ?? item.price ?? (isKg ? bdKg?.rate : bdPc?.rate) ?? lookupMapVal(ratesMap, rawName, nk)
      );
      const bdAmt = normalizeNumber(isKg ? (bdKg?.subtotal ?? bdKg?.amount) : (bdPc?.subtotal ?? bdPc?.amount));
      const explicitAmt = normalizeNumber(item.totalCost ?? item.totalPrice ?? item.subtotal ?? item.amount ?? 0);
      const amount =
        bdAmt > 0
          ? bdAmt
          : explicitAmt > 0
            ? explicitAmt
            : isKg
              ? (weight > 0 && rate > 0 ? Math.round(weight * rate) : 0)
              : Math.round(qty * rate);
      breakdownMap.set(nk, {
        id: name,
        name,
        isKg,
        quantity: qty,
        weight,
        amount,
        ...(rate > 0 ? (isKg ? { rate } : { unitRate: rate }) : {}),
      });
    });
  } else {
    Object.entries(services).forEach(([key, value]) => {
      if (isMetaServiceKey(key)) return;
      if (value && typeof value === "object" && !Array.isArray(value)) return;
      if (Array.isArray(value)) return;
      const name = normalizeCartServiceName(key);
      const nk = normKey(key);
      const detail = perKgDetails[key] || perKgDetails[name] || {};
      const bdKg = bdKgByKey.get(nk);
      const bdPc = bdPcByKey.get(nk);
      const unitHint = unitsMap[key] || unitsMap[name] || (bdKg ? "kg" : bdPc ? "piece" : "");
      const isKg = isKgByNameOrUnit(name, unitHint);
      const confirmed = normalizeNumber(
        (isKg ? (bdKg?.subtotal ?? bdKg?.amount) : (bdPc?.subtotal ?? bdPc?.amount)) ??
          detail.subtotal ??
          detail.amount ??
          0
      );
      const estimate = confirmed > 0 ? 0 : lookupMapVal(costsMap, key, nk);
      const rate = normalizeNumber(
        (isKg ? bdKg?.rate : bdPc?.rate) ?? lookupMapVal(ratesMap, key, nk)
      );
      const weight = isKg ? normalizeNumber(bdKg?.weight ?? detail.weight ?? 0) : 0;
      // For kg-based services, services[key] === 1 is a boolean selection flag, NOT 1 piece.
      const svcCountMap = rawOrder.serviceClothesCount && typeof rawOrder.serviceClothesCount === "object" ? rawOrder.serviceClothesCount : null;
      const mapCount = svcCountMap ? normalizeNumber(svcCountMap[key] ?? svcCountMap[name] ?? 0) : 0;
      const qty = isKg
        ? normalizeNumber(detail.count ?? detail.pieces ?? mapCount ?? 0)
        : normalizeNumber(value);
      breakdownMap.set(nk, {
        id: key,
        name,
        isKg,
        quantity: qty,
        weight,
        amount: confirmed > 0 ? confirmed : estimate,
        ...(rate > 0 ? (isKg ? { rate } : { unitRate: rate }) : {}),
        ...(confirmed <= 0 && estimate > 0 ? { estimated: true } : {}),
      });
    });
  }

  Object.entries(perKgDetails).forEach(([key, detail]) => {
    if (key === "items" && Array.isArray(detail)) return;
    if (!detail || typeof detail !== "object") return;
    const nk = normKey(key);
    const name = normalizeCartServiceName(key);
    if (breakdownMap.has(nk)) {
      const existing = breakdownMap.get(nk);
      if (existing.isKg && (!existing.weight || existing.weight <= 0) && normalizeNumber(detail.weight) > 0) {
        existing.weight = normalizeNumber(detail.weight);
      }
      if ((!existing.quantity || existing.quantity <= 0) && normalizeNumber(detail.count ?? detail.items) > 0) {
        existing.quantity = normalizeNumber(detail.count ?? detail.items);
      }
      return;
    }
    const wt = normalizeNumber(detail.weight);
    const rt = normalizeNumber(detail.rate ?? lookupMapVal(ratesMap, key, nk));
    const amt = normalizeNumber(detail.subtotal ?? detail.amount ?? (wt > 0 && rt > 0 ? Math.round(wt * rt) : 0));
    breakdownMap.set(nk, {
      id: key,
      name,
      isKg: true,
      quantity: normalizeNumber(detail.count ?? detail.items),
      weight: wt,
      amount: amt,
      ...(rt > 0 ? { rate: rt } : {}),
    });
  });

  // Merge extraServices (e.g. Shirt/Pant added from Manager Dashboard or Rider App)
  if (Array.isArray(rawOrder.extraServices)) {
    rawOrder.extraServices.forEach((extra) => {
      if (!extra || typeof extra !== "object") return;
      const rawName = extra.name || extra.serviceName || extra.service || "";
      const name = normalizeCartServiceName(rawName);
      const nk = normKey(name);
      if (!nk || breakdownMap.has(nk)) return;
      const bdKg = bdKgByKey.get(nk);
      const bdPc = bdPcByKey.get(nk);
      const isKg = Boolean(bdKg) || String(extra.unit || "").toLowerCase() === "kg";
      const qty = Math.max(1, normalizeNumber(extra.quantity ?? extra.qty ?? extra.pieces ?? bdPc?.quantity ?? 1));
      const weight = isKg ? normalizeNumber(extra.weight ?? extra.weightKg ?? bdKg?.weight ?? 0) : 0;
      const rate = normalizeNumber(
        extra.rate ?? extra.price ?? (isKg ? bdKg?.rate : bdPc?.rate) ?? lookupMapVal(ratesMap, rawName, nk)
      );
      const bdAmt = normalizeNumber(isKg ? (bdKg?.subtotal ?? bdKg?.amount) : (bdPc?.subtotal ?? bdPc?.amount));
      const costAmt = bdAmt > 0 ? bdAmt : lookupMapVal(costsMap, rawName, nk);
      const amount = costAmt > 0 ? costAmt : (rate > 0 ? Math.round((isKg ? weight : qty) * rate) : 0);
      breakdownMap.set(nk, {
        id: name,
        name,
        isKg,
        isExtra: true,
        quantity: qty,
        weight,
        amount,
        ...(rate > 0 ? (isKg ? { rate } : { unitRate: rate }) : {}),
      });
    });
  }

  // Merge any remaining billed items from breakdown.perPiece.items / breakdown.perKg.items
  rawBdPerPiece.forEach((item) => {
    const name = normalizeCartServiceName(item?.name);
    const nk = normKey(name);
    if (!nk) return;
    const qty = normalizeNumber(item.quantity ?? item.qty ?? 1);
    const amt = normalizeNumber(item.subtotal ?? item.amount ?? 0);
    const rt = normalizeNumber(item.rate ?? (qty > 0 && amt > 0 ? Math.round(amt / qty) : 0));
    if (breakdownMap.has(nk)) {
      const existing = breakdownMap.get(nk);
      if (existing.estimated) { existing.amount = amt; delete existing.estimated; }
      else if (amt > 0 && (!existing.amount || existing.amount <= 0)) existing.amount = amt;
      if (rt > 0 && !existing.unitRate && !existing.isKg) existing.unitRate = rt;
    } else {
      breakdownMap.set(nk, {
        id: name,
        name,
        isKg: false,
        quantity: qty,
        weight: 0,
        amount: amt,
        ...(rt > 0 ? { unitRate: rt } : {}),
      });
    }
  });

  rawBdPerKg.forEach((item) => {
    const name = normalizeCartServiceName(item?.name);
    const nk = normKey(name);
    if (!nk) return;
    const wt = normalizeNumber(item.weight ?? item.kg ?? 0);
    const amt = normalizeNumber(item.subtotal ?? item.amount ?? 0);
    const rt = normalizeNumber(item.rate ?? (wt > 0 && amt > 0 ? Math.round(amt / wt) : 0));
    if (breakdownMap.has(nk)) {
      const existing = breakdownMap.get(nk);
      existing.isKg = true;
      if (wt > 0 && (!existing.weight || existing.weight <= 0)) existing.weight = wt;
      if (existing.estimated) { existing.amount = amt; delete existing.estimated; }
      else if (amt > 0 && (!existing.amount || existing.amount <= 0)) existing.amount = amt;
      if (rt > 0 && !existing.rate) existing.rate = rt;
    } else {
      breakdownMap.set(nk, {
        id: name,
        name,
        isKg: true,
        quantity: normalizeNumber(item.quantity ?? item.pieces ?? 0),
        weight: wt,
        amount: amt,
        ...(rt > 0 ? { rate: rt } : {}),
      });
    }
  });

  return [...breakdownMap.values()].filter((item) => item.name && (item.quantity || item.weight || item.amount || item.isKg));
}

function normalizeSlot(val) {
  if (val === null || val === undefined || val === "") return "";
  if (typeof val === "object") {
    if (typeof val.toDate === "function") {
      try {
        const d = val.toDate();
        if (!isNaN(d.getTime())) return normalizeDate(d);
      } catch (e) {
        return "—";
      }
    } else if (typeof val.seconds === "number" || typeof val._seconds === "number") {
      const sec = val.seconds ?? val._seconds;
      const d = new Date(sec * 1000);
      if (!isNaN(d.getTime())) return normalizeDate(d);
    } else if (val instanceof Date && !isNaN(val.getTime())) {
      return normalizeDate(val);
    }
    return "—";
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed.startsWith("Timestamp(") || trimmed.includes("seconds=")) {
      const match = trimmed.match(/seconds=(\d+)/);
      if (match && match[1]) {
        const sec = parseInt(match[1], 10);
        if (!isNaN(sec)) {
          const d = new Date(sec * 1000);
          if (!isNaN(d.getTime())) return normalizeDate(d);
        }
      }
      return "—";
    }
    if (trimmed === "[object Object]" || trimmed === "undefined" || trimmed === "null") {
      return "—";
    }
    return trimmed;
  }
  return "—";
}

/** Extracts the best online payment / transaction reference ID from an order. */
export function extractOrderPaymentId(rawOrder = {}) {
  const pd = (rawOrder && typeof rawOrder.paymentData === "object" && rawOrder.paymentData) || {};
  const candidates = [
    rawOrder.paymentId,
    rawOrder.zohoPaymentId,
    rawOrder.phonepeTransactionId,
    rawOrder.phonePeTransactionId,
    rawOrder.razorpayPaymentId,
    rawOrder.razorpay_payment_id,
    rawOrder.merchantTransactionId,
    rawOrder.merchantOrderId,
    rawOrder.transactionId,
    rawOrder.txnId,
    rawOrder.utr,
    rawOrder.upiRef,
    rawOrder.paymentRef,
    pd.paymentId,
    pd.zohoPaymentId,
    pd.phonePeTransactionId,
    pd.phonepeTransactionId,
    pd.merchantTransactionId,
    pd.merchantOrderId,
    pd.transactionId,
    pd.txnId,
    pd.utr,
    rawOrder.zohoPaymentSessionId,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
  }
  return "";
}

const NON_PAYMENT_METHOD_RE =
  /\b(ready\s*for\s*delivery|picked\s*up|order\s*picked\s*up|delivered|pending|processing|in\s*progress|cancelled|canceled|placed|reached\s*store|reached\s*laundry|out\s*for\s*delivery|auto[\s_-]*sla|sla|none|null|undefined|n\/a)\b/i;

function sanitizeRawPaymentMethod(raw) {
  if (typeof raw !== "string") return "";
  const s = raw.trim();
  if (!s) return "";
  if (NON_PAYMENT_METHOD_RE.test(s)) return "";
  return s;
}

/**
 * Normalizes payment information from both customer checkout and rider app on delivery.
 * Rider-entered payment (paymentMethodOnDelivery, paymentDoneOnDelivery) takes precedence for actual collection.
 * Preserves Cash / COD labels cleanly while rejecting leaked order-status / AUTO-SLA strings.
 */
export function resolvePaymentInfo(rawOrder = {}, precomputedPartialMeta = null) {
  const riderMethod = sanitizeRawPaymentMethod(rawOrder.paymentMethodOnDelivery || rawOrder.payment_method_on_delivery);
  const initialMethod = sanitizeRawPaymentMethod(rawOrder.paymentMethod || rawOrder.payment_method || rawOrder.pMethodName || rawOrder.paymentType || "");
  const rawStatus = String(rawOrder.paymentStatus || rawOrder.payment_status || "").toLowerCase();
  const isPaidOnDelivery = rawOrder.paymentDoneOnDelivery === true || rawOrder.payment_done_on_delivery === true;
  const hasPaymentTimestamp = !!(rawOrder.paymentRecordedAt || rawOrder.payment_recorded_at);
  const pd = (rawOrder && typeof rawOrder.paymentData === "object" && rawOrder.paymentData) || {};
  const paymentId = extractOrderPaymentId(rawOrder);
  const walletUsed = Number(rawOrder.walletAmountUsed) || 0;
  const rawGateway = String(rawOrder.paymentGateway || pd.gateway || "").toLowerCase().trim();

  let paymentGateway = "";
  const combinedMethod = `${riderMethod || ""} ${initialMethod || ""}`.toLowerCase();
  if (rawGateway.includes("zoho") || combinedMethod.includes("zoho") || /^zoho/i.test(paymentId) || rawOrder.zohoPaymentId) {
    paymentGateway = "Zoho";
  } else if (rawGateway.includes("phonepe") || combinedMethod.includes("phonepe") || rawOrder.phonepeTransactionId || rawOrder.phonePeTransactionId || /^(MT|OM|ANDES_|TXN)/i.test(paymentId)) {
    paymentGateway = "PhonePe";
  } else if (rawGateway.includes("razorpay") || combinedMethod.includes("razorpay") || /^pay_/i.test(paymentId)) {
    paymentGateway = "Razorpay";
  }

  let paymentMode = "pending"; // "cash" | "online" | "pending"
  let paymentMethodLabel = "Pending";
  let isRiderPayment = false;

  if (riderMethod) {
    isRiderPayment = true;
    const rLower = riderMethod.toLowerCase();
    if (rLower.includes("cash") || rLower.includes("cod")) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? "Wallet + UPI (Doorstep)" : "UPI (Doorstep)";
    } else if (paymentGateway) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? `Wallet + ${paymentGateway}` : paymentGateway;
    } else if (rLower.includes("upi") || rLower.includes("qr") || rLower.includes("gpay") || rLower.includes("paytm")) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? "Wallet + UPI" : "UPI";
    } else if (rLower.includes("card")) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? "Wallet + Card" : "Card";
    } else if (rLower.includes("wallet")) {
      paymentMode = "online";
      paymentMethodLabel = "Wallet";
    } else if (rLower.includes("plan") || rLower.includes("subscription")) {
      paymentMode = "online";
      paymentMethodLabel = "Plan Covered";
    } else if (rLower.includes("online") || rLower.includes("app") || rLower.includes("prepaid")) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? "Wallet + Online" : "Online";
    } else {
      paymentMode = "pending";
      paymentMethodLabel = "Pending";
    }
  } else if (initialMethod) {
    const iLower = initialMethod.toLowerCase();
    if (iLower === "wallet") {
      paymentMode = "online";
      paymentMethodLabel = "Wallet";
    } else if (paymentGateway) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? `Wallet + ${paymentGateway}` : paymentGateway;
    } else if (iLower === "cod" || iLower.includes("cash") || iLower.includes("doorstep")) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? "Wallet + UPI (Doorstep)" : "UPI (Doorstep)";
    } else if (iLower.includes("upi") || iLower.includes("qr") || iLower.includes("gpay") || iLower.includes("paytm")) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? "Wallet + UPI" : "UPI";
    } else if (iLower.includes("card")) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? "Wallet + Card" : "Card";
    } else if (iLower.includes("wallet")) {
      paymentMode = "online";
      paymentMethodLabel = "Wallet";
    } else if (iLower.includes("plan") || iLower.includes("subscription")) {
      paymentMode = "online";
      paymentMethodLabel = "Plan Covered";
    } else if (iLower.includes("online") || iLower.includes("prepaid")) {
      paymentMode = "online";
      paymentMethodLabel = walletUsed > 0 ? "Wallet + Online" : "Online";
    } else {
      paymentMode = "pending";
      paymentMethodLabel = "Pending";
    }
  } else if (paymentGateway) {
    paymentMode = "online";
    paymentMethodLabel = walletUsed > 0 ? `Wallet + ${paymentGateway}` : paymentGateway;
  }

  const partialMeta = precomputedPartialMeta || getOrderPartialMeta(rawOrder);
  const hasExplicitDue = partialMeta.hasExplicitSplitDue && partialMeta.amountDue > 0;
  const isPaid = !hasExplicitDue && (
    partialMeta.isFullyPaid ||
    isPaidOnDelivery ||
    ["completed", "paid", "success", "captured"].includes(rawStatus) ||
    hasPaymentTimestamp
  );
  const paymentStatus = hasExplicitDue
    ? "Part Paid"
    : (isPaid ? "Paid" : (rawStatus === "failed" ? "Failed" : "Pending"));

  return {
    paymentMode,
    paymentMethodLabel,
    paymentGateway,
    paymentId,
    isRiderPayment,
    isCashPayment: paymentMode === "cash",
    isOnlinePayment: paymentMode === "online",
    isPaid,
    isPartPaid: hasExplicitDue,
    amountPaid: partialMeta.amountPaid,
    amountDue: partialMeta.amountDue,
    hasExplicitSplitDue: partialMeta.hasExplicitSplitDue,
    moneySplitLabel: partialMeta.moneySplitLabel,
    paymentStatus,
    paymentMethodOnDelivery: riderMethod || null,
    paymentDoneOnDelivery: hasExplicitDue ? false : isPaidOnDelivery,
    paymentRecordedAt: rawOrder.paymentRecordedAt || rawOrder.payment_recorded_at || null,
    paymentRecordedBy: rawOrder.paymentRecordedBy || rawOrder.payment_recorded_by || null,
  };
}

export function normalizeOrder(rawOrder = {}, source = "unknown") {
  // Fast short-circuit for cartdetails rider-tracking records before running heavy parsers
  if (source === "cartdetails") {
    const isB2bRoomSyncFast = !!(
      rawOrder.b2bOrderId ||
      (typeof rawOrder.id === "string" && rawOrder.id.startsWith("b2b_")) ||
      rawOrder.roomNo ||
      (typeof rawOrder.userName === "string" && rawOrder.userName.startsWith("Room "))
    );
    if (!isB2bRoomSyncFast) {
      const hasCustomerPaymentData = !!(
        rawOrder.breakdown ||
        rawOrder.paymentData ||
        rawOrder.totalCost ||
        rawOrder.originalTotalCost ||
        rawOrder.manualAmountOverride === true
      );
      let hasNumericServices = false;
      if (!hasCustomerPaymentData && rawOrder.services && !Array.isArray(rawOrder.services)) {
        for (const k in rawOrder.services) {
          const v = rawOrder.services[k];
          if (typeof v === "number" && v > 0) {
            hasNumericServices = true;
            break;
          }
        }
      }
      if (!hasCustomerPaymentData && !hasNumericServices) {
        return {
          ...rawOrder,
          id: String(rawOrder.id || rawOrder.orderId || `${source}-${Date.now()}`),
          source,
          property: "Regular Customers",
          category: "RIDER_TRACKING",
          type: "rider_tracking",
          status: rawOrder.status || "Tracking",
          rawStatus: String(rawOrder.status || ""),
          createdAtRaw: rawOrder.createdAt || null,
          customerName: String(rawOrder.customerName || rawOrder.userName || "").trim(),
          customerNumber: firstValidPhone(
            rawOrder.userMobile,
            rawOrder.customerNumber,
            rawOrder.userPhone,
            rawOrder.phoneNumber,
            rawOrder.customerPhone,
            rawOrder.phone,
            rawOrder.mobile,
            rawOrder.contactNumber
          ),
          amount: firstPositiveNumber(rawOrder.amount, rawOrder.totalPrice),
        };
      }
    }
  }

  const isB2cRawSource = source === "cartdetails" || source === "website";
  let property;
  let inferredCategory;
  let inferredType;
  if (isB2cRawSource) {
    property = "Regular Customers";
    inferredCategory = ORDER_CATEGORIES.B2C_RETAIL;
    inferredType = ORDER_TYPES.REGULAR;
  } else {
    let rawLocationProp = "";
    if (typeof rawOrder.location === "string") {
      rawLocationProp = rawOrder.location;
    } else if (rawOrder.location && typeof rawOrder.location === "object") {
      rawLocationProp = rawOrder.location.property || rawOrder.location.hostel || rawOrder.location.hostelName || rawOrder.location.name || rawOrder.location.address || "";
    }

    const propertyCandidate = [
      rawOrder.property,
      rawOrder.propertyName,
      rawOrder.partnerName,
      rawOrder.partnername,
      rawOrder.hostel,
      rawOrder.hostelName,
      rawOrder.hotelName,
      rawLocationProp,
      rawOrder.userName,
      rawOrder.customerName,
    ].find((candidate) => {
      if (!candidate || typeof candidate !== "string") return false;
      const trimmed = candidate.trim();
      return trimmed && trimmed !== "[object Object]" && trimmed !== "undefined" && trimmed !== "null";
    }) || "Unknown Property";

    property = normalizePropertyName(propertyCandidate);
    inferredCategory = inferCategoryFromProperty(property);
    inferredType = getTypeForCategory(inferredCategory);
  }

  const itemsFromPartnerMap = rawOrder.partnerItems
    ? Object.values(rawOrder.partnerItems).reduce((sum, value) => sum + normalizeNumber(value), 0)
    : 0;

  const basePartialMeta = getOrderPartialMeta(rawOrder);
  const payment = resolvePaymentInfo(rawOrder, basePartialMeta);
  const canonicalOrderId = String(
    rawOrder.globalOrderNumber ||
    rawOrder.orderId ||
    rawOrder.orderNumber ||
    rawOrder.bookingId ||
    rawOrder.id ||
    `${source}-${Date.now()}`
  ).trim();

  const finalId = String(rawOrder.id || rawOrder.orderId || `${source}-${Date.now()}`);

  const normalized = {
    ...rawOrder,
    id: finalId,
    canonicalOrderId,
    globalOrderNumber: rawOrder.globalOrderNumber || (rawOrder.orderId ? String(rawOrder.orderId) : null),
    property,
    createdAtRaw: rawOrder.createdAt || rawOrder.orderTimestamp || rawOrder.orderDate || rawOrder.date || null,
    updatedAtRaw: rawOrder.updatedAt || rawOrder.lastModified || null,
    date: normalizeDate(rawOrder.orderTimestamp ? Number(rawOrder.orderTimestamp) : (rawOrder.date || rawOrder.createdAt || rawOrder.scheduledPickupDate)),
    amount: firstPositiveNumber(rawOrder.amount, rawOrder.totalPrice),
    items: normalizeNumber(rawOrder.items ?? rawOrder.clothes, itemsFromPartnerMap),
    weight: normalizeNumber(rawOrder.weight),
    studentCount: normalizeNumber(rawOrder.studentCount),
    category: typeof rawOrder.category === 'string' ? rawOrder.category : (typeof inferredCategory === 'string' ? inferredCategory : ""),
    type: typeof rawOrder.type === 'string' ? rawOrder.type : (typeof inferredType === 'string' ? inferredType : ""),
    status: normalizeOrderStatus(rawOrder.status || rawOrder.orderStatus),
    // The app's own status ("reached laundry facility", ...) before collapsing.
    rawStatus: String(rawOrder.status || rawOrder.orderStatus || ""),
    details: normalizeDetails(rawOrder),
    customerName: String(rawOrder.customerName || rawOrder.userName || "").trim(),
    customerNumber: firstValidPhone(
      rawOrder.userMobile,
      rawOrder.customerNumber,
      rawOrder.userPhone,
      rawOrder.phoneNumber,
      rawOrder.customerPhone,
      rawOrder.phone,
      rawOrder.mobile,
      rawOrder.contactNumber,
      rawOrder.address?.phone,
      rawOrder.deliveryAddress?.phone
    ),
    pickupSlot: String(rawOrder.pickupSlot || rawOrder.pickupTimeSlot || "").trim(),
    dropSlot: String(rawOrder.dropSlot || rawOrder.dropTimeSlot || "").trim(),
    channel: mapCartSelectionSource(rawOrder.selectionSource || rawOrder.location?.selectionSource || rawOrder.channel || (source === "website" ? "website" : "")),
    orderChannel: normalizeOrderChannel(rawOrder),
    acquisitionSource: rawOrder.acquisitionSource || rawOrder.customerAcquisitionSource || detectAcquisitionSource(rawOrder),
    deliveryDate: normalizeSlot(rawOrder.deliveryDate || rawOrder.dropTime || ""),
    pickupDate: normalizeSlot(rawOrder.pickupDate || rawOrder.pickupTime || rawOrder.pickupSlot || rawOrder.scheduledPickupDate || rawOrder.pickup || rawOrder.date || ""),
    service: typeof rawOrder.service === 'string' ? rawOrder.service : "Order",
    payment,
    paymentMode: payment.paymentMode,
    paymentMethodLabel: payment.paymentMethodLabel,
    isRiderPayment: payment.isRiderPayment,
    isCashPayment: payment.isCashPayment,
    isOnlinePayment: payment.isOnlinePayment,
    isPaid: payment.isPaid,
    paymentStatus: payment.paymentStatus,
    paymentMethodOnDelivery: payment.paymentMethodOnDelivery,
    paymentDoneOnDelivery: payment.paymentDoneOnDelivery,
    paymentRecordedAt: payment.paymentRecordedAt,
    paymentRecordedBy: payment.paymentRecordedBy,
    source,
  };

  const rawRider =
    rawOrder.pickupRiderName ||
    rawOrder.riderName ||
    (typeof rawOrder.rider === "string" ? rawOrder.rider : rawOrder.rider?.name || rawOrder.rider?.riderName) ||
    (typeof rawOrder.assignedTo === "string" ? rawOrder.assignedTo : rawOrder.assignedTo?.name || rawOrder.assignedTo?.riderName) ||
    (typeof rawOrder.deliveryRider === "string" ? rawOrder.deliveryRider : rawOrder.deliveryRider?.name) ||
    (typeof rawOrder.assignedRider === "string" ? rawOrder.assignedRider : rawOrder.assignedRider?.name) ||
    (typeof rawOrder.assignedRiderName === "string" ? rawOrder.assignedRiderName : "") ||
    (rawOrder.riderId ? "Assigned Rider" : "");

  const pickupRider = typeof rawRider === "string" ? rawRider.trim() : (rawRider && typeof rawRider === "object" && rawRider.name ? String(rawRider.name).trim() : "");

  normalized.riderName = pickupRider;
  normalized.pickupRiderName = pickupRider;
  normalized.riderPhone =
    rawOrder.riderPhone ||
    rawOrder.pickupRiderPhone ||
    rawOrder.riderMobile ||
    (typeof rawOrder.rider === "object" ? rawOrder.rider?.phone || rawOrder.rider?.mobile : "") ||
    "";

  if (source === "website") {
    normalized.category = ORDER_CATEGORIES.B2C_RETAIL;
    normalized.type = ORDER_TYPES.REGULAR;
    normalized.property = "Regular Customers";
    normalized.channel = ORDER_CHANNELS.WEBSITE;
    normalized.customerName = String(rawOrder.userName || rawOrder.customerName || "Website Customer").trim();
    normalized.customerNumber = normalized.customerNumber || firstValidPhone(
      rawOrder.userMobile,
      rawOrder.customerNumber,
      rawOrder.userPhone,
      rawOrder.phoneNumber,
      rawOrder.customerPhone,
      rawOrder.phone,
      rawOrder.mobile,
      rawOrder.contactNumber
    );
    normalized.service = (typeof rawOrder.service === 'string' && rawOrder.service) ? rawOrder.service : ((Array.isArray(rawOrder.items) ? rawOrder.items.map((item) => item.name || item.title).filter(Boolean).join(", ") : "") || "Web Store Order");
    normalized.items = firstPositiveNumber(rawOrder.totalItems, rawOrder.items, rawOrder.clothesCount, rawOrder.pieces, rawOrder.clothes, normalized.items);
    if (!normalized.items || normalized.items === 0) {
      normalized.items = normalizeNumber(rawOrder.clothesCount, normalized.items);
    }

    // If the website order includes a business property/hotel name, use it so B2B clients can filter their own orders.
    const websiteProperty = getWebsitePropertyCandidate(rawOrder);
    if (websiteProperty && String(websiteProperty).trim()) {
      normalized.property = normalizePropertyName(websiteProperty);
      normalized.category = inferCategoryFromProperty(normalized.property);
      normalized.type = getTypeForCategory(normalized.category);
    }
  }

  if (source === "cartdetails") {
    // 1. Exclude B2B room sync orders (rider creates cartDocId 'b2b_${orderDocId}_$i' in cartdetails)
    const isB2bRoomSync = !!(
      rawOrder.b2bOrderId ||
      (typeof rawOrder.id === 'string' && rawOrder.id.startsWith('b2b_')) ||
      rawOrder.roomNo ||
      (typeof rawOrder.userName === 'string' && rawOrder.userName.startsWith('Room '))
    );
    if (isB2bRoomSync) {
      normalized.category = ORDER_CATEGORIES.STUDENT_LAUNDRY;
      normalized.type = ORDER_TYPES.STUDENT;
      normalized.property = normalizePropertyName(rawOrder.property || rawOrder.partnerName || "Hostel Student");
      normalized.isB2bRoomSync = true;
      return normalized;
    }

    const breakdown = buildCartServiceBreakdown(rawOrder);
    const summaryParts = breakdown.map((item) => {
      const metrics = [
        item.quantity > 0 ? `${item.quantity} pcs` : "",
        item.weight > 0 ? `${item.weight} kg` : "",
      ].filter(Boolean).join(" • ");
      return `${item.name}${metrics ? ` (${metrics})` : ""}`;
    }).filter(Boolean);

    const cartCreatedDate = rawOrder.orderTimestamp ? Number(rawOrder.orderTimestamp) : rawOrder.createdAt;

    normalized.category = ORDER_CATEGORIES.B2C_RETAIL;
    normalized.type = ORDER_TYPES.REGULAR;
    normalized.property = "Regular Customers";
    normalized.channel = mapCartSelectionSource(rawOrder.selectionSource || rawOrder.location?.selectionSource || rawOrder.channel);
    normalized.serviceBreakdown = breakdown;
    normalized.serviceBreakdownSummary = summaryParts.join(", ");
    const firstService = breakdown[0]?.name || "Regular Service";
    normalized.service = breakdown.length <= 1 ? firstService : `${firstService} + ${breakdown.length - 1} more`;
    const amountFromBreakdown = breakdown.reduce((sum, item) => sum + (item.amount || 0), 0);

    // ── Context-aware Amount Resolution ──────────────────────────────────────
    // Two distinct schemas exist in cartdetails:
    //
    //  WEIGHED order (service items confirmed):
    //    breakdown.perKg.items or perPiece.items have entries with amounts.
    //    → totalCost = actual service cost (most reliable)
    //
    //  UNWEIGHED order (rider hasn't collected/weighed yet):
    //    breakdown.perKg.items AND perPiece.items are BOTH empty arrays.
    //    → totalCost = delivery surcharge placeholder ONLY (e.g. ₹10 distance fee)
    //    → paymentData.totalWithFee = the customer-agreed estimated price (₹99)
    //
    // Sujal example: totalCost=10 (delivery only), paymentData.totalWithFee=99 → show ₹99
    // Atharv example: totalCost=0 (wallet), paymentData.totalWithFee=0, originalAmount=79 → show ₹79
    const rawBdPerKgItems   = rawOrder.breakdown?.perKg?.items;
    const rawBdPerPieceItems = rawOrder.breakdown?.perPiece?.items;
    const hasBreakdownServiceItems =
      (Array.isArray(rawBdPerKgItems)   && rawBdPerKgItems.length   > 0) ||
      (Array.isArray(rawBdPerPieceItems) && rawBdPerPieceItems.length > 0);

    const bdTotal        = normalizeNumber(rawOrder.breakdown?.total);
    const chargesSubtotal = normalizeNumber(rawOrder.breakdown?.fees?.chargesSubtotal);
    const hasManagerVerification = !!(rawOrder.managerVerification || rawOrder.managerUpdatedAt);
    const hasRecordedWeight = Number(rawOrder.clothesWeightKg) > 0 || Number(rawOrder.riderRecordedWeightKg) > 0 || Number(rawOrder.weight) > 0 || !!rawOrder.weightUpdatedAt;
    const isWeighed = hasBreakdownServiceItems || hasManagerVerification || hasRecordedWeight;
    const hasKgLine = breakdown.some((it) => it.isKg);
    normalized.isWeighed = isWeighed;
    normalized.weightPending = Boolean(hasKgLine && !isWeighed);

    // Reconcile billing totals clearly (without double-subtracting wallet or coupon)
    const walletUsedVal = normalizeNumber(rawOrder.walletAmountUsed ?? rawOrder.breakdown?.fees?.walletAmountUsed ?? 0);
    const couponDiscVal = normalizeNumber(rawOrder.couponDiscount ?? rawOrder.breakdown?.couponDiscount ?? rawOrder.breakdown?.fees?.couponDiscount ?? 0);
    normalized.walletAmountUsed = walletUsedVal;
    normalized.couponDiscount = couponDiscVal;
    if (typeof rawOrder.isTestOrder === "boolean") normalized.isTestOrder = rawOrder.isTestOrder;
    if (typeof rawOrder.isTest === "boolean") normalized.isTest = rawOrder.isTest;
    if (typeof rawOrder.testOrder === "boolean") normalized.testOrder = rawOrder.testOrder;
    if (typeof rawOrder.isDemo === "boolean") normalized.isDemo = rawOrder.isDemo;
    normalized.manualAmountOverride = Boolean(rawOrder.manualAmountOverride);
    if (rawOrder.payableAmount !== undefined) normalized.payableAmount = rawOrder.payableAmount;

    const isExplicitZeroOverride =
      (rawOrder.manualAmountOverride === true && (
        rawOrder.totalCost === 0 || rawOrder.totalCost === "0" ||
        rawOrder.total === 0 || rawOrder.total === "0" ||
        rawOrder.amount === 0 || rawOrder.amount === "0" ||
        rawOrder.payableAmount === 0 || rawOrder.payableAmount === "0" ||
        rawOrder.managerVerification?.payment?.amount === 0 ||
        rawOrder.managerVerification?.payment?.amount === "0"
      )) ||
      ((rawOrder.totalCost === 0 || rawOrder.totalCost === "0") && Boolean(rawOrder.paymentUpdatedAt));

    if (isExplicitZeroOverride) {
      normalized.amount = 0;
    } else if (isWeighed) {
      // Clothes have been weighed/counted/verified — totalCost is the confirmed service cost.
      normalized.amount = firstPositiveNumber(
        rawOrder.managerVerification?.calculatedPrice,
        rawOrder.totalCost,
        rawOrder.totalAmount,
        rawOrder.amount,
        rawOrder.finalAmount,
        rawOrder.originalTotalCost,
        bdTotal,
        rawOrder.cashCollected,
        rawOrder.paymentData?.cashCollected,
        rawOrder.cashAmount,
        rawOrder.collectedAmount,
        rawOrder.paymentData?.totalWithFee,
        rawOrder.paymentData?.originalAmount,
        rawOrder.totalWithFee,
        rawOrder.originalAmount,
        rawOrder.orderAmount,
        rawOrder.total,
        amountFromBreakdown > 0 ? amountFromBreakdown : chargesSubtotal
      );
    } else {
      // Clothes NOT yet weighed — totalCost is only the delivery surcharge.
      // Customer-agreed price is in paymentData.totalWithFee (or originalAmount for wallet orders).
      normalized.amount = firstPositiveNumber(
        rawOrder.paymentData?.totalWithFee,
        rawOrder.paymentData?.originalAmount,
        rawOrder.cashCollected,
        rawOrder.paymentData?.cashCollected,
        rawOrder.cashAmount,
        rawOrder.collectedAmount,
        rawOrder.totalCost,
        rawOrder.originalTotalCost,
        bdTotal,
        rawOrder.amount,
        rawOrder.totalWithFee,
        rawOrder.originalAmount,
        rawOrder.totalAmount,
        rawOrder.finalAmount,
        rawOrder.orderAmount,
        rawOrder.total,
        amountFromBreakdown > 0 ? amountFromBreakdown : chargesSubtotal
      );
    }

    const itemsFromServiceCountMap =
      rawOrder.serviceClothesCount && typeof rawOrder.serviceClothesCount === "object"
        ? Object.values(rawOrder.serviceClothesCount).reduce((s, v) => s + normalizeNumber(v), 0)
        : 0;
    const itemsFromServiceBreakdownArr = Array.isArray(rawOrder.service_breakdown)
      ? rawOrder.service_breakdown.reduce((s, it) => s + normalizeNumber(it?.pieces ?? it?.quantity ?? it?.qty ?? 0), 0)
      : 0;
    const itemsFromBreakdown = breakdown.reduce((sum, item) => sum + (item.quantity || 0), 0);
    normalized.items = normalizeNumber(
      firstPositiveNumber(
        rawOrder.clothesCount,
        rawOrder.totalItems,
        itemsFromServiceCountMap,
        itemsFromServiceBreakdownArr,
        itemsFromBreakdown
      )
    );
    if ((!normalized.items || normalized.items === 0) && !normalized.weightPending) {
      normalized.items = normalizeNumber(Array.isArray(rawOrder.items) ? rawOrder.items.length : 0);
    }
    const weightFromBreakdown = breakdown.reduce((sum, item) => sum + (item.weight || 0), 0);
    normalized.weight = firstPositiveNumber(rawOrder.clothesWeightKg, rawOrder.riderRecordedWeightKg, rawOrder.weight, weightFromBreakdown);
    normalized.status = normalizeOrderStatus(rawOrder.status || rawOrder.orderStatus || rawOrder.paymentStatus);
    
    if (cartCreatedDate) {
      normalized.date = normalizeDate(cartCreatedDate);
      if (!normalized.createdAtRaw) {
        normalized.createdAtRaw = cartCreatedDate;
      }
    }
    
    normalized.customerName = String(rawOrder.userName || rawOrder.customerName || "Regular Customer").trim();
    normalized.customerNumber = [
      rawOrder.userMobile,
      rawOrder.customerNumber,
      rawOrder.userPhone,
      rawOrder.phoneNumber,
      rawOrder.customerPhone,
      rawOrder.phone,
      rawOrder.mobile,
      rawOrder.contactNumber,
      rawOrder.address?.phone,
      rawOrder.deliveryAddress?.phone,
    ].map((c) => normalizePhone(c)).find((p) => p && !isPlaceholderPhone(p)) || "";
    
    // ── Rider Tracking Record Detection ──────────────────────────────────────
    // The `cartdetails` collection contains two types of documents:
    //   1. Real customer orders: have `breakdown`, `paymentData`, `totalCost` / `originalTotalCost`
    //   2. Rider tracking records: created by riders during pickup, have NONE of the above.
    //      Their `services` map only contains `{ servicesConfirmed: false }` (a boolean flag).
    // Rider records must NOT count as B2C orders in any metric.
    const hasCustomerPaymentData = !!(rawOrder.breakdown || rawOrder.paymentData ||
      rawOrder.totalCost || rawOrder.originalTotalCost || rawOrder.manualAmountOverride === true);
    const hasNumericServices = rawOrder.services &&
      !Array.isArray(rawOrder.services) &&
      Object.entries(rawOrder.services).some(([, v]) => typeof v === 'number' && v > 0);

    if (!hasCustomerPaymentData && !hasNumericServices) {
      // This is a rider tracking / ops record — not a customer order.
      normalized.category = "RIDER_TRACKING";
      normalized.type = "rider_tracking";
      normalized.status = rawOrder.status || "Tracking";
      return normalized; // Skip all further B2C processing
    }

    // ── Flag genuinely empty/abandoned carts ─────────────────────────────────
    // Check ALL available quantity/weight signals to avoid mis-classifying
    // wallet-covered (totalCost=0) or coupon-zeroed orders.
    const hasAnyItems =
      normalized.items > 0 ||
      normalized.weight > 0 ||
      normalizeNumber(rawOrder.totalItems) > 0 ||
      normalizeNumber(rawOrder.clothesWeightKg) > 0 ||
      normalizeNumber(rawOrder.clothesCount) > 0 ||
      hasNumericServices; // Only counts keys with numeric values > 0
    // Protect valid 0-item pickup requests (where the customer checked out but skipped adding specific items)
    const rawSt = String(rawOrder.status || '').toLowerCase();
    const paySt = String(rawOrder.paymentStatus || '').toLowerCase();
    const isInitiatedUnpaid = (rawSt === 'initiated' || paySt === 'initiated' || rawSt === 'failed' || paySt === 'failed') &&
      !rawOrder.paymentRecordedAt &&
      !rawOrder.pickupOtpVerifiedAt &&
      !rawOrder.paymentDoneOnDelivery;

    const isCheckoutComplete = !isInitiatedUnpaid && !!(
      rawOrder.whatsappConfirmationSent ||
      rawOrder.pickupOtpVerifiedAt ||
      rawOrder.deliveryOtpVerifiedAt ||
      rawOrder.paymentRecordedAt ||
      rawOrder.paymentDoneOnDelivery === true ||
      ['completed', 'delivered', 'processing', 'confirmed', 'pickup done'].includes(rawSt) ||
      ['completed', 'paid', 'success'].includes(paySt)
    );

    if ((normalized.amount === 0 && !hasAnyItems && !rawOrder.manualAmountOverride) || isInitiatedUnpaid || (!hasAnyItems && !isCheckoutComplete && !rawOrder.manualAmountOverride)) {
      normalized.category = "ABANDONED_CART";
      normalized.type = "abandoned";
      normalized.status = "Abandoned";
    }
    
    let addressCandidate = "";
    if (typeof rawOrder.deliveryAddress === "object" && rawOrder.deliveryAddress !== null) {
      const { scAddress, scCity, scZip } = rawOrder.deliveryAddress;
      addressCandidate = [scAddress, scCity, scZip].filter(Boolean).join(", ");
    } else if (typeof rawOrder.deliveryAddress === "string" && rawOrder.deliveryAddress.trim()) {
      addressCandidate = rawOrder.deliveryAddress.trim();
    } else if (rawOrder.location?.scAddress) {
      const { scAddress, scCity, scZip } = rawOrder.location;
      addressCandidate = [scAddress, scCity, scZip].filter(Boolean).join(", ");
    } else if (rawOrder.userEnteredAddress && rawOrder.location?.address && rawOrder.userEnteredAddress !== rawOrder.location.address) {
      addressCandidate = `${rawOrder.userEnteredAddress}, ${rawOrder.location.address}`;
    } else {
      addressCandidate = rawOrder.userEnteredAddress || rawOrder.location?.address || rawOrder.address || rawOrder.userAddress || rawOrder.customerAddress || "";
    }
    normalized.address = addressCandidate ? addressCandidate.trim() : "";
    const dDate = rawOrder.deliveryDate || rawOrder.dropTime;
    normalized.deliveryDate = normalizeSlot(dDate);

    // Some cart/website records can be created for B2B hotel/hostel partners; if so, respect the provided property name.
    const propertyCandidate = getWebsitePropertyCandidate(rawOrder);
    if (propertyCandidate && String(propertyCandidate).trim()) {
      const canonical = normalizePropertyName(propertyCandidate);
      if (canonical !== "Unknown Property" && canonical !== "Regular Customers") {
        const infCat = inferCategoryFromProperty(canonical);
        if (infCat === ORDER_CATEGORIES.STUDENT_LAUNDRY || infCat === ORDER_CATEGORIES.LINEN || infCat === ORDER_CATEGORIES.AIRBNB) {
          normalized.property = canonical;
          normalized.category = infCat;
          normalized.type = getTypeForCategory(infCat);
        }
      }
    }
  }

  if (source === "b2b") {
    normalized.category = rawOrder.category || inferredCategory;
    if (
      normalized.category === ORDER_CATEGORIES.STUDENT_LAUNDRY ||
      rawOrder.category === "STUDENT_LAUNDRY" ||
      rawOrder.type === "student" ||
      rawOrder.type === "hostel"
    ) {
      normalized.type = ORDER_TYPES.STUDENT;
    } else if (
      normalized.category === ORDER_CATEGORIES.LINEN ||
      rawOrder.category === "LINEN" ||
      rawOrder.type === "linen"
    ) {
      normalized.type = ORDER_TYPES.LINEN;
    } else {
      normalized.type = rawOrder.type || inferredType;
    }

    // Parse B2B specific fields (Student Laundry)
    if (rawOrder.details && Array.isArray(rawOrder.details.studentServices)) {
      const services = rawOrder.details.studentServices;
      const computedWeight = services.reduce((sum, s) => sum + (Number(s.weight) || 0), 0);
      const computedItems = services.reduce((sum, s) => sum + (Number(s.quantity) || 0), 0);
      const computedAmount = services.reduce((sum, s) => sum + (Number(s.amount) || 0), 0);

      normalized.weight = firstPositiveNumber(rawOrder.weight, rawOrder.hostelTotalWeightKg, computedWeight);
      normalized.items = firstPositiveNumber(rawOrder.items, rawOrder.hostelTotalClothes, computedItems);
      normalized.amount = firstPositiveNumber(rawOrder.amount, computedAmount);

      if (rawOrder.details.entryMode === "student" && !normalized.studentCount) {
        normalized.studentCount = 1;
      }
    } else {
      if (rawOrder.hostelTotalClothes !== undefined) {
        normalized.items = normalizeNumber(rawOrder.hostelTotalClothes, normalized.items);
      }
      if (rawOrder.hostelTotalWeightKg !== undefined) {
        normalized.weight = normalizeNumber(rawOrder.hostelTotalWeightKg, normalized.weight);
      }
      if (rawOrder.hostelTotalStudents !== undefined) {
        normalized.studentCount = normalizeNumber(rawOrder.hostelTotalStudents, normalized.studentCount);
      }
    }

    // Parse B2B specific fields (Linen)
    // The UI expects `details` to be an object of key-value pairs for linen items
    if (rawOrder.partnerItems && typeof rawOrder.partnerItems === "object") {
      normalized.details = rawOrder.partnerItems;
    } else if (rawOrder.details && typeof rawOrder.details === "string") {
      normalized.serviceBreakdownSummary = rawOrder.details;
    } else if (rawOrder.details && typeof rawOrder.details === "object" && !Array.isArray(rawOrder.details)) {
      normalized.details = rawOrder.details;
    } else if (Array.isArray(rawOrder.items)) {
      const details = {};
      rawOrder.items.forEach((it) => {
        const name = it?.name || it?.title;
        const qty = Number(it?.qty ?? it?.quantity ?? it?.count ?? 0);
        if (name && qty > 0) details[name] = (details[name] || 0) + qty;
      });
      if (Object.keys(details).length > 0) {
        normalized.details = details;
      }
    }

    if (normalized.details && typeof normalized.details === "object") {
      const pcsSum = Object.values(normalized.details).reduce((s, v) => s + (Number(v) || 0), 0);
      if (pcsSum > 0 && (!normalized.items || normalized.items === 0)) {
        normalized.items = pcsSum;
      }
      if ((!normalized.weight || normalized.weight === 0) && (normalized.type === "linen" || isHostel99Property(normalized.property))) {
        const itemsArr = Object.entries(normalized.details).map(([name, qty]) => ({ name, qty }));
        const autoW = calculateLinenWeight(itemsArr);
        if (autoW > 0) {
          normalized.weight = autoW;
          normalized.kg = autoW;
        }
      }
    }

    // Dynamic Revenue Calculation (if missing)
    if (!normalized.amount) {
      if (normalized.type === "student") {
        normalized.amount = (normalized.weight || 0) * STUDENT_RATE_PER_KG;
      } else if ((normalized.type === "linen" || normalized.type === "airbnb") && normalized.details && typeof normalized.details === "object") {
        let linenTotal = 0;
        Object.entries(normalized.details).forEach(([item, quantity]) => {
          const directRate = ITEM_RATE_MAP[item];
          const matchedKey = directRate !== undefined
            ? null
            : Object.keys(ITEM_RATE_MAP).find((k) => k.toLowerCase() === String(item).toLowerCase());
          const rate = directRate !== undefined ? directRate : (matchedKey ? ITEM_RATE_MAP[matchedKey] : 0);
          linenTotal += ((parseFloat(quantity) || 0) * rate);
        });
        normalized.amount = linenTotal;
      }
    }
  }

  if (source === "manager_b2b") {
    const isH99 = isHostel99Property(rawOrder.client || rawOrder.property);
    const clientName = isH99 ? "Hostel 99" : normalizePropertyName(rawOrder.client || rawOrder.property || "B2B Client");
    normalized.property = clientName;
    normalized.partnerName = clientName;
    normalized.client = clientName;
    normalized.category = inferCategoryFromProperty(clientName);
    normalized.type = getTypeForCategory(normalized.category);
    normalized.source = "manager_b2b";
    let kgVal = Number(rawOrder.kg) || 0;
    if (kgVal <= 0 && Array.isArray(rawOrder.items) && rawOrder.items.length > 0) {
      kgVal = calculateB2bWeight(rawOrder.items, rawOrder.client);
    }
    normalized.kg = kgVal;
    normalized.weight = kgVal;
    normalized.items = Number(rawOrder.clothes) || 0;
    normalized.clothes = Number(rawOrder.clothes) || 0;
    normalized.studentCount = Number(rawOrder.students) || 0;
    normalized.students = Number(rawOrder.students) || 0;
    normalized.date = rawOrder.date || "";
    normalized.pickupDate = rawOrder.date || "";
    normalized.batchNo = rawOrder.batchNo || "1";
    normalized.photoUrl = rawOrder.photoUrl || "";
    normalized.note = rawOrder.note || "";
    normalized.rawStatus = rawOrder.status || "pending";
    normalized.status = rawOrder.status === "cancelled" ? "Cancelled" : (rawOrder.status === "verified" ? "Delivered" : "Processing");
    normalized.itemsList = Array.isArray(rawOrder.items) ? rawOrder.items : [];

    const details = {};
    if (Array.isArray(rawOrder.items)) {
      rawOrder.items.forEach((it) => {
        if (it?.name && Number(it.qty) > 0) details[it.name] = Number(it.qty);
      });
    }
    normalized.details = details;

    const rev = calculateBatchRevenue(rawOrder);
    normalized.calculatedRevenue = rev;
    normalized.amount = rev;
  }

  if (source === "hostels") {
    normalized.category = ORDER_CATEGORIES.STUDENT_LAUNDRY;
    normalized.type = ORDER_TYPES.STUDENT;
    
    // Extract both claimed and verified counts to show discrepancy
    normalized.claimedItems = normalizeNumber(rawOrder.clothes);
    normalized.verifiedItems = normalizeNumber(rawOrder.clothesCount);
    
    // Fallback logic: verified first, then claimed, then items
    normalized.items = firstPositiveNumber(normalized.verifiedItems, normalized.claimedItems, normalized.items);
    
    normalized.weight = firstPositiveNumber(rawOrder.clothesWeightKg, rawOrder.weight, normalized.weight);
    normalized.customerName = String(rawOrder.userName || normalized.customerName).trim();
    normalized.customerNumber = normalizePhone(rawOrder.userMobile || normalized.customerNumber);
    normalized.studentCount = 1; // Each individual hostel order represents 1 student
    if (rawOrder.room) {
      normalized.service = `Room: ${rawOrder.room}`;
    }

    if (!normalized.amount || normalized.amount === 0) {
      const rate = normalizeNumber(rawOrder.ratePerKg, STUDENT_RATE_PER_KG);
      normalized.amount = (normalized.weight || 0) * rate;
    }
  }

  if ((!normalized.amount || normalized.amount === 0) && normalized.type === ORDER_TYPES.STUDENT) {
    const rate = normalizeNumber(rawOrder.ratePerKg, STUDENT_RATE_PER_KG);
    normalized.amount = (normalized.weight || 0) * rate;
  }

  if (source === "complaint") {
    normalized.category = ORDER_CATEGORIES.ISSUES;
    normalized.type = "issue";
    normalized.source = "complaint";

    // Hostel form stores issue category as prefix of 'issue' field ("Category — details")
    // App complaints store category in 'category' field
    const issueText = rawOrder.issue || "";
    const dashIdx = issueText.indexOf(" — ");
    if (rawOrder.category) {
      normalized.issueType = rawOrder.category;
      normalized.service = issueText || "App Complaint";
    } else if (dashIdx !== -1) {
      normalized.issueType = issueText.substring(0, dashIdx).trim() || "Other";
      normalized.service = issueText;
    } else {
      normalized.issueType = issueText || "Other";
      normalized.service = issueText || "Hostel Complaint";
    }

    normalized.date = normalizeDate(rawOrder.createdAt);
    normalized.reportedBy = rawOrder.userName || "Customer";
    // Hostel form stores hostel name in 'hostel'; app complaints use location.address
    normalized.linkedHostel = rawOrder.hostel || rawOrder.location?.address || "";
    normalized.property = rawOrder.hostel || rawOrder.location?.address || "";
    normalized.resolveStatus = (rawOrder.status === "resolved" || rawOrder.status === "closed") ? "Resolved" : "Unresolved";
    normalized.severity = rawOrder.flagged ? "critical" : "pending";
    normalized.customerNumber = normalizePhone(rawOrder.userMobile || "");
    normalized.customerName = rawOrder.userName || "Customer";
    normalized.room = rawOrder.room || "";
    normalized.photoUrls = rawOrder.photoUrls || [];
    normalized.id = rawOrder.id;
    return normalized;
  }

  if (source === "manager_issues") {
    normalized.category = ORDER_CATEGORIES.ISSUES;
    normalized.type = "issue";
    normalized.source = "manager_issues";
    normalized.scope = rawOrder.scope || "b2b"; // "b2b" or "b2c"
    normalized.issueType = rawOrder.issueType || "Operations Issue";
    normalized.service = rawOrder.description || rawOrder.title || "Manager Issue";
    normalized.title = rawOrder.title || "";
    normalized.date = normalizeDate(rawOrder.createdAt || rawOrder.date);
    const reportedByName = typeof rawOrder.reportedBy === 'object' && rawOrder.reportedBy !== null
      ? (rawOrder.reportedBy.name || rawOrder.reportedBy.email || "Manager")
      : (typeof rawOrder.reportedBy === 'string' ? rawOrder.reportedBy : "Manager");
    normalized.reportedBy = reportedByName;
    normalized.reportedByDetails = rawOrder.reportedBy || null;
    normalized.linkedHostel = rawOrder.linkedEntity || rawOrder.linkedClient || rawOrder.linkedOrder || "";
    normalized.linkedEntity = rawOrder.linkedEntity || rawOrder.linkedClient || rawOrder.linkedOrder || "";
    normalized.property = normalized.linkedHostel || (rawOrder.scope === "b2b" ? "B2B Client" : "B2C Retail");
    normalized.resolveStatus = (rawOrder.status === "resolved" || rawOrder.resolveStatus === "Resolved") ? "Resolved" : (rawOrder.status === "checking" ? "Checking" : "Unresolved");
    normalized.severity = rawOrder.severity === "critical" ? "critical" : (rawOrder.severity === "high" ? "high" : "pending");
    normalized.solution = rawOrder.solution || "";
    normalized.photoUrls = rawOrder.photoUrls || (rawOrder.photoUrl ? [rawOrder.photoUrl] : []);
    normalized.id = rawOrder.id;
    return normalized;
  }

  if (normalized.category === ORDER_CATEGORIES.ISSUES) {
    normalized.type = ORDER_TYPES.ISSUE;
  }

  // FORCE merge any legacy "Student Direct Orders" into "Student Laundry (B2B)"
  if (normalized.category === ORDER_CATEGORIES.INDIVIDUAL_STUDENT) {
    normalized.category = ORDER_CATEGORIES.STUDENT_LAUNDRY;
    normalized.type = ORDER_TYPES.STUDENT;
  }

  // Hostel 99 orders have a fixed monthly revenue of ₹28,000 for all properties combined.
  if (
    isHostel99Property(normalized.property) ||
    isHostel99Property(normalized.linkedHostel) ||
    isHostel99Property(rawOrder.hostel) ||
    isHostel99Property(rawOrder.property) ||
    isHostel99Property(rawOrder.client)
  ) {
    normalized.subProperty = rawOrder.property || rawOrder.hostel || normalized.property;
    normalized.property = "Hostel 99";
    const daysInMonth = getDaysInMonthForDate(normalized.date);
    normalized.amount = HOSTEL_99_MONTHLY_REVENUE / daysInMonth;
    normalized.billingType = "fixed_monthly";
    normalized.billingNote = `Fixed ₹28,000/mo (₹${normalized.amount.toFixed(2)}/day)`;
    normalized.ratePerKg = 0;
  }

  const rawAmt = firstPositiveNumber(rawOrder.amount, rawOrder.totalPrice);
  const pMeta = normalized.amount === rawAmt ? basePartialMeta : getOrderPartialMeta(rawOrder, { totalOverride: normalized.amount > 0 ? normalized.amount : null });
  normalized.partialMeta = pMeta;
  normalized.amountPaid = pMeta.amountPaid;
  normalized.amountDue = pMeta.amountDue;
  normalized.isPartPaid = pMeta.isPartPaid;
  normalized.isPartReady = pMeta.isPartReady;
  normalized.isPartDelivered = pMeta.isPartDelivered;
  normalized.hadPartialDeliveries = pMeta.hadPartialDeliveries;
  normalized.partialDelivery = Boolean(rawOrder.partialDelivery || pMeta.hadPartialDeliveries);
  normalized.partialDeliveryReady = Boolean(rawOrder.partialDeliveryReady || pMeta.isPartReady);
  if (Array.isArray(rawOrder.partialDeliveries)) normalized.partialDeliveries = rawOrder.partialDeliveries;
  if (rawOrder.partialBill && typeof rawOrder.partialBill === "object") normalized.partialBill = rawOrder.partialBill;
  if (Array.isArray(rawOrder.deliveredJuteBagIds)) normalized.deliveredJuteBagIds = rawOrder.deliveredJuteBagIds;
  if (Array.isArray(rawOrder.pendingJuteBagIds)) normalized.pendingJuteBagIds = rawOrder.pendingJuteBagIds;
  if (Array.isArray(rawOrder.readyBagIds)) normalized.readyBagIds = rawOrder.readyBagIds;
  if (Array.isArray(rawOrder.deliveryJuteBagIds)) normalized.deliveryJuteBagIds = rawOrder.deliveryJuteBagIds;

  return normalized;
}
