import { describe, expect, test } from "vitest";
import {
  canAccessTab,
  getEffectiveAllowedTabs,
  getNavGroupsForUser,
  isDeveloperWithAdminAccess,
} from "../../config/adminTabs";

function websiteItemsFor(user) {
  const grp = getNavGroupsForUser(user).find((g) => g.label === "Website & Dev");
  return grp ? grp.items.map(([k]) => k) : [];
}

describe("Developer + Admin access gating for Tier Testing", () => {
  test("developer WITH adminPermissions gets Tier Testing & Website Enhancements", () => {
    const devAdmin = {
      role: "developer",
      adminPermissions: true,
      email: "satya@andes.co.in",
      allowedTabs: ["overview", "subscriptions"], // old saved list missing new tabs
    };
    expect(isDeveloperWithAdminAccess(devAdmin)).toBe(true);
    expect(canAccessTab(devAdmin, "devTierTesting")).toBe(true);
    expect(canAccessTab(devAdmin, "websiteEnhancements")).toBe(true);
    expect(getEffectiveAllowedTabs(devAdmin)).toContain("devTierTesting");
    expect(websiteItemsFor(devAdmin)).toEqual(["websiteEnhancements", "devTierTesting"]);
  });

  test("plain developer WITHOUT adminPermissions cannot see or access Tier Testing", () => {
    const plainDev = {
      role: "developer",
      adminPermissions: false,
      email: "intern@andes.co.in",
      allowedTabs: ["overview", "websiteEnhancements", "devTierTesting"],
    };
    expect(isDeveloperWithAdminAccess(plainDev)).toBe(false);
    expect(canAccessTab(plainDev, "devTierTesting")).toBe(false);
    expect(getEffectiveAllowedTabs(plainDev)).not.toContain("devTierTesting");
    expect(websiteItemsFor(plainDev)).toEqual(["websiteEnhancements"]);
  });

  test("super admin email and regular admin cannot see or access Tier Testing", () => {
    const superAdmin = {
      role: "admin",
      adminPermissions: true,
      email: "ceo@andes.co.in",
    };
    const regularAdmin = {
      role: "admin",
      adminPermissions: true,
      email: "ops-admin@andes.co.in",
      allowedTabs: ["overview", "websiteEnhancements", "devTierTesting"],
    };
    expect(isDeveloperWithAdminAccess(superAdmin)).toBe(false);
    expect(canAccessTab(superAdmin, "devTierTesting")).toBe(false);
    expect(canAccessTab(superAdmin, "websiteEnhancements")).toBe(true);
    expect(websiteItemsFor(superAdmin)).toEqual(["websiteEnhancements"]);

    expect(isDeveloperWithAdminAccess(regularAdmin)).toBe(false);
    expect(canAccessTab(regularAdmin, "devTierTesting")).toBe(false);
    expect(websiteItemsFor(regularAdmin)).toEqual(["websiteEnhancements"]);
  });

  test("disabled developer+admin and lower roles cannot access Tier Testing", () => {
    const disabledDevAdmin = {
      role: "developer",
      adminPermissions: true,
      disabled: true,
      email: "old@andes.co.in",
    };
    expect(isDeveloperWithAdminAccess(disabledDevAdmin)).toBe(false);
    expect(canAccessTab(disabledDevAdmin, "devTierTesting")).toBe(false);

    for (const role of ["manager", "ops", "finance", "admin_viewer", "client"]) {
      const u = { role, email: `${role}@andes.co.in`, adminPermissions: false };
      expect(canAccessTab(u, "devTierTesting")).toBe(false);
    }
  });
});
