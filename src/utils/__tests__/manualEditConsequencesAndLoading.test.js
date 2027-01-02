import { describe, expect, test } from "vitest";
import {
  looksLikeFirebaseUid,
  readCustomerDeepLinkParam,
  resolveSubscriberDrawerState,
} from "../subscriberDeepLink";
import {
  analyzeBagOverrideConsequences,
  analyzeDeliveryOverrideConsequences,
  analyzeOrderManualEditConsequences,
  analyzeWalletAdjustConsequences,
} from "../manualEditConsequences";

describe("subscriberDeepLink helpers", () => {
  test("parses customer param and identifies Firebase UIDs", () => {
    expect(readCustomerDeepLinkParam("?section=subscribers&customer=HR4BWoVGPec2B4mptc8Eyh5UVsq2")).toBe(
      "HR4BWoVGPec2B4mptc8Eyh5UVsq2"
    );
    expect(readCustomerDeepLinkParam("?section=subscribers")).toBe("");
    expect(looksLikeFirebaseUid("HR4BWoVGPec2B4mptc8Eyh5UVsq2")).toBe(true);
    expect(looksLikeFirebaseUid("+919890216200")).toBe(false);
    expect(looksLikeFirebaseUid("Haresh Sabnani")).toBe(false);
    expect(looksLikeFirebaseUid("user@andes.co.in")).toBe(false);
  });

  test("resolves drawer states cleanly including instant loading and early dismiss", () => {
    expect(
      resolveSubscriberDrawerState({ member: null, deepLinkCustomer: "HR4BWoVGPec2B4mptc8Eyh5UVsq2", deepLinkDismissed: false, loading: true })
    ).toEqual({ open: true, mode: "loading" });

    expect(
      resolveSubscriberDrawerState({ member: { uid: "u1" }, deepLinkCustomer: "u1", deepLinkDismissed: false, loading: true })
    ).toEqual({ open: true, mode: "ready" });

    expect(
      resolveSubscriberDrawerState({ member: null, deepLinkCustomer: "HR4BWoVGPec2B4mptc8Eyh5UVsq2", deepLinkDismissed: true, loading: false })
    ).toEqual({ open: false, mode: "closed" });

    expect(
      resolveSubscriberDrawerState({ member: null, deepLinkCustomer: "HR4BWoVGPec2B4mptc8Eyh5UVsq2", deepLinkDismissed: false, loading: false })
    ).toEqual({ open: true, mode: "not_found" });
  });
});

describe("manualEditConsequences", () => {
  test("flags manual amount override locking the bill", () => {
    const impact = analyzeOrderManualEditConsequences({
      beforeOrder: { totalCost: 444, paymentStatus: "pending" },
      draft: { totalCost: 350, manualAmountOverride: true },
      context: "payment",
    });
    expect(impact.hasChanges).toBe(true);
    expect(impact.severity).toBe("danger");
    expect(impact.diffs.some((d) => d.label === "Order Total" && d.from === "₹444" && d.to === "₹350")).toBe(true);
    expect(impact.consequences.some((c) => /locked by manual override/i.test(c.title))).toBe(true);
  });

  test("flags delivery fee manual override bypassing thresholds", () => {
    const impact = analyzeOrderManualEditConsequences({
      beforeOrder: { deliveryFee: 30 },
      draft: { deliveryFee: 0, deliveryFeeManuallyOverridden: true },
    });
    expect(impact.consequences.some((c) => /delivery fee policy/i.test(c.title))).toBe(true);
  });

  test("flags marking paid without gateway ID and reopening paid order to unpaid", () => {
    const toPaid = analyzeOrderManualEditConsequences({
      beforeOrder: { totalCost: 250, paymentStatus: "pending" },
      draft: { paymentStatus: "paid", paymentMethod: "upi" },
    });
    expect(toPaid.severity).toBe("danger");
    expect(toPaid.consequences.some((c) => /no gateway payment id/i.test(c.detail))).toBe(true);

    const toUnpaid = analyzeOrderManualEditConsequences({
      beforeOrder: { totalCost: 250, paymentStatus: "completed" },
      draft: { paymentStatus: "pending" },
    });
    expect(toUnpaid.severity).toBe("danger");
    expect(toUnpaid.consequences.some((c) => /reopens order as unpaid/i.test(c.title))).toBe(true);
  });

  test("warns when editing items under a locked manual total", () => {
    const impact = analyzeOrderManualEditConsequences({
      beforeOrder: { totalCost: 500, manualAmountOverride: true, clothesWeightKg: 4 },
      draft: { weight: 6, itemsChanged: true },
    });
    expect(impact.severity).toBe("danger");
    expect(impact.consequences.some((c) => /keep the old bill/i.test(c.title))).toBe(true);
  });

  test("warns on manual delivered (OTP bypass + unpaid), cancelled->active, and area override", () => {
    const deliv = analyzeOrderManualEditConsequences({
      beforeOrder: { status: "ready for delivery", totalCost: 384, paymentStatus: "pending" },
      draft: { status: "delivered" },
    });
    expect(deliv.severity).toBe("danger");
    expect(deliv.consequences.some((c) => /otp/i.test(c.title) && /unpaid/i.test(c.title))).toBe(true);

    const reopen = analyzeOrderManualEditConsequences({
      beforeOrder: { status: "cancelled" },
      draft: { status: "pending" },
    });
    expect(reopen.consequences.some((c) => /reopens a cancelled/i.test(c.title))).toBe(true);

    const area = analyzeOrderManualEditConsequences({
      beforeOrder: { area: "Kothrud" },
      draft: { area: "Bavdhan" },
    });
    expect(area.consequences.some((c) => /area override/i.test(c.title))).toBe(true);
  });

  test("analyzes bag, delivery override, and wallet adjust consequences", () => {
    const bag = analyzeBagOverrideConsequences({
      bagCode: "3KCY",
      before: { status: "at_store", stage: "ready", lane: "wash_fold", slotId: "G1", orderId: "ord1" },
      next: { status: "unassigned", stage: "", lane: "wash_fold", slotId: "CR1", orderId: "" },
    });
    expect(bag.hasChanges).toBe(true);
    expect(bag.severity).toBe("danger");
    expect(bag.consequences.some((c) => /released from its order/i.test(c.title))).toBe(true);

    const ov = analyzeDeliveryOverrideConsequences({ customerName: "Aryan", mode: "always_free" });
    expect(ov.severity).toBe("danger");

    const w = analyzeWalletAdjustConsequences({ customerName: "Aryan", mode: "credit", amount: 150, currentBalance: 50 });
    expect(w.diffs[0]).toEqual({ label: "Wallet Balance", from: "₹50", to: "₹200" });
    expect(w.consequences.some((c) => /adds spendable/i.test(c.title))).toBe(true);
  });
});
