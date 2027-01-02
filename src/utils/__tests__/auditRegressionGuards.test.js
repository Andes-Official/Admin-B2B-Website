import { describe, expect, test } from "vitest";
import { computeCanonicalAnalytics } from "../canonicalAnalytics";
import { OVERVIEW_SNAP_STORAGE_KEY } from "../overviewSnapshotCache";
import { extractWorkbenchLines, serializeWorkbenchLines } from "../workbenchLines";
import { analyzeOrderManualEditConsequences } from "../manualEditConsequences";

const groupFromName = (name) => {
  const k = String(name || "").toLowerCase();
  if (k.includes("wash") && k.includes("iron")) return "wash_iron";
  if (k.includes("wash")) return "wash_fold";
  if (k.includes("dry")) return "dry_clean";
  if (k.includes("shoe") || k.includes("bag")) return "shoes_bags";
  return "iron";
};

const lookupCatalogRate = (name, isKg) => (isKg ? 59 : 10);

describe("Admin Overview window consistency & backdated cleanup guards", () => {
  const nowMs = Date.parse("2027-01-02T18:00:00+05:30");
  const orders = [
    {
      id: "prior_day_deliv_today",
      type: "regular",
      status: "delivered",
      date: "2026-12-31",
      createdAt: "2026-12-31T10:00:00+05:30",
      dropDate: "2027-01-01",
      deliveredAt: "2027-01-02T14:00:00+05:30",
      totalCost: 1380,
      weight: 21.4,
      service: "Wash & Fold",
      channel: "App",
      paymentStatus: "paid",
      storeId: "kothrud-dark-store",
    },
    {
      id: "same_day_jan2",
      type: "regular",
      status: "delivered",
      date: "2027-01-02",
      createdAt: "2027-01-02T09:00:00+05:30",
      dropDate: "2027-01-02",
      deliveredAt: "2027-01-02T16:00:00+05:30",
      totalCost: 296,
      weight: 4.5,
      service: "Wash & Iron",
      channel: "App",
      paymentStatus: "paid",
      storeId: "kothrud-dark-store",
    },
    {
      id: "open_jan1",
      type: "regular",
      status: "pending",
      date: "2027-01-01",
      createdAt: "2027-01-01T11:00:00+05:30",
      totalCost: 400,
      weight: 3,
      service: "Wash & Fold",
      channel: "App",
      storeId: "kothrud-dark-store",
    },
    {
      id: "cleanup_dec10",
      type: "regular",
      status: "delivered",
      date: "2026-12-10",
      createdAt: "2026-12-10T10:00:00+05:30",
      dropDate: "2026-12-12",
      deliveredAt: "2027-01-02T12:00:00+05:30", // >=3d after dropDate -> manual backdated cleanup
      totalCost: 500,
      weight: 6.0,
      service: "Wash & Fold",
      channel: "App",
      paymentStatus: "paid",
      storeId: "kothrud-dark-store",
    },
  ];

  test("1d <= MTD <= 3d <= 7d monotonically and dailySeries reconciles identically", () => {
    const r1d = computeCanonicalAnalytics({ orders, periodDays: 1, nowMs });
    const rMtd = computeCanonicalAnalytics({
      orders,
      customFrom: "2027-01-01",
      customTo: "2027-01-02",
      nowMs,
    });
    const r3d = computeCanonicalAnalytics({ orders, periodDays: 3, nowMs });
    const r7d = computeCanonicalAnalytics({ orders, periodDays: 7, nowMs });

    // Both non-backdated deliveries on Jan 2 count in 1d, MTD, 3d, 7d (1380 + 296 = 1676)
    expect(r1d.kpis.netRevenue).toBe(1676);
    expect(rMtd.kpis.netRevenue).toBe(1676);
    expect(r3d.kpis.netRevenue).toBe(1676);
    expect(r7d.kpis.netRevenue).toBe(1676);
    expect(r1d.kpis.netRevenue).toBeLessThanOrEqual(rMtd.kpis.netRevenue);
    expect(rMtd.kpis.netRevenue).toBeLessThanOrEqual(r3d.kpis.netRevenue);
    expect(r3d.kpis.netRevenue).toBeLessThanOrEqual(r7d.kpis.netRevenue);
    expect(r1d.kpis.deliveredWeightKg).toBeLessThanOrEqual(rMtd.kpis.deliveredWeightKg);
    expect(r1d.kpis.deliveryRatePct).toBeLessThanOrEqual(100);
    expect(rMtd.kpis.deliveryRatePct).toBeLessThanOrEqual(100);

    for (const r of [r1d, rMtd, r3d, r7d]) {
      const seriesRev = r.dailySeries.reduce((s, d) => s + d.netRevenue, 0);
      const seriesDeliv = r.dailySeries.reduce((s, d) => s + d.delivered, 0);
      expect(seriesRev).toBe(r.kpis.netRevenue);
      expect(seriesDeliv).toBe(r.kpis.ordersDelivered);
      expect(r.sankey.conserved).toBe(true);
    }
  });

  test("backdated cleanup order does not inflate 1d or MTD, yet counts in 30d and All", () => {
    const r1d = computeCanonicalAnalytics({ orders, periodDays: 1, nowMs });
    const rMtd = computeCanonicalAnalytics({
      orders,
      customFrom: "2027-01-01",
      customTo: "2027-01-02",
      nowMs,
    });
    const r30d = computeCanonicalAnalytics({ orders, periodDays: 30, nowMs });
    const rAll = computeCanonicalAnalytics({ orders, periodDays: "all", nowMs });

    expect(r1d.kpis.netRevenue).toBe(1676);
    expect(rMtd.kpis.netRevenue).toBe(1676);
    expect(r30d.kpis.netRevenue).toBe(2176); // + 500 anchored to Dec 12
    expect(rAll.kpis.netRevenue).toBe(2176);
  });

  test("snapshot cache key bumped to v2 to ignore stale pre-fix MTD entries", () => {
    expect(OVERVIEW_SNAP_STORAGE_KEY).toBe("andes_overview_snap_v2");
  });
});

