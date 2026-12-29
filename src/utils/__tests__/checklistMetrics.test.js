import { describe, expect, test } from "vitest";
import {
  ALL_GRANULAR_TABS,
  canAccessTab,
  getEffectiveAllowedTabs,
  getNavGroupsForUser,
  isAdminOrDeveloperUser,
} from "../../config/adminTabs";
import { computeDailyChecklistMetrics } from "../checklistMetrics";

function workspaceItemsFor(user) {
  const grp = getNavGroupsForUser(user).find((g) => g.label === "Executive");
  return grp ? grp.items.map(([k]) => k) : [];
}

describe("Checklist access gating (Admins & Developers only)", () => {
  test("admin, super admin emails, and developers (with or without adminPermissions) get Checklist right below Overview", () => {
    const accounts = [
      { role: "admin", email: "ops-admin@andes.co.in", allowedTabs: ["overview"] },
      { role: "admin", email: "ceo@andes.co.in", adminPermissions: true },
      { role: "developer", email: "dev@andes.co.in", adminPermissions: false, allowedTabs: ["overview", "darkStore"] },
      { role: "developer", email: "satya@andes.co.in", adminPermissions: true, allowedTabs: ["overview"] },
      { role: "dashboardAdmin", email: "dash@andes.co.in", allowedTabs: ["overview"] },
    ];

    for (const user of accounts) {
      expect(isAdminOrDeveloperUser(user)).toBe(true);
      expect(canAccessTab(user, "checklist")).toBe(true);
      expect(getEffectiveAllowedTabs(user)).toContain("checklist");
      const ws = workspaceItemsFor(user);
      expect(ws[0]).toBe("overview");
      expect(ws[1]).toBe("checklist");
    }
  });

  test("disabled accounts and non-admin/developer roles cannot see or access Checklist even if saved in allowedTabs", () => {
    const disabledAdmin = { role: "admin", disabled: true, email: "old@andes.co.in", allowedTabs: ["overview", "checklist"] };
    const disabledDev = { role: "developer", disabled: true, email: "old-dev@andes.co.in", allowedTabs: ["overview", "checklist"] };
    expect(isAdminOrDeveloperUser(disabledAdmin)).toBe(false);
    expect(canAccessTab(disabledAdmin, "checklist")).toBe(false);
    expect(isAdminOrDeveloperUser(disabledDev)).toBe(false);
    expect(canAccessTab(disabledDev, "checklist")).toBe(false);

    for (const role of ["manager", "ops", "finance", "admin_viewer", "client"]) {
      const user = { role, email: `${role}@andes.co.in`, allowedTabs: ["overview", "checklist"] };
      expect(isAdminOrDeveloperUser(user)).toBe(false);
      expect(canAccessTab(user, "checklist")).toBe(false);
      expect(getEffectiveAllowedTabs(user)).not.toContain("checklist");
      expect(workspaceItemsFor(user)).not.toContain("checklist");
    }
  });

  test("ALL_GRANULAR_TABS excludes checklist so Staff Accounts cannot assign it to lower roles", () => {
    expect(ALL_GRANULAR_TABS.some((t) => t.key === "checklist")).toBe(false);
  });
});

