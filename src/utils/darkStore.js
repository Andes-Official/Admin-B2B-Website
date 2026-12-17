import QRCode from "qrcode";
import { ALL_AREA_NAMES, areaMatches } from "./puneAreas";

// 31-char unambiguous alphabet (no 0/O/1/I/L) -> 923,521 unique 4-char IDs.
export const SHORT_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function generateShortCode(existingSet = new Set()) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    let code = "";
    for (let i = 0; i < 4; i += 1) {
      code += SHORT_CODE_ALPHABET[Math.floor(Math.random() * SHORT_CODE_ALPHABET.length)];
    }
    if (!existingSet.has(code)) return code;
  }
  return `9${Date.now().toString(36).toUpperCase().slice(-3)}`;
}

export function isShortCode(val) {
  return /^[2-9A-HJ-NP-Z]{4}$/.test(String(val || "").trim().toUpperCase());
}

export function parseBagCode(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("{") && s.endsWith("}")) {
    try {
      const d = JSON.parse(s);
      s = String(d.bagId || d.bag_id || d.code || d.id || "").trim();
    } catch {
      // ignore
    }
  }
  if (/^https?:/i.test(s) && s.includes("?")) {
    try {
      const u = new URL(s);
      const qId =
        u.searchParams.get("bag_id") ||
        u.searchParams.get("bagId") ||
        u.searchParams.get("bag") ||
        u.searchParams.get("code");
      if (qId) s = qId.trim();
    } catch {
      // ignore
    }
  }
  if (/^andes:\/\/b\//i.test(s)) s = s.replace(/^andes:\/\/b\//i, "");
  else if (/^andes:\/\/jutebag\//i.test(s)) s = s.replace(/^andes:\/\/jutebag\//i, "");
  else if (s.includes("/jutebag/")) s = s.split("/jutebag/").pop();
  if (s.includes("?")) s = s.split("?")[0];
  s = s.replace(/^#+/, "").replace(/\//g, "").trim();
  const compact = s.replace(/\s+/g, "");
  if (isShortCode(compact)) return compact.toUpperCase();
  if (/^jb-\d+/i.test(compact)) return `JB-${compact.slice(3)}`;
  return s;
}

export function bagDisplayCode(bag) {
  if (!bag) return "";
  if (bag.short_code && bag.pasted_confirmed_at) return bag.short_code;
  return bag.short_code || bag.id || bag.bag_id || "";
}

const FREE_BAG_STATUSES = new Set(["unassigned", "free", "available", "returned", "retired"]);

export function bagIsInCirculation(bag) {
  if (!bag || bag.retired_legacy_bag) return false;
  const orderId = String(bag?.current_order_id || bag?.order_id || "").trim();
  if (!orderId) return false;
  const st = String(bag?.status || "").toLowerCase().trim();
  return !FREE_BAG_STATUSES.has(st);
}

export const RACK_PURPOSES = [
  { id: "washing_intake", label: "Wash Intake (Rack A)", color: "#2563eb", bg: "#eff6ff", border: "#bfdbfe" },
  { id: "dry_clean_intake", label: "Dry Clean Intake (Rack B)", color: "#d97706", bg: "#fffbeb", border: "#fde68a" },
  { id: "intake_overflow", label: "Unprocessed / Intake Overflow (Rack C)", color: "#475569", bg: "#f1f5f9", border: "#cbd5e1" },
  { id: "ironing_queue", label: "Ironing Queue (Rack D)", color: "#7c3aed", bg: "#f5f3ff", border: "#ddd6fe" },
  { id: "folding_queue", label: "Folding Queue (Rack E)", color: "#0d9488", bg: "#f0fdfa", border: "#99f6e4" },
  { id: "dry_clean_finish", label: "Dry Clean Finish / Iron-Only (Rack F)", color: "#b45309", bg: "#fef3c7", border: "#fcd34d" },
  { id: "dispatch_ready", label: "Delivery Dispatch (Area-Wise · Racks G–J)", color: "#059669", bg: "#ecfdf5", border: "#a7f3d0" },
  { id: "shoes_intake", label: "Shoes & Bags Intake (Upper)", color: "#ea580c", bg: "#fff7ed", border: "#fed7aa" },
  { id: "shoes_ready", label: "Shoes & Bags Ready / Sun-Dry (Upper)", color: "#c2410c", bg: "#ffedd5", border: "#fdba74" },
  { id: "unassigned_crate", label: "Unassigned Bags Crate (Crate 1 / Crate 2)", color: "#475569", bg: "#f1f5f9", border: "#94a3b8" },
  { id: "overflow", label: "General Overflow / Hold", color: "#475569", bg: "#f8fafc", border: "#cbd5e1" },
];

export const DEFAULT_QUEUE_POLICY = Object.freeze({
  workerNewOrdersOnly: true,
  workerMaxOrderAgeHours: 72,
  workerQueueCutoffAt: null,
  allowWorkersToExpandLegacy: false,
  transitionQuietMode: false,
  suppressLegacyCustomerAlerts: true,
  legacyAlertMaxAgeHours: 72,
});

export const DEFAULT_WORKER_PERMISSIONS = Object.freeze({
  canOverrideRackSlot: true,
  canViewLegacyBacklog: false,
  canEditPieceCount: true,
  canSelfCheckIn: true,
});

export const DEFAULT_RIDER_PERMISSIONS = Object.freeze({
  canUseRackHub: true,
  canOverrideRackSlot: true,
  canInspectAnyBag: true,
  canForceUnassignBag: false,
});

export const DEFAULT_B2C_10_RACK_LAYOUT = {
  version: 2,
  floorLabel: "Ground Floor · B2C Section (10 Racks A–J)",
  deliveryAreas: [...ALL_AREA_NAMES],
  racks: [
    {
      id: "A", code: "A", name: "Rack A · Wash Intake", purpose: "washing_intake", upperPurpose: "shoes_intake",
      x: 3, y: 83, w: 20, h: 9.5, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
    },
    {
      id: "B", code: "B", name: "Rack B · Dry Clean Intake", purpose: "dry_clean_intake", upperPurpose: "shoes_intake",
      x: 3, y: 72.5, w: 20, h: 9.5, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
    },
    {
      id: "C", code: "C", name: "Rack C · Unprocessed & Intake Overflow", purpose: "intake_overflow", overflowFor: ["washing_intake", "dry_clean_intake"], upperPurpose: "shoes_intake",
      x: 3, y: 62, w: 20, h: 9.5, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
    },
    {
      id: "D", code: "D", name: "Rack D · Ironing Queue", purpose: "ironing_queue", upperPurpose: "overflow",
      x: 55, y: 41.5, w: 21, h: 10, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
    },
    {
      id: "E", code: "E", name: "Rack E · Folding Queue", purpose: "folding_queue", upperPurpose: "overflow",
      x: 78, y: 41.5, w: 19, h: 10, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
    },
    {
      id: "F", code: "F", name: "Rack F · Dry Clean Finish / Iron-Only", purpose: "dry_clean_finish", upperPurpose: "overflow",
      x: 78, y: 30, w: 19, h: 10, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
    },
    {
      id: "G", code: "G", name: "Rack G · Delivery (Zone 1)", purpose: "dispatch_ready", upperPurpose: "shoes_ready",
      x: 3, y: 36, w: 21, h: 10, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
      areas: ["Kothrud", "Karve Nagar", "Warje", "Burhani Colony", "Sinhagad Road"],
    },
    {
      id: "H", code: "H", name: "Rack H · Delivery (Zone 2)", purpose: "dispatch_ready", upperPurpose: "shoes_ready",
      x: 3, y: 25, w: 21, h: 10, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
      areas: ["Bavdhan", "Chandani Chowk"],
    },
    {
      id: "I", code: "I", name: "Rack I · Delivery (Zone 3)", purpose: "dispatch_ready", upperPurpose: "shoes_ready",
      x: 3, y: 14, w: 21, h: 10, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
      areas: ["NDA Road", "Shivane", "Nanded"],
    },
    {
      id: "J", code: "J", name: "Rack J · Delivery (Zone 4)", purpose: "dispatch_ready", upperPurpose: "shoes_ready",
      x: 3, y: 3, w: 21, h: 10, shelves: ["1", "2", "3", "4", "U"], sections: [1, 2, 3], defaultCapacity: 2, excluded: false,
      areas: ["SB Road", "Erandwane", "Deccan", "Sadashiv Peth", "FC Road", "JM Road", "Shivajinagar", "Model Colony", "Gokhale Nagar"],
    },
    {
      id: "CR1", code: "CR1", name: "Crate 1 · Unassigned Bags", kind: "crate", purpose: "unassigned_crate", upperPurpose: "unassigned_crate",
      x: 27, y: 81.5, w: 12.5, h: 10, shelves: ["1"], sections: [1], defaultCapacity: 25, excluded: false,
    },
    {
      id: "CR2", code: "CR2", name: "Crate 2 · Unassigned Bags", kind: "crate", purpose: "unassigned_crate", upperPurpose: "unassigned_crate",
      x: 40.5, y: 81.5, w: 12.5, h: 10, shelves: ["1"], sections: [1], defaultCapacity: 25, excluded: false,
    },
  ],
  landmarks: [
    { id: "door_other_section", label: "Door to Other Section", kind: "door", x: 3, y: 49, w: 13, h: 11 },
    { id: "iron_folding", label: "Iron & Folding Area", kind: "workstation", shape: "l_top_right", x: 55, y: 3, w: 42, h: 25 },
    { id: "dryclean_prep", label: "Dryclean Prep Area", kind: "workstation", x: 55, y: 53.5, w: 42, h: 15 },
    { id: "washer_1", label: "(1) Washer & Dryer", kind: "machine", x: 55, y: 70.5, w: 42, h: 10 },
    { id: "washer_2", label: "(2) Washer & Dryer", kind: "machine", x: 55, y: 82, w: 42, h: 11 },
    { id: "entrance", label: "Entrance", kind: "entrance", x: 27, y: 93.5, w: 26, h: 5.5 },
  ],
};

export function purposeMeta(id) {
  return (
    RACK_PURPOSES.find((p) => p.id === id) || {
      id: id || "overflow",
      label: id || "General",
      color: "#475569",
      bg: "#f8fafc",
      border: "#cbd5e1",
    }
  );
}

export const WORKFLOW_LANES = [
  { id: "wash_fold", label: "Wash & Fold", color: "#2563eb", slaHours: 24, intakePurpose: "washing_intake", finishPurpose: "folding_queue", packingNote: "Paper wrap" },
  { id: "wash_iron", label: "Wash & Iron", color: "#7c3aed", slaHours: 24, intakePurpose: "washing_intake", finishPurpose: "ironing_queue", packingNote: "Paper wrap" },
  { id: "iron_only", label: "Iron Only", color: "#0891b2", slaHours: 24, intakePurpose: "ironing_queue", finishPurpose: "ironing_queue", packingNote: "Paper wrap (skips wash)" },
  { id: "dry_clean", label: "Dry Clean", color: "#d97706", slaHours: 24, intakePurpose: "dry_clean_intake", finishPurpose: "dry_clean_finish", packingNote: "Individual polybags per garment" },
  { id: "shoes", label: "Shoes & Bags", color: "#ea580c", slaHours: 48, intakePurpose: "shoes_intake", finishPurpose: "shoes_ready", packingNote: "2-day sun-dry SLA" },
];

export const BAG_STAGES = [
  { id: "picked_up", label: "Picked Up (With Rider)", color: "#64748b" },
  { id: "at_store_intake", label: "At Store Intake", color: "#2563eb" },
  { id: "pre_treating", label: "Dry Clean Pre-Treatment", color: "#d97706" },
  { id: "in_wash_dry", label: "Washing & Drying", color: "#0284c7" },
  { id: "ready_for_finishing", label: "Drying Complete (Finishing Queue)", color: "#0d9488" },
  { id: "in_finishing", label: "Ironing / Folding", color: "#7c3aed" },
  { id: "sun_drying", label: "Sun Drying (Shoes/Bags · 2-Day)", color: "#ea580c" },
  { id: "ready_for_dispatch", label: "Ready on Delivery Rack", color: "#059669" },
  { id: "out_for_delivery", label: "Out for Delivery", color: "#15803d" },
  { id: "rescheduled_return", label: "Rescheduled · Returned to Delivery Rack", color: "#b91c1c" },
];

export function stageMeta(id) {
  return BAG_STAGES.find((s) => s.id === id) || { id: id || "unknown", label: id || "In System", color: "#64748b" };
}

export function laneMeta(id) {
  return WORKFLOW_LANES.find((l) => l.id === id) || WORKFLOW_LANES[0];
}

export function resolveLaneForItem(itemName, category, laneRules) {
  const name = String(itemName || "").trim().toLowerCase();
  const cat = String(category || "").trim().toLowerCase();
  const overrides = laneRules?.itemOverrides || {};
  const stripped = name.replace(/_(regular|instant|premium)$/i, "").trim();

  if (overrides[stripped]) return overrides[stripped];
  if (overrides[name]) return overrides[name];

  if (/\(dry clean\)/i.test(stripped)) return "dry_clean";
  if (/\(wash\s*&\s*iron\)/i.test(stripped)) return "wash_iron";
  if (/\(wash(\s*&\s*fold|\s*&\s*dry)?\)/i.test(stripped)) return "wash_fold";
  if (stripped.includes("curtain")) return "dry_clean";
  if (stripped.includes("starch")) return "dry_clean";
  if (stripped.includes("wash") && stripped.includes("iron")) return "wash_iron";
  if (stripped.includes("wash")) return "wash_fold";
  if (stripped === "iron" || stripped === "ironing") return "iron_only";

  const defaults = laneRules?.categoryDefaults || {};
  if (defaults[cat]) return defaults[cat];
  if (cat === "dry cleaning" || cat === "premium") return "dry_clean";
  if (cat === "shoes" || cat === "footwear" || cat === "bags") return "shoes";
  return "wash_fold";
}

export function workerInternalEmail(name) {
  const slug = String(name || "worker")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "");
  return `${slug || "worker"}@andes.co.in`;
}

export async function generateQrDataUrl(text, size = 360) {
  return QRCode.toDataURL(String(text || ""), {
    errorCorrectionLevel: "M",
    margin: 1,
    width: size,
    color: { dark: "#000000", light: "#ffffff" },
  });
}

export function extractOrderDeliveryArea(order, bag) {
  const parts = [];
  const seen = new Set();
  const pushVal = (v) => {
    const s = String(v || "").trim();
    if (!s) return;
    const low = s.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      parts.push(s);
    }
  };
  if (order) {
    pushVal(order.area);
    const del = order.deliveryAddress;
    if (del && typeof del === "object") {
      pushVal(del.area);
      pushVal(del.addressLine);
      pushVal(del.address);
      pushVal(del.userEnteredAddress);
      pushVal(del.pincode);
    } else if (typeof del === "string") {
      pushVal(del);
    }
    const loc = order.location;
    if (loc && typeof loc === "object") {
      pushVal(loc.area);
      pushVal(loc.userEnteredAddress);
      pushVal(loc.address);
      pushVal(loc.pincode);
    }
    pushVal(order.address);
    pushVal(order.customerAddress);
    pushVal(order.pincode);
  }
  if (bag) {
    pushVal(bag.area_zone);
  }
  return parts.join(", ");
}

