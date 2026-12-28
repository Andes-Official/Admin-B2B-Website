/**
 * Pure daily operations aggregation engine for the Admin & Developer Checklist page.
 *
 * Every date comparison uses India Standard Time (Asia/Kolkata, UTC+05:30).
 * Business / B2B orders are deliberately excluded from Pillar 1 individual order metrics.
 * Unintegrated channels (e.g. Zoho Payments, Direct UPI auto-feed, consumable logging)
 * return transparent flags so the UI never displays fabricated values.
 */

import { isB2C } from "../hooks/useOpsDashboard";
import {
  classifyOrderDelay,
  evaluateStaleRackBag,
  resolveBookedMs,
  resolveDropDay,
  resolveOrderPhase,
  resolvePickupDay,
  todayIstDay,
  tsValueToMs,
} from "./delayClassification";
import { resolvePaymentInfo } from "./orderNormalization";
import {
  bagDisplayCode,
  bagIsInCirculation,
  isTerminalOrderStatus,
  resolveEffectiveBagLane,
} from "./darkStore";
import { calculateDailyCost, isThursday } from "./salaryEngine";

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const DAY_MS = 86400 * 1000;
const PASS_SLA_MS = 120 * 60 * 1000; // 120 minutes for Andes Pass customers
const STANDARD_SLA_HOURS = 48;
const INSTANT_SLA_HOURS = 24;

