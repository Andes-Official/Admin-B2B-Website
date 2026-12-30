import { isWalkInOrder } from "./orderPricing";

/**
 * Shared delay classification, priority sorting, and 24-hour stale rack helpers
 * for Andes Admin Portal.
 */

export const TERMINAL_ORDER_STATUSES = new Set([
  "delivered",
  "delivered_at_next_door",
  "completed",
  "cancelled",
  "canceled",
  "archived",
  "abandoned",
  "rejected",
  "refunded",
]);

export const PROCESSING_ORDER_STATUSES = new Set([
  "order picked up",
  "picked up",
  "picked_up",
  "reached store",
  "reached_store",
  "reached laundry facility",
  "reached_laundry",
  "at_store",
  "in_store",
  "processing",
  "in progress",
  "in_progress",
  "washing",
  "drying",
  "ironing",
  "folding",
]);

export const DELIVERY_ORDER_STATUSES = new Set([
  "ready for delivery",
  "ready_for_delivery",
  "delivery partner on the way",
  "delivery_partner_on_the_way",
  "out for delivery",
  "out_for_delivery",
  "rescheduled_return",
]);

const HOLD_SUB_REASONS = {
  rescheduled: "Customer Rescheduled",
  not_at_location: "Customer Not Available",
  no_contact: "Customer Unreachable",
  customer_denied: "Customer Denied Delivery",
  rider_denied: "Rider Denied / Delivery Issue",
  rewash: "Rewash Hold",
};

const MONTHS = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

export function todayIstDay(nowMs = Date.now()) {
  return new Date(nowMs + 5.5 * 3600e3).toISOString().slice(0, 10);
}

