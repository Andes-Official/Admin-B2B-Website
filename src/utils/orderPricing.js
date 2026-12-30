export const DEFAULT_REGULAR_RATE_MAP = {
  "Wash & Fold": 59,
  "Wash & Iron": 89,
  "Wash & Steam Iron": 104,
  "Wash & Fold + Iron": 120,
  "Dry Clean": 150,
  Other: 0,
};

// Per-kg service name matcher (same as mobile apps & catalog)
const KG_SERVICE_KEYWORDS = [
  "wash & fold",
  "wash and fold",
  "wash & iron",
  "wash and iron",
  "wash & steam iron",
  "wash and steam iron",
  "wash & fold + iron",
  "wash and fold + iron",
  "wash & dry",
  "wash and dry",
];

export function isKgService(serviceName = "") {
  const norm = String(serviceName).toLowerCase().replace(/_/g, " ").trim();
  return KG_SERVICE_KEYWORDS.some((kw) => norm.includes(kw));
}

export function isFreeDeliveryCoupon(order = {}) {
  const deliveryCharge = Math.max(
    Number(order.deliveryFee ?? order.charges ?? order.breakdown?.fees?.chargesSubtotal ?? order.deliveryCharge ?? 0) || 0,
    0,
  );
  if (deliveryCharge > 0) return false;
  const couponMeta = order.breakdown?.coupon && typeof order.breakdown.coupon === "object" ? order.breakdown.coupon : {};
  const couponType = String(order.couponType ?? couponMeta.type ?? "").toLowerCase().trim();
  const couponCode = String(order.couponCode ?? couponMeta.code ?? "").trim();
  return (
    order.freeDeliveryApplied === true ||
    couponType === "free_delivery" ||
    couponType === "freedelivery" ||
    /^free[_\s-]*del/i.test(couponCode)
  );
}

/**
 * Extracts the effective per-kg rate for a service from order metadata,
 * breakdown history, or catalog defaults.
 */
