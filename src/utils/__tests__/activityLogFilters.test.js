import { describe, expect, it } from "vitest";
import {
  classifyLogPortal,
  countPortalBuckets,
  filterActivityEntries,
  INITIAL_VISIBLE_COUNT,
} from "../activityLogFilters";
import { getActivityFetchLimits } from "../staffActivityLog";

const SAMPLE_ENTRIES = [
  { id: "1", portal: "b2b", category: "staff_auth", by: "satya@andes.co.in", byRole: "developer", action: "login", details: "Signed in", atMs: 1000 },
  { id: "2", portal: "manager", category: "orders", by: "shubham@andes.co.in", byRole: "manager", action: "order_edited", details: "Edited #101", atMs: 2000 },
  { id: "3", portal: "store_app", category: "dark_store_bags", by: "worker@andes.co.in", byRole: "worker", action: "bag_assigned", details: "Bag A1", atMs: 3000 },
  { id: "4", portal: "rider_app", category: "riders", by: "rider@andes.co.in", byRole: "rider", action: "order_picked", details: "Picked #101", atMs: 4000 },
  { id: "5", portal: "admin_functions", category: "security", by: "manager@andes.co.in", byRole: "admin", action: "security_alert", details: "PIN attempted", atMs: 5000 },
  { id: "6", portal: "system", category: "security", by: "manager@andes.co.in", byRole: "admin", action: "security_alert", details: "PIN attempted again", atMs: 6000 },
];

describe("activityLogFilters", () => {
  it("classifies entries into five mutually exclusive portal buckets", () => {
    expect(classifyLogPortal({ portal: "b2b" })).toBe("b2b");
    expect(classifyLogPortal({ portal: "admin_portal" })).toBe("b2b");
    expect(classifyLogPortal({ portal: "manager_dashboard" })).toBe("manager");
    expect(classifyLogPortal({ portal: "store" })).toBe("store_app");
    expect(classifyLogPortal({ portal: "rider_app" })).toBe("rider_app");
    expect(classifyLogPortal({ portal: "admin_functions" })).toBe("system");
    expect(classifyLogPortal({ portal: "floor_bags" })).toBe("system");
  });

  it("syncs portal counts with non-portal filters and keeps exact sums", () => {
    const res = filterActivityEntries(SAMPLE_ENTRIES, {
      categoryFilter: "security",
      portalFilter: "all",
    });
    expect(res.hasNonPortalFilter).toBe(true);
    expect(res.filtered).toHaveLength(2);
    expect(res.activePortalCounts).toEqual({
      adminCount: 0,
      managerCount: 0,
      storeAppCount: 0,
      riderAppCount: 0,
      systemCount: 2,
      totalCount: 2,
    });
    expect(res.allPortalCounts).toEqual(countPortalBuckets(SAMPLE_ENTRIES));
    expect(res.allPortalCounts.totalCount).toBe(6);
  });

  it("keeps activePortalCounts equal to allPortalCounts when unfiltered", () => {
    const res = filterActivityEntries(SAMPLE_ENTRIES, { categoryFilter: "all", portalFilter: "all" });
    expect(res.hasNonPortalFilter).toBe(false);
    expect(res.filtered).toHaveLength(6);
    expect(res.activePortalCounts).toEqual(res.allPortalCounts);
    expect(INITIAL_VISIBLE_COUNT).toBe(30);
  });

  it("returns 0 rows for Admin Portal under Security Alerts while preserving total adminCount", () => {
    const res = filterActivityEntries(SAMPLE_ENTRIES, {
      categoryFilter: "security",
      portalFilter: "b2b",
    });
    expect(res.filtered).toHaveLength(0);
    expect(res.activePortalCounts.adminCount).toBe(0);
    expect(res.allPortalCounts.adminCount).toBe(1);
    expect(res.activePortalCounts.systemCount).toBe(2);
  });

  it("maps legacy admin_functions portalFilter cleanly to the system bucket", () => {
    const res = filterActivityEntries(SAMPLE_ENTRIES, { portalFilter: "admin_functions" });
    expect(res.filtered).toHaveLength(2);
  });

  it("defines strictly smaller quick fetch limits than full fetch limits", () => {
    const quick = getActivityFetchLimits("quick");
    const full = getActivityFetchLimits("full");
    for (const key of Object.keys(full)) {
      expect(quick[key]).toBeGreaterThan(0);
      expect(quick[key]).toBeLessThan(full[key]);
    }
  });
});