export function matchDeliveryRackForArea(racks = [], deliveryLocation = "") {
  const cleanLoc = String(deliveryLocation || "").trim();
  if (!cleanLoc || !Array.isArray(racks)) return null;
  for (const r of racks) {
    if (!r || r.excluded) continue;
    if (r.purpose !== "dispatch_ready") continue;
    const rackCode = String(r.code || "").trim().toUpperCase();
    if (!rackCode) continue;
    const rackLabel = String(r.label || r.name || `Rack ${rackCode}`).trim();
    const rAreas = Array.isArray(r.areas) ? r.areas : [];
    for (const candidate of rAreas) {
      if (areaMatches(candidate, cleanLoc)) {
        return { rackCode, rackLabel, matchedArea: candidate };
      }
    }
    if (r.shelfOverrides && typeof r.shelfOverrides === "object") {
      for (const [shelfKey, cfg] of Object.entries(r.shelfOverrides)) {
        if (String(shelfKey).toUpperCase() === "U") continue;
        const sAreas = Array.isArray(cfg?.areas) ? cfg.areas : [];
        for (const candidate of sAreas) {
          if (areaMatches(candidate, cleanLoc)) {
            return { rackCode, rackLabel, matchedArea: candidate };
          }
        }
      }
    }
  }
  return null;
}