export function getServiceRatePerKg(serviceName = "", order = {}) {
  const normName = String(serviceName).toLowerCase().trim();
  const orderSvcNorm = String(order.service || "").toLowerCase().trim();
  const isOrderServiceMatch = !normName || !orderSvcNorm || orderSvcNorm.includes(normName) || normName.includes(orderSvcNorm);

  // 1. Exact/matching rate in order.serviceRates
  if (order.serviceRates && typeof order.serviceRates === "object") {
    for (const [key, rawRate] of Object.entries(order.serviceRates)) {
      const rate = Number(rawRate);
      if (rate > 0) {
        const cleanKey = key.toLowerCase().replace(/_(regular|instant|premium|express|deal)$/i, "").trim();
        if (!normName || cleanKey === normName || cleanKey.includes(normName) || normName.includes(cleanKey)) {
          return rate;
        }
      }
    }
  }

  // 2. Rate from order.breakdown.perKg.services map
  const breakdownKgServices = order.breakdown?.perKg?.services;
  if (breakdownKgServices && typeof breakdownKgServices === "object") {
    for (const [key, rate] of Object.entries(breakdownKgServices)) {
      if (typeof rate === "number" && rate > 0) {
        if (!normName || key.toLowerCase().includes(normName) || normName.includes(key.toLowerCase())) {
          return rate;
        }
      }
    }
  }

  // 3. Matching rate from breakdown.perKg.items (never borrow a different service's rate)
  const breakdownItems = order.breakdown?.perKg?.items;
  if (Array.isArray(breakdownItems) && breakdownItems.length > 0) {
    const matched = breakdownItems.find((it) => {
      const itName = String(it.name || "").toLowerCase().trim();
      return !normName || itName === normName || itName.includes(normName) || normName.includes(itName);
    });
    if (typeof matched?.rate === "number" && matched.rate > 0) {
      return matched.rate;
    }
  }

  // 4. Matching rate from serviceBreakdown line items
  if (Array.isArray(order.serviceBreakdown) && order.serviceBreakdown.length > 0) {
    for (const line of order.serviceBreakdown) {
      const ln = String(line.name || line.serviceType || "").toLowerCase().trim();
      if (normName && ln && ln !== normName && !ln.includes(normName) && !normName.includes(ln)) {
        continue;
      }
      if (typeof line.rate === "number" && line.rate > 0) {
        return line.rate;
      }
      const lineWeight = Number(line.weight);
      const lineAmount = Number(line.amount);
      if (lineWeight > 0 && lineAmount > 0) {
        const inferredRate = Math.round(lineAmount / lineWeight);
        if (inferredRate > 0) return inferredRate;
      }
    }
  }

  // 5. Explicit ratePerKg / highestRate / inferred rate only when matching order.service
  if (isOrderServiceMatch) {
    if (typeof order.ratePerKg === "number" && order.ratePerKg > 0) {
      return order.ratePerKg;
    }
    if (typeof order.breakdown?.perKg?.highestRate === "number" && order.breakdown.perKg.highestRate > 0) {
      return order.breakdown.perKg.highestRate;
    }
    const orderWeight = Number(order.weight ?? order.clothesWeightKg ?? 0);
    const orderAmount = Number(order.amount ?? order.totalCost ?? 0);
    if (orderWeight > 0 && orderAmount > 0) {
      const candidateRate = Math.round(orderAmount / orderWeight);
      if (candidateRate >= 30 && candidateRate <= 300) {
        return candidateRate;
      }
    }
  }

  // 6. Catalog / DEFAULT_REGULAR_RATE_MAP fallbacks
  if (normName.includes("steam") && normName.includes("iron") && normName.includes("wash")) {
    return DEFAULT_REGULAR_RATE_MAP["Wash & Steam Iron"] || 104;
  }
  if (normName.includes("iron")) {
    if (normName.includes("fold")) {
      return DEFAULT_REGULAR_RATE_MAP["Wash & Fold + Iron"] || 120;
    }
    return DEFAULT_REGULAR_RATE_MAP["Wash & Iron"] || 89;
  }
  if (normName.includes("fold")) {
    return DEFAULT_REGULAR_RATE_MAP["Wash & Fold"] || 59;
  }

  return 59; // Standard default Wash & Fold rate per kg
}

/**
 * Recalculates the complete B2C order bill, breakdown, and totals given a new weight.
 *
 * Preserves:
 *  - Fixed piece-rate items (dry cleaning, shoe cleaning, etc.)
 *  - Convenience / delivery fees
 *  - Coupon and promotional discounts
 *  - Wallet deduction
 *
 * Returns an object containing all fields needed across all consumer apps:
 *  - amount, totalCost, originalTotalCost, calculatedAmount
 *  - weight, clothesWeightKg
 *  - ratePerKg
 *  - breakdown (full schema used by User App & Rider App)
 *  - serviceBreakdown (used by Admin Portal)
 */
export const DEFAULT_DELIVERY_POLICY = {
  mode: "threshold",
  minOrderValue: 149,
  deliveryFee: 30,
  freeDeliveryAbove: 300,
  passFreeDeliveryAbove: 149,
  passDeliveryFee: 30,
  subscriberMinOrderValue: 0,
  passPlanOrderFreeDelivery: true,
};

const PURE_STORE_ADDR_RE =
  /^(store\s*walk[-\s]*in|walk[-\s]*in|andes(\s+laundry(\s+store)?)?|dark\s*store|self\s*pickup|store\s*pickup|counter|shop|unknown|n\/a|-)$/i;

