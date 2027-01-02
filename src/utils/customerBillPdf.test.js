import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { jsPDF } from "jspdf";
import { buildCustomerBillModel, formatRs, renderCustomerBillPdf } from "./customerBillPdf";
import { buildNamePrefixVariants, classifyFullDbQuery, mergeFullDbOrders } from "./b2cDbSearch";

const FIXED_NOW = Date.parse("2026-12-20T19:30:00+05:30");

describe("customerBillPdf", () => {
  it("formats Indian currency with ASCII Rs. and two decimals", () => {
    expect(formatRs(0)).toBe("Rs. 0.00");
    expect(formatRs(970.5)).toBe("Rs. 970.50");
    expect(formatRs(1035.5)).toBe("Rs. 1,035.50");
    expect(formatRs(-75)).toBe("- Rs. 75.00");
  });

  it("builds exact plan-covered Rs. 0.00 invoice matching sample PDF", async () => {
    const order = {
      id: "u9bZVxLpRXWI7nyaruJ0",
      globalOrderNumber: 10452,
      customerName: "Andes Test",
      userMobile: "8626076578",
      status: "delivered",
      createdAt: "2026-12-20T18:45:00+05:30",
      totalCost: 0,
      subscriptionOrder: true,
      subscriptionCover: { planName: "Plus Pass", dryCleanPieces: 3, discount: 597 },
      breakdown: {
        perPiece: {
          items: [
            { name: "Saree - Embroidery", quantity: 1, rate: 399, amount: 399 },
            { name: "Top", quantity: 1, rate: 49, amount: 49 },
            { name: "Saree", quantity: 1, rate: 149, amount: 149 },
          ],
        },
      },
    };
    const model = buildCustomerBillModel(order, { nowMs: FIXED_NOW });
    expect(model.invoiceNo).toBe("#7NYARUJ0");
    expect(model.orderNo).toBe("10452");
    expect(model.dateStr).toBe("20 Dec 2026");
    expect(model.timeStr).toBe("06:45 pm");
    expect(model.customerPhone).toBe("+91 8626076578");
    expect(model.paymentBadge).toEqual({ label: "NO AMOUNT DUE", tone: "blue" });
    expect(model.orderStatusBadge).toBe("DELIVERED");
    expect(model.washItems).toHaveLength(0);
    expect(model.pieceItems).toHaveLength(3);
    expect(model.subtotal).toBe(597);
    expect(model.planDiscount).toBe(597);
    expect(model.planLabel).toBe("Covered by your plan (Plus Pass): Dry cleaning x3:");
    expect(model.totalPayable).toBe(0);
    expect(model.totalPayableFormatted).toBe("Rs. 0.00");
    expect(model.paymentLabel).toBe("Nothing to pay");
    expect(model.statusFooter).toEqual({ label: "No amount due", tone: "blue" });
    expect(model.filename).toBe("Andes_Invoice_10452_7NYARUJ0.pdf");

    const doc = await renderCustomerBillPdf(model, { jsPDFClass: jsPDF });
    const head = new TextDecoder().decode(new Uint8Array(doc.output("arraybuffer")).slice(0, 8));
    expect(head.startsWith("%PDF-")).toBe(true);
  });

  it("builds exact paid multi-service invoice with Winter offer FREE line, fees, coupon, wallet & tip", async () => {
    const order = {
      id: "Qm3kT8sLwP2vX9aRb7Hc",
      globalOrderNumber: 10461,
      customerName: "Priya Sharma",
      userMobile: "9876543210",
      status: "Out for Delivery",
      createdAt: "2026-12-19T11:35:00+05:30",
      paymentStatus: "paid",
      paymentMethod: "online",
      convenienceFee: 10,
      deliveryFee: 30,
      riderTip: 20,
      couponCode: "SAVE75",
      couponDiscount: 75,
      walletAmountUsed: 50,
      totalCost: 970.5,
      winterOffer: { name: "Winter offer", savedAmount: 59 },
      breakdown: {
        perKg: {
          items: [
            { name: "Wash & Iron", weight: 4.5, rate: 89, amount: 400.5 },
            { name: "Wash & Fold", weight: 2.0, rate: 59, amount: 118 },
            { name: "Wash & Fold (Winter offer)", weight: 1.0, rate: 0, amount: 0, isFree: true },
          ],
        },
        perPiece: {
          items: [
            { name: "Iron Saree", quantity: 2, rate: 49, amount: 98 },
            { name: "Shirt (Instant)", quantity: 3, rate: 40, amount: 120 },
            { name: "Blanket (Double)", quantity: 1, rate: 299, amount: 299 },
          ],
        },
      },
    };
    const model = buildCustomerBillModel(order, { nowMs: FIXED_NOW });
    expect(model.invoiceNo).toBe("#X9ARB7HC");
    expect(model.orderNo).toBe("10461");
    expect(model.paymentBadge).toEqual({ label: "PAID", tone: "green" });
    expect(model.orderStatusBadge).toBe("OUT FOR DELIVERY");
    expect(model.washItems).toHaveLength(3);
    expect(model.washItems[2].isFree).toBe(true);
    expect(model.washItems[2].rateLabel).toBe("-");
    expect(model.pieceItems).toHaveLength(3);
    expect(model.subtotal).toBe(1035.5);
    expect(model.totalPayable).toBe(970.5);
    expect(model.totalPayableFormatted).toBe("Rs. 970.50");
    expect(model.summaryRows.some((r) => r.label === "Coupon (SAVE75):" && r.value === "- Rs. 75.00")).toBe(true);
    expect(model.summaryRows.some((r) => r.label === "Paid from Andes wallet:" && r.value === "- Rs. 50.00")).toBe(true);
    expect(model.summaryRows.some((r) => r.label === "Rider tip:" && r.value === "Rs. 20.00")).toBe(true);
    expect(model.summaryRows.some((r) => r.label.includes("Winter offer") && r.value === "Rs. 59.00")).toBe(true);

    const doc = await renderCustomerBillPdf(model, { jsPDFClass: jsPDF });
    const bytes = new Uint8Array(doc.output("arraybuffer"));
    expect(new TextDecoder().decode(bytes.slice(0, 8)).startsWith("%PDF-")).toBe(true);
    expect(bytes.length).toBeGreaterThan(2000);
  });

  it("handles partial-paid split due, unpaid, walk-in, and unweighed orders", () => {
    const partial = buildCustomerBillModel({
      id: "partDoc12345",
      globalOrderNumber: 3800,
      customerName: "Riya",
      userMobile: "9123456789",
      status: "Partially Delivered",
      totalCost: 500,
      amountPaid: 200,
      amountDue: 300,
      partialDeliveries: [{ bagIds: ["A1"], amountPaid: 200, amountLeft: 300 }],
      serviceBreakdown: [{ name: "Wash & Fold", weight: 5, rate: 59, amount: 295 }],
    }, { nowMs: FIXED_NOW });
    expect(partial.paymentBadge).toEqual({ label: "PARTIAL PAID", tone: "amber" });
    expect(partial.isPartPaid).toBe(true);
    expect(partial.summaryRows.some((r) => r.label === "Already paid:")).toBe(true);

    const unpaid = buildCustomerBillModel({
      id: "unpaidDoc999",
      globalOrderNumber: 3801,
      customerName: "Amit",
      status: "Ready for Delivery",
      amount: 384,
      isPaid: false,
      serviceBreakdown: [{ name: "Wash & Fold", weight: 6.5, rate: 59, amount: 384 }],
    }, { nowMs: FIXED_NOW });
    expect(unpaid.paymentBadge).toEqual({ label: "PAYMENT DUE", tone: "red" });
    expect(unpaid.statusFooter).toEqual({ label: "Payment pending", tone: "red" });

    const unweighed = buildCustomerBillModel({
      id: "pendingWt111",
      globalOrderNumber: 3802,
      customerName: "Walk In",
      status: "Order Placed",
      amount: 0,
      service: "Wash & Iron",
      weight: 0,
      items: 5,
    }, { nowMs: FIXED_NOW });
    expect(unweighed.paymentBadge.label).toBe("NO AMOUNT DUE");
    expect(unweighed.pieceItems.length + unweighed.washItems.length).toBeGreaterThan(0);
  });
});

