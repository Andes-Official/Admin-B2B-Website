import { describe, expect, test } from "vitest";
import {
  bucketCancellationReason,
  canonicalRiderName,
  canonicalServiceName,
  computeCanonicalAnalytics,
  csvSafeCell,
  formatUiStatus,
  inferStoreId,
  isTestOrder,
  isTestRider,
  todayIstDay,
} from "../canonicalAnalytics";

const FIXED_NOW = Date.parse("2026-12-28T12:00:00+05:30");

describe("canonicalAnalytics helpers", () => {
  test("inferStoreId routes only explicit Bhugaon storeId and defaults Bhugaon-address orders to Kothrud HQ", () => {
    expect(inferStoreId({ storeId: "bhugaon-outlet" })).toBe("bhugaon-outlet");
    expect(inferStoreId({ storeId: "kothrud-dark-store" })).toBe("kothrud-dark-store");
    expect(inferStoreId({ channel: "App", address: "Bhugaon, Pune" })).toBe("kothrud-dark-store");
    expect(inferStoreId({ channel: "Outlet", address: "Bhugaon, Pune" })).toBe("kothrud-dark-store");
    expect(inferStoreId({ channel: "App", address: "Kothrud, Pune" })).toBe("kothrud-dark-store");
    expect(inferStoreId({})).toBe("kothrud-dark-store");
  });

  test("isTestOrder flags obvious QA/test/internal orders without false positives", () => {
    expect(isTestOrder({ customerName: "Andes Test User" })).toBe(true);
    expect(isTestOrder({ email: "dev+test@example.com" })).toBe(true);
    expect(isTestOrder({ notes: "QA smoke check" })).toBe(true);
    expect(isTestOrder({ customerName: "API Connector Bot" })).toBe(true);
    expect(isTestOrder({ isTestOrder: true, customerName: "Real Looking" })).toBe(true);
    expect(isTestOrder({ customerName: "Dummy Customer" })).toBe(true);
    // Avoid false positives on real words containing "test" or "qa"
    expect(isTestOrder({ customerName: "Asha Rao", notes: "Latest batch priority" })).toBe(false);
    expect(isTestOrder({ customerName: "Pranav Kulkarni", notes: "Quality check requested" })).toBe(false);
  });

  test("canonicalRiderName merges Maruti / Maruti1 and flags test riders", () => {
    expect(canonicalRiderName("Maruti")).toBe("Maruti");
    expect(canonicalRiderName("Maruti1")).toBe("Maruti");
    expect(canonicalRiderName("  maruti 1 ")).toBe("Maruti");
    expect(isTestRider("Andes Test")).toBe(true);
    expect(isTestRider("Aryan Gupta")).toBe(true);
    expect(isTestRider("Rider")).toBe(false);
    expect(isTestRider("Assigned Rider")).toBe(false);
    expect(isTestRider("Pranays")).toBe(true);
    expect(isTestRider("Maruti")).toBe(false);
  });

  test("canonicalServiceName deduplicates Jeans / Sweater variants", () => {
    expect(canonicalServiceName("Jeans (Wash)")).toBe("Jeans");
    expect(canonicalServiceName("jeans_regular")).toBe("Jeans");
    expect(canonicalServiceName("Denim Jeans")).toBe("Jeans");
    expect(canonicalServiceName("Woolen Sweater")).toBe("Sweater");
    expect(canonicalServiceName("Sweaters (Dry Clean)")).toBe("Sweater");
    expect(canonicalServiceName("Wash & Fold_regular")).toBe("Wash & Fold");
  });

  test("bucketCancellationReason maps into 6 buckets and flags invalid delivery done entries", () => {
    expect(bucketCancellationReason("Outside service area 411048").bucket).toBe("Outside Service Area");
    expect(bucketCancellationReason("Duplicate order placed twice").bucket).toBe("Duplicate Order");
    expect(bucketCancellationReason("Customer unavailable, not answering").bucket).toBe("Customer Unavailable");
    expect(bucketCancellationReason("Rider delayed, SLA missed").bucket).toBe("SLA / Delay");
    expect(bucketCancellationReason("Internal QA test booking").bucket).toBe("Test / Internal");

    const invalid = bucketCancellationReason("delivery done");
    expect(invalid.bucket).toBe("Other");
    expect(invalid.warning).toBeTruthy();

    const dropDone = bucketCancellationReason("Drop done by Maruti");
    expect(dropDone.bucket).toBe("Other");
    expect(dropDone.warning).toBeTruthy();
  });

  test("formatUiStatus returns Title Case without mutating input object", () => {
    const rawOrder = { id: "o1", status: "ready for delivery" };
    expect(formatUiStatus(rawOrder.status)).toBe("Ready for Delivery");
    expect(formatUiStatus("delivered_at_next_door")).toBe("Delivered");
    expect(formatUiStatus("pending")).toBe("Pending");
    expect(rawOrder.status).toBe("ready for delivery");
  });

  test("csvSafeCell neutralizes formula injection strings while keeping numbers numeric", () => {
    expect(csvSafeCell("=CMD|' /C calc'!A0")).toBe(`"'=CMD|' /C calc'!A0"`);
    expect(csvSafeCell("+SUM(A1:A2)")).toBe(`"'+SUM(A1:A2)"`);
    expect(csvSafeCell("@evil")).toBe(`"'@evil"`);
    expect(csvSafeCell(-42)).toBe("-42");
    expect(csvSafeCell("Normal text")).toBe(`"Normal text"`);
  });
});

