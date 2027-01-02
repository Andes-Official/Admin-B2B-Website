import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { addDays, buildRows, cohorts, firstOrderMap, today } from "../../utils/analyticsData";

const t = today();
const order = (i, over = {}) => ({
  id: `o${i}`,
  type: "regular",
  status: "Delivered",
  date: addDays(t, -(i % 25)),
  amount: 100 + i,
  weight: 2,
  channel: i % 2 ? "App" : "WhatsApp",
  service: "Wash & Fold",
  customerName: `Cust ${i % 7}`,
  customerNumber: `98000000${i % 7}`,
  isPaid: i % 3 === 0,
  acquisitionSource: "WhatsApp",
  riderName: i % 2 ? "Maruti" : "",
  createdAt: `${addDays(t, -(i % 25))}T05:30:00Z`,
  ...over,
});

const sample = [
  ...Array.from({ length: 40 }, (_, i) => order(i)),
  order(100, { status: "Cancelled", cancellationReason: "Outside service area" }),
  order(101, { status: "Pending" }),
  order(102, { type: "student", property: "Tulsi", category: "STUDENT_LAUNDRY" }),
  order(103, { type: "issue" }),
  order(104, { status: "Abandoned" }),
  order(105, { isB2bRoomSync: true }),
];

vi.mock("../../firebase", () => ({ db: {}, functions: {}, auth: {} }));
vi.mock("firebase/functions", () => ({ httpsCallable: () => async () => ({ data: {} }) }));
vi.mock("firebase/firestore", () => ({
  collection: () => ({}),
  doc: () => ({}),
  getDocs: () => Promise.resolve({ docs: [] }),
  getDoc: () => Promise.resolve({ exists: () => false, data: () => ({}) }),
  onSnapshot: () => () => {},
}));
vi.mock("echarts", () => ({
  init: () => ({
    setOption: () => {},
    resize: () => {},
    dispose: () => {},
    isDisposed: () => false,
  }),
}));
vi.mock("../../utils/echartsAnalytics", () => ({}));
vi.mock("../../utils/echartsCore", () => ({
  default: {
    init: () => ({
      setOption: () => {},
      resize: () => {},
      dispose: () => {},
      isDisposed: () => false,
      on: () => {},
      off: () => {},
    }),
    use: () => {},
  },
  echarts: {
    init: () => ({
      setOption: () => {},
      resize: () => {},
      dispose: () => {},
      isDisposed: () => false,
      on: () => {},
      off: () => {},
    }),
    use: () => {},
  },
  registerAnalyticsCharts: () => Promise.resolve(),
}));
vi.mock("../../context/HostelAuthContext", () => ({
  useHostelAuth: () => ({ client: { role: "admin", email: "ceo@andes.co.in" }, logout: () => {} }),
  useHostelOrders: () => ({ orders: sample, isDataLoaded: true, permissions: { canExportData: true } }),
}));
vi.mock("../../context/ThemeContext", () => ({
  useTheme: () => ({ theme: "light", isDark: false, toggleTheme: () => {}, setTheme: () => {} }),
}));
vi.mock("../../context/StoreContext", () => ({
  useStore: () => ({
    stores: [
      { id: "kothrud-dark-store", name: "Kothrud · Dark Store HQ", shortName: "Kothrud HQ", type: "dark_store", status: "active" },
      { id: "bhugaon-outlet", name: "Bhugaon · Retail Outlet", shortName: "Bhugaon Outlet", type: "outlet", status: "active" },
    ],
    activeStoreId: "all",
    setActiveStoreId: () => {},
    activeStore: null,
    storeOptions: [
      { id: "all", name: "All Stores", shortName: "All Stores", type: "all", status: "active" },
      { id: "kothrud-dark-store", name: "Kothrud · Dark Store HQ", shortName: "Kothrud HQ", type: "dark_store", status: "active" },
      { id: "bhugaon-outlet", name: "Bhugaon · Retail Outlet", shortName: "Bhugaon Outlet", type: "outlet", status: "active" },
    ],
    isAllStores: true,
    getManagerPortalUrl: ({ tab = "overview", storeId = "kothrud-dark-store", orderId = "" } = {}) =>
      `https://preview.manager.andes.co.in/?tab=${tab}&store=${storeId}${orderId ? `&orderId=${orderId}` : ""}`,
  }),
}));