export function isWalkInOrder(order = {}) {
  if (!order || typeof order !== "object") return false;
  if (order.isWalkIn === true || order.walkIn === true) return true;
  const oid = String(order.id ?? order.orderId ?? "").toLowerCase().trim();
  if (oid.startsWith("walkin_")) return true;
  const fields = [
    order.source,
    order.orderSource,
    order.orderChannel,
    order.channel,
    order.leadSource,
    order.orderType,
    order.platform,
    order.bookingSource,
  ];
  for (const f of fields) {
    const s = String(f || "").toLowerCase().trim();
    if (!s) continue;
    if (
      s === "outlet" ||
      s === "store_walkin" ||
      s === "store_walk_in" ||
      s === "store walk-in" ||
      s === "store walk in" ||
      s === "walk_in" ||
      s === "walk-in" ||
      s === "walkin" ||
      s === "walk in" ||
      s === "counter"
    ) {
      return true;
    }
  }
  const addr = [
    order?.location?.userEnteredAddress,
    order?.location?.address,
    typeof order?.deliveryAddress === "string"
      ? order.deliveryAddress
      : order?.deliveryAddress?.address || order?.deliveryAddress?.addressLine,
    order?.address,
    order?.formattedAddress,
  ].find((c) => typeof c === "string" && c.trim());
  if (addr && /^store\s*walk[-\s]*in$/i.test(addr.trim())) return true;
  return false;
}

export function isPureStoreWalkInOrder(order = {}) {
  const oid = String(order?.id ?? order?.orderId ?? "").toLowerCase().trim();
  const src = String(order?.source ?? order?.orderSource ?? order?.orderChannel ?? order?.channel ?? order?.leadSource ?? "").toLowerCase().trim();
  const isWalkIn =
    order?.isWalkIn === true ||
    order?.walkIn === true ||
    oid.startsWith("walkin_") ||
    src === "walk_in" ||
    src === "walk-in" ||
    src === "walkin" ||
    src === "walk in";
  if (!isWalkIn) return false;
  if (order?.isStorePickup === true) return true;
  if (order?.deliverySelected === false) return true;
  if (order?.deliverySelected === true) return false;
  const addr = [
    order?.location?.userEnteredAddress,
    order?.location?.address,
    typeof order?.deliveryAddress === "string"
      ? order.deliveryAddress
      : order?.deliveryAddress?.address || order?.deliveryAddress?.addressLine,
    order?.address,
    order?.formattedAddress,
  ].find((c) => typeof c === "string" && c.trim());
  return !addr || PURE_STORE_ADDR_RE.test(addr.trim());
}

/** Detect test / QA / demo rider accounts consistently across Admin views. */
export function isTestRiderLike(rider) {
  if (!rider || typeof rider !== "object") return false;
  if (rider.isTestRider === true || rider.isTest === true || rider.testRider === true || rider.isDemo === true) {
    return true;
  }
  const name = String(rider.name || rider.fullName || rider.displayName || rider.riderName || "").trim().toLowerCase();
  const email = String(rider.email || "").trim().toLowerCase();
  if (/\b(test|qa|dummy|demo)\b/i.test(name)) return true;
  if (/(^|[._+-])(test|qa|dummy|demo)([._+-]|@)/i.test(email)) return true;
  return false;
}

/** Active non-test field rider predicate aligned with Manager Dashboard. */
export function isActiveDispatchRider(rider) {
  if (!rider || typeof rider !== "object") return false;
  if (rider.deleted === true || rider.isDeleted === true || rider.removedAt) return false;
  if (rider.isActive === false || rider.active === false) return false;
  const role = String(rider.role || "").toLowerCase().trim();
  if (role === "ridermanager" || role === "admin" || role === "developer") return false;
  if (isTestRiderLike(rider)) return false;
  return true;
}