describe("computeCanonicalAnalytics reconciliation", () => {
  const sampleOrders = [
    {
      id: "ord_1",
      type: "regular",
      status: "delivered_at_next_door",
      date: "2026-12-27",
      createdAt: "2026-12-27T04:00:00Z", // 09:30 IST
      deliveredAt: "2026-12-27T11:30:00Z", // 17:00 IST
      dropDate: "2026-12-27",
      totalCost: 1000,
      discount: 100,
      weight: 10,
      service: "Wash & Fold_regular",
      channel: "App",
      riderName: "Maruti1",
      customerName: "Asha Rao",
      customerNumber: "9876543210",
      paymentMethod: "PhonePe",
      paymentStatus: "paid",
      storeId: "kothrud-dark-store",
      area: "Kothrud",
    },
    {
      id: "ord_2",
      type: "regular",
      status: "delivered",
      date: "2026-12-26",
      createdAt: "2026-12-26T18:45:00Z", // 00:15 IST on Dec 27!
      deliveredAt: "2026-12-28T05:00:00Z",
      dropDate: "2026-12-27", // late
      totalCost: 600,
      weight: 5,
      service: "Jeans (Wash)",
      channel: "Outlet",
      riderName: "Maruti",
      customerName: "Rohan Deshmukh",
      customerNumber: "9111222333",
      paymentStatus: "pending",
      storeId: "bhugaon-outlet",
      address: "Bhugaon, Pune 411021",
    },
    {
      id: "ord_test",
      type: "regular",
      status: "delivered",
      date: "2026-12-27",
      totalCost: 5000,
      weight: 2,
      customerName: "QA Test Account",
      riderName: "Maruti",
    },
    {
      id: "ord_test_rider",
      type: "regular",
      status: "delivered",
      date: "2026-12-27",
      totalCost: 2000,
      weight: 3,
      customerName: "Meera Joshi",
      riderName: "Andes Test",
    },
    {
      id: "ord_cancel_invalid",
      type: "regular",
      status: "cancelled",
      date: "2026-12-25",
      totalCost: 300,
      customerName: "Vikram Sen",
      cancellationReason: "delivery done",
      riderName: "Maruti",
    },
    {
      id: "ord_cancel_area",
      type: "regular",
      status: "cancelled",
      date: "2026-12-25",
      totalCost: 400,
      customerName: "Sneha Patil",
      cancellationReason: "Outside service area",
      area: "Hinjewadi",
    },
    {
      id: "ord_open",
      type: "regular",
      status: "ready for delivery",
      date: "2026-12-24",
      dropDate: "2026-12-26", // overdue
      totalCost: 500,
      weight: 4,
      customerName: "Kabir Malhotra",
      riderName: "Maruti",
    },
  ];

  test("reconciles single-source Rev/kg, excludes test orders & riders, and never mutates input", () => {
    const beforeStatuses = sampleOrders.map((o) => o.status);
    const res = computeCanonicalAnalytics({
      orders: sampleOrders,
      catalog: [{ serviceName: "Wash & Fold", estCostInr: 40, regularPrice: 100 }],
      periodDays: 30,
      excludeTestOrders: true,
      excludeTestRiders: true,
      nowMs: FIXED_NOW,
    });

    // Input objects remain completely unmutated
    expect(sampleOrders.map((o) => o.status)).toEqual(beforeStatuses);

    // Excluded 1 test order; test rider row is hidden from riders leaderboard ONLY (never drops real customer order)
    expect(res.meta.testOrdersExcludedCount).toBe(1);
    expect(res.meta.testRidersExcludedCount).toBe(1);

    // Placed = 6 (ord_1, ord_2, ord_test_rider, ord_cancel_invalid, ord_cancel_area, ord_open)
    // Revenue-eligible = ord_1 (900, 10 kg) + ord_2 (600, 5 kg) + ord_test_rider (2000, 3 kg) + ord_open Ready for Delivery (500, 4 kg) = 4000
    expect(res.kpis.ordersPlaced).toBe(6);
    expect(res.kpis.ordersDelivered).toBe(3);
    expect(res.kpis.ordersCancelled).toBe(2);
    expect(res.kpis.ordersOpen).toBe(1);
    expect(res.kpis.ordersOverdue).toBe(1);
    expect(res.kpis.grossRevenue).toBe(4100);
    expect(res.kpis.discounts).toBe(100);
    expect(res.kpis.netRevenue).toBe(4000);
    expect(res.kpis.deliveredWeightKg).toBe(22);
    expect(res.kpis.revPerKg).toBe(Math.round(res.kpis.netRevenue / res.kpis.deliveredWeightKg));
    expect(res.kpis.b2cRevenue + res.kpis.b2bRevenue).toBe(res.kpis.netRevenue);

    // Store split routes Bhugaon properly and Kothrud HQ default (sum matches netRevenue identically)
    const bhugaon = res.stores.find((s) => s.id === "bhugaon-outlet");
    const kothrud = res.stores.find((s) => s.id === "kothrud-dark-store");
    expect(bhugaon.revenue).toBe(600);
    expect(kothrud.revenue).toBe(3400);
    expect(bhugaon.revenue + kothrud.revenue).toBe(res.kpis.netRevenue);

    // Maruti1 and Maruti merged into single rider row with real SLA (1 on-time of 2 = 50%)
    expect(res.riders.length).toBe(1);
    expect(res.riders[0].name).toBe("Maruti");
    expect(res.riders[0].delivered).toBe(2);
    expect(res.riders[0].slaSampleSize).toBe(2);
    expect(res.riders[0].onTimePct).toBe(50);

    // Invalid cancel reason flagged under Other, never silently dropped
    expect(res.meta.invalidCancelReasonsCount).toBe(1);
    const otherBucket = res.cancellations.find((c) => c.bucket === "Other");
    expect(otherBucket.count).toBe(1);
    expect(otherBucket.warnings).toBe(1);

    // Sankey conservation invariant
    expect(res.sankey.conserved).toBe(true);
    expect(res.sankey.links.every((l) => l.value > 0)).toBe(true);

    // IST 24×7 heatmap puts 2026-12-27T04:00:00Z into hour 9 IST and 2026-12-26T18:45:00Z into hour 0 IST
    const hour9Cell = res.heatmap.data.find(([h, , c]) => h === 9 && c > 0);
    const hour0Cell = res.heatmap.data.find(([h, , c]) => h === 0 && c > 0);
    expect(hour9Cell).toBeTruthy();
    expect(hour0Cell).toBeTruthy();

    // Ledger exposes Title Case UI status while DB status stays lowercase
    const openRow = res.ledgerRows.find((r) => r.orderId === "ord_open");
    expect(openRow.uiStatus).toBe("Ready for Delivery");
    expect(openRow.status).toBe("ready for delivery");

    // Today helper uses IST
    expect(todayIstDay(FIXED_NOW)).toBe("2026-12-28");
  });

  test("including test orders includes QA/test revenue accurately", () => {
    const res = computeCanonicalAnalytics({
      orders: sampleOrders,
      periodDays: 30,
      excludeTestOrders: false,
      excludeTestRiders: false,
      nowMs: FIXED_NOW,
    });
    expect(res.kpis.ordersPlaced).toBe(7);
    expect(res.kpis.netRevenue).toBe(9000);
  });

  test("rider without SLA timestamps reports null onTimePct instead of fake percentage", () => {
    const res = computeCanonicalAnalytics({
      orders: [
        {
          id: "no_sla",
          type: "regular",
          status: "delivered",
          date: "2026-12-27",
          totalCost: 250,
          weight: 2,
          riderName: "Omkar",
        },
      ],
      periodDays: 30,
      nowMs: FIXED_NOW,
    });
    expect(res.riders[0].onTimePct).toBeNull();
    expect(res.riders[0].slaSampleSize).toBe(0);
  });

  test("keeps Andes Pass orders strictly separate from monthly subscription plan redemptions", () => {
    const res = computeCanonicalAnalytics({
      orders: [
        {
          id: "sub_ord_1",
          type: "regular",
          status: "delivered",
          date: "2026-12-27",
          totalCost: 0,
          weight: 4,
          customerName: "Plan User",
          planId: "plus_15kg",
          subscriptionOrder: true,
        },
        {
          id: "pass_ord_1",
          type: "regular",
          status: "delivered",
          date: "2026-12-27",
          totalCost: 220,
          weight: 2,
          customerName: "Pass User",
          planId: "andes_pass",
          andesPassApplied: true,
        },
      ],
      periodDays: 30,
      nowMs: FIXED_NOW,
    });
    expect(res.subscriptions.planRedemptions).toBe(1);
    expect(res.subscriptions.redeemedWeightKg).toBe(4);
    expect(res.subscriptions.passOrders).toBe(1);
    expect(res.subscriptions.passCustomers).toBe(1);
  });
});
