import { describe, expect, test } from "vitest";
import { resolvePaymentInfo, normalizeOrder } from "../orderNormalization";
import { formatTimeSlot } from "../formatUtils";
import { formatIst24h, formatIstTime24h } from "../timeFormat";
import { classifyOrderDelay } from "../delayClassification";
import { isValidCustomerName, resolveCustomerName } from "../customerName";
import { normalizePhone, isPlaceholderPhone } from "../phoneUtils";
import { validateAuditReason, getCategoryMeta } from "../deletionReports";
import { formatActivityAction, formatOrderRef, formatSourceCollection } from "../staffActivityLog";
import { formatFriendlyPlanName, formatStoreRoleLabel } from "../planLabels";
import { calculateBatchRevenue } from "../../metrics/shared/rateCard";
import { calculateMonthSummary, calculateDashboardMetrics } from "../salaryEngine";
import { isWalkInOrder } from "../orderPricing";
import { computeCanonicalAnalytics } from "../canonicalAnalytics";
import { scorePriorityBag } from "../darkStore";
import { isDeveloperWithAdminAccess } from "../../config/adminTabs";
import { formatMembershipExpiry, resolveClientActivationMeta } from "../../components/Services/ActivationSourcePill";

describe("Audit Fixes — core invariants", () => {
  test("payment allowlist rejects status/AUTO-SLA leaks and maps doorstep payments to UPI-only labels", () => {
    expect(resolvePaymentInfo({ paymentMethod: "ready for delivery" }).paymentMethodLabel).toBe("Pending");
    expect(resolvePaymentInfo({ paymentMethod: "AUTO-SLA" }).paymentMethodLabel).toBe("Pending");
    expect(resolvePaymentInfo({ paymentMethod: "COD" }).paymentMethodLabel).toBe("UPI (Doorstep)");
    expect(resolvePaymentInfo({ paymentMethodOnDelivery: "Cash" }).paymentMethodLabel).toBe("UPI (Doorstep)");
    expect(resolvePaymentInfo({ paymentMethod: "UPI" }).paymentMethodLabel).toBe("UPI");
    expect(resolvePaymentInfo({ paymentMethod: "Wallet" }).paymentMethodLabel).toBe("Wallet");
  });

  test("date-only strings never shift UTC midnight to 05:30 IST", () => {
    expect(formatTimeSlot("2026-12-28")).toBe("2026-12-28");
    expect(formatIstTime24h("2026-12-28")).toBe("—");
    expect(formatIst24h("2026-12-28")).not.toContain("05:30");
  });

  test("walk-in orders are excluded from overdue and >=3d orders flagged isStuckLegacy", () => {
    const TODAY = "2026-12-29";
    const NOW = Date.parse("2026-12-29T18:00:00+05:30");

    expect(isWalkInOrder({ orderSource: "OUTLET" })).toBe(true);
    expect(isWalkInOrder({ id: "walkin_abc123" })).toBe(true);
    expect(isWalkInOrder({ address: "Store Walk-in" })).toBe(true);

    const wi = classifyOrderDelay(
      { status: "pending", pickupDate: "2026-12-20", orderSource: "OUTLET" },
      { referenceDay: TODAY, nowMs: NOW }
    );
    expect(wi.isOperationalDelay).toBe(false);
    expect(wi.isDelayed).toBe(false);

    const stuck = classifyOrderDelay(
      { status: "ready for delivery", dropDate: "2026-12-24" },
      { referenceDay: TODAY, nowMs: NOW }
    );
    expect(stuck.isDelayed).toBe(true);
    expect(stuck.isStuckLegacy).toBe(true);
    expect(stuck.isOperationalDelay).toBe(false);
  });

  test("customerName & phoneUtils reject placeholders and synthetic emails", () => {
    expect(isValidCustomerName("Unnamed")).toBe(false);
    expect(isValidCustomerName("Andes Customer")).toBe(false);
    expect(isValidCustomerName("user@laundry.app")).toBe(false);
    expect(isValidCustomerName("9876543210")).toBe(false);
    expect(isValidCustomerName("Rohan Deshmukh")).toBe(true);
    expect(resolveCustomerName({ customerName: "Customer", userName: "Asha Rao" })).toBe("Asha Rao");

    expect(isPlaceholderPhone("0000000000")).toBe(true);
    expect(normalizePhone("0000000000")).toBe("");
    expect(normalizePhone("no contact")).toBe("");
    expect(normalizePhone("+91 98765-43210")).toBe("9876543210");
  });

  test("validateAuditReason rejects gibberish and accepts real explanations", () => {
    expect(validateAuditReason("asdfghjkl").valid).toBe(false);
    expect(validateAuditReason("xxxxxxxxxxxxxxx").valid).toBe(false);
    expect(validateAuditReason("short").valid).toBe(false);
    expect(validateAuditReason("Deleted duplicate test order entered twice by mistake").valid).toBe(true);
    expect(getCategoryMeta("b2c_orders").label).toBe("B2C Orders");
  });

  test("activity log, plan names, and role labels are humanized", () => {
    expect(formatActivityAction("store_receipt_confirmed")).toBe("Store receipt confirmed");
    expect(formatSourceCollection("cartdetails")).toBe("B2C Orders");
    expect(formatOrderRef("walkin_1234567890")).toContain("Walk-in");
    expect(formatOrderRef("bot_abcdef1234")).toContain("Bot");
    expect(formatOrderRef("abc123", "3740")).toBe("#3740");
    expect(formatFriendlyPlanName("soc_monthly_essential_mx0r0r7w")).toBe("Monthly Essential");
    expect(formatStoreRoleLabel("ironing_folding")).toBe("Ironing & Folding");
    expect(formatStoreRoleLabel("pickup_delivery")).toBe("Pickup & Delivery");
  });

  test("calculateBatchRevenue honors manualAmount override", () => {
    expect(calculateBatchRevenue({ client: "Hostel 99", date: "2026-12-10", manualAmount: 1500 })).toBe(1500);
    expect(calculateBatchRevenue({ client: "One 8", date: "2026-12-10", manualAmount: 0 })).toBe(0);
  });

  test("orderNormalization does not treat kg service selection flag 1 as 1 piece", () => {
    const o = normalizeOrder(
      {
        id: "ord_unweighed",
        services: { "Wash & Fold_regular": 1 },
        breakdown: { perKg: { items: [] }, perPiece: { items: [] } },
        totalCost: 30,
        status: "pending",
      },
      "cartdetails"
    );
    expect(o.weightPending).toBe(true);
    expect(o.items).toBe(0);
  });

  test("salaryEngine returns isCurrentPeriod: false and 0 today expense on closed past cycles", () => {
    const worker = { id: "w1", name: "Ramesh", role: "Ironing", currentMonthlySalary: 15000, joiningDate: "2024-01-01" };
    const futureWorker = { id: "w2", name: "Suresh", role: "Washing", currentMonthlySalary: 15000, joiningDate: "2099-01-01" };
    const metrics = calculateDashboardMetrics([worker, futureWorker], "2025-01", new Map(), [], []);
    expect(metrics.isCurrentPeriod).toBe(false);
    expect(metrics.todaySalaryExpense).toBe(0);
    expect(metrics.totalWorkers).toBe(1);

    const thuSummary = calculateMonthSummary(
      worker,
      "2026-12",
      new Map([["w1_2026-12-17", { status: "present" }]]),
      [],
      [],
      "2026-12-20"
    );
    expect(thuSummary.thursdaysWorked).toBe(1);
  });

  test("canonicalAnalytics detects extended isPass fields and largest-remainder channel % sums to 100", () => {
    const res = computeCanonicalAnalytics({
      orders: [
        { id: "a", type: "regular", status: "delivered", date: "2026-12-27", totalCost: 300, weight: 3, channel: "App", passCovered: true },
        { id: "b", type: "regular", status: "delivered", date: "2026-12-27", totalCost: 300, weight: 3, channel: "WhatsApp", passSteamIroningDiscount: 20 },
        { id: "c", type: "regular", status: "delivered", date: "2026-12-27", totalCost: 300, weight: 3, channel: "Website" },
      ],
      periodDays: "mtd",
      nowMs: Date.parse("2026-12-28T12:00:00+05:30"),
    });
    expect(res.subscriptions.passOrders).toBe(2);
    expect(res.kpis.b2cRevenue + res.kpis.b2bRevenue).toBe(res.kpis.netRevenue);
    const pctSum = res.channels.reduce((s, c) => s + c.sharePct, 0);
    expect(pctSum).toBe(100);
  });

  test("formatMembershipExpiry and resolveClientActivationMeta handle Employee Benefit & Tier Test", () => {
    const empMs = Date.parse("2099-12-31T23:59:59.000Z");
    expect(formatMembershipExpiry(empMs, { isEmployeeBenefit: true })).toBe("Ongoing (Employee)");

    const tierTestEmp = resolveClientActivationMeta({
      generation: "employee",
      planId: "soc_employee_benefit",
      activation: { channel: "tier_test", byName: "Satya", label: "Tier Test", isEmployeeBenefit: true },
    });
    expect(tierTestEmp.label).toBe("Tier Test · by Satya");
    expect(tierTestEmp.isEmployeeBenefit).toBe(true);

    const manualPass = resolveClientActivationMeta(
      { passActivatedByName: "Aryan", source: "manual" },
      { kind: "pass" }
    );
    expect(manualPass.label).toBe("Manual · by Aryan");
  });

  test("scorePriorityBag excludes walk-ins from isDelayed", () => {
    const oldMs = Date.parse("2026-12-20T09:00:00+05:30");
    const nowMs = Date.parse("2026-12-30T18:00:00+05:30");
    const res = scorePriorityBag({
      bag: { id: "b1", assigned_at: oldMs, service_lane: "wash_fold" },
      order: { id: "walkin_123", orderSource: "OUTLET", status: "pending" },
      nowMs,
      todayIst: "2026-12-30",
    });
    expect(res.isDelayed).toBe(false);
    expect(res.needsSameDayStart).toBe(false);
    expect(res.isOverdueStartInIntake).toBe(false);
  });

  test("canonicalAnalytics reconciles deliveredBreakdown & unpaidDeliveredCount", () => {
    const res = computeCanonicalAnalytics({
      orders: [
        { id: "p1", type: "regular", status: "delivered", date: "2026-12-29", deliveredAt: "2026-12-29T10:30:00+05:30", totalCost: 250, weight: 2, isPaid: true, channel: "App" },
        { id: "u1", type: "regular", status: "delivered", date: "2026-12-29", deliveredAt: "2026-12-29T11:30:00+05:30", totalCost: 180, weight: 1.5, isPaid: false, channel: "App" },
        { id: "r1", type: "regular", status: "ready for delivery", date: "2026-12-29", totalCost: 300, weight: 3, isPaid: false, channel: "App" },
      ],
      periodDays: 1,
      nowMs: Date.parse("2026-12-29T18:00:00+05:30"),
    });
    expect(res.kpis.ordersDelivered).toBe(2);
    expect(res.kpis.unpaidDeliveredCount).toBe(1);
    expect(res.kpis.deliveredBreakdown.paidB2c).toBe(1);
    expect(res.kpis.deliveredBreakdown.unpaidB2c).toBe(1);
    expect(res.kpis.deliveredBreakdown.total).toBe(2);
  });

  test("isDeveloperWithAdminAccess strictly requires developer role + adminPermissions + active", () => {
    expect(isDeveloperWithAdminAccess({ role: "developer", adminPermissions: true, disabled: false })).toBe(true);
    expect(isDeveloperWithAdminAccess({ role: "developer", adminPermissions: true, disabled: true })).toBe(false);
    expect(isDeveloperWithAdminAccess({ role: "developer", adminPermissions: false })).toBe(false);
    expect(isDeveloperWithAdminAccess({ role: "admin", adminPermissions: true })).toBe(false);
  });
});