export function pickBestSlot({ slots, racks, purpose, area = "", sizeUnits = 1, preferBottom = false, strictAreaRack = false }) {
  const rackMap = new Map((racks || []).map((r) => [String(r.code || "").toUpperCase(), r]));
  const areaClean = String(area || "").trim();

  const slotEffectiveAreas = (s) => {
    if (Array.isArray(s.areas) && s.areas.length > 0) return s.areas;
    const rack = rackMap.get(String(s.rackCode || "").toUpperCase());
    const shelfOvAreas = rack?.shelfOverrides?.[s.shelf]?.areas;
    if (Array.isArray(shelfOvAreas) && shelfOvAreas.length > 0) return shelfOvAreas;
    return Array.isArray(rack?.areas) ? rack.areas : [];
  };

  let anyConfiguredAreaMatch = Boolean(strictAreaRack && areaClean && matchDeliveryRackForArea(racks, areaClean));

  const findForPurpose = (targetPurpose) => {
    const out = [];
    for (const s of slots || []) {
      if (!s || s.archivedLegacy) continue;
      if (targetPurpose !== "unassigned_crate" && (s.purpose === "unassigned_crate" || s.kind === "crate")) continue;
      const rack = rackMap.get(String(s.rackCode || "").toUpperCase());
      if (rack?.excluded || s.excluded) continue;
      if (s.purpose !== targetPurpose) continue;
      const matchedArea = areaClean ? slotEffectiveAreas(s).some((x) => areaMatches(x, areaClean)) : false;
      if (matchedArea) anyConfiguredAreaMatch = true;
      const cap = Number(s.capacity ?? (targetPurpose === "unassigned_crate" ? 25 : 2));
      const used = Number(s.usedUnits ?? (Array.isArray(s.bagIds) ? s.bagIds.length : 0));
      if (used + sizeUnits <= cap) {
        out.push({ ...s, _matchedArea: matchedArea });
      }
    }
    return out;
  };

  let eligible = findForPurpose(purpose);
  if (strictAreaRack && areaClean && anyConfiguredAreaMatch) {
    eligible = eligible.filter((s) => s._matchedArea);
  }
  if (!eligible.length && (purpose === "washing_intake" || purpose === "dry_clean_intake")) {
    eligible = findForPurpose("intake_overflow");
  }

  if (!eligible.length) return null;

  eligible.sort((a, b) => {
    if (areaClean) {
      const aMatch = a._matchedArea ? 0 : 1;
      const bMatch = b._matchedArea ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
    }
    if (preferBottom) {
      const aBot = a.shelf === "1" ? 0 : 1;
      const bBot = b.shelf === "1" ? 0 : 1;
      if (aBot !== bBot) return aBot - bBot;
    }
    const aUsed = Number(a.usedUnits ?? (a.bagIds?.length || 0));
    const bUsed = Number(b.usedUnits ?? (b.bagIds?.length || 0));
    if (aUsed !== bUsed) return aUsed - bUsed;
    return String(a.slotId).localeCompare(String(b.slotId), undefined, { numeric: true });
  });

  return eligible[0];
}

