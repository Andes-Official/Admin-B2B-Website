import { describe, expect, test } from "vitest";
import { detectOrderBagBillMismatch } from "../orderBagDetails";

describe("detectOrderBagBillMismatch", () => {
  test("catches all Order #3672 mismatches (service, weight, piece count, delivered stuck bags)", () => {
    const orderDoc = {
      id: "NO62tbY0TsdKUj5YVwpR",
      globalOrderNumber: 3672,
      status: "delivered",
      isDelivered: true,
      clothesWeightKg: 11.2,
      clothesCount: 68,
      services: {
        "Wash & Fold_regular": 1,
        "Iron_regular": 20,
        "Sports Shoes_regular": 1,
      },
      perKgDetails: {
        "Wash & Fold": { count: 45, weight: 5.2 },
      },
      breakdown: {
        perKg: { items: [{ name: "Wash & Fold_regular", weight: 5.2, rate: 59, amount: 306.8 }] },
        perPiece: {
          items: [
            { name: "Iron_regular", quantity: 20, rate: 10, subtotal: 200 },
            { name: "Sports Shoes_regular", quantity: 1, rate: 199, subtotal: 199 },
          ],
        },
        total: 605.8,
      },
    };
    const linkedBags = [
      { id: "3KCY", displayCode: "3KCY", status: "out_for_delivery", service_lane: "wash_iron", clothCount: 45, slot_id: "" },
      { id: "JVV3", displayCode: "JVV3", status: "out_for_delivery", service_lane: "wash_iron", clothCount: 22, slot_id: "" },
      { id: "5X2V", displayCode: "5X2V", status: "out_for_delivery", service_lane: "wash_iron", clothCount: 15, slot_id: "" },
      { id: "UPWN", displayCode: "UPWN", status: "out_for_delivery", service_lane: "wash_iron", clothCount: 8, slot_id: "" },
      { id: "KP6A", displayCode: "KP6A", status: "out_for_delivery", service_lane: "iron_only", clothCount: 7, slot_id: "" },
      { id: "BUMG", displayCode: "BUMG", status: "at_store", service_lane: "shoes", clothCount: 1, slot_id: "HU1" },
    ];

    const res = detectOrderBagBillMismatch(orderDoc, linkedBags);
    expect(res.hasMismatch).toBe(true);
    const codes = res.issues.map((i) => i.code);
    expect(codes).toContain("delivered_stuck_bags");
    expect(codes).toContain("service_mismatch");
    expect(codes).toContain("weight_mismatch");
    expect(codes).toContain("piece_mismatch");
  });

  test("returns no mismatch when bags and bill align and delivered bags are unassigned", () => {
    const orderDoc = {
      id: "clean1",
      status: "delivered",
      isDelivered: true,
      clothesWeightKg: 4.0,
      clothesCount: 10,
      services: { "Wash & Fold_regular": 1 },
      breakdown: {
        perKg: { items: [{ name: "Wash & Fold_regular", weight: 4.0, rate: 59, amount: 236 }] },
        perPiece: { items: [] },
        total: 236,
      },
    };
    const linkedBags = [
      { id: "AB12", status: "unassigned", service_lane: "wash_fold", clothCount: 10, slot_id: "" },
    ];
    expect(detectOrderBagBillMismatch(orderDoc, linkedBags).hasMismatch).toBe(false);
  });

  test("flags unsaved formOverride lane mismatch before saving", () => {
    const orderDoc = {
      id: "o2",
      status: "reached laundry facility",
      clothesWeightKg: 5,
      clothesCount: 12,
      services: { "Wash & Fold_regular": 1 },
      breakdown: {
        perKg: { items: [{ name: "Wash & Fold_regular", weight: 5, rate: 59, amount: 295 }] },
        perPiece: { items: [] },
      },
    };
    const linkedBags = [
      { id: "AB12", status: "at_store", service_lane: "wash_fold", clothCount: 12, slot_id: "A11" },
    ];
    const res = detectOrderBagBillMismatch(orderDoc, linkedBags, {
      bagId: "AB12",
      status: "at_store",
      service_lane: "wash_iron",
      current_service: "Wash & Iron",
    });
    expect(res.hasMismatch).toBe(true);
    expect(res.issues.some((i) => i.code === "service_mismatch")).toBe(true);
  });
});
