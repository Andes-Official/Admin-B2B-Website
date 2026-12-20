import { describe, expect, it } from "vitest";
import {
  evaluateOrderFullDelivery,
  scorePriorityBag,
} from "../darkStore";
import { loadGoogleMaps, resolveGoogleMapsApiKey } from "../googleMapsLoader";

describe("Clarity Q priority scoring & full delivery enforcement", () => {
  const fixedToday = "2026-12-20";
  const nowMs = Date.parse("2026-12-20T12:00:00.000+05:30");

  it("gives START TODAY (+2500) to shoes arriving today IST while keeping 48h total SLA", () => {
    const res = scorePriorityBag({
      bag: {
        id: "SH01",
        service_lane: "shoes",
        bag_stage: "at_store_intake",
        assigned_at: "2026-12-20T09:00:00.000+05:30",
      },
      nowMs,
      todayIst: fixedToday,
    });
    expect(res.slaHours).toBe(48);
    expect(res.isDelayed).toBe(false);
    expect(res.needsSameDayStart).toBe(true);
    expect(res.isOverdueStartInIntake).toBe(false);
    expect(res.score).toBeCloseTo(2503, 1);
  });

  it("gives OVERDUE START (+6000) to intake bags arrived before today IST (including shoes)", () => {
    const res = scorePriorityBag({
      bag: {
        id: "SH02",
        service_lane: "shoes",
        bag_stage: "at_store_intake",
        assigned_at: "2026-12-19T12:00:00.000+05:30",
      },
      nowMs,
      todayIst: fixedToday,
    });
    expect(res.slaHours).toBe(48);
    expect(res.isDelayed).toBe(false);
    expect(res.isOverdueStartInIntake).toBe(true);
    expect(res.needsSameDayStart).toBe(false);
    expect(res.score).toBeCloseTo(6024, 1);
  });

  it("escalates priority (+10000) for order priority=high / priorityAutoEscalated and surfaces WA SENT", () => {
    const res = scorePriorityBag({
      bag: {
        id: "WF01",
        service_lane: "wash_fold",
        bag_stage: "in_wash_dry",
        assigned_at: "2026-12-19T08:00:00.000+05:30",
      },
      order: {
        priority: "high",
        priorityReason: "sla_overdue",
        priorityAutoEscalated: true,
        slaApologyWhatsAppSent: true,
      },
      nowMs,
      todayIst: fixedToday,
    });
    expect(res.orderPriorityHigh).toBe(true);
    expect(res.autoSla).toBe(true);
    expect(res.waSent).toBe(true);
    expect(res.isDelayed).toBe(true);
    expect(res.score).toBeCloseTo(15028, 1);
  });

  it("enforces Full Delivery ONLY across all active linked bags", () => {
    const orderDoc = { id: "ORD1", juteBagIds: ["B1", "B2"] };
    const partialBags = [
      { id: "B1", current_order_id: "ORD1", status: "at_store", bag_stage: "ready_for_dispatch" },
      { id: "B2", current_order_id: "ORD1", status: "at_store", bag_stage: "sun_drying" },
    ];
    const checkPartial = evaluateOrderFullDelivery({ orderDoc, bags: partialBags });
    expect(checkPartial.readyCount).toBe(1);
    expect(checkPartial.totalCount).toBe(2);
    expect(checkPartial.allReady).toBe(false);

    const checkAllReady = evaluateOrderFullDelivery({
      orderDoc,
      bags: partialBags,
      overrideBagId: "B2",
      overrideStage: "ready_for_dispatch",
    });
    expect(checkAllReady.readyCount).toBe(2);
    expect(checkAllReady.totalCount).toBe(2);
    expect(checkAllReady.allReady).toBe(true);
  });
});

describe("googleMapsLoader safety", () => {
  it("never hardcodes a key and rejects cleanly when empty", async () => {
    expect(resolveGoogleMapsApiKey("")).toBe("");
    await expect(loadGoogleMaps("")).rejects.toThrow("NO_API_KEY");
  });
});