export function recommendBagPlacement({
  bag = null,
  order = null,
  slots = [],
  racks = [],
  stageOverride,
  laneOverride,
  statusOverride,
}) {
  const status = String(statusOverride ?? bag?.status ?? "unassigned").trim().toLowerCase();
  const orderId = String(bag?.current_order_id || order?.id || "").trim();
  if (status === "unassigned" || (!order && !orderId)) {
    const crateSlot = pickBestSlot({ slots, racks, purpose: "unassigned_crate" });
    const slotId = crateSlot?.slotId || "CR1";
    return {
      slotId,
      displayTarget: slotId === "CR2" ? "Crate 2 (CR2)" : "Crate 1 (CR1)",
      purpose: "unassigned_crate",
      targetStage: "",
      lane: "",
      reason: `Unassigned Bag · Keep in ${slotId === "CR2" ? "Crate 2 (CR2)" : "Crate 1 (CR1)"}`,
      area: "",
      deliveryRack: "",
      deliveryAreaMatched: "",
      matchedRack: slotId,
      matchedRackFull: false,
      noRackNeeded: false,
    };
  }

  const stage = String(stageOverride ?? bag?.bag_stage ?? "").trim();
  const lane = String(laneOverride ?? bag?.service_lane ?? "wash_fold").trim() || "wash_fold";
  const orderStatus = String(order?.zoneStatus || order?.status || "").toLowerCase();
  const deliveryArea = extractOrderDeliveryArea(order, bag);
  const deliveryMatch = matchDeliveryRackForArea(racks, deliveryArea);
  const deliveryRack = deliveryMatch?.rackCode || "";
  const deliveryAreaMatched = deliveryMatch?.matchedArea || "";

  if (stage === "out_for_delivery" || status === "out_for_delivery") {
    return {
      slotId: "",
      displayTarget: "With Delivery Rider",
      purpose: "dispatch_ready",
      targetStage: "out_for_delivery",
      lane,
      reason: deliveryRack
        ? `Out for Delivery · Rider carrying (Delivery Rack ${deliveryRack})`
        : "Out for Delivery · With Delivery Rider (no store rack)",
      area: deliveryArea,
      deliveryRack,
      deliveryAreaMatched,
      matchedRack: "",
      matchedRackFull: false,
      noRackNeeded: true,
    };
  }

  if (stage === "sun_drying") {
    return {
      slotId: "",
      displayTarget: "Sun Drying Area",
      purpose: "shoes_ready",
      targetStage: "sun_drying",
      lane,
      reason: "Out for Sun Drying · No store shelf occupied",
      area: deliveryArea,
      deliveryRack,
      deliveryAreaMatched,
      matchedRack: "",
      matchedRackFull: false,
      noRackNeeded: true,
    };
  }

  let purpose = "washing_intake";
  let strictAreaRack = false;
  let reason = `Rack A · Wash Intake (${laneMeta(lane).label})`;

  if (stage === "ready_for_dispatch" || stage === "rescheduled_return" || (!stage && orderStatus.includes("ready for delivery"))) {
    purpose = lane === "shoes" ? "shoes_ready" : "dispatch_ready";
    strictAreaRack = purpose === "dispatch_ready";
    reason = lane === "shoes"
      ? "Shoes Ready Shelf"
      : (deliveryRack
          ? `Ready for Delivery · ${deliveryAreaMatched || deliveryArea} -> Rack ${deliveryRack}`
          : "Ready for Delivery · Racks G–J");
  } else if (stage === "ready_for_finishing" || stage === "in_finishing") {
    purpose = lane === "wash_fold" ? "folding_queue" : lane === "dry_clean" ? "dry_clean_finish" : "ironing_queue";
    reason = lane === "wash_fold" ? "Rack E · Folding Queue" : lane === "dry_clean" ? "Rack F · Dry Clean Finish" : "Rack D · Ironing Queue";
  } else if (stage === "pre_treating") {
    purpose = "dry_clean_intake";
    reason = "Rack B · Dry Clean Pre-Treatment";
  } else if (stage === "in_wash_dry") {
    purpose = lane === "dry_clean" ? "dry_clean_intake" : lane === "shoes" ? "shoes_intake" : "washing_intake";
    reason = lane === "dry_clean" ? "Rack B · Dry Clean / Wash" : lane === "shoes" ? "Shoes Intake Shelf" : "Rack A · Washing & Drying";
  } else if (lane === "shoes") {
    purpose = "shoes_intake";
    reason = "Shoes & Bags Intake (Upper Shelf)";
  } else if (lane === "dry_clean") {
    purpose = "dry_clean_intake";
    reason = "Rack B · Dry Clean Intake";
  } else if (lane === "iron_only") {
    purpose = "ironing_queue";
    reason = "Rack D · Iron Only Intake";
  }

  let best = pickBestSlot({ slots, racks, purpose, area: deliveryArea, strictAreaRack });
  if (!best && purpose === "dispatch_ready" && deliveryMatch) {
    return {
      slotId: "",
      displayTarget: `Rack ${deliveryRack} (Full)`,
      purpose,
      targetStage: stage || "ready_for_dispatch",
      lane,
      reason: `${deliveryAreaMatched || deliveryArea} -> Rack ${deliveryRack} is full · Pick slot on Rack ${deliveryRack}`,
      area: deliveryArea,
      deliveryRack,
      deliveryAreaMatched,
      matchedRack: deliveryRack,
      matchedRackFull: true,
      noRackNeeded: false,
    };
  }
  if (!best && purpose !== "dispatch_ready") {
    best = pickBestSlot({ slots, racks, purpose: "intake_overflow", area: deliveryArea }) ||
      pickBestSlot({ slots, racks, purpose: "washing_intake", area: deliveryArea });
  }

  const slotId = best?.slotId || "";
  return {
    slotId,
    displayTarget: slotId ? `Rack ${slotId}` : "",
    purpose,
    targetStage: stage || "at_store_intake",
    lane,
    reason,
    area: deliveryArea,
    deliveryRack,
    deliveryAreaMatched,
    matchedRack: slotId ? slotId[0] : deliveryRack,
    matchedRackFull: false,
    noRackNeeded: false,
  };
}

