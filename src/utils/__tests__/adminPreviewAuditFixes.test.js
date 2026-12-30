import { describe, expect, it } from "vitest";
import { isTestOrder } from "../canonicalAnalytics";
import { isActiveDispatchRider, isPureStoreWalkInOrder, isTestRiderLike } from "../orderPricing";
import { humanizeOrderStatus } from "../formatUtils";
import { computeDailyChecklistMetrics } from "../checklistMetrics";
import { ADMIN_TAB_CONFIG, ADMIN_TAB_ROUTES } from "../../config/adminTabs";

function resolveAdminPageTitleLocal(pathname = "", search = "") {
  const params = new URLSearchParams(search || "");
  const tabParam = params.get("tab");
  const routeEntries = Object.entries(ADMIN_TAB_ROUTES).sort((a, b) => b[1].length - a[1].length);
  const routeMatch = routeEntries.find(([, route]) => pathname === route || pathname.startsWith(`${route}/`));
  if (routeMatch) {
    const cfg = ADMIN_TAB_CONFIG[routeMatch[0]];
    return cfg?.navLabel || cfg?.title || "";
  }
  if (pathname === "/admin") {
    const cfg = tabParam ? ADMIN_TAB_CONFIG[tabParam] : null;
    return cfg?.navLabel || cfg?.title || "Overview";
  }
  return "";
}

describe("Admin Preview audit fixes", () => {
  it("resolves route and query tab titles accurately", () => {
    expect(resolveAdminPageTitleLocal("/admin")).toBe("Overview");
    expect(resolveAdminPageTitleLocal("/admin", "?tab=issues")).toBe("Issues");
    expect(resolveAdminPageTitleLocal("/admin/checklist")).toBe("Checklist");
    expect(resolveAdminPageTitleLocal("/admin/regular-orders")).toBe("B2C Orders");
    expect(resolveAdminPageTitleLocal("/admin/investors")).toBe("Investor Relations");
    expect(resolveAdminPageTitleLocal("/admin/order-editor/3788")).toBe("Order Editor");
  });

  it("humanizes raw lowercase order statuses consistently", () => {
    expect(humanizeOrderStatus("pickup partner on the way")).toBe("Pickup on the Way");
    expect(humanizeOrderStatus("ready for delivery")).toBe("Ready for Delivery");
    expect(humanizeOrderStatus("delivery partner on the way")).toBe("Out for Delivery");
    expect(humanizeOrderStatus("reached laundry facility")).toBe("At Store");
    expect(humanizeOrderStatus("Delivered")).toBe("Delivered");
  });

  it("catches dummy phone numbers and trailing test names in isTestOrder", () => {
    expect(isTestOrder({ customerName: "Gaurav", customerNumber: "1234567890" })).toBe(true);
    expect(isTestOrder({ customerName: "Priya Test", customerNumber: "9876543210" })).toBe(true);
    expect(isTestOrder({ customerName: "Gaurav", customerNumber: "1234567890", isTestOrder: false })).toBe(false);
    expect(isTestOrder({ customerName: "Shuk Bhongle", customerNumber: "+919604125547" })).toBe(false);
  });

  it("filters test and disabled riders cleanly", () => {
    expect(isTestRiderLike({ name: "Andes Test", email: "rider@andes.co.in" })).toBe(true);
    expect(isTestRiderLike({ name: "Neeraj Kanojiya", email: "neeraj@andes.co.in" })).toBe(false);
    expect(isActiveDispatchRider({ name: "Andes Test", isActive: true })).toBe(false);
    expect(isActiveDispatchRider({ name: "Andes Rider", isActive: true, active: false })).toBe(false);
    expect(isActiveDispatchRider({ name: "Neeraj Kanojiya", isActive: true, role: "rider" })).toBe(true);
  });

  it("excludes pure walk-ins from rider legs and early deliveries from targetDay completed count", () => {
    const selectedDate = "2026-12-31";
    const earlyDelivered = {
      id: "early1",
      globalOrderNumber: 3700,
      source: "cartdetails",
      customerName: "Real Customer",
      date: "2026-12-28",
      pickupDate: "2026-12-28",
      deliveryDate: "2026-12-31",
      deliveredAt: Date.parse("2026-12-30T18:00:00+05:30"),
      status: "Delivered",
      rawStatus: "delivered",
      amount: 200,
    };
    const walkIn = {
      id: "walkin_1",
      source: "walk_in",
      customerName: "Counter Guest",
      address: "Store Walk-In",
      date: "2026-12-31",
      status: "Pending",
      rawStatus: "pending",
      amount: 150,
    };
    const dummyTest = {
      id: "dummy1",
      globalOrderNumber: 990201,
      source: "cartdetails",
      customerName: "Gaurav",
      customerNumber: "1234567890",
      date: "2026-12-31",
      status: "Pending",
      rawStatus: "pending",
      amount: 249,
    };
    expect(isPureStoreWalkInOrder(walkIn)).toBe(true);

    const m = computeDailyChecklistMetrics({
      selectedDate,
      orders: [earlyDelivered, walkIn, dummyTest],
      riders: [
        { id: "r1", name: "Neeraj", isActive: true, onDuty: true },
        { id: "rt", name: "Andes Test", isActive: true, onDuty: false },
      ],
      riderShifts: [],
      expenses: [],
      salaryWorkers: [],
      salaryAttendance: [],
      bags: [],
      bagHistory: [],
    });

    expect(m.orders.deliveries.deliveredTotal).toBe(0);
    expect(m.riders.attendance.unassignedOrdersCount).toBe(0);
    expect(m.riders.attendance.totalActive).toBe(1);
  });
});
