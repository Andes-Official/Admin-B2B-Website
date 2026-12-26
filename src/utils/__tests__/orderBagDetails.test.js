import { describe, expect, it } from "vitest";
import {
  buildBagSyncFieldsFromOrder,
  buildOrderLookupFormPatch,
  deriveBagStageAndStatusFromOrder,
  getAcceptedPickupBuckets,
  migrateWashBreakdownBucket,
  parseOrderContents,
  reconcileExclusiveWashBreakdown,
  reconcileExclusiveWashLines,
} from "../orderBagDetails";

describe("orderBagDetails lookup & workflow derivation", () => {
  it("populates wash_iron lane, piece count, status, zoneStatus, and stage for user-app Wash & Iron orders", () => {
    const order = {
      id: "ord_wi_user",
      globalOrderNumber: 4120,
      userName: "Aarav Kulkarni",
      userMobile: "9876543210",
      area: "Kothrud",
      status: "Reached Store",
      zoneStatus: "washing",
      dark_store_note: "Separate whites",
      clothesCount: 8,
      clothesWeightKg: 2.5,
      services: [{ name: "Wash & Iron_regular", quantity: 1 }],
      perKgDetails: { "Wash & Iron_regular": { count: 8, weight: 2.5 } },
    };

    const { synced, formPatch } = buildOrderLookupFormPatch(order, null, {
      activeBag: { id: "ABCD", status: "unassigned", service_lane: "wash_fold", slot_id: "CR1" },
      collectionName: "cartdetails",
      currentSlotId: "CR1",
    });

    expect(formPatch.current_order_id).toBe("ord_wi_user");
    expect(formPatch.current_customer_name).toBe("Aarav Kulkarni");
    expect(formPatch.service_lane).toBe("wash_iron");
    expect(formPatch.current_service).toBe("Wash & Iron");
    expect(formPatch.cloth_count).toBe("8");
    expect(formPatch.status).toBe("at_store");
    expect(formPatch.bag_stage).toBe("in_wash_dry");
    expect(formPatch.slot_id).toBe("");
    expect(formPatch.orderStatus).toBe("Reached Store");
    expect(formPatch.orderZoneStatus).toBe("washing");
    expect(formPatch.orderNote).toBe("Separate whites");
    expect(synced.area_zone).toBe("Kothrud");
  });

  it("populates Wash & Iron from Manager createWalkInOrder payload and verDoc lines", () => {
    const order = {
      id: "walkin_1700000000_ab12c",
      globalOrderNumber: 551029,
      userName: "Riya Deshmukh",
      userMobile: "9123456789",
      address: "Karve Nagar",
      status: "reached store",
      clothesCount: 12,
      clothesWeightKg: 3.1,
      services: [
        {
          service: "Wash & Iron",
          serviceName: "Wash & Iron",
          name: "Wash & Iron",
          quantity: 12,
          pieces: 12,
          weight: 3.1,
          price: 99,
        },
      ],
      perKgDetails: { "Wash & Iron": { weight: 3.1, count: 12 } },
      service_breakdown: {
        wash_and_iron: { qty: 12, kg: 3.1 },
        wash_and_fold: { qty: 0, kg: 0 },
        only_iron: { qty: 0, kg: 0 },
        dry_clean: { qty: 0, kg: 0 },
        other: { qty: 0, kg: 0 },
      },
    };
    const verDoc = {
      id: order.id,
      customer: "Riya Deshmukh",
      clothes: 12,
      kg: 3.1,
      lines: [{ name: "Wash & Iron", group: "wash_iron", qty: 12, kg: 3.1 }],
    };

    const { formPatch } = buildOrderLookupFormPatch(order, verDoc, {
      activeBag: { id: "WXYZ", status: "unassigned", service_lane: "wash_fold" },
      collectionName: "cartdetails",
      currentSlotId: "CR2",
    });

    expect(formPatch.service_lane).toBe("wash_iron");
    expect(formPatch.current_service).toBe("Wash & Iron");
    expect(formPatch.cloth_count).toBe("12");
    expect(formPatch.status).toBe("at_store");
    expect(formPatch.bag_stage).toBe("at_store_intake");
    expect(formPatch.slot_id).toBe("");
    expect(formPatch.orderStatus).toBe("reached store");
  });

  it("handles pre-weighing zero-count service maps and finalized order.service fallbacks", () => {
    const preWeighOrder = {
      id: "ord_preweigh",
      userName: "Kabir Joshi",
      status: "Order Placed",
      services: { "Wash & Iron": 0 },
    };
    const prePatch = buildOrderLookupFormPatch(preWeighOrder).formPatch;
    expect(prePatch.service_lane).toBe("wash_iron");
    expect(prePatch.current_service).toBe("Wash & Iron");
    expect(prePatch.status).toBe("assigned");
    expect(prePatch.bag_stage).toBe("picked_up");

    const zeroMixedMap = {
      id: "ord_mixed_map",
      userName: "Meera Nair",
      status: "Washing",
      services: { "Wash & Fold": 0, "Dry Cleaning": 3 },
    };
    const mixedParsed = parseOrderContents(zeroMixedMap);
    expect(mixedParsed.lines.map((l) => l.label)).toEqual(["Dry Cleaning"]);
    expect(buildOrderLookupFormPatch(zeroMixedMap).formPatch.service_lane).toBe("dry_clean");

    const finalizedSingleField = {
      id: "ord_finalized_svc",
      userName: "Vikram Kale",
      status: "reached laundry facility",
      pickupServicesFinalized: true,
      service: "Wash & Iron",
      clothesCount: 5,
    };
    const finPatch = buildOrderLookupFormPatch(finalizedSingleField).formPatch;
    expect(finPatch.service_lane).toBe("wash_iron");
    expect(finPatch.current_service).toBe("Wash & Iron");
    expect(finPatch.cloth_count).toBe("5");
    expect(finPatch.status).toBe("at_store");
    expect(finPatch.bag_stage).toBe("at_store_intake");
  });

  it("resolves Dry Clean, Iron Only, and Shoes & Bags lanes accurately", () => {
    const dc = buildOrderLookupFormPatch({
      id: "o_dc",
      userName: "A",
      status: "Washing",
      services: [{ name: "Dry Cleaning", quantity: 2 }],
    }).formPatch;
    expect(dc.service_lane).toBe("dry_clean");
    expect(dc.current_service).toBe("Dry Clean");

    const io = buildOrderLookupFormPatch({
      id: "o_io",
      userName: "B",
      status: "Ironing",
      services: [{ name: "Only Iron", quantity: 6 }],
    }).formPatch;
    expect(io.service_lane).toBe("iron_only");
    expect(io.current_service).toBe("Only Iron");
    expect(io.bag_stage).toBe("in_finishing");

    const shoes = buildOrderLookupFormPatch({
      id: "o_sh",
      userName: "C",
      status: "Reached Store",
      services: [{ name: "Sneakers Cleaning", quantity: 1 }],
    }).formPatch;
    expect(shoes.service_lane).toBe("shoes");
    expect(shoes.current_service).toBe("Shoes & Bags");
  });

  it("derives bag stage and status from zoneStatus first, then status", () => {
    expect(deriveBagStageAndStatusFromOrder({ status: "Order Placed" })).toEqual({
      bagStatus: "assigned",
      bagStage: "picked_up",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "Picked Up" })).toEqual({
      bagStatus: "assigned",
      bagStage: "picked_up",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "Reached Store" })).toEqual({
      bagStatus: "at_store",
      bagStage: "at_store_intake",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "reached laundry facility" })).toEqual({
      bagStatus: "at_store",
      bagStage: "at_store_intake",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "Washing" })).toEqual({
      bagStatus: "at_store",
      bagStage: "in_wash_dry",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "Drying" })).toEqual({
      bagStatus: "at_store",
      bagStage: "in_wash_dry",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "Ironing" })).toEqual({
      bagStatus: "at_store",
      bagStage: "in_finishing",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "Ready for Delivery" })).toEqual({
      bagStatus: "at_store",
      bagStage: "ready_for_dispatch",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "Out for Delivery" })).toEqual({
      bagStatus: "out_for_delivery",
      bagStage: "out_for_delivery",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "Delivered" })).toEqual({
      bagStatus: "out_for_delivery",
      bagStage: "out_for_delivery",
    });
    // zoneStatus wins over generic status
    expect(deriveBagStageAndStatusFromOrder({ status: "Processing", zoneStatus: "ironing_folding" })).toEqual({
      bagStatus: "at_store",
      bagStage: "in_finishing",
    });
    expect(deriveBagStageAndStatusFromOrder({ status: "Order Placed", zoneStatus: "ready_for_delivery" })).toEqual({
      bagStatus: "at_store",
      bagStage: "ready_for_dispatch",
    });
  });

  it("overwrites stale freed bag metadata (wash_fold, override flag, crate slot) on new order lookup", () => {
    const staleFreedBag = {
      id: "8KQA",
      status: "unassigned",
      service_lane: "wash_fold",
      current_service: "Wash & Fold",
      lane_overridden_by_manager: true,
      cloth_count: 99,
      slot_id: "CR1",
      current_order_id: null,
    };
    const washIronOrder = {
      id: "ord_fresh_wi",
      globalOrderNumber: 7788,
      userName: "Sana Patwardhan",
      status: "Washing",
      clothesCount: 7,
      services: [{ name: "Wash & Iron", quantity: 7 }],
    };

    const { formPatch } = buildOrderLookupFormPatch(washIronOrder, null, {
      activeBag: staleFreedBag,
      currentSlotId: "CR1",
    });

    expect(formPatch.service_lane).toBe("wash_iron");
    expect(formPatch.current_service).toBe("Wash & Iron");
    expect(formPatch.cloth_count).toBe("7");
    expect(formPatch.slot_id).toBe("");

    // Direct sync without activeBag override preserves target order values cleanly
    const directSynced = buildBagSyncFieldsFromOrder(washIronOrder, null, {
      bag: null,
      bagId: staleFreedBag.id,
      preferredService: "",
      preferredLane: "",
    });
    expect(directSynced.service_lane).toBe("wash_iron");
    expect(directSynced.current_service).toBe("Wash & Iron");
    expect(directSynced.cloth_count).toBe(7);

    // Non-crate rack slot stays when looking up an order already on a store shelf
    const keptRackPatch = buildOrderLookupFormPatch(washIronOrder, null, {
      activeBag: { ...staleFreedBag, slot_id: "A-2-1" },
      currentSlotId: "A-2-1",
    }).formPatch;
    expect(keptRackPatch.slot_id).toBe("A-2-1");
  });

  it("allows Wash & Fold and Wash & Iron together and heals Clothes/Shirts fallback in Wash & Iron orders", () => {
    const dualWashOrder = {
      id: "ord_dual_wash",
      globalOrderNumber: 9012,
      userName: "Vikram Joshi",
      clothesCount: 12,
      clothesWeightKg: 3.4,
      services: [
        { name: "Wash & Fold", quantity: 4, weight: 1.2 },
        { name: "Wash & Iron", quantity: 6, weight: 2.2 },
        { name: "Shirts", quantity: 2, weight: 0 },
      ],
      perKgDetails: {
        "Wash & Fold": { count: 4, weight: 1.2 },
        "Wash & Iron": { count: 6, weight: 2.2 },
      },
      riderAcceptedCategories: ["Wash & Iron", "Wash & Fold"],
    };

    const parsed = parseOrderContents(dualWashOrder, null);
    expect(parsed.serviceBreakdown.wash_and_iron.qty).toBe(8);
    expect(parsed.serviceBreakdown.wash_and_iron.kg).toBe(2.2);
    expect(parsed.serviceBreakdown.wash_and_fold.qty).toBe(4);
    expect(parsed.serviceBreakdown.wash_and_fold.kg).toBe(1.2);

    // Hostel `clothes: "5 Shirts, 3 Pants"` on a Wash & Iron order stays in wash_and_iron
    const hostelWashIron = parseOrderContents({
      id: "ord_hostel_wi",
      service: "Wash & Iron",
      clothes: "5 Shirts, 3 Pants",
      clothesCount: 8,
      clothesWeightKg: 2.5,
    });
    expect(hostelWashIron.serviceBreakdown.wash_and_iron.qty).toBe(8);
    expect(hostelWashIron.serviceBreakdown.wash_and_iron.kg).toBe(2.5);
    expect(hostelWashIron.serviceBreakdown.wash_and_fold.qty).toBe(0);

    const accepted = getAcceptedPickupBuckets(dualWashOrder);
    expect(accepted.has("wash_and_iron")).toBe(true);
    expect(accepted.has("wash_and_fold")).toBe(true);

    const synced = buildBagSyncFieldsFromOrder(dualWashOrder, null, {
      bag: {
        id: "BAG9",
        current_order_id: "ord_dual_wash",
        service_lane: "wash_iron",
        current_service: "Wash & Fold",
        lane_overridden_by_manager: true,
      },
      bagId: "BAG9",
    });
    expect(synced.service_lane).toBe("wash_iron");
    expect(synced.current_service).toBe("Wash & Iron");
    expect(synced.service_breakdown.wash_and_iron.qty).toBeGreaterThan(0);

    const migrated = migrateWashBreakdownBucket(
      { wash_and_iron: { qty: 6, kg: 2.2 }, wash_and_fold: { qty: 0, kg: 0 }, only_iron: { qty: 1, kg: 0 } },
      "wash_fold"
    );
    expect(migrated.wash_and_fold).toEqual({ qty: 6, kg: 2.2 });
    expect(migrated.wash_and_iron).toEqual({ qty: 0, kg: 0 });
    expect(migrated.only_iron).toEqual({ qty: 1, kg: 0 });

    const preservedLines = reconcileExclusiveWashLines([
      { name: "Wash & Fold", group: "wash_fold", qty: 4, kg: 1.5 },
      { name: "Wash & Iron", group: "wash_iron", qty: 5, kg: 2.0 },
    ]);
    expect(preservedLines).toHaveLength(2);
    expect(preservedLines.map((l) => l.group)).toEqual(["wash_fold", "wash_iron"]);
    expect(preservedLines[0].qty).toBe(4);
    expect(preservedLines[0].kg).toBe(1.5);
    expect(preservedLines[1].qty).toBe(5);
    expect(preservedLines[1].kg).toBe(2.0);

    const singleMerged = reconcileExclusiveWashBreakdown({
      wash_and_iron: { qty: 0, kg: 0 },
      wash_and_fold: { qty: 3, kg: 1.1 },
    });
    expect(singleMerged.wash_and_fold).toEqual({ qty: 3, kg: 1.1 });
  });
});
