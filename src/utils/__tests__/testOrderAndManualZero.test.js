import { describe, expect, test } from "vitest";
import { normalizeOrder } from "../orderNormalization";
import { canonicalOrderTotal } from "../partialDelivery";
import { isTestOrder } from "../canonicalAnalytics";
import { computeDailyChecklistMetrics } from "../checklistMetrics";
import { b2cRecord } from "../../metrics/shared/records";

describe("Test Order flags and manual ₹0 overrides (Admin Preview)", () => {
  test("normalizeOrder honors explicit ₹0 manual override and keeps order out of RIDER_TRACKING / ABANDONED_CART", () => {
    const raw = {
      id: "ord_manual_zero_1",
      userName: "Priya Sharma",
      userMobile: "+919822112233",
      status: "delivered",
      createdAt: "2026-12-30T09:00:00+05:30",
      pickupDate: "2026-12-30",
      totalCost: 0,
      total: 0,
      amount: 0,
      payableAmount: 0,
      originalTotalCost: 326,
      manualAmountOverride: true,
      paymentStatus: "completed",
      paymentUpdatedAt: "2026-12-30T11:00:00+05:30",
      paymentData: { totalWithFee: 326 },
      breakdown: { perPiece: { items: [{ name: "Saree (Dry Cleaning)", quantity: 1, rate: 200, subtotal: 200 }] }, total: 326 },
      services: { "Saree (Dry Cleaning)": 1 },
      clothesCount: 1,
    };
    const norm = normalizeOrder(raw, "cartdetails");
    expect(norm.amount).toBe(0);
    expect(norm.manualAmountOverride).toBe(true);
    expect(norm.type).toBe("regular");
    expect(norm.status).not.toBe("Abandoned");
    expect(norm.isTestOrder).toBeUndefined();

    // Even with zeroed originalTotalCost & empty items, manualAmountOverride avoids RIDER_TRACKING / ABANDONED_CART
    const bareZero = normalizeOrder({
      id: "ord_manual_zero_2",
      userName: "Rohan Joshi",
      status: "delivered",
      createdAt: "2026-12-30T10:00:00+05:30",
      totalCost: 0,
      originalTotalCost: 0,
      manualAmountOverride: true,
      paymentStatus: "completed",
      paymentUpdatedAt: "2026-12-30T12:00:00+05:30",
    }, "cartdetails");
    expect(bareZero.amount).toBe(0);
    expect(bareZero.type).toBe("regular");
    expect(bareZero.status).not.toBe("Abandoned");
  });

  test("normalizeOrder preserves explicit boolean test flags without forcing undefined -> false", () => {
    const marked = normalizeOrder({
      id: "ord_test_true",
      userName: "Priya Sharma",
      totalCost: 200,
      isTestOrder: true,
      isTest: true,
      testOrder: true,
    }, "cartdetails");
    expect(marked.isTestOrder).toBe(true);
    expect(marked.isTest).toBe(true);
    expect(marked.testOrder).toBe(true);

    const unmarked = normalizeOrder({
      id: "ord_test_false",
      userName: "Testarosa Patel",
      totalCost: 200,
      isTestOrder: false,
    }, "cartdetails");
    expect(unmarked.isTestOrder).toBe(false);

    const heuristicQa = normalizeOrder({
      id: "ord_qa_heuristic",
      userName: "Andes Test User",
      totalCost: 200,
    }, "cartdetails");
    expect(heuristicQa.isTestOrder).toBeUndefined();
    expect(isTestOrder(heuristicQa)).toBe(true);
  });

  test("canonicalOrderTotal honors manual ₹0 override and verification.payment.amount === 0", () => {
    expect(canonicalOrderTotal({ totalCost: 0, originalTotalCost: 326, payableAmount: 326, manualAmountOverride: true })).toBe(0);
    expect(canonicalOrderTotal({ totalCost: 326, manualAmountOverride: true }, { payment: { amount: 0 } })).toBe(0);
    expect(canonicalOrderTotal({ totalCost: 0, paymentUpdatedAt: "2026-12-30T12:00:00+05:30" })).toBe(0);
    expect(canonicalOrderTotal({ totalCost: 180, manualAmountOverride: true }, { payment: { amount: 180 } })).toBe(180);
  });

  test("canonicalAnalytics.isTestOrder flags explicit flags (incl isDemo) and respects explicit isTestOrder: false", () => {
    expect(isTestOrder({ isTestOrder: true, customerName: "Priya Sharma" })).toBe(true);
    expect(isTestOrder({ isTest: true, customerName: "Priya Sharma" })).toBe(true);
    expect(isTestOrder({ testOrder: true, customerName: "Priya Sharma" })).toBe(true);
    expect(isTestOrder({ isDemo: true, customerName: "Priya Sharma" })).toBe(true);
    expect(isTestOrder({ isTestOrder: false, customerName: "Andes Test User" })).toBe(false);
    expect(isTestOrder({ isTestOrder: false, isTest: true, customerName: "Priya Sharma" })).toBe(true);
  });

  test("computeDailyChecklistMetrics excludes test orders from order counts and collected revenue", () => {
    const day = "2026-12-30";
    const nowMs = Date.parse(`${day}T18:00:00+05:30`);
    const realOrd = normalizeOrder({
      id: "chk_real_1",
      userName: "Asha Rao",
      userMobile: "+919822111222",
      status: "delivered",
      createdAt: `${day}T09:00:00+05:30`,
      pickupDate: day,
      deliveredAt: `${day}T14:00:00+05:30`,
      totalCost: 250,
      payableAmount: 250,
      paymentStatus: "completed",
      paymentDoneOnDelivery: true,
      paymentMethod: "upi",
      services: { "Wash & Fold": 1 },
      clothesCount: 5,
    }, "cartdetails");
    const testOrd = normalizeOrder({
      id: "chk_test_1",
      userName: "Internal Staff",
      userMobile: "+919822333444",
      status: "delivered",
      createdAt: `${day}T10:00:00+05:30`,
      pickupDate: day,
      deliveredAt: `${day}T15:00:00+05:30`,
      totalCost: 900,
      payableAmount: 900,
      paymentStatus: "completed",
      paymentDoneOnDelivery: true,
      paymentMethod: "upi",
      services: { "Wash & Fold": 1 },
      clothesCount: 10,
      isTestOrder: true,
    }, "cartdetails");

    const withTest = computeDailyChecklistMetrics({
      selectedDate: day,
      nowMs,
      orders: [realOrd, testOrd],
    });
    const withoutTest = computeDailyChecklistMetrics({
      selectedDate: day,
      nowMs,
      orders: [realOrd],
    });
    expect(withTest).toEqual(withoutTest);
  });

  test("b2cRecord returns null when order or verification is flagged as a test order", () => {
    const base = {
      id: "rec_1",
      totalCost: 300,
      breakdownReady: true,
      paymentStatus: "completed",
      createdAt: "2026-12-30T10:00:00+05:30",
    };
    expect(b2cRecord(base)).not.toBeNull();
    expect(b2cRecord({ ...base, isTestOrder: true })).toBeNull();
    expect(b2cRecord({ ...base, isTest: true })).toBeNull();
    expect(b2cRecord({ ...base, testOrder: true })).toBeNull();
    expect(b2cRecord({ ...base, isDemo: true })).toBeNull();
    expect(b2cRecord(base, { isTestOrder: true })).toBeNull();
  });
});
