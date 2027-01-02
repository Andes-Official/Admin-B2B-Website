/**
 * Pure Subscription & Andes Pass usage economics engine.
 * Joins already-loaded B2C orders (`cartdetails`) with subscriber & pass-holder lists
 * so Admin Analytics and Subscribers (Live) compute plan value consumed vs extra
 * normal spend with ZERO extra Firestore reads.
 */

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function toMs(val) {
  if (!val) return null;
  if (typeof val === "number") return Number.isFinite(val) ? (val < 1e12 ? val * 1000 : val) : null;
  if (typeof val?.toMillis === "function") {
    try { return val.toMillis(); } catch { return null; }
  }
  if (typeof val?.toDate === "function") {
    try { return val.toDate().getTime(); } catch { return null; }
  }
  if (typeof val === "object" && Number.isFinite(val.seconds)) return val.seconds * 1000;
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

export function normPhone10(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 10) return "";
  return digits.slice(-10);
}

function isCancelledOrder(o) {
  const s = `${o?.status || ""} ${o?.zoneStatus || ""}`.toLowerCase();
  return /cancel|refund|abandon/.test(s);
}

function isTestOrder(o) {
  return Boolean(o?.isTestOrder || o?.testOrder || /^test\b/i.test(String(o?.userName || o?.customerName || "")));
}

function orderPiecesAndKg(o) {
  let pieces = toNum(o?.totalPieces ?? o?.clothCount ?? o?.clothes ?? o?.totalItems);
  let kg = toNum(o?.totalKg ?? o?.weight ?? o?.kg ?? o?.weightKg);
  if (pieces <= 0 && o?.services && typeof o.services === "object") {
    if (Array.isArray(o.services)) {
      pieces = o.services.reduce((sum, s) => sum + toNum(s?.qty ?? s?.quantity ?? s?.count ?? 0), 0);
      if (kg <= 0) kg = o.services.reduce((sum, s) => sum + toNum(s?.kg ?? s?.weight ?? 0), 0);
    } else {
      pieces = Object.values(o.services).reduce((sum, v) => sum + toNum(v), 0);
    }
  }
  if (pieces <= 0 && Array.isArray(o?.extraServices)) {
    pieces += o.extraServices.reduce((sum, s) => sum + toNum(s?.qty ?? s?.quantity ?? s?.count ?? 0), 0);
  }
  return { pieces: Math.max(0, Math.round(pieces)), kg: Math.max(0, Math.round(kg * 100) / 100) };
}

function orderCreatedMs(o) {
  return toMs(o?.createdAt || o?.orderTimestamp || o?.date || o?.pickupDate) || 0;
}

function orderCatalogValue(o) {
  const bdSum = toNum(o?.breakdown?.perKg?.subtotal) + toNum(o?.breakdown?.perPiece?.subtotal);
  if (bdSum > 0) return Math.round(bdSum);
  const subDisc = Math.max(
    toNum(o?.subscriptionCover?.discount),
    toNum(o?.breakdown?.subscription?.discount),
    toNum(o?.subscriptionDiscount),
  );
  const payTotal = Math.round(toNum(o?.totalCost ?? o?.totalAmount ?? o?.finalAmount ?? o?.payableAmount ?? o?.total));
  return Math.max(payTotal, Math.round(subDisc + payTotal));
}

