import { describe, expect, it } from "vitest";
import {
  DEFAULT_B2C_10_RACK_LAYOUT,
  RACK_PURPOSES,
  recommendBagPlacement,
} from "../darkStore";

function buildSlotsFromLayout(layout = DEFAULT_B2C_10_RACK_LAYOUT) {
  const slots = [];
  for (const r of layout.racks) {
    if (r.kind === "crate") {
      slots.push({
        slotId: r.code,
        rackCode: r.code,
        shelf: "1",
        section: 1,
        kind: "crate",
        purpose: r.purpose,
        capacity: r.defaultCapacity || 25,
        usedUnits: 0,
        bagIds: [],
        excluded: false,
      });
      continue;
    }
    for (const shelf of r.shelves) {
      for (const sec of r.sections) {
        slots.push({
          slotId: `${r.code}${shelf}${sec}`,
          rackCode: r.code,
          shelf,
          section: sec,
          purpose: shelf === "U" ? r.upperPurpose || r.purpose : r.purpose,
          capacity: r.defaultCapacity || 1,
          usedUnits: 0,
          bagIds: [],
          areas: r.areas || [],
          excluded: false,
        });
      }
    }
  }
  return slots;
}

describe("darkStore rack purpose separation and placement", () => {
  it("separates Dry Clean Intake (B), Dry Clean Finish (F), and Iron Finishing (D) without an Iron-Only rack purpose", () => {
    const byId = Object.fromEntries(RACK_PURPOSES.map((p) => [p.id, p]));
    expect(byId.dry_clean_intake?.label).toBe("Dry Clean Intake (Rack B)");
    expect(byId.dry_clean_finish?.label).toBe("Dry Clean Finish (Rack F)");
    expect(byId.dry_clean_finish?.label).not.toMatch(/iron/i);
    expect(byId.ironing_queue?.label).toBe("Iron Finishing (Rack D)");
    expect(byId.intake_overflow?.label).toBe("Wash & Dry Clean Overflow (Rack C)");
    expect(byId.iron_only).toBeUndefined();

    const rackByCode = Object.fromEntries(DEFAULT_B2C_10_RACK_LAYOUT.racks.map((r) => [r.code, r]));
    expect(rackByCode.B.purpose).toBe("dry_clean_intake");
    expect(rackByCode.B.name).toBe("Rack B · Dry Clean Intake");
    expect(rackByCode.C.name).toBe("Rack C · Wash & Dry Clean Overflow");
    expect(rackByCode.C.defaultCapacity).toBe(1);
    expect(rackByCode.D.purpose).toBe("ironing_queue");
    expect(rackByCode.D.name).toBe("Rack D · Iron Finishing");
    expect(rackByCode.F.purpose).toBe("dry_clean_finish");
    expect(rackByCode.F.name).toBe("Rack F · Dry Clean Finish");
    expect(rackByCode.CR1.defaultCapacity).toBe(25);
  });

  it("routes Dry Clean, Iron Only, Wash & Iron, and Wash & Fold bags to B, D, E, and F properly", () => {
    const racks = DEFAULT_B2C_10_RACK_LAYOUT.racks;
    const slots = buildSlotsFromLayout();

    const dcIntake = recommendBagPlacement({
      bag: { id: "BAG_DC_IN", current_order_id: "o1", status: "at_store", service_lane: "dry_clean", bag_stage: "at_store_intake" },
      slots,
      racks,
    });
    expect(dcIntake.purpose).toBe("dry_clean_intake");
    expect(dcIntake.slotId[0]).toBe("B");

    const dcFinish = recommendBagPlacement({
      bag: { id: "BAG_DC_FIN", current_order_id: "o2", status: "at_store", service_lane: "dry_clean", bag_stage: "ready_for_finishing" },
      slots,
      racks,
    });
    expect(dcFinish.purpose).toBe("dry_clean_finish");
    expect(dcFinish.slotId[0]).toBe("F");
    expect(dcFinish.reason).toContain("Dry Clean Finish");

    for (const stage of ["at_store_intake", "in_wash_dry", "ready_for_finishing", "in_finishing"]) {
      const ironOnly = recommendBagPlacement({
        bag: { id: `BAG_IO_${stage}`, current_order_id: "o3", status: "at_store", service_lane: "iron_only", bag_stage: stage },
        slots,
        racks,
      });
      expect(ironOnly.purpose).toBe("ironing_queue");
      expect(ironOnly.slotId[0]).toBe("D");
      expect(ironOnly.reason).toBe("Rack D · Iron Finishing");
    }

    const washIronFinish = recommendBagPlacement({
      bag: { id: "BAG_WI_FIN", current_order_id: "o4", status: "at_store", service_lane: "wash_iron", bag_stage: "ready_for_finishing" },
      slots,
      racks,
    });
    expect(washIronFinish.purpose).toBe("ironing_queue");
    expect(washIronFinish.slotId[0]).toBe("D");
    expect(washIronFinish.reason).toBe("Rack D · Iron Finishing");

    const washFoldFinish = recommendBagPlacement({
      bag: { id: "BAG_WF_FIN", current_order_id: "o5", status: "at_store", service_lane: "wash_fold", bag_stage: "ready_for_finishing" },
      slots,
      racks,
    });
    expect(washFoldFinish.purpose).toBe("folding_queue");
    expect(washFoldFinish.slotId[0]).toBe("E");
  });
});