const TERMINAL_LEG_STATUSES = new Set([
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

const IN_STORE_LEG_STATUSES = new Set([
  "order picked up",
  "picked up",
  "picked_up",
  "reached store",
  "reached_store",
  "reached laundry facility",
  "reached_laundry",
  "at_store",
  "in_store",
  "store_intake",
  "tagging intake",
  "sorting pre-wash",
  "washing",
  "drying",
  "ironing",
  "folding",
  "packing",
  "processing",
]);

function getActiveOrderLeg(order) {
  if (!order || order.deleted === true || order.isDeleted === true || order.archived === true) {
    return null;
  }
  const st = String(order.rawStatus || order.status || order.zoneStatus || "")
    .toLowerCase()
    .trim();
  if (TERMINAL_LEG_STATUSES.has(st) || isTerminalOrderStatus(st)) return null;
  if (IN_STORE_LEG_STATUSES.has(st)) return null;
  if (
    st.includes("ready for delivery") ||
    st.includes("out for delivery") ||
    st.includes("delivery partner")
  ) {
    return "delivery";
  }
  return "pickup";
}

function getActiveRiderId(order) {
  const leg = getActiveOrderLeg(order);
  if (!leg) return "";
  if (leg === "delivery") {
    return String(order.deliveryRiderId || order.riderId || "").trim();
  }
  return String(order.riderId || order.pickupRiderId || "").trim();
}

export function msToIstDay(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function shiftIstDay(dayStr, deltaDays) {
  const baseMs = Date.parse(`${dayStr}T12:00:00+05:30`);
  if (!Number.isFinite(baseMs)) return dayStr;
  return msToIstDay(baseMs + deltaDays * DAY_MS);
}

export function formatDayShort(dayStr) {
  if (!dayStr) return "";
  const d = new Date(`${dayStr}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return dayStr;
  return d.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  });
}

function lower(v) {
  return String(v || "").trim().toLowerCase();
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function normalizePhone10(val) {
  const digits = String(val || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function safeOrderNumber(order) {
  const raw = order?.globalOrderNumber ?? order?.orderNumber ?? order?.order_id;
  if (raw != null && String(raw).trim()) return String(raw).trim().replace(/^#/, "");
  const id = String(order?.id || "").trim();
  return id.length > 8 ? id.slice(-6).toUpperCase() : id || "—";
}

function safeCustomerName(order) {
  const raw = order?.customerName || order?.userName || order?.name || "";
  return typeof raw === "string" && raw.trim() ? raw.trim() : "Customer";
}

function safeCustomerPhone(order) {
  return String(
    order?.customerNumber || order?.userMobile || order?.userPhone || order?.phoneNumber || order?.phone || ""
  ).trim();
}

function safeAmount(order) {
  const n = Number(order?.amount ?? order?.totalCost ?? order?.totalAmount ?? order?.finalAmount ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function safePayableAmount(order) {
  const total = safeAmount(order);
  const walletUsed = Number(order?.walletAmountUsed || 0);
  if (total > 0 && walletUsed >= total) return 0;
  return Math.max(0, total - (Number.isFinite(walletUsed) && walletUsed > 0 ? walletUsed : 0));
}

function safeItemsCount(order) {
  const n = Number(order?.items ?? order?.clothesCount ?? order?.totalItems ?? order?.clothes ?? 0);
  if (Number.isFinite(n) && n > 0) return n;
  if (Array.isArray(order?.serviceBreakdown)) {
    return order.serviceBreakdown.reduce((sum, l) => sum + (Number(l?.quantity) || 0), 0);
  }
  return 0;
}

function safeWeightKg(order) {
  const n = Number(order?.weight ?? order?.clothesWeightKg ?? order?.riderRecordedWeightKg ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function isOrderCancelled(order) {
  if (!order) return false;
  const st = lower(order.rawStatus || order.status || order.orderStatus);
  return (
    order.status === "Cancelled" ||
    st === "cancelled" ||
    st === "canceled" ||
    st === "rejected" ||
    st === "refunded"
  );
}

function isOrderDelivered(order) {
  if (!order || isOrderCancelled(order)) return false;
  const st = lower(order.rawStatus || order.status || order.orderStatus);
  return (
    order.status === "Delivered" ||
    order.status === "Completed" ||
    st === "delivered" ||
    st === "delivered_at_next_door" ||
    st === "completed" ||
    Boolean(tsValueToMs(order.deliveredAt || order.deliveryOtpVerifiedAt || order.completedAt))
  );
}

function getZoneTimeMs(order, matchKeys = []) {
  const zt = order?.zoneTimes;
  if (!zt || typeof zt !== "object") return null;
  for (const [k, v] of Object.entries(zt)) {
    const kl = lower(k);
    if (matchKeys.some((mk) => kl.includes(mk))) {
      const ms = tsValueToMs(v);
      if (ms) return ms;
    }
  }
  return null;
}

function resolvePickupCompletedMs(order) {
  return (
    tsValueToMs(order?.pickupOtpVerifiedAt) ||
    tsValueToMs(order?.pickedUpAt) ||
    tsValueToMs(order?.pickupCompletedAt) ||
    getZoneTimeMs(order, ["order picked up", "picked up", "picked_up"]) ||
    null
  );
}

function resolveReachedStoreMs(order) {
  return (
    tsValueToMs(order?.reachedStoreAt) ||
    tsValueToMs(order?.storeIntakeAt) ||
    tsValueToMs(order?.atStoreAt) ||
    getZoneTimeMs(order, ["reached laundry facility", "reached store", "reached_store", "tagging intake"]) ||
    null
  );
}

function resolveProcessedMs(order) {
  return (
    tsValueToMs(order?.readyForDeliveryAt) ||
    getZoneTimeMs(order, ["ready for delivery", "packing"]) ||
    tsValueToMs(order?.deliveredAt) ||
    tsValueToMs(order?.deliveryOtpVerifiedAt) ||
    tsValueToMs(order?.completedAt) ||
    null
  );
}

function resolveDeliveredMs(order) {
  return (
    tsValueToMs(order?.deliveredAt) ||
    tsValueToMs(order?.deliveryOtpVerifiedAt) ||
    tsValueToMs(order?.completedAt) ||
    getZoneTimeMs(order, ["delivered", "completed"]) ||
    null
  );
}

function resolveCancelledMs(order) {
  return (
    tsValueToMs(order?.cancelledAt) ||
    tsValueToMs(order?.canceledAt) ||
    tsValueToMs(order?.cancelled_at) ||
    tsValueToMs(order?.updatedAtRaw) ||
    tsValueToMs(order?.updatedAt) ||
    resolveBookedMs(order) ||
    null
  );
}

function resolveCancelReason(order) {
  const candidates = [
    order?.cancellationReason,
    order?.cancelReason,
    order?.cancelledReason,
    order?.cancellation_reason,
    order?.cancel_reason,
    order?.cancellationReasonCode,
    order?.holdReason,
    order?.rejectionReason,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim().replaceAll("_", " ");
  }
  return "No reason recorded";
}

function resolveOrderPaymentMs(order, payInfo) {
  return (
    tsValueToMs(payInfo?.paymentRecordedAt) ||
    tsValueToMs(order?.paymentData?.paidAt) ||
    tsValueToMs(order?.paymentData?.verifiedAt) ||
    tsValueToMs(order?.paidAt) ||
    resolveDeliveredMs(order) ||
    resolveBookedMs(order) ||
    null
  );
}

function hasPickupCompleted(order) {
  if (!order || isOrderCancelled(order)) return false;
  if (order.pickupOtpVerified === true || Boolean(resolvePickupCompletedMs(order))) return true;
  const phase = resolveOrderPhase(order);
  return phase === "processing" || phase === "delivery" || phase === "terminal";
}

function isPickupMissedOrRescheduled(order) {
  if (!order || isOrderCancelled(order)) return false;
  if (order.isRescheduled === true || Number(order.rescheduleCount || 0) > 0) return true;
  if (order.pickupSkip?.at || order.pickupDenied === true) return true;
  const hold = lower(order.holdReason || order.delayReason || "");
  if (["rescheduled", "not_at_location", "no_contact"].includes(hold)) return true;
  return false;
}

function isDeliveryFailedOrHeld(order) {
  if (!order || isOrderCancelled(order)) return false;
  if (
    order.deliveryDenied === true ||
    order.customerDenied === true ||
    order.riderDenied === true ||
    order.deliverySkip?.at
  ) {
    return true;
  }
  const zs = lower(order.zoneStatus || "");
  if (zs === "rescheduled_return") return true;
  const hold = lower(order.deliveryHoldReason || order.deliveryFailureReason || "");
  return Boolean(hold);
}

function extractOrderReview(order) {
  if (!order) return null;
  const reviewObj = order.review && typeof order.review === "object" ? order.review : null;
  const ratingObj = order.rating && typeof order.rating === "object" ? order.rating : null;
  const rawStars =
    reviewObj?.rating ??
    reviewObj?.stars ??
    ratingObj?.rating ??
    ratingObj?.stars ??
    (typeof order.rating === "number" || typeof order.rating === "string" ? order.rating : null);
  const stars = Number(rawStars);
  if (!Number.isFinite(stars) || stars <= 0 || stars > 5) return null;
  const comment =
    typeof order.review === "string"
      ? order.review.trim()
      : String(
          reviewObj?.description ||
            reviewObj?.comment ||
            reviewObj?.text ||
            ratingObj?.description ||
            ratingObj?.comment ||
            ratingObj?.text ||
            ""
        ).trim();
  const ratedMs =
    tsValueToMs(reviewObj?.createdAt || reviewObj?.ratedAt || ratingObj?.createdAt || order.ratedAt) ||
    resolveDeliveredMs(order) ||
    resolveBookedMs(order);
  return { stars, comment, ratedMs };
}

function isIssueItem(doc) {
  return Boolean(doc && (doc.category === "ISSUES" || doc.type === "issue"));
}

function isIssueResolved(issue) {
  if (!issue) return false;
  const rs = lower(issue.resolveStatus);
  const st = lower(issue.status);
  return rs === "resolved" || rs === "closed" || st === "resolved" || st === "closed";
}

function isB2cIssue(issue) {
  if (!issue) return false;
  if (issue.source === "manager_issues") {
    return lower(issue.scope) === "b2c" || !issue.scope;
  }
  return true;
}

function classifyIssueArea(issue) {
  const hay = lower(`${issue?.issueType || ""} ${issue?.service || ""} ${issue?.description || ""} ${issue?.title || ""}`);
  if (/(missing|lost|not found|shortage|fewer)/.test(hay)) {
    return { key: "missing", label: "Missing Clothes" };
  }
  if (/(bill|payment|charge|overcharg|price|invoice|refund|wallet|coupon|weight mismatch|weight dispute)/.test(hay)) {
    return { key: "billing", label: "Billing Problems" };
  }
  if (/(late|delay|pickup|delivery|time|slot|slow|pending|not picked|not delivered)/.test(hay)) {
    return { key: "late", label: "Late Pickup / Delivery" };
  }
  if (/(quality|stain|wash|iron|damage|torn|shrink|bleed|smell|odor|colour|color|wrong cloth|mixed|wrong tag|rewash)/.test(hay)) {
    return { key: "quality", label: "Quality Issues" };
  }
  return { key: "other", label: "Other" };
}

function isMissingMixedDamagedIssue(issue) {
  const hay = lower(`${issue?.issueType || ""} ${issue?.service || ""} ${issue?.description || ""} ${issue?.title || ""}`);
  return /(missing|lost|mixed|wrong cloth|wrong tag|damag|torn|ripped|burn|hole|stain damage|bleed|shrink)/.test(hay);
}

function isRewashQualityIssue(issue) {
  const hay = lower(`${issue?.issueType || ""} ${issue?.service || ""} ${issue?.description || ""} ${issue?.title || ""}`);
  return /(rewash|re-wash|reiron|re-iron|re-press|poor washing|stain|quality)/.test(hay);
}

function isInternalSubscriber(s) {
  if (!s) return false;
  if (typeof s.isInternal === "boolean") return s.isInternal;
  const pid = lower(s.planId);
  if (pid === "soc_employee_benefit" || pid.startsWith("emp_")) return true;
  if (/\[Dev Tier Test\]/i.test(String(s.note || ""))) return true;
  const email = lower(s.email);
  if (email.endsWith("@andes.co.in") || email.startsWith("andesrider")) return true;
  const name = String(s.name || "").trim();
  if (/^(andes\s*test|testing|test\b|koii)$/i.test(name)) return true;
  return Number(s.amount) === 1;
}

function isRiderRoleWorker(worker) {
  const role = lower(worker?.role || "");
  return /(rider|pickup|delivery|driver)/.test(role);
}

function isActiveRiderAccount(rider) {
  if (!rider) return false;
  if (rider.removedAt || rider.isActive === false || (rider.isActive === undefined && rider.active === false)) {
    return false;
  }
  const role = lower(rider.role || "rider");
  return role !== "admin" && role !== "ridermanager";
}

function safeExpenseDay(exp) {
  if (!exp) return "";
  if (typeof exp.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(exp.date.trim())) {
    return exp.date.trim().slice(0, 10);
  }
  const ms = tsValueToMs(exp.date || exp.createdAt || exp.timestamp);
  return ms ? msToIstDay(ms) : "";
}

function classifyExpenseBucket(exp) {
  const cat = lower(exp?.category || "");
  const desc = lower(`${exp?.description || ""} ${exp?.payee || ""} ${exp?.title || ""}`);
  if (cat.includes("rider") || /(rider|petrol|fuel|ev charg|payout|delivery partner)/.test(desc)) {
    return "rider_payout";
  }
  if (cat.includes("worker") || cat.includes("salary") || cat.includes("team member")) {
    return "worker_salary";
  }
  if (
    cat.includes("packaging") ||
    cat.includes("purchase things for dark store") ||
    /(detergent|chemical|softener|bleach|starch|polybag|packaging|wrap|solvent|soap|consumable)/.test(desc)
  ) {
    return "consumables";
  }
  if (
    cat.includes("dark store opex") ||
    cat.includes("out of the box") ||
    cat === "other" ||
    /(repair|petty|tea|water|electric|bulb|plumb|maint|misc|small expense)/.test(desc)
  ) {
    return "small_repairs";
  }
  return "other";
}

function isOrderRefundedOnDay(order, dayStr) {
  const totalRefund =
    (Number(order?.walletRefund) || 0) +
    (Number(order?.phonepeRefund) || 0) +
    (Number(order?.zohoRefund) || 0) +
    (Number(order?.refundAmount) || 0);
  if (!(totalRefund > 0)) return 0;
  const refMs =
    tsValueToMs(order?.refundedAt || order?.walletRefundedAt || order?.phonepeRefundedAt || order?.zohoRefundedAt) ||
    resolveCancelledMs(order);
  if (refMs && msToIstDay(refMs) === dayStr) {
    return totalRefund;
  }
  return 0;
}

function extractOrderLaneLabel(order, bagsForOrder = []) {
  if (bagsForOrder.length > 0) {
    const lane = resolveEffectiveBagLane(bagsForOrder[0], order);
    return lane;
  }
  const s = lower(`${order?.service || ""} ${order?.serviceBreakdownSummary || ""}`);
  if (s.includes("dry")) return "dry_clean";
  if (s.includes("shoe") || s.includes("sneaker") || s.includes("loafer")) return "shoes";
  if (s.includes("wash") && s.includes("iron")) return "wash_iron";
  if (s.includes("iron") || s.includes("steam")) return "iron_only";
  return "wash_fold";
}

const LANE_LABELS = {
  wash_fold: "Wash & Fold",
  wash_iron: "Wash & Iron",
  iron_only: "Iron Only",
  dry_clean: "Dry Clean",
  shoes: "Shoes & Bags",
};

export function computeDailyChecklistMetrics({
  selectedDate = todayIstDay(),
  nowMs = Date.now(),
  orders = [],
  bags = [],
  bagHistory = [],
  riders = [],
  riderShifts = [],
  expenses = [],
  salaryWorkers = [],
  salaryAttendance = [],
  salaryPayments = [],
  subscribers = [],
  passHolders = [],
  manualActivations = [],
} = {}) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(selectedDate || ""))
    ? String(selectedDate)
    : todayIstDay(nowMs);
  const isToday = day === todayIstDay(nowMs);

  // Filter individual B2C customer orders only (explicitly exclude business/B2B, tracking, abandoned, deleted).
  const b2cOrders = (orders || []).filter((o) => {
    if (!o || o.isDeleted === true || o.deleted === true || o.archived === true) return false;
    if (isIssueItem(o)) return false;
    return isB2C(o);
  });

  const orderById = new Map();
  for (const o of b2cOrders) {
    orderById.set(String(o.id), o);
    if (o.canonicalOrderId) orderById.set(String(o.canonicalOrderId), o);
    if (o.orderId) orderById.set(String(o.orderId), o);
    if (o.globalOrderNumber) orderById.set(String(o.globalOrderNumber), o);
  }

  // Active bags index
  const activeBags = (bags || []).filter((b) => bagIsInCirculation(b));
  const bagsByOrderId = new Map();
  for (const b of activeBags) {
    const oid = String(b.current_order_id || b.order_id || "").trim();
    if (!oid) continue;
    if (!bagsByOrderId.has(oid)) bagsByOrderId.set(oid, []);
    bagsByOrderId.get(oid).push(b);
  }

  // Attendance lookup map for salary engine
  const attendanceMap = new Map();
  for (const rec of salaryAttendance || []) {
    if (rec?.workerId && rec?.date) {
      attendanceMap.set(`${rec.workerId}_${rec.date}`, rec);
    }
  }

  // Build Andes Pass holder lookup (UID + 10-digit phone)
  const passLookupUids = new Set();
  const passLookupPhones = new Set();
  for (const h of passHolders || []) {
    if (!h) continue;
    if (h.uid) passLookupUids.add(String(h.uid));
    const p10 = normalizePhone10(h.phone || h.mobile);
    if (p10.length === 10) passLookupPhones.add(p10);
  }

  const isPassCustomer = (entity) => {
    if (!entity) return false;
    if (entity.passApplied === true || entity.andesPassApplied === true) return true;
    const uid = String(entity.userId || entity.uid || "").trim();
    if (uid && passLookupUids.has(uid)) return true;
    const p10 = normalizePhone10(entity.customerNumber || entity.userMobile || entity.phone);
    if (p10.length === 10 && passLookupPhones.has(p10)) return true;
    return false;
  };

  // Pre-compute delay classification once per B2C order
  const delayById = new Map();
  for (const o of b2cOrders) {
    const linkedBags = bagsByOrderId.get(String(o.id)) || [];
    delayById.set(
      String(o.id),
      classifyOrderDelay(o, { bags: linkedBags, referenceDay: day, nowMs })
    );
  }

  // Helper to compute pickup/delivery/booking stats for any given day (used for selectedDate + 7d trend)
  const computeOrderDaySlice = (targetDay) => {
    let pickupsPlanned = 0;
    let pickupsCompleted = 0;
    let pickupsOnTime = 0;
    let pickupsDelayed = 0;
    let pickupsMissedOrRescheduled = 0;

    let deliveriesPlanned = 0;
    let deliveriesCompleted = 0;
    let deliveriesOnTime = 0;
    let deliveriesDelayedOrFailed = 0;

    let bookedCount = 0;
    let bookedValue = 0;
    const cancelledList = [];

    for (const o of b2cOrders) {
      const bookedMs = resolveBookedMs(o);
      const bookedDay = bookedMs ? msToIstDay(bookedMs) : (o.date || "");
      const pickupDay = resolvePickupDay(o);
      const dropDay = resolveDropDay(o);
      const cancelled = isOrderCancelled(o);
      const delivered = isOrderDelivered(o);
      const pickedUp = hasPickupCompleted(o);
      const pickupDoneMs = resolvePickupCompletedMs(o);
      const pickupDoneDay = pickupDoneMs ? msToIstDay(pickupDoneMs) : "";
      const deliveredMs = resolveDeliveredMs(o);
      const deliveredDay = deliveredMs ? msToIstDay(deliveredMs) : "";
      const delayInfo = delayById.get(String(o.id));

      if (!cancelled && bookedDay === targetDay) {
        bookedCount += 1;
        bookedValue += safeAmount(o);
      }

      if (cancelled) {
        const cMs = resolveCancelledMs(o);
        const cDay = cMs ? msToIstDay(cMs) : bookedDay;
        if (cDay === targetDay) {
          cancelledList.push({
            id: String(o.id),
            orderNumber: safeOrderNumber(o),
            customerName: safeCustomerName(o),
            amount: round2(safeAmount(o)),
            reason: resolveCancelReason(o),
            cancelledAtMs: cMs,
          });
        }
        continue;
      }

      // Pickups
      const isPickupForDay = pickupDay === targetDay;
      if (isPickupForDay) {
        pickupsPlanned += 1;
        if (pickedUp) {
          pickupsCompleted += 1;
          if (!pickupDoneDay || pickupDoneDay <= pickupDay) {
            pickupsOnTime += 1;
          } else {
            pickupsDelayed += 1;
          }
        } else if (delayInfo?.category === "pickup_delay") {
          pickupsDelayed += 1;
        }
        if (isPickupMissedOrRescheduled(o)) {
          pickupsMissedOrRescheduled += 1;
        }
      } else if (targetDay === day && delayInfo?.category === "pickup_delay") {
        pickupsDelayed += 1;
      }

      // Deliveries
      const isDeliveryForDay = dropDay === targetDay || (delivered && deliveredDay === targetDay);
      if (isDeliveryForDay) {
        deliveriesPlanned += 1;
        if (delivered) {
          deliveriesCompleted += 1;
          const slaMs = tsValueToMs(o.slaDeadline);
          const onTimeByDay = !dropDay || !deliveredDay || deliveredDay <= dropDay;
          const onTimeBySla = !slaMs || !deliveredMs || deliveredMs <= slaMs;
          if (onTimeByDay && onTimeBySla) {
            deliveriesOnTime += 1;
          } else {
            deliveriesDelayedOrFailed += 1;
          }
        } else if (delayInfo?.category === "delivery_delay" || isDeliveryFailedOrHeld(o)) {
          deliveriesDelayedOrFailed += 1;
        }
      } else if (targetDay === day && (delayInfo?.category === "delivery_delay" || (resolveOrderPhase(o) === "delivery" && isDeliveryFailedOrHeld(o)))) {
        deliveriesDelayedOrFailed += 1;
      }
    }

    return {
      pickupsPlanned,
      pickupsCompleted,
      pickupsOnTime,
      pickupsDelayed,
      pickupsMissedOrRescheduled,
      deliveriesPlanned,
      deliveriesCompleted,
      deliveriesOnTime,
      deliveriesDelayedOrFailed,
      bookedCount,
      bookedValue: round2(bookedValue),
      cancelledList,
    };
  };

  const todaySlice = computeOrderDaySlice(day);

  // Dark store received today (zoneTimes or bagHistory intake on selectedDate)
  const receivedOrderIds = new Set();
  for (const o of b2cOrders) {
    if (isOrderCancelled(o)) continue;
    const rMs = resolveReachedStoreMs(o);
    if (rMs && msToIstDay(rMs) === day) {
      receivedOrderIds.add(String(o.id));
    }
  }
  const bagsHandledSet = new Set();
  for (const ev of bagHistory || []) {
    const evMs = tsValueToMs(ev?.timestamp || ev?.at || ev?.createdAt);
    if (evMs && msToIstDay(evMs) !== day) continue;
    if (ev?.bag_id || ev?.bagId) bagsHandledSet.add(String(ev.bag_id || ev.bagId));
    const st = lower(ev?.new_stage || ev?.stage || ev?.bag_stage || ev?.action);
    const oid = String(ev?.order_id || ev?.orderId || "").trim();
    if (oid && (st.includes("at_store_intake") || st.includes("intake"))) {
      receivedOrderIds.add(oid);
    }
  }

  // Dark store live rack / stage pipeline
  let onRacksWaiting = 0;
  let inWashingDrying = 0;
  let inIroningFolding = 0;
  let inDryCleaning = 0;
  let readyOnRackForDispatch = 0;
  const stuckOrders = [];
  const countedOrderIdsInStore = new Set();
  const countedOrderIdsReady = new Set();

  for (const b of activeBags) {
    const oid = String(b.current_order_id || b.order_id || "").trim();
    const order = oid ? orderById.get(oid) || null : null;
    if (order && (isOrderCancelled(order) || isOrderDelivered(order))) continue;

    const stage = lower(b.bag_stage || "");
    const slotId = String(b.slot_id || b.slotId || "").trim().toUpperCase();
    const rackCode = slotId[0] || "";
    const lane = resolveEffectiveBagLane(b, order);

    if (stage === "ready_for_dispatch" || (["G", "H", "I", "J"].includes(rackCode) && stage !== "out_for_delivery")) {
      readyOnRackForDispatch += 1;
      if (oid) countedOrderIdsReady.add(oid);
    } else if (stage === "at_store_intake" || stage === "ready_for_finishing") {
      onRacksWaiting += 1;
      if (oid) countedOrderIdsInStore.add(oid);
    } else if (stage === "pre_treating" || (lane === "dry_clean" && stage !== "out_for_delivery" && stage !== "picked_up")) {
      inDryCleaning += 1;
      if (oid) countedOrderIdsInStore.add(oid);
    } else if (stage === "in_wash_dry" || stage === "sun_drying") {
      inWashingDrying += 1;
      if (oid) countedOrderIdsInStore.add(oid);
    } else if (stage === "in_finishing") {
      inIroningFolding += 1;
      if (oid) countedOrderIdsInStore.add(oid);
    }

    const stale = evaluateStaleRackBag(b, order, { referenceDay: day, nowMs });
    if (stale.isStale) {
      stuckOrders.push({
        orderId: oid || b.id,
        orderNumber: order ? safeOrderNumber(order) : bagDisplayCode(b),
        customerName: order ? safeCustomerName(order) : "Bag in store",
        bagCode: bagDisplayCode(b),
        slotId: slotId || "—",
        dwellHours: round1(stale.dwellHours),
        dwellLabel: stale.dwellLabel,
        stage: stage || b.status || "in_store",
      });
    }
  }

  // Include active processing/ready orders that do not have a bag linked yet
  for (const o of b2cOrders) {
    if (isOrderCancelled(o) || isOrderDelivered(o)) continue;
    const oid = String(o.id);
    if (bagsByOrderId.has(oid)) continue;
    const raw = lower(o.rawStatus || o.status || "");
    const phase = resolveOrderPhase(o);

    if (phase === "delivery" && !raw.includes("out for delivery") && !raw.includes("partner on the way")) {
      if (!countedOrderIdsReady.has(oid)) {
        readyOnRackForDispatch += 1;
        countedOrderIdsReady.add(oid);
      }
      continue;
    }

    if (phase === "processing" && !countedOrderIdsInStore.has(oid)) {
      const lane = extractOrderLaneLabel(o, []);
      if (raw.includes("wash") || raw.includes("dry") && !raw.includes("dry clean")) {
        inWashingDrying += 1;
      } else if (raw.includes("iron") || raw.includes("fold")) {
        inIroningFolding += 1;
      } else if (lane === "dry_clean" || raw.includes("dry clean")) {
        inDryCleaning += 1;
      } else {
        onRacksWaiting += 1;
      }
      countedOrderIdsInStore.add(oid);

      const enteredMs = resolveReachedStoreMs(o) || resolvePickupCompletedMs(o) || resolveBookedMs(o);
      if (enteredMs && nowMs - enteredMs >= 24 * 3600 * 1000) {
        const hrs = (nowMs - enteredMs) / 3600e3;
        const wholeH = Math.floor(hrs);
        const remM = Math.floor(((nowMs - enteredMs) % 3600e3) / 60000);
        stuckOrders.push({
          orderId: oid,
          orderNumber: safeOrderNumber(o),
          customerName: safeCustomerName(o),
          bagCode: "No bag linked",
          slotId: "—",
          dwellHours: round1(hrs),
          dwellLabel: wholeH >= 48 ? `${Math.floor(wholeH / 24)}d ${wholeH % 24}h` : `${wholeH}h ${remM}m`,
          stage: raw || "processing",
        });
      }
    }
  }
  stuckOrders.sort((a, b) => b.dwellHours - a.dwellHours);

  // Cancel reasons summary
  const cancelReasonMap = new Map();
  for (const c of todaySlice.cancelledList) {
    const key = c.reason || "No reason recorded";
    cancelReasonMap.set(key, (cancelReasonMap.get(key) || 0) + 1);
  }
  const cancelReasonSummary = [...cancelReasonMap.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  // ── PILLAR 2: MONEY & DAILY EXPENSE ──────────────────────────────────────
  const computeMoneyDaySlice = (targetDay) => {
    let phonePeAmt = 0;
    let phonePeCount = 0;
    let zohoAmt = 0;
    let zohoCount = 0;
    let directUpiAmt = 0;
    let directUpiCount = 0;
    let cashAmt = 0;
    let cashCount = 0;
    let walletAmt = 0;
    let bookedValue = 0;

    for (const o of b2cOrders) {
      if (isOrderCancelled(o)) continue;
      const bMs = resolveBookedMs(o);
      if (bMs && msToIstDay(bMs) === targetDay) {
        bookedValue += safeAmount(o);
      }

      const pay = o.payment || resolvePaymentInfo(o);
      if (!pay?.isPaid) continue;
      const pMs = resolveOrderPaymentMs(o, pay);
      if (!pMs || msToIstDay(pMs) !== targetDay) continue;

      const amt = safeAmount(o);
      const walletUsed = Math.min(amt, Math.max(0, Number(o.walletAmountUsed || 0)));
      const externalAmt = Math.max(0, amt - walletUsed);
      walletAmt += walletUsed;

      if (externalAmt <= 0) continue;

      const gw = lower(pay.paymentGateway || "");
      const lbl = lower(pay.paymentMethodLabel || "");
      if (gw === "zoho" || lbl.includes("zoho")) {
        zohoAmt += externalAmt;
        zohoCount += 1;
      } else if (gw === "phonepe" || lbl.includes("phonepe")) {
        phonePeAmt += externalAmt;
        phonePeCount += 1;
      } else if (lbl.includes("upi") || lbl.includes("qr")) {
        directUpiAmt += externalAmt;
        directUpiCount += 1;
      } else if (pay.isCashPayment) {
        cashAmt += externalAmt;
        cashCount += 1;
      } else {
        // Default online app gateway (PhonePe unless tagged otherwise)
        phonePeAmt += externalAmt;
        phonePeCount += 1;
      }
    }

    // Subscriptions paid on targetDay (exclude internal/test rows)
    let subAmt = 0;
    let subCount = 0;
    let activeSubsTotal = 0;
    const seenSubKeys = new Set();

    for (const s of subscribers || []) {
      if (isInternalSubscriber(s)) continue;
      if (s.active) activeSubsTotal += 1;
      const sMs = tsValueToMs(s.startMs || s.startedAt || s.createdAt);
      if (sMs && msToIstDay(sMs) === targetDay) {
        const amt = Number(s.amount || 0);
        if (amt > 0) {
          subAmt += amt;
          subCount += 1;
          seenSubKeys.add(String(s.uid || s.phone || ""));
        }
      }
    }
    for (const act of manualActivations || []) {
      const aMs = tsValueToMs(act.createdAt || act.activatedAt || act.startDate);
      if (!aMs || msToIstDay(aMs) !== targetDay) continue;
      const key = String(act.uid || act.phone || "");
      if (key && seenSubKeys.has(key)) continue;
      const amt = Number(act.discountedAmount ?? act.amountPaid ?? act.amount ?? 0);
      if (amt > 0) {
        subAmt += amt;
        subCount += 1;
      }
    }

    // Andes Pass payments on targetDay
    let passAmt = 0;
    let passCount = 0;
    let activePassTotal = 0;
    for (const h of passHolders || []) {
      const pass = h?.pass || h;
      if (!pass) continue;
      if (pass.active === true) activePassTotal += 1;
      const pMs = tsValueToMs(
        pass.startedAtMs || pass.activatedAtMs || pass.purchasedAtMs || pass.startedAt || pass.createdAt
      );
      if (pMs && msToIstDay(pMs) === targetDay) {
        const amt = Number(pass.amountPaid ?? pass.pricePaid ?? pass.amount ?? pass.price ?? 0);
        if (amt > 0) {
          passAmt += amt;
          passCount += 1;
        }
      }
    }

    const totalReceived = round2(phonePeAmt + zohoAmt + directUpiAmt + cashAmt + subAmt + passAmt);

    // Expenses on targetDay
    let riderExpLogged = 0;
    let workerExpLogged = 0;
    let consumablesAmt = 0;
    let consumablesCount = 0;
    let smallRepairsAmt = 0;
    let smallRepairsCount = 0;
    let otherExpAmt = 0;
    let otherExpCount = 0;

    for (const exp of expenses || []) {
      if (safeExpenseDay(exp) !== targetDay) continue;
      const amt = Number(exp.amount || 0);
      if (!(amt > 0) || lower(exp.transactionType) === "credit") continue;
      const bucket = classifyExpenseBucket(exp);
      if (bucket === "rider_payout") riderExpLogged += amt;
      else if (bucket === "worker_salary") workerExpLogged += amt;
      else if (bucket === "consumables") {
        consumablesAmt += amt;
        consumablesCount += 1;
      } else if (bucket === "small_repairs") {
        smallRepairsAmt += amt;
        smallRepairsCount += 1;
      } else {
        otherExpAmt += amt;
        otherExpCount += 1;
      }
    }

    // Worker & Rider payroll cash payouts + daily accrued cost (Thursday = Weekly Off rule)
    const workerById = new Map((salaryWorkers || []).map((w) => [String(w.id), w]));
    let riderPaidToday = 0;
    let workerPaidToday = 0;
    for (const pay of salaryPayments || []) {
      if (safeExpenseDay(pay) !== targetDay) continue;
      const amt = Number(pay.amount || 0);
      if (!(amt > 0)) continue;
      const w = workerById.get(String(pay.workerId));
      if (w && isRiderRoleWorker(w)) riderPaidToday += amt;
      else workerPaidToday += amt;
    }

    let riderAccruedToday = 0;
    let workerAccruedToday = 0;
    let activeWorkersCount = 0;
    let presentWorkersCount = 0;
    let thursdayOffCount = 0;
    let thursdayWorkedCount = 0;

    for (const w of salaryWorkers || []) {
      if (lower(w.status) === "inactive") continue;
      const rec = attendanceMap.get(`${w.id}_${targetDay}`);
      const res = calculateDailyCost(w, targetDay, rec);
      if (res.status === "not_joined") continue;
      activeWorkersCount += 1;
      if (res.status === "thursday_off") thursdayOffCount += 1;
      if (res.status === "thursday_worked") thursdayWorkedCount += 1;
      if (res.isWorked) presentWorkersCount += 1;

      if (isRiderRoleWorker(w)) riderAccruedToday += res.cost;
      else workerAccruedToday += res.cost;
    }

    const riderTotalOut = round2(riderExpLogged + riderPaidToday + (riderPaidToday === 0 ? riderAccruedToday : 0));
    const workerTotalOut = round2(workerExpLogged + workerPaidToday + (workerPaidToday === 0 ? workerAccruedToday : 0));
    const totalSpent = round2(
      riderTotalOut + workerTotalOut + consumablesAmt + smallRepairsAmt + otherExpAmt
    );

    return {
      bookedValue: round2(bookedValue),
      phonePeAmt: round2(phonePeAmt),
      phonePeCount,
      zohoAmt: round2(zohoAmt),
      zohoCount,
      directUpiAmt: round2(directUpiAmt),
      directUpiCount,
      cashAmt: round2(cashAmt),
      cashCount,
      walletAmt: round2(walletAmt),
      subAmt: round2(subAmt),
      subCount,
      activeSubsTotal,
      passAmt: round2(passAmt),
      passCount,
      activePassTotal,
      totalReceived,
      riderExpLogged: round2(riderExpLogged),
      riderPaidToday: round2(riderPaidToday),
      riderAccruedToday: round2(riderAccruedToday),
      riderTotalOut,
      workerExpLogged: round2(workerExpLogged),
      workerPaidToday: round2(workerPaidToday),
      workerAccruedToday: round2(workerAccruedToday),
      workerTotalOut,
      activeWorkersCount,
      presentWorkersCount,
      thursdayOffCount,
      thursdayWorkedCount,
      consumablesAmt: round2(consumablesAmt),
      consumablesCount,
      smallRepairsAmt: round2(smallRepairsAmt),
      smallRepairsCount,
      otherExpAmt: round2(otherExpAmt),
      otherExpCount,
      totalSpent,
      netToday: round2(totalReceived - totalSpent),
    };
  };

  const moneyToday = computeMoneyDaySlice(day);

  // Pending unpaid customer deliveries
  let unpaidDeliveriesTodayCount = 0;
  let unpaidDeliveriesTodayAmt = 0;
  const unpaidOpenItems = [];
  const unpaidFloorDay = shiftIstDay(day, -30);

  for (const o of b2cOrders) {
    if (isOrderCancelled(o)) continue;
    const pay = o.payment || resolvePaymentInfo(o);
    const payable = safePayableAmount(o);
    if (pay?.isPaid || payable <= 0) continue;

    const delivered = isOrderDelivered(o);
    const phase = resolveOrderPhase(o);
    const dMs = resolveDeliveredMs(o);
    const dDay = dMs ? msToIstDay(dMs) : resolveDropDay(o);

    if ((delivered || phase === "delivery") && dDay === day) {
      unpaidDeliveriesTodayCount += 1;
      unpaidDeliveriesTodayAmt += payable;
    }
    if (delivered && dDay && dDay >= unpaidFloorDay && dDay <= day) {
      unpaidOpenItems.push({
        id: String(o.id),
        orderNumber: safeOrderNumber(o),
        customerName: safeCustomerName(o),
        phone: safeCustomerPhone(o),
        amount: round2(payable),
        deliveredDay: dDay,
        paymentLabel: pay?.paymentMethodLabel || "Pending",
      });
    }
  }
  unpaidOpenItems.sort((a, b) => (b.deliveredDay || "").localeCompare(a.deliveredDay || ""));
  const unpaidOpenAmt = round2(unpaidOpenItems.reduce((s, x) => s + x.amount, 0));

  // ── PILLAR 3: DARK STORE WORK & QUALITY ──────────────────────────────────
  let garmentsProcessedToday = 0;
  let weightProcessedTodayKg = 0;
  let finishedWithin48h = 0;
  let crossed48hDelivered = 0;
  let crossed48hOpen = 0;
  let rewashReironToday = 0;
  let rewashReironOpen = 0;

  const laneCounts = Object.fromEntries(
    Object.keys(LANE_LABELS).map((k) => [k, { key: k, label: LANE_LABELS[k], active: 0, processedToday: 0 }])
  );

  for (const o of b2cOrders) {
    if (isOrderCancelled(o)) continue;
    const oid = String(o.id);
    const linkedBags = bagsByOrderId.get(oid) || [];
    const laneKey = extractOrderLaneLabel(o, linkedBags);
    const delivered = isOrderDelivered(o);
    const dMs = resolveDeliveredMs(o);
    const pMs = resolveProcessedMs(o);
    const bMs = resolveBookedMs(o);
    const dDay = dMs ? msToIstDay(dMs) : "";
    const pDay = pMs ? msToIstDay(pMs) : "";
    const slaHrs = o.ultraFastDelivery ? INSTANT_SLA_HOURS : STANDARD_SLA_HOURS;

    if (pDay === day || dDay === day) {
      garmentsProcessedToday += safeItemsCount(o);
      weightProcessedTodayKg += safeWeightKg(o);
      if (laneCounts[laneKey]) laneCounts[laneKey].processedToday += 1;
    }

    if (delivered && dDay === day && bMs && dMs) {
      const elapsedHrs = (dMs - bMs) / 3600e3;
      if (elapsedHrs <= slaHrs) finishedWithin48h += 1;
      else crossed48hDelivered += 1;
    }

    const delayInfo = delayById.get(oid);
    if (!delivered && bMs && nowMs - bMs > slaHrs * 3600e3 && !delayInfo?.isFutureStop && !delayInfo?.isCustomerHold) {
      crossed48hOpen += 1;
    }

    if (!delivered && resolveOrderPhase(o) === "processing" && laneCounts[laneKey]) {
      laneCounts[laneKey].active += 1;
    }

    const isRewash = o.isRewash === true || o.rewash === true || lower(o.holdReason) === "rewash";
    if (isRewash) {
      const rwMs = tsValueToMs(o.rewashRequestedAt || o.updatedAtRaw || o.updatedAt || bMs);
      if (rwMs && msToIstDay(rwMs) === day) rewashReironToday += 1;
      if (!delivered) rewashReironOpen += 1;
    }
  }

  // Pending work left on racks for tomorrow & pending dry clean vendor items
  let pendingOrdersCount = 0;
  let pendingGarmentsCount = 0;
  let pendingWeightKg = 0;
  let pendingDryCleanBags = 0;
  let pendingDryCleanOrders = 0;
  let pendingDryCleanGarments = 0;
  const countedPendingOrders = new Set();
  const countedDcOrders = new Set();

  for (const b of activeBags) {
    const oid = String(b.current_order_id || b.order_id || "").trim();
    const order = oid ? orderById.get(oid) || null : null;
    if (order && (isOrderCancelled(order) || isOrderDelivered(order))) continue;
    const stage = lower(b.bag_stage || "");
    const lane = resolveEffectiveBagLane(b, order);
    const isNotReady = !["ready_for_dispatch", "out_for_delivery"].includes(stage);

    if (isNotReady && oid && !countedPendingOrders.has(oid)) {
      countedPendingOrders.add(oid);
      pendingOrdersCount += 1;
      if (order) {
        pendingGarmentsCount += safeItemsCount(order);
        pendingWeightKg += safeWeightKg(order);
      }
    }
    if (lane === "dry_clean" && isNotReady) {
      pendingDryCleanBags += 1;
      if (oid && !countedDcOrders.has(oid)) {
        countedDcOrders.add(oid);
        pendingDryCleanOrders += 1;
        if (order) pendingDryCleanGarments += safeItemsCount(order);
      }
    }
  }

  for (const o of b2cOrders) {
    if (isOrderCancelled(o) || isOrderDelivered(o)) continue;
    const oid = String(o.id);
    if (bagsByOrderId.has(oid)) continue;
    if (resolveOrderPhase(o) === "processing") {
      if (!countedPendingOrders.has(oid)) {
        countedPendingOrders.add(oid);
        pendingOrdersCount += 1;
        pendingGarmentsCount += safeItemsCount(o);
        pendingWeightKg += safeWeightKg(o);
      }
      if (extractOrderLaneLabel(o, []) === "dry_clean" && !countedDcOrders.has(oid)) {
        countedDcOrders.add(oid);
        pendingDryCleanOrders += 1;
        pendingDryCleanGarments += safeItemsCount(o);
      }
    }
  }

  // ── PILLAR 5 (compute issues early so Pillar 3 quality incidents can reuse) ─
  const allB2cIssues = (orders || []).filter((o) => isIssueItem(o) && isB2cIssue(o));
  const issueCreatedDay = (iss) => {
    const ms = tsValueToMs(iss.createdAt || iss.createdAtRaw);
    if (ms) return msToIstDay(ms);
    if (typeof iss.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(iss.date)) return iss.date.slice(0, 10);
    return "";
  };
  const issueResolvedMs = (iss) => tsValueToMs(iss.resolvedAt || iss.closedAt || (isIssueResolved(iss) ? iss.updatedAt || iss.updatedAtRaw : null));

  let missingMixedDamagedToday = 0;
  let missingMixedDamagedOpen = 0;
  const qualityIncidents = [];

  let issuesReceivedToday = 0;
  let issuesSolvedToday = 0;
  let issuesOpenAtEod = 0;
  let passTotalIssues = 0;
  let passSolvedWithin120m = 0;
  let passBreached120m = 0;
  let passOpenIssues = 0;

  const problemAreaBuckets = {
    late: { key: "late", label: "Late Pickup / Delivery", todayCount: 0, openCount: 0, totalCount: 0 },
    quality: { key: "quality", label: "Quality Issues", todayCount: 0, openCount: 0, totalCount: 0 },
    missing: { key: "missing", label: "Missing Clothes", todayCount: 0, openCount: 0, totalCount: 0 },
    billing: { key: "billing", label: "Billing Problems", todayCount: 0, openCount: 0, totalCount: 0 },
    other: { key: "other", label: "Other", todayCount: 0, openCount: 0, totalCount: 0 },
  };

  const callbackQueue = [];
  const callbackSeen = new Set();

  for (const iss of allB2cIssues) {
    const cDay = issueCreatedDay(iss);
    const cMs = tsValueToMs(iss.createdAt || iss.createdAtRaw);
    const rMs = issueResolvedMs(iss);
    const rDay = rMs ? msToIstDay(rMs) : "";
    const resolved = isIssueResolved(iss);
    const area = classifyIssueArea(iss);
    const linkedOrder = iss.orderId ? orderById.get(String(iss.orderId)) || null : null;
    const isPass = isPassCustomer(iss) || isPassCustomer(linkedOrder);

    if (cDay === day) {
      issuesReceivedToday += 1;
      problemAreaBuckets[area.key].todayCount += 1;
    }
    if (resolved && (rDay === day || (!rDay && cDay === day))) {
      issuesSolvedToday += 1;
    }
    if (!resolved && (!cDay || cDay <= day)) {
      issuesOpenAtEod += 1;
      problemAreaBuckets[area.key].openCount += 1;
    }
    problemAreaBuckets[area.key].totalCount += 1;

    if (isPass) {
      if (cDay === day || !resolved) {
        passTotalIssues += 1;
      }
      if (!resolved && (!cDay || cDay <= day)) {
        passOpenIssues += 1;
      } else if (resolved && cMs && rMs && (rDay === day || cDay === day)) {
        if (rMs - cMs <= PASS_SLA_MS) passSolvedWithin120m += 1;
        else passBreached120m += 1;
      }
    }

    if (isRewashQualityIssue(iss)) {
      if (cDay === day) rewashReironToday += 1;
      if (!resolved) rewashReironOpen += 1;
    }

    if (isMissingMixedDamagedIssue(iss)) {
      if (cDay === day) missingMixedDamagedToday += 1;
      if (!resolved) missingMixedDamagedOpen += 1;
      if (cDay === day || !resolved) {
        qualityIncidents.push({
          id: String(iss.id),
          date: cDay || day,
          type: iss.issueType || "Quality / Damage",
          customerName: safeCustomerName(iss),
          orderRef: iss.orderId || iss.linkedEntity || "—",
          description: String(iss.service || iss.description || iss.title || "").trim(),
          resolved,
        });
      }
    }

    if (!resolved && (iss.severity === "critical" || iss.severity === "high" || area.key === "missing")) {
      const key = `issue_${iss.id}`;
      if (!callbackSeen.has(key)) {
        callbackSeen.add(key);
        callbackQueue.push({
          id: key,
          orderNumber: iss.orderId ? safeOrderNumber(linkedOrder || { id: iss.orderId }) : (iss.issueType || "Complaint"),
          customerName: safeCustomerName(iss),
          phone: safeCustomerPhone(iss) || safeCustomerPhone(linkedOrder),
          stars: null,
          comment: String(iss.service || iss.description || iss.title || "Open high-priority complaint").trim(),
          source: "complaint",
          date: cDay || day,
          isPassHolder: isPass,
        });
      }
    }
  }

  // Refunds & Wallet Credits today + Bad reviews callback queue
  const refundItems = [];
  let refundsTotalAmt = 0;
  const reviewFloorDay = shiftIstDay(day, -14);

  for (const o of b2cOrders) {
    const rAmt = isOrderRefundedOnDay(o, day);
    if (rAmt > 0) {
      refundsTotalAmt += rAmt;
      refundItems.push({
        id: String(o.id),
        orderNumber: safeOrderNumber(o),
        customerName: safeCustomerName(o),
        amount: round2(rAmt),
        channel: o.walletRefund > 0 ? "Wallet Credit" : o.phonepeRefund > 0 ? "PhonePe Refund" : o.zohoRefund > 0 ? "Zoho Refund" : "Refund",
      });
    }

    const rev = extractOrderReview(o);
    if (rev && rev.stars <= 3) {
      const revDay = rev.ratedMs ? msToIstDay(rev.ratedMs) : "";
      if (!revDay || (revDay >= reviewFloorDay && revDay <= day)) {
        const key = `rev_${o.id}`;
        if (!callbackSeen.has(key)) {
          callbackSeen.add(key);
          callbackQueue.push({
            id: key,
            orderNumber: safeOrderNumber(o),
            customerName: safeCustomerName(o),
            phone: safeCustomerPhone(o),
            stars: rev.stars,
            comment: rev.comment || `${rev.stars}/5 rating submitted`,
            source: "review",
            date: revDay || day,
            isPassHolder: isPassCustomer(o),
          });
        }
      }
    }
  }
  callbackQueue.sort((a, b) => {
    if (a.isPassHolder !== b.isPassHolder) return a.isPassHolder ? -1 : 1;
    if (a.date !== b.date) return (b.date || "").localeCompare(a.date || "");
    return (a.stars ?? 0) - (b.stars ?? 0);
  });

  // ── PILLAR 4: RIDERS & DELIVERY TEAM ─────────────────────────────────────
  const activeRiders = (riders || []).filter(isActiveRiderAccount);
  const shiftByRiderId = new Map();
  for (const sh of riderShifts || []) {
    const rid = String(sh.rider_id || sh.riderId || sh.id || "").split("_")[0];
    if (rid) shiftByRiderId.set(rid, sh);
  }

  const riderStatsMap = new Map();
  for (const r of activeRiders) {
    const rid = String(r.id);
    const sh = shiftByRiderId.get(rid) || null;
    riderStatsMap.set(rid, {
      id: rid,
      name: String(r.name || r.fullName || r.email || "Rider").trim(),
      phone: String(r.phone || r.mobile || "").trim(),
      shiftStatus: sh?.status || (r.onDuty && isToday ? "on_duty" : "none"),
      hasShift: Boolean(sh && sh.status !== "absent" && sh.status !== "skipped"),
      onDutyFlag: Boolean(isToday && r.onDuty === true),
      pickupsDone: 0,
      deliveriesDone: 0,
      activePending: 0,
      lateOrMissedSlots: 0,
    });
  }

  const ensureRiderStat = (rid, fallbackName = "Rider") => {
    if (!riderStatsMap.has(rid)) {
      riderStatsMap.set(rid, {
        id: rid,
        name: fallbackName,
        phone: "",
        shiftStatus: "none",
        hasShift: false,
        onDutyFlag: false,
        pickupsDone: 0,
        deliveriesDone: 0,
        activePending: 0,
        lateOrMissedSlots: 0,
      });
    }
    return riderStatsMap.get(rid);
  };

  const unassignedOrders = [];
  let totalCompletedLegsToday = 0;

  for (const o of b2cOrders) {
    if (isOrderCancelled(o)) continue;
    const activeRid = getActiveRiderId(o);
    const activeLeg = getActiveOrderLeg(o);
    const delayInfo = delayById.get(String(o.id));

    if (activeLeg && !activeRid) {
      unassignedOrders.push({
        id: String(o.id),
        orderNumber: safeOrderNumber(o),
        customerName: safeCustomerName(o),
        leg: activeLeg,
        scheduledDay: activeLeg === "delivery" ? resolveDropDay(o) : resolvePickupDay(o),
        area: String(o.area || o.areaKey || o.location?.area || "").trim(),
      });
    }

    if (activeRid) {
      const rs = ensureRiderStat(activeRid, o.riderName || o.pickupRiderName || "Rider");
      if (activeLeg) rs.activePending += 1;
      if (delayInfo?.category === "pickup_delay" || delayInfo?.category === "delivery_delay" || isPickupMissedOrRescheduled(o) || isDeliveryFailedOrHeld(o)) {
        rs.lateOrMissedSlots += 1;
      }
    }

    const pMs = resolvePickupCompletedMs(o);
    if (pMs && msToIstDay(pMs) === day) {
      totalCompletedLegsToday += 1;
      const pRid = String(o.pickupRiderId || o.riderId || "").trim();
      if (pRid) {
        ensureRiderStat(pRid, o.pickupRiderName || o.riderName || "Rider").pickupsDone += 1;
      }
    }

    const dMs = resolveDeliveredMs(o);
    if (dMs && msToIstDay(dMs) === day) {
      totalCompletedLegsToday += 1;
      const dRid = String(o.deliveryRiderId || o.riderId || "").trim();
      if (dRid) {
        ensureRiderStat(dRid, o.deliveryRiderName || o.riderName || "Rider").deliveriesDone += 1;
      }
    }
  }

  const perRider = [...riderStatsMap.values()]
    .map((r) => {
      const totalStops = r.pickupsDone + r.deliveriesDone;
      const present = r.hasShift || r.onDutyFlag || totalStops > 0;
      return {
        ...r,
        totalStops,
        present,
      };
    })
    .sort((a, b) => b.totalStops - a.totalStops || Number(b.present) - Number(a.present) || a.name.localeCompare(b.name));

  const presentRiders = perRider.filter((r) => r.present);
  const absentRiders = perRider.filter((r) => !r.present);

  const riderWagePool = moneyToday.riderPaidToday > 0 ? moneyToday.riderPaidToday : moneyToday.riderAccruedToday;
  const riderCostPerOrder =
    totalCompletedLegsToday > 0 && riderWagePool > 0
      ? round2(riderWagePool / totalCompletedLegsToday)
      : null;

  // 7-day trends (orders + money)
  const ordersTrend7d = [];
  const moneyTrend7d = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = shiftIstDay(day, -i);
    const os = d === day ? todaySlice : computeOrderDaySlice(d);
    const ms = d === day ? moneyToday : computeMoneyDaySlice(d);
    const lbl = formatDayShort(d);
    ordersTrend7d.push({
      date: d,
      label: lbl,
      pickupsPlanned: os.pickupsPlanned,
      pickupsDone: os.pickupsCompleted,
      deliveriesPlanned: os.deliveriesPlanned,
      deliveriesDone: os.deliveriesCompleted,
      booked: os.bookedCount,
      cancelled: os.cancelledList.length,
    });
    moneyTrend7d.push({
      date: d,
      label: lbl,
      received: ms.totalReceived,
      spent: ms.totalSpent,
      booked: ms.bookedValue,
    });
  }

  const slaDenom = finishedWithin48h + crossed48hDelivered;
  const slaRatePct = slaDenom > 0 ? Math.round((finishedWithin48h / slaDenom) * 100) : null;

  const problemAreas = [
    problemAreaBuckets.late,
    problemAreaBuckets.quality,
    problemAreaBuckets.missing,
    problemAreaBuckets.billing,
    ...(problemAreaBuckets.other.totalCount > 0 ? [problemAreaBuckets.other] : []),
  ];

  return {
    selectedDate: day,
    isToday,
    isThursdayOff: isThursday(day),
    orders: {
      pickups: {
        planned: todaySlice.pickupsPlanned,
        completedTotal: todaySlice.pickupsCompleted,
        completedOnTime: todaySlice.pickupsOnTime,
        delayed: todaySlice.pickupsDelayed,
        missedOrRescheduled: todaySlice.pickupsMissedOrRescheduled,
      },
      darkStore: {
        receivedToday: receivedOrderIds.size,
        onRacksWaiting,
        inProcess: {
          total: inWashingDrying + inIroningFolding + inDryCleaning,
          washingDrying: inWashingDrying,
          ironingFolding: inIroningFolding,
          dryCleaning: inDryCleaning,
        },
        stuckOver24h: {
          count: stuckOrders.length,
          items: stuckOrders,
        },
      },
      deliveries: {
        planned: todaySlice.deliveriesPlanned,
        deliveredTotal: todaySlice.deliveriesCompleted,
        deliveredOnTime: todaySlice.deliveriesOnTime,
        delayedOrFailed: todaySlice.deliveriesDelayedOrFailed,
        readyOnRackForDispatch,
      },
      counts: {
        individualBookedToday: todaySlice.bookedCount,
        businessOrdersExcluded: true,
        cancelledToday: todaySlice.cancelledList.length,
        cancelledOrders: todaySlice.cancelledList,
        cancelReasonSummary,
      },
      trend7d: ordersTrend7d,
    },
    money: {
      inflow: {
        bookedValueToday: moneyToday.bookedValue,
        phonePeToday: { amount: moneyToday.phonePeAmt, count: moneyToday.phonePeCount },
        zohoToday: { amount: moneyToday.zohoAmt, count: moneyToday.zohoCount, implemented: false },
        directUpiToday: { amount: moneyToday.directUpiAmt, count: moneyToday.directUpiCount, integrationPending: true },
        walletAndCashToday: {
          walletAmount: moneyToday.walletAmt,
          cashAmount: moneyToday.cashAmt,
          cashCount: moneyToday.cashCount,
        },
        subscriptionsToday: {
          amount: moneyToday.subAmt,
          count: moneyToday.subCount,
          activeTotal: moneyToday.activeSubsTotal,
        },
        andesPassToday: {
          amount: moneyToday.passAmt,
          count: moneyToday.passCount,
          activeTotal: moneyToday.activePassTotal,
        },
        totalReceivedToday: moneyToday.totalReceived,
      },
      pendingPayments: {
        unpaidDeliveriesToday: {
          count: unpaidDeliveriesTodayCount,
          amount: round2(unpaidDeliveriesTodayAmt),
        },
        unpaidDeliveriesOpen: {
          count: unpaidOpenItems.length,
          amount: unpaidOpenAmt,
          items: unpaidOpenItems.slice(0, 15),
        },
      },
      expenses: {
        riderPayouts: {
          paidToday: round2(moneyToday.riderPaidToday + moneyToday.riderExpLogged),
          accruedToday: moneyToday.riderAccruedToday,
          total: moneyToday.riderTotalOut,
        },
        workerCostToday: {
          paidToday: round2(moneyToday.workerPaidToday + moneyToday.workerExpLogged),
          accruedToday: moneyToday.workerAccruedToday,
          total: moneyToday.workerTotalOut,
          activeCount: moneyToday.activeWorkersCount,
          presentCount: moneyToday.presentWorkersCount,
          thursdayOffCount: moneyToday.thursdayOffCount,
          thursdayWorkedCount: moneyToday.thursdayWorkedCount,
        },
        detergentChemicalPackaging: {
          amount: moneyToday.consumablesAmt,
          count: moneyToday.consumablesCount,
          loggingPending: true,
        },
        smallExpenseAndRepairs: {
          amount: moneyToday.smallRepairsAmt,
          count: moneyToday.smallRepairsCount,
          loggingPending: true,
        },
        otherLoggedExpenses: {
          amount: moneyToday.otherExpAmt,
          count: moneyToday.otherExpCount,
        },
        totalSpentToday: moneyToday.totalSpent,
      },
      balance: {
        netToday: moneyToday.netToday,
        isThursdayOff: isThursday(day),
        holidayPolicyNote: "Every worker gets 4 holidays/month (every Thursday is weekly off)",
      },
      trend7d: moneyTrend7d,
    },
    darkStoreWork: {
      workload: {
        garmentsProcessedToday,
        weightProcessedTodayKg: round1(weightProcessedTodayKg),
        bagsHandledToday: bagsHandledSet.size,
        pendingForTomorrow: {
          bagsCount: activeBags.filter((b) => !["ready_for_dispatch", "out_for_delivery"].includes(lower(b.bag_stage))).length,
          ordersCount: pendingOrdersCount,
          garmentsCount: pendingGarmentsCount,
          weightKg: round1(pendingWeightKg),
        },
        pendingDryCleanVendor: {
          bagsCount: pendingDryCleanBags,
          ordersCount: pendingDryCleanOrders,
          garmentsCount: pendingDryCleanGarments,
        },
      },
      sla48h: {
        finishedWithin48h,
        crossed48hDelivered,
        crossed48hOpen,
        slaRatePct,
        laneBreakdown: Object.values(laneCounts),
      },
      quality: {
        rewashReironToday,
        rewashReironOpen,
        missingMixedDamagedToday,
        missingMixedDamagedOpen,
        incidents: qualityIncidents.slice(0, 12),
      },
    },
    riders: {
      attendance: {
        totalActive: perRider.length,
        presentCount: presentRiders.length,
        absentCount: absentRiders.length,
        presentRiders: presentRiders.map((r) => r.name),
        absentRiders: absentRiders.map((r) => r.name),
        unassignedOrdersCount: unassignedOrders.length,
        unassignedOrders: unassignedOrders.slice(0, 15),
      },
      perRider,
      deliveryCost: {
        riderDailyWageTotal: round2(riderWagePool),
        totalCompletedLegsToday,
        riderCostPerOrder,
      },
    },
    customerIssues: {
      totals: {
        receivedToday: issuesReceivedToday,
        solvedToday: issuesSolvedToday,
        openAtEod: issuesOpenAtEod,
        passSla: {
          totalPassIssues: passTotalIssues,
          solvedWithin120m: passSolvedWithin120m,
          breached120m: passBreached120m,
          openPassIssues: passOpenIssues,
        },
      },
      problemAreas,
      refundsAndCreditsToday: {
        count: refundItems.length,
        totalAmount: round2(refundsTotalAmt),
        items: refundItems.slice(0, 12),
      },
      callbackQueue: callbackQueue.slice(0, 20),
    },
  };
}