export function tsValueToMs(val) {
  if (!val) return null;
  if (typeof val === "number" && Number.isFinite(val)) {
    return val < 1e12 ? val * 1000 : val;
  }
  if (typeof val?.toMillis === "function") {
    try {
      const m = val.toMillis();
      return Number.isFinite(m) ? m : null;
    } catch {
      return null;
    }
  }
  if (typeof val?.toDate === "function") {
    try {
      const d = val.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : null;
    } catch {
      return null;
    }
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.getTime();
  }
  if (typeof val === "object" && typeof val.seconds === "number") {
    return val.seconds * 1000 + Math.floor((val.nanoseconds || 0) / 1e6);
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (/^\d{10,}$/.test(trimmed)) {
      const n = Number(trimmed);
      return n < 1e12 ? n * 1000 : n;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function msToIstDay(ms) {
  if (!Number.isFinite(ms)) return "";
  return new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
}

function parseDateStringToDay(raw, refMs = null) {
  if (!raw) return "";
  const ms = tsValueToMs(raw);
  if (typeof raw !== "string" && ms) return msToIstDay(ms);
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const m = trimmed.match(/\b(\d{1,2})\s+([A-Za-z]{3})/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    const refDate = new Date((refMs || Date.now()) + 5.5 * 3600e3);
    let year = refDate.getUTCFullYear();
    const month = MONTHS[m[2].toLowerCase()];
    if (refMs && month < refDate.getUTCMonth() - 6) year += 1;
    return `${year}-${String(month + 1).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}`;
  }
  if (ms) return msToIstDay(ms);
  return "";
}

export function resolveBookedMs(order) {
  if (!order) return null;
  return (
    tsValueToMs(order.createdAt) ||
    tsValueToMs(order.orderTimestamp) ||
    tsValueToMs(order.orderDate) ||
    tsValueToMs(order.createdAtRaw) ||
    null
  );
}

export function resolvePickupDay(order) {
  if (!order) return "";
  const bookedMs = resolveBookedMs(order);
  const fromSched = parseDateStringToDay(order.scheduledPickupDate, bookedMs);
  if (fromSched) return fromSched;
  const fromPickup = parseDateStringToDay(order.pickupDate, bookedMs);
  if (fromPickup) return fromPickup;
  const fromPt = parseDateStringToDay(order.pickupTime, bookedMs);
  if (fromPt) return fromPt;
  const fromDate = parseDateStringToDay(order.date || order.orderDate, bookedMs);
  if (fromDate) return fromDate;
  return bookedMs ? msToIstDay(bookedMs) : "";
}

export function resolveDropDay(order) {
  if (!order) return "";
  const bookedMs = resolveBookedMs(order);
  const fromDrop = parseDateStringToDay(order.dropDate, bookedMs);
  if (fromDrop) return fromDrop;
  if (order.deliveryBy && typeof order.deliveryBy === "object") {
    const rawBy = order.deliveryBy.combined || order.deliveryBy.others || order.deliveryBy.shoes;
    const fromBy = parseDateStringToDay(rawBy, bookedMs);
    if (fromBy) return fromBy;
  }
  const fromDt = parseDateStringToDay(order.dropTime || order.deliveryTime || order.dropSlot, bookedMs);
  if (fromDt) return fromDt;
  return "";
}

function diffIstDays(olderDay, newerDay) {
  if (!olderDay || !newerDay) return 0;
  const a = Date.parse(`${olderDay}T12:00:00+05:30`);
  const b = Date.parse(`${newerDay}T12:00:00+05:30`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86400e3));
}

function normalizeHoldReason(order, bags = []) {
  if (!order) return "";
  const raw = String(
    order.holdReason ||
      order.deliveryHoldReason ||
      order.deliveryFailureReason ||
      order.delayReason ||
      "",
  )
    .trim()
    .toLowerCase();

  if (HOLD_SUB_REASONS[raw]) return raw;
  if (raw.includes("rider") && (raw.includes("den") || raw.includes("fail") || raw.includes("unavail"))) {
    return "rider_denied";
  }
  if (raw.includes("not at") || raw.includes("not avail") || raw.includes("unavailable")) {
    return "not_at_location";
  }
  if (raw.includes("no contact") || raw.includes("unreachable") || raw.includes("not pick")) {
    return "no_contact";
  }
  if (raw.includes("resched")) return "rescheduled";
  if (raw.includes("rewash")) return "rewash";
  if (raw.includes("denied") || raw.includes("refus")) return "customer_denied";

  if (order.riderDenied === true) return "rider_denied";
  if (order.isRewash === true || order.rewash === true) return "rewash";

  const zs = String(order.zoneStatus || "").trim().toLowerCase();
  if (zs === "rescheduled_return") return "rescheduled";

  if (order.deliveryDenied === true || order.customerDenied === true) {
    return "customer_denied";
  }

  if (order.deliverySkip?.at || order.pickupSkip?.at) {
    const skipReason = String(order.deliverySkip?.reason || order.pickupSkip?.reason || "").toLowerCase();
    if (skipReason.includes("no contact") || skipReason.includes("unreachable")) return "no_contact";
    if (skipReason.includes("resched")) return "rescheduled";
    return "not_at_location";
  }

  for (const b of bags || []) {
    if (String(b?.bag_stage || "").trim().toLowerCase() === "rescheduled_return") {
      return "rescheduled";
    }
  }

  return "";
}

export function resolveOrderPhase(order) {
  if (!order) return "pickup";
  const candidates = [order.rawStatus, order.status, order.trackingStatus, order.orderStatus, order.zoneStatus]
    .map((v) => String(v || "").toLowerCase().trim())
    .filter(Boolean);
  const raw = candidates[0] || "";
  const joined = candidates.join(" ");
  const norm = raw.replace(/_/g, " ");

  const isPartialOrder =
    candidates.some((c) => c.includes("partial")) ||
    order.partialDelivery === true ||
    (Array.isArray(order.partialDeliveries) && order.partialDeliveries.length > 0);
  const nonPartialTerminal =
    candidates.some((c) => !c.includes("partial") && (TERMINAL_ORDER_STATUSES.has(c) || TERMINAL_ORDER_STATUSES.has(c.replace(/_/g, " ")))) ||
    candidates.some((c) => !c.includes("partial") && /cancel|complet|archiv/.test(c));

  if (
    nonPartialTerminal ||
    (!isPartialOrder && /deliver/.test(joined))
  ) {
    if (joined.includes("ready for delivery") || joined.includes("delivery partner") || joined.includes("out for delivery")) {
      return "delivery";
    }
    if (
      candidates.some((c) => c === "delivered_at_next_door") ||
      candidates.some((c) => !c.includes("partial") && /\b(delivered|completed|cancelled|canceled|archived|abandoned|rejected|refunded)\b/.test(c))
    ) {
      return "terminal";
    }
  }

  if (
    order.partialDeliveryReady === true ||
    candidates.some((c) => DELIVERY_ORDER_STATUSES.has(c)) ||
    norm.includes("ready for delivery") ||
    norm.includes("delivery partner") ||
    norm.includes("out for delivery") ||
    norm.includes("rescheduled return") ||
    joined.includes("ready for delivery") ||
    joined.includes("out for delivery") ||
    joined.includes("delivery partner on the way")
  ) {
    return "delivery";
  }

  if (
    isPartialOrder ||
    candidates.some((c) => PROCESSING_ORDER_STATUSES.has(c)) ||
    /picked up|reached store|reached laundry|at store|processing|washing|drying|ironing|folding/.test(joined.replace(/_/g, " "))
  ) {
    return "processing";
  }

  return "pickup";
}

export function isTestLikeOrder(order) {
  if (!order) return false;
  if (order.isTest === true || order.isTestOrder === true || order.test === true) return true;
  const oid = String(order.id || order.orderId || "").toLowerCase();
  if (oid.startsWith("rider_tracking") || oid.includes("test_order")) return true;
  const name = String(order.userName || order.customerName || order.name || "").toLowerCase();
  const amt = Number(order.totalCost ?? order.amount ?? order.totalAmount ?? -1);
  if (name.includes("test order") || (amt === 1 && /test/i.test(String(order.service || order.orderType || name)))) {
    return true;
  }
  return false;
}

const DELAYED_CLEARED_BEFORE = "2026-11-17";

export function classifyOrderDelay(order, { bags = [], referenceDay = todayIstDay(), nowMs = Date.now() } = {}) {
  const bookedMs = resolveBookedMs(order);
  const pickupDay = resolvePickupDay(order);
  const dropDay = resolveDropDay(order);
  const phase = resolveOrderPhase(order);

  const base = {
    isDelayed: false,
    isOperationalDelay: false,
    isStuckLegacy: false,
    isWalkIn: isWalkInOrder(order),
    isCustomerHold: false,
    phase,
    category: "on_time",
    categoryLabel: "On Time",
    subReason: "",
    subReasonLabel: "",
    delayDays: 0,
    delayHours: 0,
    delayText: "",
    priorityRank: 5,
    priorityTier: "NORMAL",
    priorityLabel: "Normal",
    bookedMs,
    pickupDay,
    dropDay,
    isFutureStop: false,
  };

  if (
    !order ||
    order.deleted === true ||
    order.isDeleted === true ||
    order.archived === true ||
    isTestLikeOrder(order) ||
    isWalkInOrder(order) ||
    phase === "terminal"
  ) {
    return base;
  }

  const slaMs = tsValueToMs(order.slaDeadline);
  const todayRef = todayIstDay(nowMs);
  const effectiveNowMs =
    referenceDay === todayRef ? nowMs : Date.parse(`${referenceDay}T12:00:00+05:30`);
  const slaHours = order.ultraFastDelivery ? 24 : 48;
  const bookedDueMs = bookedMs ? bookedMs + slaHours * 3600e3 : null;
  const holdReason = normalizeHoldReason(order, bags);

  const isFuturePickup = phase === "pickup" && Boolean(pickupDay && pickupDay > referenceDay);
  const isFutureDelivery =
    (phase === "delivery" || phase === "processing") &&
    Boolean(dropDay && dropDay > referenceDay);

  if (holdReason) {
    const targetDay = phase === "pickup" ? pickupDay : dropDay || pickupDay;
    const delayDays = targetDay && targetDay < referenceDay ? diffIstDays(targetDay, referenceDay) : 0;
    const subReasonLabel = HOLD_SUB_REASONS[holdReason] || "Customer Hold";
    return {
      ...base,
      isDelayed: false,
      isOperationalDelay: false,
      isCustomerHold: true,
      category: "customer_delay",
      categoryLabel: "Customer Hold",
      subReason: holdReason,
      subReasonLabel,
      delayDays,
      delayHours: delayDays * 24,
      delayText: `Customer Hold · ${subReasonLabel}${delayDays >= 1 ? ` (${delayDays}d)` : ""}`,
      priorityRank: 4,
      priorityTier: "HOLD",
      priorityLabel: `Hold · ${subReasonLabel}`,
      isFutureStop: isFuturePickup || isFutureDelivery,
    };
  }

  if (isFuturePickup || isFutureDelivery) {
    return {
      ...base,
      isFutureStop: true,
    };
  }

  if (phase === "pickup") {
    const pastPickupDay = Boolean(pickupDay && pickupDay < referenceDay);
    const pastSlaBeforePickup = Boolean(!pickupDay && slaMs && effectiveNowMs > slaMs);
    if (pastPickupDay || pastSlaBeforePickup) {
      const delayDays = pastPickupDay ? Math.max(1, diffIstDays(pickupDay, referenceDay)) : 0;
      const delayHours = slaMs && effectiveNowMs > slaMs
        ? Math.max(1, Math.floor((effectiveNowMs - slaMs) / 3600e3))
        : delayDays * 24;
      const isLegacyCutoff = Boolean(pickupDay && pickupDay < DELAYED_CLEARED_BEFORE);
      const isStuckLegacy = isLegacyCutoff || delayDays >= 3 || delayHours >= 72;
      const dayWord = delayDays === 1 ? "day" : "days";
      return {
        ...base,
        isDelayed: true,
        isOperationalDelay: !isStuckLegacy,
        isStuckLegacy,
        category: "pickup_delay",
        categoryLabel: "Pickup Delay",
        delayDays,
        delayHours,
        delayText: delayDays >= 1 ? `Pickup delayed by ${delayDays} ${dayWord}` : `Pickup delayed by ${delayHours}h`,
        priorityRank: isStuckLegacy ? 3 : 1,
        priorityTier: isStuckLegacy ? "LEGACY" : "P0",
        priorityLabel: isStuckLegacy ? "Stuck / Legacy (>3d)" : "P0 · Urgent Pickup",
      };
    }
    return base;
  }

  if (phase === "processing") {
    const pastDropDay = Boolean(dropDay && dropDay < referenceDay);
    const pastSla = Boolean(!dropDay && slaMs && effectiveNowMs > slaMs);
    const pastBookedSla = Boolean(!dropDay && !slaMs && bookedDueMs && effectiveNowMs > bookedDueMs);
    if (pastDropDay || pastSla || pastBookedSla) {
      let delayDays = 0;
      let delayHours = 0;
      if (pastDropDay) {
        delayDays = Math.max(1, diffIstDays(dropDay, referenceDay));
        delayHours = delayDays * 24;
      } else {
        const dueMs = pastSla ? slaMs : bookedDueMs;
        delayHours = Math.max(1, Math.floor((effectiveNowMs - dueMs) / 3600e3));
        delayDays = delayHours >= 24 ? Math.floor(delayHours / 24) : 0;
      }
      const isLegacyCutoff = Boolean((dropDay || pickupDay) && (dropDay || pickupDay) < DELAYED_CLEARED_BEFORE);
      const isStuckLegacy = isLegacyCutoff || delayDays >= 3 || delayHours >= 72;
      const dayWord = delayDays === 1 ? "day" : "days";
      return {
        ...base,
        isDelayed: true,
        isOperationalDelay: !isStuckLegacy,
        isStuckLegacy,
        category: "processing_delay",
        categoryLabel: "Processing Delay",
        delayDays,
        delayHours,
        delayText: delayDays >= 1 ? `Processing delayed by ${delayDays} ${dayWord}` : `Processing delayed by ${delayHours}h`,
        priorityRank: isStuckLegacy ? 3 : 2,
        priorityTier: isStuckLegacy ? "LEGACY" : delayDays >= 2 ? "P0" : "P1",
        priorityLabel: isStuckLegacy ? "Stuck / Legacy (>3d)" : delayDays >= 2 ? "P0 · Critical Processing" : "P1 · High Processing",
      };
    }
    return base;
  }

  if (phase === "delivery") {
    const pastDropDay = Boolean(dropDay && dropDay < referenceDay);
    const pastSla = Boolean(!dropDay && slaMs && effectiveNowMs > slaMs);
    if (pastDropDay || pastSla) {
      let delayDays = 0;
      let delayHours = 0;
      if (pastDropDay) {
        delayDays = Math.max(1, diffIstDays(dropDay, referenceDay));
        delayHours = delayDays * 24;
      } else {
        delayHours = Math.max(1, Math.floor((effectiveNowMs - slaMs) / 3600e3));
        delayDays = delayHours >= 24 ? Math.floor(delayHours / 24) : 0;
      }
      const isLegacyCutoff = Boolean((dropDay || pickupDay) && (dropDay || pickupDay) < DELAYED_CLEARED_BEFORE);
      const isStuckLegacy = isLegacyCutoff || delayDays >= 3 || delayHours >= 72;
      const dayWord = delayDays === 1 ? "day" : "days";
      return {
        ...base,
        isDelayed: true,
        isOperationalDelay: !isStuckLegacy,
        isStuckLegacy,
        category: "delivery_delay",
        categoryLabel: "Delivery Delay",
        delayDays,
        delayHours,
        delayText: delayDays >= 1 ? `Delivery delayed by ${delayDays} ${dayWord}` : `Delivery delayed by ${delayHours}h`,
        priorityRank: 3,
        priorityTier: isStuckLegacy ? "LEGACY" : delayDays >= 2 ? "P0" : "P1",
        priorityLabel: isStuckLegacy ? "Stuck / Legacy (>3d)" : delayDays >= 2 ? "P0 · Critical Delivery" : "P1 · High Delivery",
      };
    }
  }

  return base;
}

export function compareDelayedOrders(a, b) {
  const da = a?.delayInfo || a;
  const db = b?.delayInfo || b;
  const rankDiff = (da?.priorityRank ?? 5) - (db?.priorityRank ?? 5);
  if (rankDiff !== 0) return rankDiff;
  const dayDiff = (db?.delayDays ?? 0) - (da?.delayDays ?? 0);
  if (dayDiff !== 0) return dayDiff;
  const hrDiff = (db?.delayHours ?? 0) - (da?.delayHours ?? 0);
  if (hrDiff !== 0) return hrDiff;
  return (da?.bookedMs ?? Number.MAX_SAFE_INTEGER) - (db?.bookedMs ?? Number.MAX_SAFE_INTEGER);
}

export function formatShortIstDate(dayStr) {
  if (!dayStr) return "—";
  const d = new Date(`${dayStr}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return String(dayStr);
  return d.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  });
}

export function formatShortIstDateTime(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: false,
  });
}

export function evaluateStaleRackBag(bag, linkedOrder = null, { referenceDay = todayIstDay(), nowMs = Date.now() } = {}) {
  const empty = {
    isStale: false,
    dwellHours: 0,
    dwellLabel: "",
    isDeliveryRack: false,
    exemptReason: "",
    warningText: "",
  };
  if (!bag || bag.retired_legacy_bag) return empty;
  const slotId = String(bag.slot_id || bag.slotId || "").trim().toUpperCase();
  if (!slotId || slotId === "CR1" || slotId === "CR2") return empty;
  const status = String(bag.status || "").toLowerCase().trim();
  if ((status === "unassigned" || status === "free" || status === "empty") && !bag.current_order_id) {
    return empty;
  }

  const placedMs =
    tsValueToMs(bag.slot_placed_at) ||
    tsValueToMs(bag.stage_updated_at) ||
    tsValueToMs(bag.last_scanned_at) ||
    tsValueToMs(bag.updated_at) ||
    tsValueToMs(bag.assigned_at);

  if (!placedMs) return empty;
  const elapsedMs = Math.max(0, nowMs - placedMs);
  const dwellHours = elapsedMs / 3600e3;
  const wholeH = Math.floor(dwellHours);
  const remM = Math.floor((elapsedMs % 3600e3) / 60000);
  const dwellLabel = wholeH >= 48
    ? `${Math.floor(wholeH / 24)}d ${wholeH % 24}h`
    : wholeH >= 1
      ? `${wholeH}h ${remM}m`
      : `${remM}m`;

  const rackCode = slotId[0] || "";
  const bagStage = String(bag.bag_stage || "").toLowerCase().trim();
  const isDeliveryRack = ["G", "H", "I", "J"].includes(rackCode) || bagStage === "ready_for_dispatch";

  if (!isDeliveryRack) {
    if (dwellHours >= 24) {
      return {
        isStale: true,
        dwellHours,
        dwellLabel,
        isDeliveryRack: false,
        exemptReason: "",
        warningText: `Sitting on ${slotId} for ${dwellLabel}`,
      };
    }
    return { ...empty, dwellHours, dwellLabel, isDeliveryRack: false };
  }

  const holdReason = normalizeHoldReason(linkedOrder, [bag]);
  const dropDay = linkedOrder ? resolveDropDay(linkedOrder) : "";
  const isRescheduledOrHold =
    Boolean(holdReason) ||
    bagStage === "rescheduled_return" ||
    linkedOrder?.deliveryDenied === true ||
    linkedOrder?.customerDenied === true ||
    String(linkedOrder?.zoneStatus || "").toLowerCase().trim() === "rescheduled_return";
  const isFutureDrop = Boolean(dropDay && dropDay > referenceDay);

  if (isRescheduledOrHold || isFutureDrop) {
    return {
      isStale: false,
      dwellHours,
      dwellLabel,
      isDeliveryRack: true,
      exemptReason: isRescheduledOrHold ? "Rescheduled / Customer Hold" : "Future Delivery Date",
      warningText: "",
    };
  }

  if (dwellHours >= 24) {
    return {
      isStale: true,
      dwellHours,
      dwellLabel,
      isDeliveryRack: true,
      exemptReason: "",
      warningText: `On delivery rack ${slotId} >24h (${dwellLabel})`,
    };
  }

  return { ...empty, dwellHours, dwellLabel, isDeliveryRack: true };
}