describe("Order Workbench piece preservation & phantom diff guard", () => {
  test("extractWorkbenchLines preserves Wash & Fold clothesCount + Hanky (12 pcs, never 2 pcs)", () => {
    const order = {
      services: ["Wash & Fold", "Hanky"],
      clothesCount: 11,
      clothesWeightKg: 0,
    };
    const lines = extractWorkbenchLines(order, null, {}, { groupFromName, lookupCatalogRate });
    const totalPcs = lines.reduce((s, l) => s + l.qty, 0);
    expect(lines).toHaveLength(2);
    expect(lines.find((l) => l.name === "Wash & Fold").qty).toBe(11);
    expect(lines.find((l) => l.name === "Hanky").qty).toBe(1);
    expect(totalPcs).toBe(12);
  });

  test("extractWorkbenchLines preserves serviceClothesCount map entries", () => {
    const order = {
      services: ["Wash & Fold", "Hanky"],
      serviceClothesCount: { "Wash & Fold": 11, Hanky: 1 },
    };
    const lines = extractWorkbenchLines(order, null, {}, { groupFromName, lookupCatalogRate });
    const totalPcs = lines.reduce((s, l) => s + l.qty, 0);
    expect(totalPcs).toBe(12);
  });

  test("serializeWorkbenchLines ignores order/uid differences and detects qty edits", () => {
    const a = [
      { uid: "1", name: "Wash & Fold", group: "wash_fold", isKg: true, kg: 0, qty: 11, rate: 59 },
      { uid: "2", name: "Hanky", group: "iron", isKg: false, kg: 0, qty: 1, rate: 9 },
    ];
    const b = [
      { uid: "9", name: "Hanky", group: "iron", isKg: false, kg: 0, qty: 1, rate: 9 },
      { uid: "8", name: "Wash & Fold", group: "wash_fold", isKg: true, kg: 0, qty: 11, rate: 59 },
    ];
    const c = [
      { uid: "1", name: "Wash & Fold", group: "wash_fold", isKg: true, kg: 0, qty: 10, rate: 59 },
      { uid: "2", name: "Hanky", group: "iron", isKg: false, kg: 0, qty: 1, rate: 9 },
    ];
    expect(serializeWorkbenchLines(a)).toBe(serializeWorkbenchLines(b));
    expect(serializeWorkbenchLines(a)).not.toBe(serializeWorkbenchLines(c));
  });

  test("analyzeOrderManualEditConsequences emits only Order Status diff when itemsChanged=false", () => {
    const impact = analyzeOrderManualEditConsequences({
      beforeOrder: { status: "pending", clothesCount: 11, totalCost: 39, paymentStatus: "pending" },
      draft: { status: "delivered", itemsChanged: false },
      context: "order",
    });
    expect(impact.hasChanges).toBe(true);
    expect(impact.diffs.map((d) => d.label)).toEqual(["Order Status"]);
  });
});
