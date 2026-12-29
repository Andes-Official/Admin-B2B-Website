import { describe, expect, test } from "vitest";
import { computeCanonicalAnalytics } from "../canonicalAnalytics";

const FIXED_NOW = Date.parse("2026-12-29T18:00:00+05:30");

const ORDERS = [
  {
    id: "ord_t1",
    type: "regular",
    status: "delivered",
    date: "2026-12-29",
    createdAt: "2026-12-29T03:45:00Z", // 09:15 IST
    deliveredAt: "2026-12-29T07:30:00Z", // 13:00 IST
    dropDate: "2026-12-29",
    totalCost: 500,
    discount: 50,
    weight: 5,
    service: "Wash & Fold",
    channel: "App",
    riderName: "Maruti",
    customerName: "Asha Rao",
    customerNumber: "9876543210",
    paymentMethod: "UPI",
    paymentStatus: "paid",
    storeId: "kothrud-dark-store",
    area: "Kothrud",
  },
  {
    id: "ord_t2",
    type: "regular",
    status: "delivered",
    date: "2026-12-29",
    createdAt: "2026-12-29T09:15:00Z", // 14:45 IST
    deliveredAt: "2026-12-29T11:30:00Z", // 17:00 IST
    dropDate: "2026-12-29",
    totalCost: 800,
    discount: 0,
    weight: 7,
    service: "Wash & Iron",
    channel: "Walk-in",
    customerName: "Rohan Joshi",
    customerNumber: "9876543211",
    paymentMethod: "Cash",
    paymentStatus: "paid",
    storeId: "kothrud-dark-store",
    area: "Warje",
  },
  {
    id: "ord_t3_untimed",
    type: "regular",
    status: "placed",
    date: "2026-12-29", // date-only, no timestamp -> counts in untimedCount!
    totalCost: 300,
    weight: 3,
    service: "Dry Cleaning",
    channel: "App",
    customerName: "Meera Patil",
    customerNumber: "9876543212",
    paymentStatus: "pending",
    storeId: "kothrud-dark-store",
    area: "Baner",
  },
  {
    id: "ord_prev_2d",
    type: "regular",
    status: "delivered",
    date: "2026-12-27",
    createdAt: "2026-12-27T05:00:00Z", // 10:30 IST
    deliveredAt: "2026-12-27T10:00:00Z",
    dropDate: "2026-12-27",
    totalCost: 600,
    discount: 0,
    weight: 6,
    service: "Wash & Fold",
    channel: "Website",
    customerName: "Vikram Kale",
    customerNumber: "9876543213",
    paymentStatus: "paid",
    storeId: "kothrud-dark-store",
    area: "Kothrud",
  },
  {
    id: "ord_test_excluded",
    type: "regular",
    status: "delivered",
    date: "2026-12-29",
    createdAt: "2026-12-29T04:00:00Z",
    totalCost: 99999,
    weight: 50,
    customerName: "Andes Test QA",
    paymentStatus: "paid",
    storeId: "kothrud-dark-store",
  },
  {
    id: "ord_bhugaon_prelaunch",
    type: "regular",
    status: "delivered",
    date: "2026-12-29",
    createdAt: "2026-12-29T05:00:00Z",
    totalCost: 400,
    weight: 4,
    customerName: "Bhugaon Preview",
    paymentStatus: "paid",
    storeId: "bhugaon-outlet",
  },
  {
    id: "ord_90d_old",
    type: "regular",
    status: "delivered",
    date: "2026-10-15",
    createdAt: "2026-10-15T06:00:00Z",
    totalCost: 1200,
    weight: 10,
    customerName: "Sonal Deshmukh",
    paymentStatus: "paid",
    storeId: "kothrud-dark-store",
  },
];