/** Mirrors backend `delivery_policy.ts` fee resolution so portals never retain stale ₹30 fees. */
export function resolveB2cDeliveryFee(order = {}, itemSubtotal = 0, policy = null) {
  const p = { ...DEFAULT_DELIVERY_POLICY, ...(policy && typeof policy === "object" ? policy : {}) };
  const existingFee = Math.max(
    Number(order?.deliveryFee ?? order?.deliveryCharge ?? order?.charges ?? order?.breakdown?.fees?.chargesSubtotal ?? 0) || 0,
    0
  );
  if (order?.isStorePickup === true || isPureStoreWalkInOrder(order)) {
    return { deliveryFee: 0, freeDeliveryApplied: true, reason: "store_pickup" };
  }
  if (order?.deliveryFeeManuallyOverridden === true) {
    return { deliveryFee: existingFee, freeDeliveryApplied: existingFee <= 0, reason: "manual_override" };
  }
  const couponMeta = order?.breakdown?.coupon && typeof order.breakdown.coupon === "object" ? order.breakdown.coupon : {};
  const couponType = String(order?.couponType ?? couponMeta.type ?? "").toLowerCase().trim();
  const couponCode = String(order?.couponCode ?? couponMeta.code ?? "").trim();
  if (
    couponType === "free_delivery" ||
    couponType === "freedelivery" ||
    /^free[_\s-]*del/i.test(couponCode) ||
    order?.passCovered === true ||
    order?.unlimitedDelivery === true ||
    order?.breakdown?.subscription
  ) {
    return { deliveryFee: 0, freeDeliveryApplied: true, reason: "perk_or_coupon" };
  }
  if (itemSubtotal <= 0 && (order?.weightPending === true || order?.breakdown?.weightPending === true) && existingFee > 0) {
    return { deliveryFee: existingFee, freeDeliveryApplied: false, reason: "weight_pending" };
  }
  const passActive = Boolean(order?.passApplied || order?.andesPassApplied || String(order?.passPlanId || "").trim());
  const baseFee = Math.max(0, Number(p.deliveryFee) || 30);
  const freeAbove = passActive
    ? Math.max(0, Number(p.passFreeDeliveryAbove) || 149)
    : Math.max(0, Number(p.freeDeliveryAbove ?? p.free_delivery_threshold) || 300);
  const applicableFee = passActive ? (Number(p.passDeliveryFee) > 0 ? Number(p.passDeliveryFee) : baseFee) : baseFee;

  if (p.mode === "always_free") {
    return { deliveryFee: 0, freeDeliveryApplied: true, reason: "always_free" };
  }
  if (Array.isArray(p.slabs) && p.mode === "slabs" && p.slabs.length > 0) {
    const sorted = [...p.slabs].sort((a, b) => (Number(a.minOrder) || 0) - (Number(b.minOrder) || 0));
    let fee = applicableFee;
    sorted.forEach((s) => {
      if (itemSubtotal >= (Number(s.minOrder) || 0)) fee = Math.max(0, Number(s.fee) || 0);
    });
    return { deliveryFee: fee, freeDeliveryApplied: fee <= 0, reason: "slabs" };
  }
  const fee = itemSubtotal >= freeAbove ? 0 : applicableFee;
  return { deliveryFee: fee, freeDeliveryApplied: fee <= 0, reason: fee <= 0 ? "threshold_met" : "below_threshold" };
}

