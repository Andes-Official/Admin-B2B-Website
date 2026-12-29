import { describe, it, expect } from "vitest";
import { normalizeOrder } from "../orderNormalization";
import { resolveB2cDeliveryFee, recalculateB2COrderTotal } from "../orderPricing";

describe("Order #720901 breakdown & delivery policy", () => {
  const rawOrder720901 = {
    id: "walkin_1798216412157_5qhkr",
    globalOrderNumber: 720901,
    isWalkIn: true,
    deliverySelected: true,
    status: "ready for delivery",
    clothesCount: 11,
    clothesWeightKg: 3,
    weight: 3,
    address: "Popular Nagar, Warje, Pune, Maharashtra, India",
    services: [
      {
        name: "Wash & Iron",
        unit: "kg",
        rate: 89,
        price: 89,
        pieces: 8,
        quantity: 8,
        weight: 3,
      },
    ],
    extraServices: [
      {
        name: "Shirt/Pant",
        quantity: 3,
        addedVia: "manager_site",
      },
    ],
    perKgDetails: {
      "Wash & Iron": { weight: 3, count: 8 },
    },
    breakdown: {
      perKg: {
        items: [{ name: "Wash & Iron", rate: 89, weight: 3, amount: 267 }],
        subtotal: 267,
      },
      perPiece: {
        items: [{ name: "Shirt/Pant", quantity: 3, rate: 59, subtotal: 177, isExtra: true }],
        subtotal: 177,
      },
      fees: {
        convenienceFee: 0,
        walletAmountUsed: 0,
        chargesSubtotal: 30,
      },
      total: 474,
    },
    deliveryFee: 30,
    freeDeliveryApplied: false,
    totalCost: 444,
    totalAmount: 444,
    amount: 444,
    finalAmount: 444,
  };

  it("merges extraServices and labels Wash & Iron as kg rate ₹89 = ₹267 and Shirt/Pant as ₹59 × 3 = ₹177", () => {
    const norm = normalizeOrder(rawOrder720901, "cartdetails");
    expect(norm.serviceBreakdown).toHaveLength(2);
    const wash = norm.serviceBreakdown.find((l) => l.name === "Wash & Iron");
    expect(wash.isKg).toBe(true);
    expect(wash.weight).toBe(3);
    expect(wash.rate).toBe(89);
    expect(wash.amount).toBe(267);
    const dc = norm.serviceBreakdown.find((l) => l.name === "Shirt/Pant");
    expect(dc.isKg).toBe(false);
    expect(dc.quantity).toBe(3);
    expect(dc.unitRate).toBe(59);
    expect(dc.amount).toBe(177);
  });

  it("waives stale ₹30 delivery fee when subtotal >= ₹300 or on store counter pickup", () => {
    expect(resolveB2cDeliveryFee(rawOrder720901, 444).deliveryFee).toBe(0);
    expect(
      resolveB2cDeliveryFee(
        { id: "walkin_1", isWalkIn: true, isStorePickup: true, deliverySelected: false, deliveryFee: 30 },
        118
      ).deliveryFee
    ).toBe(0);
    expect(
      resolveB2cDeliveryFee(
        { id: "ord_1", deliverySelected: true, deliveryFee: 30 },
        200
      ).deliveryFee
    ).toBe(30);
  });

  it("recalculates Order #720901 total to ₹444 with free delivery", () => {
    const norm = normalizeOrder(rawOrder720901, "cartdetails");
    const calc = recalculateB2COrderTotal(norm, 3);
    expect(calc.deliveryFee).toBe(0);
    expect(calc.freeDeliveryApplied).toBe(true);
    expect(calc.total).toBe(444);
    expect(calc.breakdown.fees.chargesSubtotal).toBe(0);
    expect(calc.breakdown.total).toBe(444);
  });
});