function orderPlanCoveredInfo(o) {
  const rawDisc = Math.max(
    toNum(o?.subscriptionCover?.discount),
    toNum(o?.breakdown?.subscription?.discount),
    toNum(o?.subscriptionDiscount),
  );
  const isEmp = Boolean(
    o?.isEmployeeBenefit === true
    || o?.employeeBenefit === true
    || o?.isUnlimitedBenefit === true
    || o?.subscriptionCover?.isEmployeeBenefit === true
    || o?.breakdown?.subscription?.employeeBenefit === true
    || String(o?.subscriptionCover?.planId || o?.breakdown?.subscription?.planId || "").toLowerCase() === "soc_employee_benefit",
  );
  const isSubApplied = Boolean(
    isEmp
    || o?.usesSubscription === true
    || o?.source === "subscription_form"
    || String(o?.type || "").toLowerCase() === "subscription"
    || rawDisc > 0,
  );
  const deliveryFee = Math.round(Math.max(toNum(o?.deliveryFee), toNum(o?.deliveryCharge)));
  const totalCharged = Math.round(
    Math.max(
      0,
      toNum(o?.totalCost ?? o?.total ?? o?.finalAmount ?? o?.payableAmount ?? o?.totalAmount ?? o?.breakdown?.total),
    ),
  );
  const catalogVal = orderCatalogValue(o);
  let coveredValue = Math.round(rawDisc);
  if (coveredValue <= 0 && isSubApplied && catalogVal > 0 && totalCharged <= deliveryFee) {
    coveredValue = catalogVal;
  }
  const extraSpend = Math.max(0, totalCharged);
  return {
    isSubApplied,
    isEmployeeBenefit: isEmp,
    isSubscriptionFlag: Boolean(isSubApplied || o?.subscriptionOrder === true || o?.isSubscriptionOrder === true),
    coveredValue,
    extraSpend,
    catalogVal,
    deliveryFee,
    totalCharged,
  };
}

export function formatPlanQuotaText(s = {}) {
  const pid = String(s.planId || "").toLowerCase();
  if (s.generation === "employee" || pid === "soc_employee_benefit" || pid.startsWith("emp_")) {
    return "Unlimited (Employee Benefit)";
  }
  const parts = [];
  if (s.planKg && toNum(s.planKg) > 0 && toNum(s.planKg) < 9000) {
    parts.push(`${s.planKg} kg`);
  }
  if (s.planPieces && typeof s.planPieces === "object") {
    Object.entries(s.planPieces).forEach(([k, v]) => {
      const n = toNum(v);
      if (n > 0 && n < 9000) {
        parts.push(`${n} ${String(k).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`);
      }
    });
  } else if (toNum(s.planPieces) > 0 && toNum(s.planPieces) < 9000) {
    parts.push(`${toNum(s.planPieces)} pcs`);
  }
  if (parts.length) return parts.join(" · ");
  if (s.planKind === "perks" || pid.includes("andes_pass")) return "Free delivery ≥₹149 · ₹10 iron";
  return "Standard plan";
}

function isInternalMember(m) {
  if (!m) return false;
  if (typeof m.isInternal === "boolean") return m.isInternal;
  const pid = String(m.planId || "").toLowerCase();
  if (m.generation === "employee" || pid === "soc_employee_benefit" || pid.startsWith("emp_")) return true;
  if (/\[dev tier test\]/i.test(String(m.note || ""))) return true;
  const email = String(m.email || "").trim().toLowerCase();
  if (email.endsWith("@andes.co.in") || email.startsWith("andesrider")) return true;
  return toNum(m.amount) === 1;
}

/**
 * Joins subscriber / pass-holder records with B2C orders to compute:
 * - Plan fees collected
 * - Retail value consumed under subscription plans
 * - Extra out-of-plan normal spend by subscribers
 * - Utilization %, clothes/kg used, and zero-usage active plans
 */
