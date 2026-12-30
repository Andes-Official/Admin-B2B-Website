import { describe, expect, it, vi } from "vitest";

vi.mock("../../firebase", () => ({
  auth: { currentUser: null },
  db: {},
  storage: {},
  functions: {},
}));

vi.mock("firebase/firestore", () => ({
  collection: vi.fn(),
  doc: vi.fn(),
  limit: vi.fn(),
  onSnapshot: vi.fn(() => () => {}),
  orderBy: vi.fn(),
  query: vi.fn(),
  serverTimestamp: vi.fn(),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  deleteField: vi.fn(),
  writeBatch: vi.fn(),
  where: vi.fn(),
  Timestamp: { now: vi.fn(), fromDate: vi.fn() },
  getDocs: vi.fn(),
}));

vi.mock("firebase/functions", () => ({
  httpsCallable: vi.fn(() => vi.fn()),
}));

vi.mock("firebase/storage", () => ({
  getDownloadURL: vi.fn(),
  ref: vi.fn(),
  uploadBytes: vi.fn(),
}));

vi.mock("firebase/auth", () => ({
  EmailAuthProvider: { credential: vi.fn() },
  reauthenticateWithCredential: vi.fn(),
}));

import { sanitizeBotError } from "../../pages/AdminBotRequests";
import { hasPlaceholderCouponCopy } from "../../pages/AdminCouponsOffers";
import { validateSubscriptionDiscount } from "../../pages/AdminSubscriptions";
import { classifyLogPortal } from "../../pages/AdminActivityLog";
import { validateFestiveEndDate } from "../../pages/AdminWebsiteEnhancements";
import { normalizePermissionsObject } from "../../config/adminTabs";