describe("computeDailyChecklistMetrics", () => {
  test("computes all 5 daily operations pillars accurately in IST", () => {
    // Thursday, 2026-12-24 in IST (to also assert Thursday weekly off flag!)
    const selectedDate = "2026-12-24";
    const ms = (iso) => Date.parse(iso);
    const nowMs = ms("2026-12-24T20:00:00+05:30");

    const orders = [
      // B2B order — MUST be excluded from Pillar 1 individual orders
      {
        id: "b2b_1",
        source: "b2b",
        type: "student",
        category: "STUDENT_LAUNDRY",
        date: selectedDate,
        amount: 4000,
        weight: 50,
        status: "Delivered",
      },
      // B2C order 1: booked today, picked up on time, delivered within 48h, paid PhonePe, low object review
      {
        id: "o1",
        source: "cartdetails",
        type: "regular",
        orderNumber: "1001",
        customerName: "Asha Rao",
        customerNumber: "9876543210",
        createdAt: ms("2026-12-24T09:00:00+05:30"),
        pickupDate: "2026-12-24",
        dropDate: "2026-12-24",
        pickupOtpVerified: true,
        pickupOtpVerifiedAt: ms("2026-12-24T10:00:00+05:30"),
        reachedStoreAt: ms("2026-12-24T11:00:00+05:30"),
        deliveredAt: ms("2026-12-24T18:00:00+05:30"),
        status: "Delivered",
        rawStatus: "delivered",
        items: 12,
        weight: 3.5,
        amount: 350,
        riderId: "r1",
        pickupRiderId: "r1",
        deliveryRiderId: "r1",
        payment: { isPaid: true, paymentGateway: "PhonePe", paymentMethodLabel: "PhonePe", paymentRecordedAt: ms("2026-12-24T18:00:00+05:30") },
        review: { rating: 2, description: "Shirt collar missed", createdAt: ms("2026-12-24T19:00:00+05:30") },
      },
      // B2C order 2: cancelled today with reason + wallet refund
      {
        id: "o2",
        source: "cartdetails",
        type: "regular",
        orderNumber: "1002",
        customerName: "Rohan Das",
        createdAt: ms("2026-12-24T09:30:00+05:30"),
        cancelledAt: ms("2026-12-24T12:00:00+05:30"),
        status: "Cancelled",
        rawStatus: "cancelled",
        cancellationReason: "Customer changed mind",
        amount: 200,
        walletRefund: 200,
        refundedAt: ms("2026-12-24T12:05:00+05:30"),
      },
      // B2C order 3: booked 3 days ago, delivered late (>48h), unpaid!
      {
        id: "o3",
        source: "cartdetails",
        type: "regular",
        orderNumber: "1003",
        customerName: "Vikram Sen",
        customerNumber: "9111222333",
        createdAt: ms("2026-12-21T08:00:00+05:30"),
        pickupDate: "2026-12-21",
        dropDate: "2026-12-23",
        pickupOtpVerified: true,
        pickupOtpVerifiedAt: ms("2026-12-21T10:00:00+05:30"),
        deliveredAt: ms("2026-12-24T14:00:00+05:30"),
        status: "Delivered",
        rawStatus: "delivered",
        items: 8,
        weight: 2.0,
        amount: 299,
        deliveryRiderId: "r2",
        payment: { isPaid: false, paymentMethodLabel: "Pending" },
      },
      // B2C order 4: delayed pickup, unassigned rider
      {
        id: "o4",
        source: "cartdetails",
        type: "regular",
        orderNumber: "1004",
        customerName: "Meera Nair",
        createdAt: ms("2026-12-23T10:00:00+05:30"),
        pickupDate: "2026-12-23",
        status: "Pending",
        rawStatus: "confirmed",
        isRescheduled: true,
        amount: 180,
      },
      // B2C order 5: in-store rewash order linked to stuck dry-clean bag BAG1
      {
        id: "o5",
        source: "cartdetails",
        type: "regular",
        orderNumber: "1005",
        customerName: "Kabir Malhotra",
        createdAt: ms("2026-12-22T09:00:00+05:30"),
        pickupDate: "2026-12-22",
        status: "Processing",
        rawStatus: "at_store",
        isRewash: true,
        amount: 240,
      },
      // B2C issue 1: Andes Pass customer complaint resolved within 90m (SLA MET)
      {
        id: "iss1",
        category: "ISSUES",
        type: "issue",
        source: "complaint",
        orderId: "o1",
        customerName: "Asha Rao",
        customerNumber: "9876543210",
        issueType: "Missing Clothes",
        service: "1 sock missing",
        resolveStatus: "Resolved",
        status: "Resolved",
        createdAt: ms("2026-12-24T14:00:00+05:30"),
        resolvedAt: ms("2026-12-24T15:30:00+05:30"),
      },
      // B2C issue 2: Billing complaint open at EOD
      {
        id: "iss2",
        category: "ISSUES",
        type: "issue",
        source: "complaint",
        customerName: "Kiran Joshi",
        issueType: "Incorrect Billing",
        service: "Overcharged by ₹50",
        severity: "high",
        resolveStatus: "Unresolved",
        status: "Pending",
        createdAt: ms("2026-12-24T16:00:00+05:30"),
      },
    ];

    const bags = [
      {
        id: "BAG1",
        short_code: "AB23",
        current_order_id: "o5",
        status: "at_store",
        bag_stage: "at_store_intake",
        service_lane: "dry_clean",
        slot_id: "B11",
        slot_placed_at: ms("2026-12-22T10:00:00+05:30"), // >48h stuck!
      },
    ];

    const riders = [
      { id: "r1", name: "Omkar", phone: "9000000001", isActive: true, onDuty: true },
      { id: "r2", name: "Suresh", phone: "9000000002", isActive: true, onDuty: false },
      { id: "r3", name: "Amit", phone: "9000000003", isActive: true, onDuty: false },
    ];

    const riderShifts = [{ id: "r1_2026-12-24", rider_id: "r1", date: selectedDate, status: "checked_in" }];

    const expenses = [
      { id: "e1", date: selectedDate, category: "Packaging", description: "Polybag roll", amount: 150 },
      { id: "e2", date: selectedDate, category: "Dark Store OPEX", description: "Tea & small repair", amount: 100 },
    ];

    const salaryWorkers = [
      { id: "w1", name: "Omkar", role: "Pickup & Delivery", status: "active", currentMonthlySalary: 26000 },
      { id: "w2", name: "Neeraj", role: "Ironing", status: "active", currentMonthlySalary: 26000 },
    ];
    const salaryAttendance = [
      { workerId: "w1", date: selectedDate, status: "thursday_worked" },
    ];
    const subscribers = [
      { uid: "sub1", name: "Real Buyer", amount: 499, active: true, startMs: ms("2026-12-24T11:00:00+05:30") },
      { uid: "sub_legacy_pass", name: "Legacy Pass", planKind: "perks", planId: "andes_pass", amount: 49, active: true, startMs: ms("2026-12-24T10:00:00+05:30") },
      { uid: "sub_int", name: "Testing", email: "dev@andes.co.in", amount: 1, active: true, startMs: ms("2026-12-24T11:00:00+05:30") },
    ];
    const passHolders = [
      { uid: "p1", phone: "9876543210", pass: { active: true, amountPaid: 49, startMs: ms("2026-12-24T08:00:00+05:30") } },
      { uid: "p_prev", phone: "9876543211", pass: { active: true, amountPaid: 49, startMs: ms("2026-12-23T22:00:00+05:30") } },
      { uid: "p_sandbox", phone: "9876543212", pass: { active: true, sandboxActive: true, amountPaid: 49, startMs: ms("2026-12-24T09:00:00+05:30") } },
      { uid: "p_emp", phone: "9876543213", pass: { active: true, inheritedFromEmployeeBenefit: true, amountPaid: 0, startMs: ms("2026-12-24T09:00:00+05:30") } },
    ];

    const m = computeDailyChecklistMetrics({
      selectedDate,
      nowMs,
      orders,
      bags,
      riders,
      riderShifts,
      expenses,
      salaryWorkers,
      salaryAttendance,
      subscribers,
      passHolders,
    });

    // Pillar 1: Orders (B2B excluded)
    expect(m.orders.counts.individualBookedToday).toBe(1);
    expect(m.orders.counts.businessOrdersExcluded).toBe(true);
    expect(m.orders.pickups.planned).toBe(1);
    expect(m.orders.pickups.completedOnTime).toBe(1);
    expect(m.orders.pickups.delayed).toBe(1); // o4 delayed pickup
    expect(m.orders.counts.cancelledToday).toBe(1);
    expect(m.orders.counts.cancelledOrders[0].reason).toBe("Customer changed mind");
    expect(m.orders.darkStore.stuckOver24h.count).toBe(1);
    expect(m.orders.darkStore.stuckOver24h.items[0].bagCode).toBe("AB23");

    // Pillar 2: Money & Thursday off
    expect(m.isThursdayOff).toBe(true);
    expect(m.money.inflow.phonePeToday.amount).toBe(350);
    expect(m.money.inflow.zohoToday.implemented).toBe(false);
    expect(m.money.inflow.directUpiToday.integrationPending).toBe(true);
    expect(m.money.inflow.subscriptionsToday.amount).toBe(499); // internal excluded!
    expect(m.money.inflow.andesPassToday.amount).toBe(49);
    expect(m.money.inflow.totalReceivedToday).toBe(898);
    expect(m.money.pendingPayments.unpaidDeliveriesToday.amount).toBe(299);
    expect(m.money.expenses.detergentChemicalPackaging.amount).toBe(150);
    expect(m.money.expenses.smallExpenseAndRepairs.amount).toBe(100);
    expect(m.money.expenses.riderPayouts.accruedToday).toBe(1000); // 26000/26 worked Thursday
    expect(m.money.expenses.workerCostToday.thursdayOffCount).toBe(1); // Neeraj off
    expect(m.money.expenses.workerCostToday.thursdayWorkedCount).toBe(1); // Omkar worked
    expect(m.money.expenses.totalSpentToday).toBe(1250);
    expect(m.money.balance.netToday).toBe(-352);

    // Pillar 3: Dark store work & quality
    expect(m.darkStoreWork.workload.garmentsProcessedToday).toBe(20); // o1 (12) + o3 (8)
    expect(m.darkStoreWork.workload.weightProcessedTodayKg).toBe(5.5);
    expect(m.darkStoreWork.workload.pendingDryCleanVendor.bagsCount).toBe(1);
    expect(m.darkStoreWork.sla48h.finishedWithin48h).toBe(1); // o1
    expect(m.darkStoreWork.sla48h.crossed48hDelivered).toBe(1); // o3
    expect(m.darkStoreWork.sla48h.slaRatePct).toBe(50);
    expect(m.darkStoreWork.quality.rewashReironOpen).toBe(1);
    expect(m.darkStoreWork.quality.missingMixedDamagedToday).toBe(1);

    // Pillar 4: Riders
    expect(m.riders.attendance.presentCount).toBe(2); // r1 (shift + stops) and r2 (delivery done today)
    expect(m.riders.attendance.absentCount).toBe(1); // r3 (Amit)
    expect(m.riders.attendance.unassignedOrdersCount).toBe(1); // o4
    expect(m.riders.deliveryCost.totalCompletedLegsToday).toBe(3); // o1 pickup + o1 delivery + o3 delivery
    expect(m.riders.deliveryCost.riderCostPerOrder).toBeCloseTo(333.33, 1);

    // Pillar 5: Issues & feedback
    expect(m.customerIssues.totals.receivedToday).toBe(2);
    expect(m.customerIssues.totals.solvedToday).toBe(1);
    expect(m.customerIssues.totals.openAtEod).toBe(1);
    expect(m.customerIssues.totals.passSla.solvedWithin120m).toBe(1); // iss1 on Asha (Pass holder), 90m!
    expect(m.customerIssues.refundsAndCreditsToday.totalAmount).toBe(200);
    expect(m.customerIssues.callbackQueue.length).toBe(2); // o1 2-star review + iss2 high complaint
    expect(m.customerIssues.callbackQueue[0].isPassHolder).toBe(true);
    expect(m.customerIssues.callbackQueue[0].stars).toBe(2);
    expect(m.customerIssues.callbackQueue[0].comment).toBe("Shirt collar missed");
  });

  test("locks Daily Balance and rider cost per stop to daily wage accrual even when lump-sum payouts are logged", () => {
    const selectedDate = "2026-12-24";
    const nowMs = Date.parse("2026-12-24T12:00:00.000Z");
    const orders = [
      {
        id: "o1",
        source: "cartdetails",
        type: "regular",
        category: "B2C_RETAIL",
        date: selectedDate,
        pickupDate: selectedDate,
        dropDate: selectedDate,
        status: "delivered",
        createdAt: "2026-12-24T04:00:00.000Z",
        deliveredAt: "2026-12-24T10:00:00.000Z",
        pickupOtpVerified: true,
        pickedUpAt: "2026-12-24T05:00:00.000Z",
        pickupRiderId: "r1",
        deliveryRiderId: "r1",
        totalCost: 500,
        amount: 500,
        payment: { isPaid: true, paymentGateway: "phonepe", paymentRecordedAt: "2026-12-24T10:00:00.000Z" },
      },
    ];
    const salaryWorkers = [
      { id: "w_r1", name: "Vinay", role: "Pickup & Delivery", currentMonthlySalary: 26000, status: "active" },
      { id: "w_s1", name: "Neeraj", role: "Washer", currentMonthlySalary: 13000, status: "active" },
    ];
    const salaryAttendance = [
      { workerId: "w_r1", date: selectedDate, status: "thursday_worked" },
      { workerId: "w_s1", date: selectedDate, status: "thursday_worked" },
    ];
    const salaryPayments = [
      { id: "p1", workerId: "w_r1", date: selectedDate, amount: 26000 },
      { id: "p2", workerId: "w_s1", date: selectedDate, amount: 13000 },
    ];

    const m = computeDailyChecklistMetrics({
      selectedDate,
      nowMs,
      orders,
      bags: [],
      riders: [{ id: "r1", name: "Vinay" }],
      riderShifts: [],
      expenses: [],
      salaryWorkers,
      salaryAttendance,
      salaryPayments,
      subscribers: [],
      passHolders: [],
    });

    // Daily accrual = 1000 (rider) + 500 (worker) = 1500, NOT lump-sum 39000
    expect(m.money.expenses.riderPayouts.paidToday).toBe(26000);
    expect(m.money.expenses.riderPayouts.accruedToday).toBe(1000);
    expect(m.money.expenses.riderPayouts.total).toBe(1000);
    expect(m.money.expenses.workerCostToday.paidToday).toBe(13000);
    expect(m.money.expenses.workerCostToday.accruedToday).toBe(500);
    expect(m.money.expenses.workerCostToday.total).toBe(500);
    expect(m.money.expenses.totalSpentToday).toBe(1500);
    expect(m.money.balance.netToday).toBe(-1000); // 500 received - 1500 daily wage
    expect(m.riders.deliveryCost.riderCostPerOrder).toBe(500); // 1000 / 2 legs
  });

  test("Dec 27 PhonePe accuracy: uses paymentData settlement timestamp and excludes doorstep UPI/online", () => {
    const selectedDate = "2026-12-27";
    const orders = [
      // #3630: booked Dec 23, PhonePe paid Dec 27 (28900 paise = ₹289) -> MUST be PhonePe Dec 27!
      {
        id: "hNgQY2Y5GVSRglJIIjTU",
        source: "cartdetails",
        type: "regular",
        category: "B2C_RETAIL",
        globalOrderNumber: 3630,
        customerName: "Real PhonePe Dec 27",
        customerNumber: "9000000001",
        status: "reached laundry facility",
        rawStatus: "reached laundry facility",
        createdAt: "2026-12-23T17:33:49.376Z",
        pickupDate: "2026-12-24",
        dropDate: "2026-12-25",
        totalCost: 289,
        amount: 289,
        walletAmountUsed: 0,
        paymentMethod: "phonepe",
        paymentStatus: "completed",
        paymentId: "OMO2612270939173662319817W",
        paymentData: [
          {
            transactionId: "OM2612270939381320393859W",
            paymentMode: "UPI_COLLECT",
            timestamp: 1798344578177, // 2026-12-27 IST
            currency: "INR",
            amount: 28900,
            payableAmount: 28900,
            state: "COMPLETED",
          },
        ],
      },
      // #3653: PhonePe paid Dec 26 (2300 paise = ₹23), delivered Dec 27 -> MUST NOT count on Dec 27!
      {
        id: "7hnrWOElKW9A7QafL2TI",
        source: "cartdetails",
        type: "regular",
        category: "B2C_RETAIL",
        globalOrderNumber: 3653,
        customerName: "Aryan",
        status: "delivered",
        rawStatus: "delivered",
        createdAt: "2026-12-25T05:51:53.073Z",
        deliveredAt: "2026-12-27T12:33:13.253Z",
        totalCost: 23,
        amount: 23,
        walletAmountUsed: 7,
        paymentMethod: "phonepe",
        paymentStatus: "completed",
        paymentId: "OMO2612262125186395090966W",
        paymentData: [
          {
            transactionId: "OM2612262125270235793593W",
            paymentMode: "UPI_INTENT",
            timestamp: 1798300527053, // 2026-12-26 IST
            currency: "INR",
            amount: 2300,
            payableAmount: 2300,
            state: "COMPLETED",
          },
        ],
      },
      // #3672: ₹1,539 "Pay online on delivery", zoneStatus: delivered, status: ready for delivery -> MUST be Direct UPI, NOT PhonePe, AND counted as Delivered!
      {
        id: "NO62tbY0TsdKUj5YVwpR",
        source: "cartdetails",
        type: "regular",
        category: "B2C_RETAIL",
        globalOrderNumber: 3672,
        customerName: "Omkar",
        status: "ready for delivery",
        rawStatus: "ready for delivery",
        zoneStatus: "delivered",
        createdAt: "2026-12-26T08:42:06.575Z",
        dropDate: "2026-12-28",
        deliveredAt: "2026-12-27T14:13:14.904Z",
        deliveredMarkedBy: "rider_1",
        totalCost: 1539,
        amount: 1539,
        walletAmountUsed: 0,
        paymentMethod: "Pay online on delivery",
        paymentStatus: "completed",
      },
    ];

    const m = computeDailyChecklistMetrics({
      selectedDate,
      nowMs: Date.parse("2026-12-27T20:00:00+05:30"),
      orders,
      bags: [],
      riders: [],
      riderShifts: [],
      expenses: [],
      salaryWorkers: [],
      salaryAttendance: [],
      salaryPayments: [],
      subscribers: [],
      passHolders: [],
    });

    expect(m.money.inflow.phonePeToday.amount).toBe(289);
    expect(m.money.inflow.phonePeToday.count).toBe(1);
    expect(m.money.inflow.phonePeToday.items[0].orderNumber).toBe("3630");
    expect(m.money.inflow.directUpiToday.amount).toBe(1539);
    expect(m.money.inflow.directUpiToday.count).toBe(1);
    expect(m.money.inflow.directUpiToday.items[0].orderNumber).toBe("3672");
    expect(m.orders.deliveries.deliveredTotal).toBe(2); // #3653 + #3672
    expect(m.orders.deliveries.deliveredItems.length).toBe(2);
  });
});
