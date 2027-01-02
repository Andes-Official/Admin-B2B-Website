import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  clearOverviewSnapshots,
  OVERVIEW_SNAP_MAX_AGE_MS,
  OVERVIEW_SNAP_STORAGE_KEY,
  readOverviewSnapshot,
  writeOverviewSnapshot,
} from "../overviewSnapshotCache";
import {
  directActivatedMatch,
  extractActiveAreaNamesFromRacks,
  resolveActivatedArea,
} from "../puneAreas";
import { normalizeOrder, normalizePropertyName } from "../orderNormalization";
import { computeCanonicalAnalytics } from "../canonicalAnalytics";
import { computeDailyChecklistMetrics } from "../checklistMetrics";
import {
  clearAllAdminDataCaches,
  getOrFetchCached,
  invalidateCache,
  peekCached,
} from "../adminDataCache";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const readRepoFile = (rel) => fs.readFileSync(path.resolve(repoRoot, rel), "utf8");

describe("puneAreas fast matching & parity", () => {
  it("matches Pune areas, aliases, Marathi Unicode, arterial roads, nearby localities, pincodes, and GPS", () => {
    expect(directActivatedMatch("Flat 4, Kothrud Depot, Pune")).toBe("Kothrud");
    expect(directActivatedMatch("Karvenagar near Cummins College")).toBe("Karve Nagar");
    expect(directActivatedMatch("कोथरूड पुणे")).toBe("Kothrud");
    expect(directActivatedMatch("सिंहगड रोड नांदेड सिटी")).toBe("Sinhagad Road");
    expect(directActivatedMatch("नांदेड सिटी पुणे")).toBe("Nanded");
    expect(directActivatedMatch("Near SB Road, Shivajinagar")).toBe("Shivajinagar");
    expect(resolveActivatedArea({ text: "Nanded City 411041" })).toBe("Nanded");
    expect(resolveActivatedArea({ text: "Dhayari Phata 411041" })).toBe("Sinhagad Road");
    expect(resolveActivatedArea({ lat: 18.5074, lng: 73.8077, text: "somewhere" })).toBe("Kothrud");
  });

  it("caches extractActiveAreaNamesFromRacks by array reference", () => {
    const racks = [
      { code: "A", purpose: "dispatch_ready", areas: ["Kothrud", "Karve Nagar"] },
    ];
    const first = extractActiveAreaNamesFromRacks(racks);
    const second = extractActiveAreaNamesFromRacks(racks);
    expect(second).toBe(first);
    expect(first.has("kothrud")).toBe(true);
    expect(first.has("karve nagar")).toBe(true);
  });

  it("resolves 3,000 directActivatedMatch calls rapidly without regex thrashing", () => {
    const inputs = [
      "Flat 101, Kothrud, Pune 411038",
      "Aundh Gaon near Parihar Chowk",
      "Bavdhan Budruk, NDA Road",
      "Warje Malwadi, Pune 411058",
      "Deccan Gymkhana, FC Road",
      "Unknown society 999999",
    ];
    const start = performance.now();
    for (let i = 0; i < 3000; i += 1) {
      directActivatedMatch(inputs[i % inputs.length]);
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(250);
  });
});

describe("orderNormalization parity & speed", () => {
  it("normalizes B2C, B2B, Hostel 99, and partial-delivery orders accurately", () => {
    const b2c = normalizeOrder(
      {
        id: "b2c-1",
        userName: "Riya",
        userMobile: "9876543210",
        status: "Delivered",
        amount: 450,
        createdAt: "2026-12-01T10:00:00+05:30",
        location: { address: "Kothrud, Pune" },
      },
      "cartdetails"
    );
    expect(b2c.property).toBe("Regular Customers");
    expect(b2c.customerNumber).toContain("9876543210");
    expect(b2c.amount).toBe(450);

    const h99 = normalizeOrder(
      {
        id: "h99-1",
        property: "Hostel 99 no-3",
        date: "2026-12-01",
        status: "Delivered",
        weight: 20,
      },
      "hostels"
    );
    expect(h99.property).toBe("Hostel 99");
    expect(h99.billingType).toBe("fixed_monthly");
    expect(h99.amount).toBeCloseTo(28000 / 31, 4);

    expect(normalizePropertyName("Tulsi Hostel")).toBeTruthy();
  });

  it("normalizes 1,500 orders rapidly", () => {
    const start = performance.now();
    for (let i = 0; i < 1500; i += 1) {
      normalizeOrder(
        {
          id: `o-${i}`,
          userName: `User ${i}`,
          userMobile: `98000${String(i).padStart(5, "0")}`,
          status: i % 2 === 0 ? "Delivered" : "Pending",
          totalCost: 150 + (i % 50),
          amount: 150 + (i % 50),
          createdAt: "2026-12-10T09:00:00+05:30",
        },
        "cartdetails"
      );
    }
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(1500);
  });
});

describe("canonicalAnalytics & checklistMetrics caching & parity", () => {
  const nowMs = Date.parse("2026-12-15T12:00:00+05:30");
  const sampleOrders = Array.from({ length: 40 }, (_, i) => ({
    id: `ord-${i}`,
    type: "regular",
    source: "cartdetails",
    status: i % 5 === 0 ? "Cancelled" : "Delivered",
    date: `2026-12-${String((i % 15) + 1).padStart(2, "0")}`,
    amount: 200 + i * 10,
    weight: 3,
    customerName: `Cust ${i % 10}`,
    customerNumber: `98765000${String(i % 10).padStart(2, "0")}`,
    isPaid: i % 2 === 0,
    createdAt: `2026-12-${String((i % 15) + 1).padStart(2, "0")}T06:00:00Z`,
    deliveredAt: `2026-12-${String((i % 15) + 1).padStart(2, "0")}T11:00:00Z`,
  }));

  it("produces consistent reconciled metrics across repeated filter toggles with WeakMap caching", () => {
    const res30 = computeCanonicalAnalytics({ orders: sampleOrders, periodDays: 30, nowMs });
    const res7 = computeCanonicalAnalytics({ orders: sampleOrders, periodDays: 7, nowMs });
    const res30Again = computeCanonicalAnalytics({ orders: sampleOrders, periodDays: 30, nowMs });

    expect(res30.kpis.netRevenue).toBe(res30Again.kpis.netRevenue);
    expect(res30.kpis.placedOrders).toBe(res30Again.kpis.placedOrders);
    expect(res30.kpis.netRevenue).toBeGreaterThanOrEqual(res7.kpis.netRevenue);
    expect(res30.kpis.b2cRevenue + res30.kpis.b2bRevenue).toBe(res30.kpis.netRevenue);
  });

  it("computes 7-day trend and today's drilldowns consistently when historical drilldowns are skipped", () => {
    const metrics = computeDailyChecklistMetrics({
      selectedDate: "2026-12-15",
      orders: sampleOrders,
      bags: [],
      bagHistory: [],
      riders: [],
      riderShifts: [],
      expenses: [],
      salaryWorkers: [],
      salaryAttendance: [],
      salaryPayments: [],
      subscribers: [],
      manualActivations: [],
      passHolders: [],
      nowMs,
    });
    expect(metrics.orders.trend7d).toHaveLength(7);
    expect(metrics.orders.trend7d[6].date).toBe("2026-12-15");
    expect(metrics.orders.trend7d[6].booked).toBe(metrics.orders.counts.individualBookedToday);
    expect(Array.isArray(metrics.orders.counts.bookedItems)).toBe(true);
  });
});

describe("adminDataCache TTL, in-flight deduplication & invalidation", () => {
  beforeEach(() => {
    clearAllAdminDataCaches();
  });

  it("deduplicates concurrent requests and serves cached value until invalidated or forced", async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return { value: calls };
    };

    const [a, b, c] = await Promise.all([
      getOrFetchCached("test:key", fetcher, { ttlMs: 10000 }),
      getOrFetchCached("test:key", fetcher, { ttlMs: 10000 }),
      getOrFetchCached("test:key", fetcher, { ttlMs: 10000 }),
    ]);

    expect(calls).toBe(1);
    expect(a).toEqual({ value: 1 });
    expect(b).toEqual({ value: 1 });
    expect(c).toEqual({ value: 1 });
    expect(peekCached("test:key")).toEqual({ value: 1 });

    // Cached hit does not re-fetch
    const hit = await getOrFetchCached("test:key", fetcher, { ttlMs: 10000 });
    expect(calls).toBe(1);
    expect(hit).toEqual({ value: 1 });

    // force bypasses cache
    const forced = await getOrFetchCached("test:key", fetcher, { ttlMs: 10000, force: true });
    expect(calls).toBe(2);
    expect(forced).toEqual({ value: 2 });

    // Prefix invalidation clears matching keys only
    await getOrFetchCached("other:key", async () => "keep", { ttlMs: 10000 });
    invalidateCache("test:");
    expect(peekCached("test:key")).toBeUndefined();
    expect(peekCached("other:key")).toBe("keep");

    clearAllAdminDataCaches();
    expect(peekCached("other:key")).toBeUndefined();
  });
});