describe("legacy analyticsData compatibility", () => {
  it("counts real orders only", () => {
    const rows = buildRows(sample);
    expect(rows.length).toBe(43);
    expect(rows.filter((r) => r.b2b).length).toBe(1);
    expect(rows.find((r) => r.id === "o100").reason).toBe("Outside service area");
  });

  it("builds cohorts without throwing", () => {
    const rows = buildRows(sample);
    const out = cohorts(rows, firstOrderMap(rows), addDays(t, -60), t);
    expect(out.length).toBeGreaterThan(0);
  });
});

describe("AdminAnalytics 7-tab suite", () => {
  it("renders all 7 tabs cleanly via AnalyticsView named export", async () => {
    const { AnalyticsView } = await import("../AdminAnalytics");
    const tabs = ["executive", "orders", "customers", "memberships", "services", "riders", "ledger"];

    for (const tab of tabs) {
      const html = renderToString(
        <MemoryRouter initialEntries={[`/admin/analytics?tab=${tab}`]}>
          <Routes>
            <Route path="/admin/analytics" element={<AnalyticsView orders={sample} catalog={[]} />} />
          </Routes>
        </MemoryRouter>
      );
      expect(html).toContain("Andes Analytics");
      expect(html).toContain("Executive &amp; Revenue");
      expect(html).toContain("Orders &amp; Leakage");
      expect(html).toContain("Customers &amp; Cohorts");
      expect(html).toContain("Subscriptions &amp; Pass");
      expect(html).toContain("Services &amp; Ops");
      expect(html).toContain("Riders &amp; Zones");
      expect(html).toContain("Order Ledger");
    }
  }, 15000);

  it("maps legacy report slugs onto the new 7-tab suite", async () => {
    const { AnalyticsView } = await import("../AdminAnalytics");
    const cases = [
      ["retention-and-cohorts", "4-month retention cohort grid"],
      ["subscription-analytics", "Active Subscriptions"],
      ["order-intelligence", "Order leakage funnel"],
      ["rider-and-logistics", "Rider performance"],
      ["order-records", "Order Ledger"],
      ["service-intelligence", "Service profitability"],
      ["executive-overview", "Unit economics waterfall"],
    ];

    for (const [slug, expectedHeading] of cases) {
      const html = renderToString(
        <MemoryRouter initialEntries={[`/admin/analytics/${slug}`]}>
          <Routes>
            <Route path="/admin/analytics/:report" element={<AnalyticsView orders={sample} catalog={[]} />} />
          </Routes>
        </MemoryRouter>
      );
      expect(html).toContain(expectedHeading);
    }
  });
});

describe("service names", () => {
  it("matches order lines to the prices catalog and ignores everything else", async () => {
    const { buildCatalog, primaryService } = await import("../../utils/analyticsData");
    const catalog = buildCatalog([
      { serviceName: "Wash & Fold", category: "general", status: "active" },
      { serviceName: "Shirt/Pant", category: "dry cleaning", status: "active", subServices: [{ name: "Shirts(Wash)" }] },
    ]);
    expect(primaryService({ serviceBreakdown: [{ name: "11", amount: 900 }, { name: "Wash & Fold_regular", amount: 200 }] }, catalog)).toBe("Wash & Fold");
    expect(primaryService({ serviceBreakdown: [{ name: "totalCost", amount: 5 }, { name: "Shirts(Wash) piece", amount: 80 }] }, catalog)).toBe("Shirt/Pant");
    expect(primaryService({ service: "11 + 1 More" }, catalog)).toBe("Other");
    expect(primaryService({ serviceBreakdown: [{ name: "Cancelled on 31 Aug", amount: 1 }] }, catalog)).toBe("Other");
  });
});