export function computeSubscriptionUsageEconomics({
  subscribers = [],
  passHolders = [],
  orders = [],
  scope = "customers", // "customers" | "internal" | "all"
} = {}) {
  // Index valid B2C orders by UID and normalized 10-digit phone for O(1) joins
  const ordersByUid = new Map();
  const ordersByPhone = new Map();
  const pushIdx = (map, key, ord) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(ord);
  };

  for (const o of orders || []) {
    if (!o || typeof o !== "object") continue;
    if (isCancelledOrder(o) || isTestOrder(o)) continue;
    const uid = String(o.userId || o.uid || "").trim();
    const ph = normPhone10(o.userMobile || o.customerNumber || o.phoneNumber || o.phone || "");
    if (uid) pushIdx(ordersByUid, uid, o);
    if (ph) pushIdx(ordersByPhone, ph, o);
  }

  const allMembers = [];
  const seenKeys = new Set();
  const addMember = (raw, product) => {
    if (!raw) return;
    const uid = String(raw.uid || raw.id || "").trim();
    const phone10 = normPhone10(raw.phone || raw.mobile || "");
    const key = `${product}:${uid || phone10 || raw.email || allMembers.length}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const isInternal = isInternalMember(raw);
    allMembers.push({ raw, uid, phone10, product, isInternal, key });
  };
  (subscribers || []).forEach((s) => {
    const pid = String(s?.planId || "").toLowerCase();
    const isEmp = s?.generation === "employee" || pid === "soc_employee_benefit" || pid.startsWith("emp_");
    addMember(s, isEmp ? "employee" : "subscription");
  });
  (passHolders || []).forEach((p) => addMember(p, "pass"));

  const scoped = allMembers.filter((m) => {
    if (scope === "customers") return !m.isInternal;
    if (scope === "internal") return m.isInternal;
    return true;
  });

  const byUid = {};
  const byPhone = {};
  const members = [];

  let totalPlanRevenue = 0;
  let totalCoveredValue = 0;
  let totalExtraNormalSpend = 0;
  let subscribersUsingPlanCount = 0;
  let subscribersUsingNormalServicesCount = 0;
  let subscribersWithZeroUsageCount = 0;
  let totalClothesUsed = 0;
  let totalKgUsed = 0;

  for (const m of scoped) {
    const r = m.raw;
    const startMs = toMs(r.startMs || r.startDate || r.subscriptionStartDate || r.pass?.startMs) || 0;
    const feePaid = Math.round(toNum(r.amount ?? r.price ?? r.pass?.amount ?? 0));
    const candidateMap = new Map();
    if (m.uid && ordersByUid.has(m.uid)) {
      ordersByUid.get(m.uid).forEach((o) => candidateMap.set(o.id || JSON.stringify([o.globalOrderNumber, orderCreatedMs(o)]), o));
    }
    if (m.phone10 && ordersByPhone.has(m.phone10)) {
      ordersByPhone.get(m.phone10).forEach((o) => candidateMap.set(o.id || JSON.stringify([o.globalOrderNumber, orderCreatedMs(o)]), o));
    }
    // Filter to orders placed on or after the plan start date (with 24h tolerance) if startMs known
    const matched = [...candidateMap.values()]
      .filter((o) => {
        if (!startMs) return true;
        const oms = orderCreatedMs(o);
        return !oms || oms >= startMs - 24 * 3600 * 1000;
      })
      .sort((a, b) => orderCreatedMs(b) - orderCreatedMs(a));

    let planOrdersCount = 0;
    let extraNormalOrdersCount = 0;
    let planCoveredRetailValue = 0;
    let extraNormalSpend = 0;
    let clothesUsed = 0;
    let kgUsed = 0;

    const orderSummaries = matched.map((o) => {
      const info = orderPlanCoveredInfo(o);
      const { pieces, kg } = orderPiecesAndKg(o);
      clothesUsed += pieces;
      kgUsed += kg;
      if (info.isSubApplied || info.coveredValue > 0) {
        planOrdersCount += 1;
        planCoveredRetailValue += info.coveredValue;
      }
      if (info.extraSpend > 0) {
        extraNormalOrdersCount += 1;
        extraNormalSpend += info.extraSpend;
      }
      return {
        id: o.id || "",
        orderNumber: o.globalOrderNumber ? `#${o.globalOrderNumber}` : `#${String(o.id || "").slice(-6).toUpperCase()}`,
        atMs: orderCreatedMs(o),
        status: o.status || o.zoneStatus || "placed",
        pieces,
        kg,
        coveredValue: info.coveredValue,
        extraSpend: info.extraSpend,
        catalogValue: info.catalogVal,
        isPlanOrder: info.isSubApplied || info.coveredValue > 0,
        isEmployeeBenefit: info.isEmployeeBenefit,
        deliveryFee: info.deliveryFee,
      };
    });

    kgUsed = Math.round(kgUsed * 100) / 100;
    const utilizationPct = feePaid > 0 ? Math.round((planCoveredRetailValue / feePaid) * 100) : 0;
    const isActive = Boolean(r.active ?? r.pass?.active) && !r.subscriptionRevoked && !r.pass?.revoked;

    const entry = {
      key: m.key,
      uid: m.uid,
      phone10: m.phone10,
      product: m.product,
      isInternal: m.isInternal,
      isActive,
      name: String(r.name || "").trim() || "(no name)",
      phone: String(r.phone || "").trim(),
      email: String(r.email || "").trim(),
      planId: String(r.planId || r.pass?.planId || "").trim(),
      planLabel: String(r.planLabel || r.pass?.label || "").trim(),
      quotaSummary: formatPlanQuotaText(r),
      purchaseDateMs: startMs || null,
      expiryMs: toMs(r.expiryMs || r.expiryDate || r.pass?.expiryMs) || null,
      subscriptionFeePaid: feePaid,
      ordersCount: matched.length,
      planOrdersCount,
      extraNormalOrdersCount,
      planCoveredRetailValue: Math.round(planCoveredRetailValue),
      extraNormalSpend: Math.round(extraNormalSpend),
      totalClothesUsed: clothesUsed,
      totalKgUsed: kgUsed,
      utilizationPct,
      matchedOrders: orderSummaries,
    };

    members.push(entry);
    if (m.uid) byUid[m.uid] = entry;
    if (m.phone10) byPhone[m.phone10] = entry;

    if (m.product !== "employee") {
      totalPlanRevenue += feePaid;
    }
    totalCoveredValue += entry.planCoveredRetailValue;
    totalExtraNormalSpend += entry.extraNormalSpend;
    totalClothesUsed += clothesUsed;
    totalKgUsed += kgUsed;
    if (entry.planOrdersCount > 0 || entry.planCoveredRetailValue > 0) subscribersUsingPlanCount += 1;
    if (entry.extraNormalOrdersCount > 0 && entry.extraNormalSpend > 0) subscribersUsingNormalServicesCount += 1;
    if (isActive && entry.ordersCount === 0) subscribersWithZeroUsageCount += 1;
  }

  return {
    members,
    byUid,
    byPhone,
    summary: {
      totalMembers: members.length,
      totalPlanRevenue: Math.round(totalPlanRevenue),
      totalCoveredValue: Math.round(totalCoveredValue),
      totalExtraNormalSpend: Math.round(totalExtraNormalSpend),
      combinedSubscriberLtv: Math.round(totalPlanRevenue + totalExtraNormalSpend),
      valueUtilizationRatioPct: totalPlanRevenue > 0 ? Math.round((totalCoveredValue / totalPlanRevenue) * 100) : 0,
      subscribersUsingPlanCount,
      subscribersUsingNormalServicesCount,
      subscribersWithZeroUsageCount,
      totalClothesUsed,
      totalKgUsed: Math.round(totalKgUsed * 100) / 100,
    },
  };
}

/**
 * Matches a `?customer=<uidOrPhoneOrName>` URL deep-link query against a member record.
 */
export function matchesCustomerDeepLink(member, rawQuery) {
  const q = String(rawQuery || "").trim();
  if (!q || !member) return false;
  const qLow = q.toLowerCase();
  const qPhone = normPhone10(q);
  if (member.uid && member.uid.toLowerCase() === qLow) return true;
  if (qPhone && normPhone10(member.phone || "") === qPhone) return true;
  if (member.email && member.email.toLowerCase() === qLow) return true;
  if (member.name && member.name.toLowerCase() === qLow) return true;
  return false;
}