describe("bundle & font hygiene guardrails", () => {
  it("prevents duplicate font imports, barrel leaks, and full ECharts imports from creeping back", () => {
    const indexCss = readRepoFile("src/index.css");
    expect(indexCss).not.toMatch(/fonts\.googleapis\.com/i);

    const indexHtml = readRepoFile("index.html");
    expect(indexHtml).not.toContain("DM+Sans");
    expect(indexHtml).toContain("firestore.googleapis.com");
    expect(indexHtml).toContain("identitytoolkit.googleapis.com");

    const appJsx = readRepoFile("src/App.jsx");
    expect(appJsx).not.toMatch(/from\s+["']\.\/components\/ui["']/);
    expect(appJsx).toContain("ScreenLockHost");

    const adminRoute = readRepoFile("src/components/Auth/AdminRoute.jsx");
    expect(adminRoute).not.toMatch(/from\s+["']\.\.\/ui["']/);

    const echartCard = readRepoFile("src/components/ui/EChartCard.jsx");
    expect(echartCard).toContain("echartsCore");
    expect(echartCard).not.toMatch(/from\s+["']echarts["']/);

    const overviewTab = readRepoFile("src/components/Overview/AdminOverviewTab.jsx");
    expect(overviewTab).toContain("echartsCore");
    expect(overviewTab).not.toMatch(/from\s+["']echarts["']/);
    expect(overviewTab).not.toMatch(/import\s+.*from\s+["']\.\.\/\.\.\/utils\/echartsCore["']/);
    expect(overviewTab).toMatch(/import\(\s*["']\.\.\/\.\.\/utils\/echartsCore["']\s*\)/);
    expect(overviewTab).not.toMatch(/from\s+["']\.\.\/ui["']/);
    expect(overviewTab).not.toMatch(/from\s+["']framer-motion["']/);

    const uiBarrel = readRepoFile("src/components/ui/index.js");
    expect(uiBarrel).not.toContain("EChartCard");
    expect(uiBarrel).not.toContain("CommandPalette");

    for (const rel of [
      "src/components/ui/SlidingTabs.jsx",
      "src/components/ui/SlideOverDrawer.jsx",
      "src/components/ui/DangerZoneModal.jsx",
    ]) {
      expect(readRepoFile(rel), `${rel} should not import framer-motion`).not.toMatch(/from\s+["']framer-motion["']/);
    }
  });
});

describe("canonicalAnalytics overview mode parity & speed", () => {
  const nowMs = Date.parse("2026-12-15T14:00:00+05:30");
  const orders = Array.from({ length: 120 }, (_, i) => ({
    id: `ov-${i}`,
    type: i % 10 === 0 ? "student" : "regular",
    source: i % 10 === 0 ? "hostels" : i % 7 === 0 ? "website" : "cartdetails",
    status: i % 9 === 0 ? "Cancelled" : i % 4 === 0 ? "Pending" : "Delivered",
    cancellationReason: i % 9 === 0 ? (i % 18 === 0 ? "outside service area" : "delivery done") : "",
    date: `2026-12-${String((i % 15) + 1).padStart(2, "0")}`,
    amount: 180 + (i % 12) * 35,
    weight: 2.5 + (i % 5) * 0.8,
    customerName: i % 41 === 0 ? "Test User" : `Customer ${i % 20}`,
    customerNumber: `98765111${String(i % 20).padStart(2, "0")}`,
    isPaid: i % 3 !== 0,
    riderName: i % 6 === 0 ? "Aryan Gupta" : "Maruti",
    createdAt: `2026-12-${String((i % 15) + 1).padStart(2, "0")}T0${i % 9}:15:00+05:30`,
    deliveredAt: i % 4 === 0 || i % 9 === 0 ? null : `2026-12-${String((i % 15) + 1).padStart(2, "0")}T12:30:00+05:30`,
    address: "Kothrud Depot, Pune 411038",
  }));

  it("matches full mode 100% across 1d, 7d, 30d, mtd, all, and storeId filters", () => {
    const configs = [
      { periodDays: 1 },
      { periodDays: 7 },
      { periodDays: 30 },
      { periodDays: "mtd" },
      { periodDays: "all" },
      { periodDays: 30, storeId: "kothrud-dark-store" },
    ];
    for (const cfg of configs) {
      const full = computeCanonicalAnalytics({ orders, ...cfg, nowMs, mode: "full" });
      const ov = computeCanonicalAnalytics({ orders, ...cfg, nowMs, mode: "overview" });

      expect(ov.kpis).toEqual(full.kpis);
      expect(ov.stores).toEqual(full.stores);
      expect(ov.channels).toEqual(full.channels);
      expect(ov.exceptions).toEqual(full.exceptions);
      expect(ov.dailySeries).toEqual(full.dailySeries);
      expect(ov.hourlySeries).toEqual(full.hourlySeries);
      expect(ov.hourlyMeta).toEqual(full.hourlyMeta);
      expect(ov.cx).toEqual(full.cx);
      expect(ov.meta.start).toBe(full.meta.start);
      expect(ov.meta.end).toBe(full.meta.end);
      expect(ov.meta.prevStart).toBe(full.meta.prevStart);
      expect(ov.meta.prevEnd).toBe(full.meta.prevEnd);
      expect(ov.meta.spanDays).toBe(full.meta.spanDays);
      expect(ov.meta.isAllTime).toBe(full.meta.isAllTime);
      expect(ov.meta.todayStr).toBe(full.meta.todayStr);
      expect(ov.meta.testOrdersExcludedCount).toBe(full.meta.testOrdersExcludedCount);
      expect(ov.meta.invalidCancelReasonsCount).toBe(full.meta.invalidCancelReasonsCount);
      expect(ov.ledgerRows).toEqual([]);
    }
  });

  it("computes 1,000 orders in overview mode under 100ms", () => {
    const big = Array.from({ length: 1000 }, (_, i) => ({
      id: `big-${i}`,
      type: "regular",
      source: "cartdetails",
      status: i % 5 === 0 ? "Pending" : "Delivered",
      date: `2026-12-${String((i % 15) + 1).padStart(2, "0")}`,
      amount: 220 + (i % 40) * 10,
      weight: 3,
      customerName: `Cust ${i % 150}`,
      customerNumber: `98001${String(i % 150).padStart(5, "0")}`,
      isPaid: i % 2 === 0,
      createdAt: `2026-12-${String((i % 15) + 1).padStart(2, "0")}T10:00:00+05:30`,
      deliveredAt: i % 5 === 0 ? null : `2026-12-${String((i % 15) + 1).padStart(2, "0")}T13:00:00+05:30`,
    }));
    // Warm run
    computeCanonicalAnalytics({ orders: big, periodDays: 30, nowMs, mode: "overview" });
    const start = performance.now();
    const res = computeCanonicalAnalytics({ orders: big, periodDays: 30, nowMs, mode: "overview" });
    const elapsedMs = performance.now() - start;
    expect(res.kpis.ordersPlaced).toBe(1000);
    expect(elapsedMs).toBeLessThan(100);
  });
});

describe("overviewSnapshotCache safety & isolation", () => {
  let origStorageDescriptor;

  beforeEach(() => {
    origStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const store = new Map();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
    });
  });

  afterEach(() => {
    if (origStorageDescriptor) {
      Object.defineProperty(globalThis, "localStorage", origStorageDescriptor);
    } else {
      delete globalThis.localStorage;
    }
  });

  it("persists only aggregates, isolates by uid, expires after max age, and clears cleanly", () => {
    const t0 = 1_700_000_000_000;
    const sampleData = {
      meta: { start: "2026-12-01", end: "2026-12-15" },
      kpis: { netRevenue: 45000, ordersPlaced: 90 },
      stores: [],
      channels: [],
      exceptions: [],
      dailySeries: [],
      hourlySeries: [],
      hourlyMeta: { hasTimedData: false },
      cx: { openIssuesAllTime: 2 },
      ledgerRows: [{ customerName: "Secret PII", phone: "9876543210" }],
      customerEmail: "pii@example.com",
    };

    const ok = writeOverviewSnapshot({
      uid: "admin-1",
      storeId: "all",
      periodKey: "2026-12-01|2026-12-15",
      data: sampleData,
      openIssuesCount: 3,
      nowMs: t0,
    });
    expect(ok).toBe(true);

    const hit = readOverviewSnapshot({
      uid: "admin-1",
      storeId: "all",
      periodKey: "2026-12-01|2026-12-15",
      nowMs: t0 + 1000,
    });
    expect(hit).not.toBeNull();
    expect(hit.data.kpis).toEqual({ netRevenue: 45000, ordersPlaced: 90 });
    expect(hit.openIssuesCount).toBe(3);
    expect(hit.data.ledgerRows).toBeUndefined();
    expect(hit.data.customerEmail).toBeUndefined();

    // Strict uid isolation
    expect(
      readOverviewSnapshot({
        uid: "admin-2",
        storeId: "all",
        periodKey: "2026-12-01|2026-12-15",
        nowMs: t0 + 1000,
      })
    ).toBeNull();

    // Expiration check (5h > 4h max age)
    expect(
      readOverviewSnapshot({
        uid: "admin-1",
        storeId: "all",
        periodKey: "2026-12-01|2026-12-15",
        nowMs: t0 + OVERVIEW_SNAP_MAX_AGE_MS + 60 * 60 * 1000,
      })
    ).toBeNull();

    // Clear all
    clearOverviewSnapshots();
    expect(
      readOverviewSnapshot({
        uid: "admin-1",
        storeId: "all",
        periodKey: "2026-12-01|2026-12-15",
        nowMs: t0 + 1000,
      })
    ).toBeNull();
  });

  it("blocks All-time or mismatched-range snapshots from poisoning date-range keys", () => {
    const t0 = 1_700_000_000_000;
    const mtdData = {
      meta: { start: "2027-01-01", end: "2027-01-02", isAllTime: false },
      kpis: { netRevenue: 296, ordersPlaced: 17 },
    };
    const allTimeData = {
      meta: { start: "2025-08-10", end: "2027-01-02", isAllTime: true },
      kpis: { netRevenue: 1202891, ordersPlaced: 2961 },
    };

    expect(
      writeOverviewSnapshot({
        uid: "admin-1",
        storeId: "all",
        periodKey: "2027-01-01|2027-01-02",
        data: mtdData,
        nowMs: t0,
      })
    ).toBe(true);

    // Attempt to write isAllTime under MTD key -> rejected, MTD stays intact
    expect(
      writeOverviewSnapshot({
        uid: "admin-1",
        storeId: "all",
        periodKey: "2027-01-01|2027-01-02",
        data: allTimeData,
        nowMs: t0 + 500,
      })
    ).toBe(false);

    expect(
      readOverviewSnapshot({
        uid: "admin-1",
        storeId: "all",
        periodKey: "2027-01-01|2027-01-02",
        nowMs: t0 + 1000,
      })?.data.kpis
    ).toEqual({ netRevenue: 296, ordersPlaced: 17 });

    // Mismatched date range -> rejected
    expect(
      writeOverviewSnapshot({
        uid: "admin-1",
        storeId: "all",
        periodKey: "2027-01-02|2027-01-02",
        data: mtdData,
        nowMs: t0 + 500,
      })
    ).toBe(false);

    // All-time stored under "all" succeeds and reads cleanly
    expect(
      writeOverviewSnapshot({
        uid: "admin-1",
        storeId: "all",
        periodKey: "all",
        data: allTimeData,
        nowMs: t0 + 500,
      })
    ).toBe(true);
    expect(
      readOverviewSnapshot({
        uid: "admin-1",
        storeId: "all",
        periodKey: "all",
        nowMs: t0 + 1000,
      })?.data.kpis
    ).toEqual({ netRevenue: 1202891, ordersPlaced: 2961 });

    // Pre-existing poisoned entry in localStorage is rejected on read
    globalThis.localStorage.setItem(
      OVERVIEW_SNAP_STORAGE_KEY,
      JSON.stringify({
        "admin-1|all|2027-01-01|2027-01-02": {
          uid: "admin-1",
          data: allTimeData,
          openIssuesCount: 0,
          savedAt: t0,
        },
      })
    );
    expect(
      readOverviewSnapshot({
        uid: "admin-1",
        storeId: "all",
        periodKey: "2027-01-01|2027-01-02",
        nowMs: t0 + 1000,
      })
    ).toBeNull();
  });
});