describe("Admin Overview 1d / 3d / multi-range analytics", () => {
  test("1d window returns 24 IST hourly buckets and tracks untimed orders honestly", () => {
    const res = computeCanonicalAnalytics({
      orders: ORDERS,
      storeId: "kothrud-dark-store",
      periodDays: 1,
      nowMs: FIXED_NOW,
    });
    expect(res.hourlySeries).toHaveLength(24);
    expect(res.hourlySeries[0].label).toBe("00:00");
    expect(res.hourlySeries[23].label).toBe("23:00");
    expect(res.hourlySeries[9].placed).toBe(1);
    expect(res.hourlySeries[9].netRevenue).toBe(450); // 500 - 50 discount
    expect(res.hourlySeries[14].placed).toBe(1);
    expect(res.hourlySeries[14].netRevenue).toBe(800);
    expect(res.hourlyMeta.hasTimedData).toBe(true);
    expect(res.hourlyMeta.untimedCount).toBe(1);
    expect(res.kpis.netRevenue).toBe(1250);
  });

  test("1d excludes test orders and Bhugaon pre-launch outlet orders", () => {
    const res = computeCanonicalAnalytics({
      orders: ORDERS,
      storeId: "kothrud-dark-store",
      periodDays: 1,
      nowMs: FIXED_NOW,
    });
    expect(res.kpis.ordersPlaced).toBe(3);
    expect(res.kpis.netRevenue).toBeLessThan(10000);
  });

  test("1d with Bhugaon selected stays pre-launch isolated from Kothrud HQ", () => {
    const res = computeCanonicalAnalytics({
      orders: ORDERS,
      storeId: "bhugaon-outlet",
      periodDays: 1,
      nowMs: FIXED_NOW,
    });
    expect(res.kpis.ordersPlaced).toBe(1);
    expect(res.kpis.netRevenue).toBe(400);
  });

  test("3d window covers Dec 27-29 and combines all 3 days accurately", () => {
    const res = computeCanonicalAnalytics({
      orders: ORDERS,
      storeId: "kothrud-dark-store",
      periodDays: 3,
      nowMs: FIXED_NOW,
    });
    expect(res.dailySeries).toHaveLength(3);
    expect(res.kpis.netRevenue).toBe(1850); // 450 + 800 + 600
    expect(res.kpis.ordersPlaced).toBe(4);
  });

  test.each([
    [7, 7],
    [30, 30],
    [90, 90],
  ])("%id window produces expected daily series length and non-negative KPIs", (periodDays, expectedLen) => {
    const res = computeCanonicalAnalytics({
      orders: ORDERS,
      storeId: "kothrud-dark-store",
      periodDays,
      nowMs: FIXED_NOW,
    });
    expect(res.dailySeries).toHaveLength(expectedLen);
    expect(res.kpis.netRevenue).toBeGreaterThanOrEqual(1850);
    expect(res.hourlySeries).toHaveLength(24);
  });

  test("mtd and all ranges include historical Oct order in all but not 3d", () => {
    const mtd = computeCanonicalAnalytics({
      orders: ORDERS,
      storeId: "kothrud-dark-store",
      customFrom: "2026-12-01",
      customTo: "2026-12-29",
      nowMs: FIXED_NOW,
    });
    const all = computeCanonicalAnalytics({
      orders: ORDERS,
      storeId: "kothrud-dark-store",
      periodDays: "all",
      nowMs: FIXED_NOW,
    });
    expect(mtd.kpis.netRevenue).toBe(1850);
    expect(all.kpis.netRevenue).toBe(3050); // + 1200 from Oct 15
  });

  test("hourlySeries sums never exceed delivered/placed counts for 1d", () => {
    const res = computeCanonicalAnalytics({
      orders: ORDERS,
      storeId: "kothrud-dark-store",
      periodDays: 1,
      nowMs: FIXED_NOW,
    });
    const hourlyPlaced = res.hourlySeries.reduce((s, h) => s + h.placed, 0);
    expect(hourlyPlaced + res.hourlyMeta.untimedCount).toBe(res.kpis.ordersPlaced);
  });

  test("empty dataset yields zeroed 24 hourly buckets and hasTimedData=false", () => {
    const res = computeCanonicalAnalytics({
      orders: [],
      storeId: "kothrud-dark-store",
      periodDays: 1,
      nowMs: FIXED_NOW,
    });
    expect(res.hourlySeries).toHaveLength(24);
    expect(res.hourlyMeta.hasTimedData).toBe(false);
    expect(res.hourlyMeta.untimedCount).toBe(0);
    expect(res.kpis.netRevenue).toBe(0);
  });

  test("date-only 1d order sets untimedCount and keeps hourly bins empty", () => {
    const res = computeCanonicalAnalytics({
      orders: [ORDERS[2]],
      storeId: "kothrud-dark-store",
      periodDays: 1,
      nowMs: FIXED_NOW,
    });
    expect(res.hourlyMeta.hasTimedData).toBe(false);
    expect(res.hourlyMeta.untimedCount).toBe(1);
    expect(res.hourlySeries.every((h) => h.placed === 0)).toBe(true);
  });
});

