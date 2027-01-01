import { describe, expect, test } from "vitest";
import { computeCanonicalAnalytics, canonicalServiceName } from "../canonicalAnalytics";
import { validateAuditReason } from "../deletionReports";
import { computeRegularAnalytics } from "../../hooks/useRegularAnalytics";

describe("Grobot Admin Preview parity regression suite", () => {
  test("1d Facility Pulse & Channel Yield match Headline Net Revenue identically", () => {
    const nowMs = Date.parse("2027-01-01T18:00:00+05:30");
    const orders = [
      {
        id: "ord_prev_day_deliv_today",
        source: "cartdetails",
        status: "Delivered",
        rawStatus: "delivered",
        date: "2026-12-30",
        createdAt: "2026-12-30T10:00:00+05:30",
        dropDate: "2026-12-31",
        deliveredAt: "2027-01-01T14:00:00+05:30",
        deliverySource: "rider_app",
        amount: 374,
        totalCost: 374,
        clothesWeightKg: 3.8,
        paid: true,
        paymentStatus: "paid",
        channel: "App",
        service: "Wash & Iron",
        storeId: "kothrud-dark-store",
      },
      {
        id: "ord_placed_today_open",
        source: "cartdetails",
        status: "Pending",
        rawStatus: "pending",
        date: "2027-01-01",
        createdAt: "2027-01-01T11:00:00+05:30",
        amount: 200,
        totalCost: 200,
        channel: "App",
        service: "Wash & Fold",
        storeId: "kothrud-dark-store",
      },
    ];
    const res = computeCanonicalAnalytics({ orders, periodDays: 1, nowMs });
    expect(res.kpis.netRevenue).toBe(374);
    expect(res.kpis.ordersDelivered).toBe(1);
    const kothrud = res.stores.find((s) => s.id === "kothrud-dark-store");
    expect(kothrud.revenue).toBe(374);
    expect(kothrud.delivered).toBe(1);
    const channelSum = res.channels.reduce((sum, c) => sum + c.netRevenue, 0);
    expect(channelSum).toBe(374);
    expect(res.channels.reduce((sum, c) => sum + c.delivered, 0)).toBe(1);
    expect(res.dailySeries[0].netRevenue).toBe(374);
  });

  test("b2cRevenue + b2bRevenue === netRevenue with independent integer rounding", () => {
    const nowMs = Date.parse("2026-12-31T18:00:00+05:30");
    const orders = [
      {
        id: "b2c_1",
        source: "cartdetails",
        status: "Delivered",
        rawStatus: "delivered",
        date: "2026-12-10",
        amount: 100.4,
        totalCost: 100.4,
        clothesWeightKg: 2,
        service: "Wash & Fold",
        channel: "App",
      },
      {
        id: "b2b_1",
        source: "manager_b2b",
        type: "student",
        status: "Delivered",
        date: "2026-12-10",
        amount: 903.2258,
        totalCost: 903.2258,
        weight: 20,
        service: "Student Laundry",
        channel: "Institutional (B2B)",
      },
    ];
    const res = computeCanonicalAnalytics({ orders, periodDays: 30, nowMs });
    expect(res.kpis.b2cRevenue + res.kpis.b2bRevenue).toBe(res.kpis.netRevenue);
    const dec = res.monthlySeries.find((m) => m.monthKey === "2026-12");
    expect(dec.b2cRevenue + dec.b2bRevenue).toBe(dec.totalRevenue);
  });

  test("deliveredWeightKg retains weight for delivered subscription orders (no 0.0 kg bug)", () => {
    const nowMs = Date.parse("2027-01-01T18:00:00+05:30");
    const orders = [
      {
        id: "sub_deliv_1",
        source: "cartdetails",
        subscriptionOrder: true,
        status: "Delivered",
        rawStatus: "delivered",
        date: "2026-12-31",
        deliveredAt: "2026-12-31T15:00:00+05:30",
        amount: 0,
        totalCost: 0,
        clothesWeightKg: 4.5,
        service: "Wash & Fold",
        channel: "App",
      },
    ];
    const res = computeCanonicalAnalytics({ orders, periodDays: 3, nowMs });
    expect(res.kpis.ordersDelivered).toBe(1);
    expect(res.kpis.netRevenue).toBe(0);
    expect(res.kpis.totalDeliveredWeightKg).toBe(4.5);
  });

  test("services table revenue aligns with netRevenue (includes revenue-eligible Ready/OFD orders)", () => {
    const nowMs = Date.parse("2026-12-31T18:00:00+05:30");
    const orders = [
      {
        id: "ready_1",
        source: "cartdetails",
        status: "Ready for Delivery",
        rawStatus: "ready for delivery",
        date: "2026-12-28",
        amount: 450,
        totalCost: 450,
        clothesWeightKg: 5,
        service: "Wash & Iron",
        channel: "App",
      },
      {
        id: "deliv_1",
        source: "cartdetails",
        status: "Delivered",
        rawStatus: "delivered",
        date: "2026-12-29",
        deliveredAt: "2026-12-29T18:00:00+05:30",
        amount: 300,
        totalCost: 300,
        clothesWeightKg: 3,
        service: "Wash & Fold",
        channel: "App",
      },
    ];
    const res = computeCanonicalAnalytics({ orders, periodDays: 7, nowMs });
    const svcSum = res.services.reduce((sum, s) => sum + s.revenue, 0);
    expect(svcSum).toBe(res.kpis.netRevenue);
  });

  test("yearless dropDate like '31 Dec' does not parse to year 2001 in V8", () => {
    const nowMs = Date.parse("2027-01-01T18:00:00+05:30");
    const orders = [
      {
        id: "ontime_1",
        source: "cartdetails",
        status: "Delivered",
        rawStatus: "delivered",
        date: "2026-12-29",
        dropDate: "31 Dec",
        slaDeadline: "2026-12-31T23:59:59+05:30",
        deliveredAt: "2026-12-31T18:00:00+05:30",
        amount: 200,
        totalCost: 200,
        clothesWeightKg: 2,
        service: "Wash & Fold",
        channel: "App",
        riderId: "r1",
        riderName: "Pritam",
      },
    ];
    const res = computeCanonicalAnalytics({ orders, periodDays: 7, nowMs });
    expect(res.riders[0].slaSampleSize).toBe(1);
    expect(res.riders[0].onTimeCount).toBe(1);
    expect(res.riders[0].onTimePct).toBe(100);
  });

  test("canonicalServiceName strips noisy garment/weight prefixes", () => {
    expect(canonicalServiceName("35 Clothes Wash & Iron")).toBe("Wash & Iron");
    expect(canonicalServiceName("7.7 Kg Wash & Fold – 28 Clothes")).toBe("Wash & Fold");
    expect(canonicalServiceName("2 Shirts")).toBe("Shirts");
  });

  test("validateAuditReason accepts 'customer cancelled' and rejects 'dummy order no needed'", () => {
    expect(validateAuditReason("customer cancelled").valid).toBe(true);
    expect(validateAuditReason("dummy order no needed").valid).toBe(false);
  });

  test("computeRegularAnalytics avoids double-counting Completed, counts distinct returning users per channel, and includes delivered-today revenue", () => {
    const orders = [
      {
        id: "prior_1",
        source: "cartdetails",
        status: "Delivered",
        date: "2026-12-10",
        deliveredAt: "2026-12-11T12:00:00+05:30",
        userId: "u_ret",
        customerName: "Asha",
        customerNumber: "9876543210",
        channel: "App",
        amount: 150,
      },
      {
        id: "completed_today",
        source: "cartdetails",
        status: "Completed",
        date: "2027-01-01",
        deliveredAt: "2027-01-01T14:00:00+05:30",
        userId: "u_ret",
        customerName: "Asha",
        customerNumber: "9876543210",
        channel: "App",
        amount: 200,
      },
      {
        id: "second_today_same_user",
        source: "cartdetails",
        status: "Pending",
        date: "2027-01-01",
        userId: "u_ret",
        customerName: "Asha",
        customerNumber: "9876543210",
        channel: "App",
        amount: 100,
      },
      {
        id: "prev_day_deliv_today",
        source: "cartdetails",
        status: "Delivered",
        date: "2026-12-29",
        deliveredAt: "2027-01-01T16:00:00+05:30",
        userId: "u_other",
        customerName: "Rohan",
        customerNumber: "9123456780",
        channel: "App",
        amount: 374,
      },
      {
        id: "cancelled_today",
        source: "cartdetails",
        status: "Cancelled",
        date: "2027-01-01",
        userId: "u_cancel",
        customerName: "Meera",
        customerNumber: "9988776655",
        channel: "App",
        amount: 120,
      },
    ];

    const res = computeRegularAnalytics(orders, "2027-01-01", "2027-01-01");
    // Placed today: completed_today + second_today_same_user + cancelled_today = 3
    expect(res.placedOrdersCount).toBe(3);
    // Completed is NOT double-counted in overviewActiveCount (only second_today_same_user is active)
    expect(res.overviewActiveCount).toBe(1);
    expect(res.overviewCancelledCount).toBe(1);
    expect(res.overviewActiveCount + res.overviewCancelledCount + 1).toBe(res.placedOrdersCount);

    // Distinct returning users per channel: Asha placed 2 orders on App today -> count is 1, not 2
    const appChannel = res.channelData.find((c) => c.channel === "App");
    expect(appChannel.returningUsers).toBe(1);

    // Single-day view includes delivered-today revenue from prev_day_deliv_today (374) + completed_today (200)
    expect(res.currentRevenue).toBe(574);
    expect(res.completedOrdersCount).toBe(2);
  });
});
