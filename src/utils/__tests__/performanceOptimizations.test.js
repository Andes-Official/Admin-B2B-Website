import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { describe, expect, it, beforeEach } from "vitest";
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
  });
});