describe("adminGuardrails", () => {
  describe("sanitizeBotError", () => {
    it("strips verifyToken, HTTP 400, stack traces, and Firestore paths", () => {
      const msg1 = sanitizeBotError("verifyToken mismatch: HTTP 401 unauthorized");
      expect(msg1.toLowerCase()).not.toContain("verifytoken");
      expect(msg1.toLowerCase()).not.toContain("http 401");

      const msg2 = sanitizeBotError("HTTP 400 Bad Request on bot_requests/abc123456789\n  at sendWebhook (index.js:44:12)");
      expect(msg2.toLowerCase()).not.toContain("http 400");
      expect(msg2).not.toContain("index.js");

      const msg3 = sanitizeBotError("projects/andes-prod/databases/(default)/documents/bot_requests/xyz987654 failed");
      expect(msg3).not.toContain("projects/andes-prod");
      expect(msg3).not.toContain("databases/(default)");
    });

    it("returns empty string for falsy values", () => {
      expect(sanitizeBotError("")).toBe("");
      expect(sanitizeBotError(null)).toBe("");
    });
  });

  describe("hasPlaceholderCouponCopy", () => {
    it("flags forbidden placeholder phrases case-insensitively", () => {
      expect(hasPlaceholderCouponCopy("Full text shown in UI")).toBe(true);
      expect(hasPlaceholderCouponCopy("Lorem ipsum dolor sit amet")).toBe(true);
      expect(hasPlaceholderCouponCopy("TODO: add terms")).toBe(true);
      expect(hasPlaceholderCouponCopy("Temporary placeholder discount")).toBe(true);
      expect(hasPlaceholderCouponCopy("Valid dates TBD")).toBe(true);
    });

    it("allows clean real coupon copy", () => {
      expect(hasPlaceholderCouponCopy("Flat ₹100 off on orders above ₹499")).toBe(false);
      expect(hasPlaceholderCouponCopy("Valid for first-time customers in Pune")).toBe(false);
      expect(hasPlaceholderCouponCopy("")).toBe(false);
    });
  });

  describe("validateSubscriptionDiscount", () => {
    it("allows discounts up to and including 50%", () => {
      const r1 = validateSubscriptionDiscount(1000, 600);
      expect(r1.ok).toBe(true);
      expect(r1.requiresOverride).toBe(false);
      expect(r1.discountPct).toBe(40);

      const r2 = validateSubscriptionDiscount(1000, 500);
      expect(r2.ok).toBe(true);
      expect(r2.discountPct).toBe(50);
    });

    it("flags discounts over 50% as requiring admin override", () => {
      const r = validateSubscriptionDiscount(1000, 400);
      expect(r.ok).toBe(false);
      expect(r.requiresOverride).toBe(true);
      expect(r.discountPct).toBe(60);
    });

    it("rejects coupon price >= plan price", () => {
      const r = validateSubscriptionDiscount(499, 499);
      expect(r.ok).toBe(false);
      expect(r.requiresOverride).toBe(false);
    });
  });

  describe("classifyLogPortal", () => {
    it("maps every log entry into exactly one mutually exclusive bucket summing to total", () => {
      const entries = [
        { id: "1", portal: "b2b", sourceCollection: "b2b_activity" },
        { id: "2", portal: "admin", sourceCollection: "staff_admin_audit" },
        { id: "3", portal: "manager", sourceCollection: "manager_logs" },
        { id: "4", portal: "store_app", sourceCollection: "store_app_events" },
        { id: "5", portal: "admin_functions", sourceCollection: "system_logs" },
        { id: "6", portal: "floor_bags", sourceCollection: "bag_events" },
        { id: "7", portal: "rider_app", sourceCollection: "rider_events" },
        { id: "8", portal: "", sourceCollection: "unknown_source" },
        { id: "9", portal: "", sourceCollection: "b2b_admin_edits" },
      ];

      const counts = { b2b: 0, manager: 0, store_app: 0, rider_app: 0, system: 0 };
      for (const e of entries) {
        const bucket = classifyLogPortal(e);
        expect(["b2b", "manager", "store_app", "rider_app", "system"]).toContain(bucket);
        counts[bucket] += 1;
      }

      expect(counts.b2b).toBe(3);
      expect(counts.manager).toBe(1);
      expect(counts.store_app).toBe(1);
      expect(counts.rider_app).toBe(1);
      expect(counts.system).toBe(3);
      expect(counts.b2b + counts.manager + counts.store_app + counts.rider_app + counts.system).toBe(entries.length);
    });
  });

  describe("validateFestiveEndDate", () => {
    const now = 1_700_000_000_000;

    it("always allows turning OFF without an end date", () => {
      expect(validateFestiveEndDate(false, 0, now).ok).toBe(true);
      expect(validateFestiveEndDate(false, null, now).ok).toBe(true);
    });

    it("blocks turning ON without a valid future end date", () => {
      expect(validateFestiveEndDate(true, 0, now).ok).toBe(false);
      expect(validateFestiveEndDate(true, null, now).ok).toBe(false);
      expect(validateFestiveEndDate(true, now - 60_000, now).ok).toBe(false);
      expect(validateFestiveEndDate(true, now, now).ok).toBe(false);
    });

    it("allows turning ON with a future timestamp", () => {
      expect(validateFestiveEndDate(true, now + 86_400_000, now).ok).toBe(true);
    });
  });

  describe("normalizePermissionsObject", () => {
    it("strips elevated permissions from manager even if raw blob tries to grant them", () => {
      const perms = normalizePermissionsObject(
        "manager",
        {
          canDelete: true,
          canResetWorkerPins: true,
          canGlobalAutoAssign: true,
          canMassReassign: true,
          canViewRiderPasswords: true,
          canEditSecuritySettings: true,
          canEditApiKeys: true,
          canManageWallets: true,
          canManageStaff: true,
          canEditFloorLayout: true,
        },
        false
      );

      expect(perms.canDelete).toBe(false);
      expect(perms.canResetWorkerPins).toBe(false);
      expect(perms.canGlobalAutoAssign).toBe(false);
      expect(perms.canMassReassign).toBe(false);
      expect(perms.canViewRiderPasswords).toBe(false);
      expect(perms.canEditSecuritySettings).toBe(false);
      expect(perms.canEditApiKeys).toBe(false);
      expect(perms.canManageWallets).toBe(false);
      expect(perms.canManageStaff).toBe(false);
      expect(perms.canEditFloorLayout).toBe(true);
    });

    it("keeps canViewRiderPasswords true and canEditApiKeys false for admin", () => {
      const perms = normalizePermissionsObject("admin", { canEditApiKeys: true }, false);
      expect(perms.canViewRiderPasswords).toBe(true);
      expect(perms.canEditSecuritySettings).toBe(true);
      expect(perms.canEditApiKeys).toBe(false);
    });

    it("grants canEditApiKeys true only for developer", () => {
      const perms = normalizePermissionsObject("developer", {}, false);
      expect(perms.canEditApiKeys).toBe(true);
      expect(perms.canViewRiderPasswords).toBe(true);
    });
  });
});
