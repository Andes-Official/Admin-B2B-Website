import { describe, expect, it } from "vitest";
import { computeSubscriptionUsageEconomics, matchesCustomerDeepLink } from "../subscriptionEconomics";
import {
  computeManualDeliveryPaymentPatch,
  getManualDeliveryDueState,
  validateManualDeliveryPaymentChoice,
} from "../manualDeliveryPayment";

describe("computeSubscriptionUsageEconomics", () => {
  const subscribers = [
    {
      uid: "u_sub1",
      name: "Rohan Kulkarni",
      phone: "+919637222582",
      planId: "soc_andes_pass_mx0r2852",
      planPieces: { dry_cleaning: 10, iron: 50 },
      amount: 999,
      active: true,
      startMs: Date.parse("2026-12-13T00:00:00+05:30"),
      expiryMs: Date.parse("2027-01-12T00:00:00+05:30"),
    },
    {
      uid: "u_zero",
      name: "Zero User",
      phone: "+919999900001",
      planId: "plan_plus_sub_499",
      planKg: 10,
      amount: 499,
      active: true,
      startMs: Date.parse("2026-12-20T00:00:00+05:30"),
    },
    {
      uid: "u_emp",
      name: "Aryan Gupta",
      phone: "+917498961739",
      planId: "soc_employee_benefit",
      generation: "employee",
      isInternal: true,
      amount: 0,
      active: true,
      startMs: Date.parse("2026-12-29T00:00:00+05:30"),
    },
  ];

  const passHolders = [
    {
      uid: "u_pass1",
      name: "Siddhesh Mahajan",
      phone: "+917277731111",
      planId: "andes_pass_49",
      planKind: "perks",
      amount: 49,
      active: true,
      startMs: Date.parse("2026-12-26T00:00:00+05:30"),
    },
  ];

  const orders = [
    {
      id: "ord_plan",
      globalOrderNumber: "3747",
      userId: "u_sub1",
      status: "delivered",
      createdAt: "2026-12-29T10:00:00+05:30",
      totalPieces: 15,
      usesSubscription: true,
      subscriptionCover: { discount: 275 },
      totalCost: 521,
      breakdown: { perPiece: { subtotal: 796 }, subscription: { discount: 275 }, total: 521 },
    },
    {
      id: "ord_normal_by_sub",
      globalOrderNumber: "3799",
      userMobile: "9637222582",
      status: "delivered",
      createdAt: "2026-12-30T10:00:00+05:30",
      totalPieces: 4,
      totalCost: 200,
    },
    {
      id: "ord_cancelled",
      userId: "u_sub1",
      status: "cancelled",
      createdAt: "2026-12-31T10:00:00+05:30",
      totalCost: 999,
    },
    {
      id: "ord_pass",
      userId: "u_pass1",
      status: "delivered",
      createdAt: "2026-12-31T10:00:00+05:30",
      totalPieces: 6,
      totalCost: 180,
    },
    {
      id: "ord_emp",
      userId: "u_emp",
      status: "delivered",
      createdAt: "2026-12-30T12:00:00+05:30",
      totalPieces: 2,
      usesSubscription: true,
      isEmployeeBenefit: true,
      subscriptionCover: { planId: "soc_employee_benefit", discount: 148, isEmployeeBenefit: true },
      totalCost: 0,
    },
  ];

  it("separates real customers from employee benefit and calculates plan value vs extra spend", () => {
    const res = computeSubscriptionUsageEconomics({ subscribers, passHolders, orders, scope: "customers" });
    expect(res.summary.totalMembers).toBe(3); // excludes Aryan (internal)
    expect(res.summary.totalPlanRevenue).toBe(999 + 499 + 49);
    expect(res.summary.totalCoveredValue).toBe(275);
    expect(res.summary.totalExtraNormalSpend).toBe(521 + 200 + 180);
    expect(res.summary.subscribersUsingPlanCount).toBe(1);
    expect(res.summary.subscribersUsingNormalServicesCount).toBe(2);
    expect(res.summary.subscribersWithZeroUsageCount).toBe(1);
    expect(res.byUid.u_sub1.ordersCount).toBe(2); // ignores cancelled order
    expect(res.byUid.u_sub1.totalClothesUsed).toBe(19);
    expect(res.byUid.u_emp).toBeUndefined();
  });

  it("includes employee benefit when scope is all and matches deep-link queries", () => {
    const res = computeSubscriptionUsageEconomics({ subscribers, passHolders, orders, scope: "all" });
    expect(res.byUid.u_emp).toBeDefined();
    expect(res.byUid.u_emp.planCoveredRetailValue).toBe(148);
    expect(res.byUid.u_emp.subscriptionFeePaid).toBe(0);
    expect(matchesCustomerDeepLink(res.byUid.u_emp, "u_emp")).toBe(true);
    expect(matchesCustomerDeepLink(res.byUid.u_sub1, "9637222582")).toBe(true);
    expect(matchesCustomerDeepLink(res.byUid.u_sub1, "rohan kulkarni")).toBe(true);
    expect(matchesCustomerDeepLink(res.byUid.u_sub1, "someone_else")).toBe(false);
  });
});

describe("Admin manual delivery payment gate", () => {
  it("requires confirmation for unpaid order and stamps admin_portal actor metadata", () => {
    const order = { totalCost: 610, isPaid: false, paymentStatus: "pending" };
    const due = getManualDeliveryDueState(order);
    expect(due.requiresPaymentPrompt).toBe(true);
    expect(due.due).toBe(610);

    expect(validateManualDeliveryPaymentChoice({}, due).ok).toBe(false);
    expect(validateManualDeliveryPaymentChoice({ outcome: "still_due", dueReason: "x" }, due).ok).toBe(false);
    expect(validateManualDeliveryPaymentChoice({ outcome: "still_due", dueReason: "Customer asked for credit" }, due).ok).toBe(true);

    const actor = { email: "satya@andes.co.in", name: "Satya", uid: "uid_satya", role: "admin" };
    const patch = computeManualDeliveryPaymentPatch(order, { outcome: "upi" }, actor);
    expect(patch.isPaid).toBe(true);
    expect(patch.amountDue).toBe(0);
    expect(patch.amountPaid).toBe(610);
    expect(patch.lastEditedBy).toBe("satya@andes.co.in");
    expect(patch.lastEditedVia).toBe("admin_portal");
    expect(patch.deliveredMarkedBy).toBe("Satya");

    const duePatch = computeManualDeliveryPaymentPatch(order, { outcome: "still_due", dueReason: "Will pay tonight" }, actor);
    expect(duePatch.isPaid).toBe(false);
    expect(duePatch.deliveredUnpaidConfirmed).toBe(true);
    expect(duePatch.deliveredUnpaidReason).toBe("Will pay tonight");
  });
});
