import { useState, useCallback, useMemo, useEffect } from "react";
import { FiX, FiUser, FiPhone, FiCalendar, FiCheckCircle, FiPlus, FiTrash2, FiMapPin } from "react-icons/fi";
import { BiRupee } from "react-icons/bi";

import {
  createEmptyRegularOrderForm,
  createRegularServiceLine,
  getServiceLabel,
  REGULAR_CHANNELS,
  REGULAR_RATE_MAP,
  REGULAR_SERVICE_TYPES,
  REGULAR_STATUS_OPTIONS,
} from "../../hooks/useRegularOrders";
import { isNegativeNumberInput } from "../../utils/numberInputUtils";
import { recalculateB2COrderTotal, getServiceRatePerKg } from "../../utils/orderPricing";
import { isValidCustomerName } from "../../utils/customerName";
import { fmtInrPlain, previewEditedTotalDue } from "../../utils/partialDelivery";

const POSITIVE_NUMERIC_FIELDS = new Set(["amount"]);
const SERVICE_LINE_NUMERIC_FIELDS = ["weight", "quantity", "amount"];

const LABEL_CLS = "mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]";

export default function RegularOrderFormModal({ isOpen, onClose, initialOrder, onSubmit }) {
  const [form, setForm] = useState(createEmptyRegularOrderForm());

  useEffect(() => {
    if (isOpen) {
      if (initialOrder) {
        const breakdownFromOrder = (initialOrder.serviceBreakdown && initialOrder.serviceBreakdown.length > 0)
          ? initialOrder.serviceBreakdown.map((line) =>
              createRegularServiceLine({
                serviceType: line.name || line.serviceType || REGULAR_SERVICE_TYPES[0],
                weight: line.weight ? String(line.weight) : "",
                quantity: line.quantity ? String(line.quantity) : "",
                amount: line.amount ? String(line.amount) : "",
              })
            )
          : [
              createRegularServiceLine({
                serviceType: getServiceLabel(initialOrder.service),
                amount: initialOrder.amount ? String(initialOrder.amount) : "",
              }),
            ];

        setForm({
          id: initialOrder.id,
          customerName: initialOrder.customerName || "",
          phone: initialOrder.customerNumber || "",
          address: initialOrder.address || initialOrder.deliveryAddress || initialOrder.userEnteredAddress || "",
          channel: initialOrder.channel || "App",
          amount: initialOrder.amount ? String(initialOrder.amount) : "",
          pickupDate: initialOrder.date || "",
          deliveryDate: initialOrder.deliveryDate || "",
          notes: initialOrder.notes || "",
          status: initialOrder.status || "Confirmed",
          serviceBreakdown: breakdownFromOrder,
          originalOrder: initialOrder,
        });
      } else {
        setForm(createEmptyRegularOrderForm());
      }
    }
  }, [isOpen, initialOrder]);

  const updateForm = useCallback((key, value) => {
    if (POSITIVE_NUMERIC_FIELDS.has(key) && isNegativeNumberInput(value)) return;
    setForm((prev) => ({ ...prev, [key]: value }));
  }, []);

  const parseNumberValue = useCallback((value) => {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }, []);

  const updateServiceLine = useCallback((lineId, field, value) => {
    if (SERVICE_LINE_NUMERIC_FIELDS.includes(field) && isNegativeNumberInput(value)) return;
    setForm((prev) => {
      const updatedLines = prev.serviceBreakdown.map((line) => {
        if (line.id !== lineId) return line;
        const updated = { ...line, [field]: value };

        // Auto-recalculate line amount when weight is entered for a kg service
        if (field === "weight") {
          const wt = parseFloat(value);
          if (!isNaN(wt) && wt >= 0) {
            const svcType = updated.serviceType || REGULAR_SERVICE_TYPES[0];
            const rate = REGULAR_RATE_MAP[svcType] || getServiceRatePerKg(svcType, prev.originalOrder || {});
            if (rate > 0) {
              updated.amount = String(Math.round(wt * rate));
            }
          }
        } else if (field === "serviceType") {
          const wt = parseFloat(updated.weight);
          if (!isNaN(wt) && wt > 0) {
            const rate = REGULAR_RATE_MAP[value] || getServiceRatePerKg(value, prev.originalOrder || {});
            if (rate > 0) {
              updated.amount = String(Math.round(wt * rate));
            }
          }
        }
        return updated;
      });

      return {
        ...prev,
        serviceBreakdown: updatedLines,
      };
    });
  }, []);

  const addServiceLine = useCallback(() => {
    setForm((prev) => ({
      ...prev,
      serviceBreakdown: [...prev.serviceBreakdown, createRegularServiceLine()],
    }));
  }, []);

  const removeServiceLine = useCallback((lineId) => {
    setForm((prev) => {
      if (prev.serviceBreakdown.length === 1) return prev;
      return {
        ...prev,
        serviceBreakdown: prev.serviceBreakdown.filter((line) => line.id !== lineId),
      };
    });
  }, []);

  const breakdownLines = form.serviceBreakdown && form.serviceBreakdown.length > 0
    ? form.serviceBreakdown
    : [createRegularServiceLine()];

  const breakdownAmountTotal = useMemo(
    () => breakdownLines.reduce((sum, line) => sum + parseNumberValue(line.amount), 0),
    [breakdownLines, parseNumberValue]
  );

  const displayedAmountValue = form.amount !== "" ? form.amount : breakdownAmountTotal;

  const handleSubmit = () => {
    const parsedBreakdown = breakdownLines.map((line) => ({
      name: line.serviceType || REGULAR_SERVICE_TYPES[0],
      weight: parseNumberValue(line.weight),
      quantity: parseNumberValue(line.quantity),
      amount: parseNumberValue(line.amount),
    }));

    const totalWeight = parsedBreakdown.reduce((sum, item) => sum + item.weight, 0);
    const totalQuantity = parsedBreakdown.reduce((sum, item) => sum + item.quantity, 0);
    const breakdownAmount = parsedBreakdown.reduce((sum, item) => sum + item.amount, 0);
    const manualAmount = parseNumberValue(form.amount);
    const finalAmount = manualAmount > 0 ? manualAmount : breakdownAmount;

    const trimmedName = String(form.customerName || "").trim();
    if (!isValidCustomerName(trimmedName) || finalAmount <= 0) return;

    const summaryParts = parsedBreakdown.map((item) => {
      const metrics = [];
      if (item.quantity > 0) metrics.push(`${Number.isInteger(item.quantity) ? item.quantity : item.quantity.toFixed(1)} pcs`);
      if (item.weight > 0) metrics.push(`${item.weight.toFixed(1)} kg`);
      return `${item.name}${metrics.length ? ` (${metrics.join(" • ")})` : ""}`;
    }).filter(Boolean);

    const primaryService = parsedBreakdown[0]?.name || "Regular Service";
    const serviceLabel = parsedBreakdown.length <= 1
      ? primaryService
      : `${primaryService} + ${parsedBreakdown.length - 1} more`;

    const baseOrder = form.originalOrder || {};
    const pricingUpdates = recalculateB2COrderTotal({ ...baseOrder, serviceBreakdown: parsedBreakdown }, totalWeight, finalAmount);

    const isInstant = Boolean(baseOrder.ultraFastDelivery || baseOrder.isInstant);
    const suffix = isInstant ? "instant" : "regular";
    const servicesMap = {};
    const servicesList = [];
    const serviceRates = {};
    const serviceItemCosts = {};
    const serviceUnits = {};
    parsedBreakdown.forEach((ln) => {
      const nm = String(ln.name || "Laundry").trim();
      const lower = nm.toLowerCase();
      const isKgLn = lower.includes("wash & fold") || lower.includes("wash & iron") || lower.includes("wash and fold") || lower.includes("wash and iron");
      const key = /_(regular|instant|deal)$/i.test(nm) ? nm : `${nm}_${suffix}`;
      const r = ln.quantity > 0 && !isKgLn ? Math.round(ln.amount / ln.quantity) : (ln.weight > 0 && isKgLn ? Math.round(ln.amount / ln.weight) : 0);
      servicesMap[key] = isKgLn ? 0 : ln.quantity;
      serviceRates[key] = r;
      serviceItemCosts[key] = ln.amount;
      serviceUnits[key] = isKgLn ? "kg" : "piece";
      servicesList.push({
        service: nm,
        serviceName: nm,
        name: nm,
        quantity: ln.quantity,
        pieces: ln.quantity,
        weight: isKgLn ? ln.weight : 0,
        price: r,
        rate: r,
        totalCost: ln.amount,
        totalPrice: ln.amount,
        unit: isKgLn ? "kg" : "piece",
      });
    });

    // Never spread ...baseOrder back to cartdetails (preserves server-only / assignment / partial-delivery fields)
    const editPreview = previewEditedTotalDue(baseOrder, finalAmount);
    const nextOrder = {
      ...pricingUpdates,
      id: form.id || `reg-new-${Date.now()}`,
      property: "Regular Customers",
      category: "B2C_RETAIL",
      type: "regular",
      channel: form.channel,
      date: form.pickupDate || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().split("T")[0],
      deliveryDate: form.deliveryDate || baseOrder.deliveryDate || "",
      total: finalAmount,
      amount: finalAmount,
      totalCost: finalAmount,
      ...(editPreview.hasPartialPayment ? {
        amountPaid: editPreview.alreadyPaid,
        amountDue: editPreview.newDue,
        paymentStatus: editPreview.newDue > 0 ? "partial" : "completed",
      } : {}),
      totalAmount: finalAmount,
      finalAmount,
      originalTotalCost: pricingUpdates.originalTotalCost || finalAmount,
      calculatedAmount: finalAmount,
      status: form.status,
      items: Math.max(1, Math.round(totalQuantity)),
      clothesCount: Math.max(1, Math.round(totalQuantity)),
      clothes: Math.max(1, Math.round(totalQuantity)),
      totalPieces: Math.max(1, Math.round(totalQuantity)),
      totalItems: Math.max(1, Math.round(totalQuantity)),
      weight: totalWeight,
      clothesWeightKg: totalWeight,
      customerName: trimmedName,
      customerNumber: form.phone,
      address: form.address || "",
      deliveryAddress: form.address || "",
      userEnteredAddress: form.address || "",
      service: serviceLabel,
      services: Array.isArray(baseOrder.services) ? servicesList : servicesMap,
      serviceRates,
      serviceItemCosts,
      serviceUnits,
      notes: form.notes,
      serviceBreakdown: parsedBreakdown,
      serviceBreakdownSummary: summaryParts.join(", "),
    };

    onSubmit(nextOrder, !!form.id);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-end p-0 sm:p-4 console-font">
      <div
        className="absolute inset-0 backdrop-blur-sm"
        style={{ backgroundColor: "var(--bg-overlay)" }}
        onClick={onClose}
      />
      <div
        className="relative flex h-full w-full max-w-lg flex-col overflow-hidden border-l sm:h-auto sm:max-h-[90vh] sm:rounded-2xl sm:border animate-slide-left"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--shadow-lg)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-4 sm:px-6"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <div>
            <h2
              className="font-display text-[17px] font-semibold tracking-[-0.02em]"
              style={{ color: "var(--text-primary)" }}
            >
              {form.id ? "Modify Transaction" : "Record New Sale"}
            </h2>
            <p
              className="mt-0.5 text-[11px] font-medium uppercase tracking-[0.06em]"
              style={{ color: "var(--text-muted)" }}
            >
              Andes B2C Retail Management
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="console-btn-secondary h-8 w-8 p-0"
          >
            <FiX size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6 console-scroll">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className={LABEL_CLS}>Customer Identity *</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }}>
                  <FiUser size={15} />
                </span>
                <input
                  type="text"
                  value={form.customerName}
                  onChange={(event) => updateForm("customerName", event.target.value)}
                  className="console-input pl-9 py-2.5"
                  placeholder="Legal name or Alias"
                />
              </div>
            </div>

            <div className="col-span-2 sm:col-span-1">
              <label className={LABEL_CLS}>Contact Link</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }}>
                  <FiPhone size={14} />
                </span>
                <input
                  type="text"
                  value={form.phone}
                  onChange={(event) => updateForm("phone", event.target.value)}
                  className="console-input tabular pl-9 py-2.5"
                  placeholder="Mobile info"
                />
              </div>
            </div>

            <div className="col-span-2 sm:col-span-1">
              <label className={LABEL_CLS}>Acquisition Channel</label>
              <select
                value={form.channel}
                onChange={(event) => updateForm("channel", event.target.value)}
                className="console-input py-2.5"
              >
                {REGULAR_CHANNELS.filter((channel) => channel !== "All").map((channel) => (
                  <option key={channel} value={channel}>{channel}</option>
                ))}
              </select>
            </div>

            <div className="col-span-2">
              <label className={LABEL_CLS}>Delivery Address</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-3" style={{ color: "var(--text-muted)" }}>
                  <FiMapPin size={14} />
                </span>
                <input
                  type="text"
                  value={form.address || ""}
                  onChange={(event) => updateForm("address", event.target.value)}
                  className="console-input pl-9 py-2.5"
                  placeholder="Flat/House No., Street, Landmark, Area, City, Pincode"
                />
              </div>
            </div>
          </div>

          <div
            className="grid grid-cols-1 gap-3 border-t pt-4 sm:grid-cols-3"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div>
              <label className={LABEL_CLS}>Pickup</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }}>
                  <FiCalendar size={13} />
                </span>
                <input
                  type="date"
                  value={form.pickupDate}
                  onChange={(event) => updateForm("pickupDate", event.target.value)}
                  className="console-input tabular pl-8 py-2 text-[12px]"
                />
              </div>
            </div>
            <div>
              <label className={LABEL_CLS}>Delivery</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }}>
                  <FiCalendar size={13} />
                </span>
                <input
                  type="date"
                  value={form.deliveryDate}
                  onChange={(event) => updateForm("deliveryDate", event.target.value)}
                  className="console-input tabular pl-8 py-2 text-[12px]"
                />
              </div>
            </div>
            <div>
              <label className={LABEL_CLS}>Status</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }}>
                  <FiCheckCircle size={13} />
                </span>
                <select
                  value={form.status}
                  onChange={(event) => updateForm("status", event.target.value)}
                  className="console-input pl-8 py-2 text-[12px]"
                >
                  {REGULAR_STATUS_OPTIONS.map((status) => (
                    <option key={status} value={status}>{status}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Service Breakdown */}
          <div className="border-t pt-4" style={{ borderColor: "var(--border-hairline)" }}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <label className="text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                Service Breakdown
              </label>
              <button
                type="button"
                onClick={addServiceLine}
                className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                style={{
                  borderColor: "var(--accent-border)",
                  backgroundColor: "var(--accent-soft)",
                  color: "var(--accent-ink)",
                }}
              >
                <FiPlus size={12} /> Add service
              </button>
            </div>
            <div className="space-y-3">
              {form.serviceBreakdown.map((line, index) => (
                <div
                  key={line.id}
                  className="space-y-3 rounded-xl border p-3.5"
                  style={{
                    backgroundColor: "var(--bg-surface-2)",
                    borderColor: "var(--border-hairline)",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Service {index + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeServiceLine(line.id)}
                      disabled={form.serviceBreakdown.length === 1}
                      className="rounded-md p-1.5 transition-colors hover:bg-[var(--sem-rose-bg)] hover:text-[var(--sem-rose-fg)] disabled:cursor-not-allowed disabled:opacity-35"
                      style={{ color: "var(--text-muted)" }}
                      aria-label={`Remove service ${index + 1}`}
                    >
                      <FiTrash2 size={14} />
                    </button>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <select
                      value={line.serviceType}
                      onChange={(event) => updateServiceLine(line.id, "serviceType", event.target.value)}
                      className="console-input bg-[var(--bg-surface)] py-2 text-[12.5px]"
                    >
                      {REGULAR_SERVICE_TYPES.map((serviceType) => (
                        <option key={serviceType} value={serviceType}>{serviceType}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={line.weight}
                      onChange={(event) => updateServiceLine(line.id, "weight", event.target.value)}
                      className="console-input tabular bg-[var(--bg-surface)] py-2 text-[12.5px]"
                      placeholder="Weight (KG)"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    <input
                      type="number"
                      min="0"
                      value={line.quantity}
                      onChange={(event) => updateServiceLine(line.id, "quantity", event.target.value)}
                      className="console-input tabular bg-[var(--bg-surface)] py-2 text-[12.5px]"
                      placeholder="Item Count"
                    />
                    <input
                      type="number"
                      min="0"
                      value={line.amount}
                      onChange={(event) => updateServiceLine(line.id, "amount", event.target.value)}
                      className="console-input tabular bg-[var(--bg-surface)] py-2 text-[12.5px]"
                      placeholder="Amount"
                    />
                    <div
                      className="col-span-2 flex items-center justify-end text-[10.5px] font-medium uppercase tracking-[0.04em] sm:col-span-1"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <span className="tabular">
                        Rate: {REGULAR_RATE_MAP[line.serviceType] > 0 ? `₹${REGULAR_RATE_MAP[line.serviceType]}/kg` : "custom"}
                      </span>
                    </div>
                  </div>
                  <div
                    className="flex items-center justify-between border-t pt-2 text-[11px]"
                    style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}
                  >
                    <span className="uppercase tracking-[0.04em]">Line total</span>
                    <span className="tabular font-semibold" style={{ color: "var(--text-primary)" }}>
                      ₹{parseNumberValue(line.amount).toFixed(0)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>Final Bill Amount</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }}>
                  <BiRupee size={16} />
                </span>
                <input
                  type="number"
                  min="0"
                  value={displayedAmountValue}
                  onChange={(event) => updateForm("amount", event.target.value)}
                  className="console-input tabular pl-8 py-2.5 text-[17px] font-semibold"
                  style={
                    form.amount
                      ? {
                          backgroundColor: "var(--accent-soft)",
                          borderColor: "var(--accent-border)",
                          color: "var(--accent-ink)",
                        }
                      : undefined
                  }
                  placeholder="0"
                />
              </div>
              {(() => {
                if (!form.originalOrder) return null;
                const prev = previewEditedTotalDue(form.originalOrder, parseNumberValue(displayedAmountValue));
                if (!prev.hasPartialPayment) return null;
                return (
                  <p
                    className="mt-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: prev.needsRefund ? "var(--sem-rose-bg)" : "var(--sem-amber-bg)",
                      borderColor: prev.needsRefund ? "var(--sem-rose-bd)" : "var(--sem-amber-bd)",
                      color: prev.needsRefund ? "var(--sem-rose-fg)" : "var(--sem-amber-fg)",
                    }}
                  >
                    {prev.needsRefund
                      ? `₹${fmtInrPlain(prev.alreadyPaid)} already paid. Lower total needs ₹${fmtInrPlain(prev.overpaidBy)} refund.`
                      : `₹${fmtInrPlain(prev.alreadyPaid)} already paid. New due: ₹${fmtInrPlain(prev.newDue)}.`}
                  </p>
                );
              })()}
            </div>
          </div>

          <div>
            <label className={LABEL_CLS}>Instructional Notes</label>
            <textarea
              value={form.notes}
              onChange={(event) => updateForm("notes", event.target.value)}
              rows={2}
              className="console-input resize-none py-2.5"
              placeholder="Any special care instructions?"
            />
          </div>
        </div>

        {/* Footer */}
        <div
          className="mt-auto flex gap-2.5 border-t px-5 py-3.5 sm:px-6"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <button type="button" onClick={onClose} className="console-btn-secondary flex-1 py-2.5">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!isValidCustomerName(form.customerName) || (parseNumberValue(form.amount) <= 0 && breakdownAmountTotal <= 0)}
            className="console-btn-primary flex-[2] py-2.5"
          >
            {form.id ? "Validate & Update" : "Commit Transaction"}
          </button>
        </div>
      </div>
    </div>
  );
}