describe("b2cDbSearch", () => {
  it("classifies order numbers, phones, doc IDs, and name queries cleanly", () => {
    expect(classifyFullDbQuery("#3782")).toMatchObject({ kind: "orderNumber", numericOrderNumber: 3782, shouldAutoSearch: true });
    expect(classifyFullDbQuery("3782")).toMatchObject({ kind: "orderNumber", numericOrderNumber: 3782 });
    expect(classifyFullDbQuery("+91 98765 43210")).toMatchObject({ kind: "phone", digits: "9876543210", shouldAutoSearch: true });
    expect(classifyFullDbQuery("u9bZVxLpRXWI7nyaruJ0")).toMatchObject({ kind: "idOrPayment", shouldAutoSearch: true });
    expect(classifyFullDbQuery("kirti")).toMatchObject({ kind: "name", onlyWhenLocalEmpty: true, shouldAutoSearch: true });
    expect(classifyFullDbQuery("a")).toMatchObject({ kind: "none", shouldAutoSearch: false });
    expect(buildNamePrefixVariants("priya sharma")).toEqual(["priya sharma", "Priya Sharma"]);
  });

  it("merges full DB hits while preferring live loaded orders on ID collision", () => {
    const merged = mergeFullDbOrders(
      [{ id: "live1", status: "Delivered", amount: 500 }],
      [
        { id: "live1", status: "Pending", amount: 100 },
        { id: "old2", status: "Delivered", amount: 300 },
      ],
    );
    expect(merged).toHaveLength(2);
    const live = merged.find((o) => o.id === "live1");
    const older = merged.find((o) => o.id === "old2");
    expect(live.status).toBe("Delivered");
    expect(live._fromFullDb).toBeUndefined();
    expect(older._fromFullDb).toBe(true);
  });
});