export const DEFAULT_QR_PRINT_DIMS = Object.freeze({
  widthMm: 60,
  heightMm: 60,
  marginMm: 1,
});

export function normalizeQrPrintDims(raw = {}) {
  const wRaw = Number(raw?.widthMm);
  const hRaw = Number(raw?.heightMm);
  const widthMm = Number.isFinite(wRaw)
    ? +Math.min(210, Math.max(15, wRaw)).toFixed(1)
    : DEFAULT_QR_PRINT_DIMS.widthMm;
  const heightMm = Number.isFinite(hRaw)
    ? +Math.min(297, Math.max(15, hRaw)).toFixed(1)
    : DEFAULT_QR_PRINT_DIMS.heightMm;
  const maxMargin = Math.min(10, Math.max(0, Math.floor(((Math.min(widthMm, heightMm) - 8) / 2) * 10) / 10));
  const mRaw = Number(raw?.marginMm);
  const marginMm = Number.isFinite(mRaw)
    ? +Math.min(maxMargin, Math.max(0, mRaw)).toFixed(1)
    : Math.min(maxMargin, DEFAULT_QR_PRINT_DIMS.marginMm);
  return { widthMm, heightMm, marginMm };
}

export function computeQrLabelMetrics(dims, code = "ABCD") {
  const d = normalizeQrPrintDims(dims);
  const usableW = +(d.widthMm - d.marginMm * 2).toFixed(2);
  const usableH = +(d.heightMm - d.marginMm * 2).toFixed(2);
  const gapMm = +Math.max(0.6, Math.min(2.5, usableH * 0.023)).toFixed(2);
  const qrMm = +Math.max(8, Math.min(usableW * 0.88, (usableH - gapMm) * 0.785)).toFixed(1);
  const availTextMm = Math.max(3, usableH - qrMm - gapMm);
  const basePt = Math.max(7, Math.min(36, availTextMm * 0.63 * 2.8346));
  const maxPtByWidth = (usableW * 2.8346) / Math.max(1, String(code || "ABCD").length * 0.74);
  const fontPt = +Math.max(6.5, Math.min(basePt, maxPtByWidth)).toFixed(1);
  return { ...d, usableW, usableH, gapMm, qrMm, fontPt };
}

