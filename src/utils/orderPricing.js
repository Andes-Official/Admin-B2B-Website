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
export function recalculateB2COrderTotal(order = {}, newWeightRaw = 0, manualAmountOverride = null) {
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

  // Fees & Extra Charges
  const convenienceFee = Number(
    order.convenienceFee ?? order.breakdown?.fees?.convenienceFee ?? 0
  );
  const extraCharges = Number(
    order.deliveryFee ??
    order.charges ??
    order.breakdown?.fees?.chargesSubtotal ??
    order.deliveryCharge ??
    0
  );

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
    breakdown: updatedBreakdown,
    perKgDetails: updatedPerKgDetails,
    serviceBreakdown: updatedServiceBreakdown,
  };
}
