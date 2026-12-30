import { describe, expect, it } from "vitest";
import {
  canCancelOrDeleteOrder,
  collectRiderPartialTrips,
  getOrderPartialMeta,
  getOrderPaymentEvents,
  getOrderRevenueEvents,
  isTerminalOrderStatus,
  previewEditedTotalDue,
} from "../partialDelivery";
import { resolveOrderPhase } from "../delayClassification";
import { resolvePaymentInfo } from "../orderNormalization";

const day1Ms = Date.parse("2026-12-28T14:00:00+05:30");
const day2Ms = Date.parse("2026-12-29T16:00:00+05:30");

function sample5BagOrder(overrides = {}) {
  return {
    id: "ord_5bag",
    globalOrderNumber: 901,
    status: "partially delivered",
    zoneStatus: "partially delivered",
    totalCost: 590,
    amountPaid: 472,
    amountDue: 118,
    paymentStatus: "pending",
    paymentDoneOnDelivery: false,
    paymentRecordedAt: { toDate: () => new Date(day1Ms), toMillis: () => day1Ms },
    partialDelivery: true,
    partialDeliveryReady: false,
    deliveredJuteBagIds: ["B1", "B2", "B3", "B4"],
    pendingJuteBagIds: ["B5"],
    juteBagIds: ["B5"],
    partialBill: {
      nowAmount: 472,
      laterAmount: 118,
      total: 590,
      prepaid: false,
      nowBagIds: ["B1", "B2", "B3", "B4"],
      laterBagIds: ["B5"],
      paidNow: 472,
      at: { toDate: () => new Date(day1Ms), toMillis: () => day1Ms },
    },
    partialDeliveries: [
      {
        at: { toDate: () => new Date(day1Ms), toMillis: () => day1Ms },
        riderId: "rider_a",
        reason: "customer_requested",
        reasonText: "Customer needed 4 bags now",
        note: "",
        bags: [
          { bagId: "B1", service: "Wash & Fold" },
          { bagId: "B2", service: "Wash & Fold" },
          { bagId: "B3", service: "Iron Only" },
          { bagId: "B4", service: "Dry Clean" },
        ],
        remaining: 1,
        handedTo: "customer",
        amountPaid: 472,
        amountLeft: 118,
      },
    ],
    ...overrides,
  };
}

describe("partialDelivery", () => {
  it("keeps partially delivered active and never terminal", () => {
    const o = sample5BagOrder();
    expect(isTerminalOrderStatus(o)).toBe(false);
    expect(resolveOrderPhase(o)).toBe("processing");
    const ready = sample5BagOrder({ partialDeliveryReady: true, readyBagIds: ["B5"] });
    expect(resolveOrderPhase(ready)).toBe("delivery");
  });

  it("never marks amountDue > 0 as paid even when paymentRecordedAt exists", () => {
    const o = sample5BagOrder();
    const info = resolvePaymentInfo(o);
    expect(info.isPaid).toBe(false);
    expect(info.paymentStatus).toBe("Part Paid");
    expect(info.amountPaid).toBe(472);
    expect(info.amountDue).toBe(118);
  });

  it("splits 5-bag ₹590 payment and revenue events across Day 1 and Day 2", () => {
    const day1 = sample5BagOrder();
    const evs1 = getOrderPaymentEvents(day1, { total: 590, isPaid: false, defaultPaidDay: "2026-12-28" });
    expect(evs1).toHaveLength(1);
    expect(evs1[0]).toMatchObject({ day: "2026-12-28", amount: 472 });

    const day2 = sample5BagOrder({
      status: "delivered",
      zoneStatus: "delivered",
      paymentStatus: "completed",
      isPaid: true,
      paymentDoneOnDelivery: true,
      amountPaid: 590,
      amountDue: 0,
      pendingJuteBagIds: [],
      partialBill: {
        ...sample5BagOrder().partialBill,
        laterPaidAt: { toDate: () => new Date(day2Ms), toMillis: () => day2Ms },
      },
    });
    const evs2 = getOrderPaymentEvents(day2, { total: 590, isPaid: true, defaultPaidDay: "2026-12-29" });
    expect(evs2.map((e) => [e.day, e.amount])).toEqual([
      ["2026-12-28", 472],
      ["2026-12-29", 118],
    ]);
    const rev2 = getOrderRevenueEvents(day2, {
      total: 590,
      isEligible: true,
      defaultRevDay: "2026-12-29",
      isDelivered: true,
      isFullyPaid: true,
    });
    expect(rev2.reduce((s, e) => s + e.amount, 0)).toBe(590);
  });

  it("computes refund warnings and blocks cancel/delete after part delivery", () => {
    const o = sample5BagOrder();
    expect(previewEditedTotalDue(o, 650)).toMatchObject({ alreadyPaid: 472, newDue: 178, needsRefund: false });
    expect(previewEditedTotalDue(o, 400)).toMatchObject({ alreadyPaid: 472, newDue: 0, overpaidBy: 72, needsRefund: true });
    expect(canCancelOrDeleteOrder(o).allowed).toBe(false);
    expect(canCancelOrDeleteOrder({ id: "ord_ok", status: "confirmed", totalCost: 200 }).allowed).toBe(true);
  });

  it("deduplicates rider partialHistory against order.partialDeliveries", () => {
    const o = sample5BagOrder();
    const rider = {
      id: "rider_a",
      partialHistory: {
        ord_5bag__0: {
          orderId: "ord_5bag",
          at: { toDate: () => new Date(day1Ms), toMillis: () => day1Ms },
          bags: [{ bagId: "B1" }, { bagId: "B2" }, { bagId: "B3" }, { bagId: "B4" }],
          remaining: 1,
          amountPaid: 472,
          amountLeft: 118,
          totalCost: 590,
        },
      },
    };
    const res = collectRiderPartialTrips(rider, [o], { dateFrom: "2026-12-28", dateTo: "2026-12-28" });
    expect(res.totalTrips).toBe(1);
    expect(res.totalCollected).toBe(472);
  });

  it("computes part-ready labels cleanly for remaining bags", () => {
    const o = sample5BagOrder({
      partialDeliveryReady: true,
      readyBagIds: ["B5"],
      pendingJuteBagIds: ["B5", "B6"],
    });
    const meta = getOrderPartialMeta(o);
    expect(meta.isPartReady).toBe(true);
    expect(meta.partReadyLabel).toBe("Ready for delivery · 1 of 2 bags");
    expect(meta.moneySplitLabel).toBe("Paid ₹472 · Due ₹118");
  });
});