/**
 * Opens a print-ready thermal label sheet (default 60mm x 60mm, 1mm margin, pure black monochrome)
 * with no boundaries: only the QR code and the bag code below.
 */
export async function printBagStickers(stickers, options = {}) {
  const dims = normalizeQrPrintDims(options?.dimensions || options);
  const base = computeQrLabelMetrics(dims, "ABCD");

  const rendered = await Promise.all(
    (stickers || []).map(async (st) => {
      const code = String(st?.code ?? st ?? "").trim();
      const dataUrl = await generateQrDataUrl(code, 400);
      const metrics = computeQrLabelMetrics(dims, code);
      return { code, dataUrl, fontPt: metrics.fontPt };
    })
  );

  const win = window.open("", "_blank", "width=520,height=640");
  if (!win) throw new Error("Popup blocked. Allow popups to print stickers.");

  const cardsHtml = rendered
    .map(
      (s) => `
      <div class="sticker">
        <img class="qr" src="${s.dataUrl}" alt="${escapeHtml(s.code)}" />
        <div class="code" style="font-size:${s.fontPt}pt">${escapeHtml(s.code)}</div>
      </div>`
    )
    .join("");

  win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Andes Bag QR Labels (${rendered.length})</title>
  <style>
    @page { size: ${dims.widthMm}mm ${dims.heightMm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #000000;
      background: #f1f5f9;
    }
    .toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 16px;
      background: #ffffff;
      border-bottom: 1px solid #e2e8f0;
    }
    .toolbar button {
      background: #112d25;
      color: #ffffff;
      border: 0;
      border-radius: 8px;
      padding: 8px 16px;
      font-weight: 700;
      cursor: pointer;
      font-size: 13px;
    }
    .sheet {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      padding: 16px;
      justify-content: center;
      background: #f1f5f9;
    }
    .sticker {
      width: ${dims.widthMm}mm;
      height: ${dims.heightMm}mm;
      padding: ${dims.marginMm}mm;
      background: #ffffff;
      border: 0;
      border-radius: 0;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.1);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: ${base.gapMm}mm;
      overflow: hidden;
    }
    .qr {
      width: ${base.qrMm}mm;
      height: ${base.qrMm}mm;
      object-fit: contain;
      display: block;
      image-rendering: pixelated;
    }
    .code {
      font-weight: 900;
      line-height: 1;
      letter-spacing: 0.12em;
      color: #000000;
      text-align: center;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      white-space: nowrap;
      max-width: ${base.usableW}mm;
      overflow: hidden;
      text-transform: uppercase;
    }
    @media print {
      html, body {
        width: ${dims.widthMm}mm;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .toolbar { display: none !important; }
      .sheet {
        display: block !important;
        margin: 0 !important;
        padding: 0 !important;
        gap: 0 !important;
        background: #ffffff !important;
      }
      .sticker {
        margin: 0 !important;
        border: 0 !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        break-inside: avoid;
        page-break-inside: avoid;
        break-after: page;
        page-break-after: always;
      }
      .sticker:last-child {
        break-after: auto;
        page-break-after: auto;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <strong>Andes Bag QR Labels · ${dims.widthMm} × ${dims.heightMm} mm · ${rendered.length} label${rendered.length === 1 ? "" : "s"}</strong>
    <button onclick="window.print()">Print ${dims.widthMm}×${dims.heightMm} mm</button>
  </div>
  <div class="sheet">${cardsHtml}</div>
</body>
</html>`);
  win.document.close();
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