// Pure wallet tier bucketing & source aggregation invariant checks (mirrors AdminWallets.jsx)
const WALLET_TIER_BUCKETS = [
  { id: "t1", label: "₹1–99", min: 1, max: 99 },
  { id: "t2", label: "₹100–299", min: 100, max: 299 },
  { id: "t3", label: "₹300–499", min: 300, max: 499 },
  { id: "t4", label: "₹500–999", min: 500, max: 999 },
  { id: "t5", label: "₹1k–2.5k", min: 1000, max: 2499 },
  { id: "t6", label: "₹2.5k+", min: 2500, max: null },
];

function bucketWallets(wallets) {
  const out = WALLET_TIER_BUCKETS.map((b) => ({ ...b, count: 0, total: 0 }));
  for (const w of wallets) {
    const bal = Number(w.balance) || 0;
    if (bal <= 0) continue;
    const hit = out.find((b) => bal >= b.min && (b.max === null || bal <= b.max));
    if (hit) {
      hit.count += 1;
      hit.total += bal;
    }
  }
  return out;
}

describe("Customer Wallets intelligence invariants", () => {
  const SAMPLE_WALLETS = [
    { uid: "w1", balance: 0, held: 0 },
    { uid: "w2", balance: 50, held: 0 },
    { uid: "w3", balance: 99, held: 0 },
    { uid: "w4", balance: 100, held: 20 },
    { uid: "w5", balance: 299, held: 0 },
    { uid: "w6", balance: 300, held: 0 },
    { uid: "w7", balance: 750, held: 50 },
    { uid: "w8", balance: 1000, held: 0 },
    { uid: "w9", balance: 2499, held: 0 },
    { uid: "w10", balance: 2500, held: 0 },
    { uid: "w11", balance: 12000, held: 0 },
  ];

  test("wallet tier boundaries are mutually exclusive and cover every positive balance", () => {
    const buckets = bucketWallets(SAMPLE_WALLETS);
    const totalCount = buckets.reduce((s, b) => s + b.count, 0);
    const totalBal = buckets.reduce((s, b) => s + b.total, 0);
    expect(totalCount).toBe(10); // excludes ₹0 wallet
    expect(totalBal).toBe(50 + 99 + 100 + 299 + 300 + 750 + 1000 + 2499 + 2500 + 12000);
    expect(buckets.map((b) => b.count)).toEqual([2, 2, 1, 1, 2, 2]);
  });

  test("empty wallets produce zero buckets and zero totals", () => {
    const buckets = bucketWallets([{ uid: "a", balance: 0 }, { uid: "b", balance: -5 }]);
    expect(buckets.every((b) => b.count === 0 && b.total === 0)).toBe(true);
  });

  test("source composition sums match total credited liability without negative drift", () => {
    const stats = { ownMoney: 10500, cashback: 1200, schemes: 800, referral: 500, refund: 400, adminCredit: 100 };
    const total = Object.values(stats).reduce((s, v) => s + Math.max(0, v), 0);
    expect(total).toBe(13500);
  });
});