describe("Admin UI layout & auto-search invariants", () => {
  it("AdminOrderModal widens past sm:max-w-md, portals to body, and keeps all sections inside flex-1 min-h-0 scroll body", () => {
    const src = fs.readFileSync(path.resolve("src/components/Shared/AdminOrderModal.jsx"), "utf8");
    expect(src).toContain("sm:max-w-2xl");
    expect(src).not.toContain("sm:max-w-md");
    expect(src).toContain("createPortal(");
    expect(src).toContain("sm:max-h-[min(90vh,calc(100dvh-2rem))]");
    const scrollIdx = src.indexOf("flex-1 min-h-0 overflow-y-auto");
    const svcIdx = src.indexOf("{/* Service Breakdown */}");
    const payIdx = src.indexOf("{/* Payment Details */}");
    const histIdx = src.indexOf("<OrderEditHistory");
    const footerIdx = src.indexOf("{/* Pinned Footer */}");
    expect(scrollIdx).toBeGreaterThan(-1);
    expect(svcIdx).toBeGreaterThan(scrollIdx);
    expect(payIdx).toBeGreaterThan(scrollIdx);
    expect(histIdx).toBeGreaterThan(scrollIdx);
    expect(footerIdx).toBeGreaterThan(histIdx);
  });

  it("TransactionsLogDashboard removes manual Search full DB banner and enables auto-merge + Bill PDF", () => {
    const src = fs.readFileSync(path.resolve("src/components/RegularOrders/TransactionsLogDashboard.jsx"), "utf8");
    expect(src).not.toContain("Searching loaded date range only");
    expect(src).not.toContain("Search full DB for");
    expect(src).toContain("mergeFullDbOrders");
    expect(src).toContain("downloadCustomerBillPdf");
    expect(src).toContain("Full DB");
  });
});