export function recalculateB2COrderTotal(order = {}, newWeightRaw = 0, manualAmountOverride = null, deliveryPolicy = null) {
  const newWeight = Math.max(0, parseFloat(newWeightRaw) || 0);

  // 1. Identify existing service lines
  let serviceBreakdown = Array.isArray(order.serviceBreakdown) && order.serviceBreakdown.length > 0
    ? order.serviceBreakdown.map((item) => ({ ...item }))
    : [];

  // If no serviceBreakdown, create from order.service or order.breakdown
  if (serviceBreakdown.length === 0) {
    const primaryName = order.service || "Wash & Fold";
    serviceBreakdown = [
      {
        id: `svc-${Date.now()}`,
        name: primaryName,
        weight: newWeight,
        quantity: Number(order.items || order.clothesCount || 1),
        amount: 0,
      }
    ];
  }

  // Determine which services are per-kg vs per-piece
  let totalKgWeightExisting = 0;
  let kgLineCount = 0;
  serviceBreakdown.forEach((item) => {
    if (item.isKg === true || isKgService(item.name || item.serviceType)) {
      totalKgWeightExisting += Math.max(0, Number(item.weight || 0));
      kgLineCount += 1;
    }
  });

  // Calculate new per-kg and per-piece sub-totals
  let kgCost = 0;
  let pieceCost = 0;
  let primaryRatePerKg = 0;
  let seenKgIdx = 0;

  const updatedServiceBreakdown = serviceBreakdown.map((item) => {
    const name = item.name || item.serviceType || "Wash & Fold";
    if (item.isKg === true || isKgService(name)) {
      const explicitLineRate = Number(item.rate);
      const rate = explicitLineRate > 0 ? explicitLineRate : getServiceRatePerKg(name, order);
      if (!primaryRatePerKg) primaryRatePerKg = rate;

      let assignedWeight = newWeight;
      if (kgLineCount > 1) {
        if (totalKgWeightExisting > 0 && Math.abs(totalKgWeightExisting - newWeight) < 0.05) {
          assignedWeight = Math.max(0, Number(item.weight) || 0);
        } else if (totalKgWeightExisting > 0) {
          assignedWeight = Number(item.weight) > 0
            ? Math.round((Number(item.weight) / totalKgWeightExisting) * newWeight * 10) / 10
            : 0;
        } else {
          assignedWeight = seenKgIdx === 0 ? newWeight : 0;
        }
      }
      seenKgIdx += 1;
      const itemAmount = Math.round(assignedWeight * rate);
      kgCost += itemAmount;

      return {
        ...item,
        name,
        rate,
        weight: assignedWeight,
        amount: itemAmount,
      };
    } else {
      // Piece-based service
      const qty = Math.max(0, Number(item.quantity ?? item.qty ?? 1) || 0);
      const unitRate = Number(item.unitRate ?? item.rate ?? 0) || 0;
      const itemAmount = unitRate > 0 ? Math.round(unitRate * qty) : Math.max(0, Number(item.amount || 0));
      pieceCost += itemAmount;
      return { ...item, name, quantity: qty, unitRate: unitRate || (qty > 0 ? Math.round(itemAmount / qty) : 0), amount: itemAmount };
    }
  });

  // If no per-kg service was found in breakdown, assume primary service is per-kg
  if (kgCost === 0 && newWeight > 0) {
    const fallbackRate = getServiceRatePerKg(order.service || "Wash & Fold", order);
    primaryRatePerKg = fallbackRate;
    kgCost = Math.round(newWeight * fallbackRate);
    if (updatedServiceBreakdown.length > 0 && isKgService(updatedServiceBreakdown[0].name || updatedServiceBreakdown[0].serviceType)) {
      updatedServiceBreakdown[0].weight = newWeight;
      updatedServiceBreakdown[0].rate = fallbackRate;
      updatedServiceBreakdown[0].amount = kgCost;
    }
  }

  // Fallback for piece cost if not in serviceBreakdown but in order.breakdown.perPiece
  if (pieceCost === 0 && updatedServiceBreakdown.every((it) => isKgService(it.name || it.serviceType)) && typeof order.breakdown?.perPiece?.subtotal === "number") {
    pieceCost = Number(order.breakdown.perPiece.subtotal);
  }

  // Fees & Extra Charges (re-evaluate live delivery policy so stale fees never stick)
  const convenienceFee = Number(
    order.convenienceFee ?? order.breakdown?.fees?.convenienceFee ?? 0
  );
  const itemSubtotal = kgCost + pieceCost;
  const delRes = resolveB2cDeliveryFee(order, itemSubtotal, deliveryPolicy);
  const extraCharges = delRes.deliveryFee;

  // Discounts
  const rawCouponDiscount = Number(
    order.couponDiscount ??
    order.breakdown?.couponDiscount ??
    order.breakdown?.fees?.couponDiscount ??
    0
  );
  const couponDiscount = isFreeDeliveryCoupon({ ...order, deliveryFee: extraCharges }) ? 0 : rawCouponDiscount;
  const promotionDiscount = Number(
    order.promotionDiscount ??
    order.promoDiscount ??
    order.breakdown?.promotionDiscount ??
    order.breakdown?.fees?.promotionDiscount ??
    0
  );
  const walletAmountUsed = Number(
    order.walletAmountUsed ??
    order.breakdown?.fees?.walletAmountUsed ??
    0
  );

  // Computed Totals
  const subtotalBeforeDiscounts = kgCost + pieceCost + convenienceFee + extraCharges;
  const calculatedOriginalTotal = Math.max(0, Math.round(subtotalBeforeDiscounts - couponDiscount - promotionDiscount));
  const calculatedFinalTotal = Math.max(0, Math.round(calculatedOriginalTotal - walletAmountUsed));

  // If manual override is explicitly provided, respect it for final total
  const finalTotal = manualAmountOverride !== null && manualAmountOverride !== undefined && !isNaN(Number(manualAmountOverride))
    ? Math.max(0, Math.round(Number(manualAmountOverride)))
    : calculatedFinalTotal;

  const originalTotalCost = manualAmountOverride !== null && manualAmountOverride !== undefined && !isNaN(Number(manualAmountOverride))
    ? Math.max(0, Math.round(Number(manualAmountOverride) + walletAmountUsed))
    : calculatedOriginalTotal;

  // Build breakdown object matching User App, Store App, and Rider App schema
  const rebuiltPerKgItems = updatedServiceBreakdown
    .filter((it) => isKgService(it.name || it.serviceType))
    .map((it) => ({
      name: it.name,
      rate: Number(it.rate || primaryRatePerKg || 79),
      weight: Number(it.weight || 0),
      subtotal: Number(it.amount || 0),
      amount: Number(it.amount || 0),
    }));
  const rebuiltPerPieceItems = updatedServiceBreakdown
    .filter((it) => !isKgService(it.name || it.serviceType))
    .map((it) => ({
      name: it.name,
      rate: Number(it.unitRate || it.rate || 0),
      quantity: Math.max(0, Number(it.quantity || 0)),
      subtotal: Number(it.amount || 0),
      amount: Number(it.amount || 0),
    }));
  const primaryServiceName = updatedServiceBreakdown[0]?.name || order.service || "Laundry";
  const updatedBreakdown = {
    ...(order.breakdown || {}),
    perKg: {
      ...(order.breakdown?.perKg || {}),
      services: {
        ...(order.breakdown?.perKg?.services || {}),
        ...(rebuiltPerKgItems.length > 0 ? { [rebuiltPerKgItems[0].name]: rebuiltPerKgItems[0].rate } : {}),
      },
      items: rebuiltPerKgItems,
      highestRate: primaryRatePerKg || rebuiltPerKgItems[0]?.rate || 79,
      weight: newWeight,
      subtotal: kgCost,
    },
    perPiece: {
      ...(order.breakdown?.perPiece || {}),
      subtotal: pieceCost,
      items: rebuiltPerPieceItems,
    },
    fees: {
      ...(order.breakdown?.fees || {}),
      convenienceFee,
      chargesSubtotal: extraCharges,
      walletAmountUsed,
      couponDiscount,
      promotionDiscount,
    },
    subtotal: kgCost + pieceCost,
    couponDiscount,
    promotionDiscount,
    total: finalTotal,
    totalCost: finalTotal,
  };

  // Build perKgDetails for legacy sync
  const updatedPerKgDetails = {};
  rebuiltPerKgItems.forEach((it) => {
    updatedPerKgDetails[it.name] = {
      ...(order.perKgDetails?.[it.name] || {}),
      rate: it.rate,
      weight: it.weight,
      subtotal: it.subtotal,
      amount: it.amount,
    };
  });

  return {
    total: finalTotal,
    amount: finalTotal,
    totalCost: finalTotal,
    totalAmount: finalTotal,
    finalAmount: finalTotal,
    originalTotalCost,
    calculatedAmount: finalTotal,
    weight: newWeight,
    clothesWeightKg: newWeight,
    ratePerKg: primaryRatePerKg || 79,
    deliveryFee: extraCharges,
    deliveryCharge: extraCharges,
    freeDeliveryApplied: extraCharges <= 0,
    breakdown: updatedBreakdown,
    perKgDetails: updatedPerKgDetails,
    serviceBreakdown: updatedServiceBreakdown,
  };
}
