import { describe, expect, test } from "vitest";
import {
  ACQUISITION_SOURCES,
  ORDER_CHANNELS,
  detectAcquisitionSource,
  normalizeOrderChannel,
} from "../../api/customerAcquisitionApi";
import { ADMIN_TAB_ROUTES, getNavGroupsForUser } from "../../config/adminTabs";
import {
  ORDER_TECH_TREE_STAGES,
  buildGoLinkShareAssets,
  computeSystemFlowMetrics,
} from "../systemFlowAnalytics";

describe("WhatsApp bot_api attribution fix", () => {
  test("attributes bot_api orders and users to WhatsApp instead of App", () => {
    expect(detectAcquisitionSource({ source: "bot_api" })).toBe(ACQUISITION_SOURCES.WHATSAPP);
    expect(detectAcquisitionSource({ registeredVia: "bot_api" })).toBe(ACQUISITION_SOURCES.WHATSAPP);
    expect(detectAcquisitionSource({ acquisitionSource: "bot_api" })).toBe(ACQUISITION_SOURCES.WHATSAPP);
    expect(normalizeOrderChannel({ source: "bot_api" })).toBe(ORDER_CHANNELS.WHATSAPP);
    expect(normalizeOrderChannel({ registeredVia: "bot_api" })).toBe(ORDER_CHANNELS.WHATSAPP);
  });
});

describe("System Flow tech tree & GoLink analytics", () => {
  const nowMs = Date.parse("2027-01-02T23:50:00+05:30");

  test("defines 8 ordered tech-tree stages from GoLink to Reconciliation & Repeat", () => {
    expect(ORDER_TECH_TREE_STAGES).toHaveLength(8);
    expect(ORDER_TECH_TREE_STAGES.map((s) => s.step)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(ORDER_TECH_TREE_STAGES[0].id).toBe("discovery");
    expect(ORDER_TECH_TREE_STAGES[7].id).toBe("reconcile_repeat");
  });

  test("aggregates GoLink clicks by platform, channel, campaign, and joins Customer Journey", () => {
    const qrScans = [
      { id: "s1", platform: "android", os: "Android", browser: "WhatsApp", channel: "whatsapp", campaign: "register", hostEnv: "preview", createdAt: "2027-01-02T10:00:00+05:30" },
      { id: "s2", platform: "ios", os: "iOS", browser: "Safari", channel: "whatsapp", campaign: "whatsapp", hostEnv: "preview", createdAt: "2027-01-02T11:00:00+05:30" },
      { id: "s3", platform: "desktop", os: "Windows", browser: "Chrome", channel: "instagram", campaign: "insta-reel", hostEnv: "production", createdAt: "2027-01-01T14:00:00+05:30" },
      { id: "s_old", platform: "desktop", os: "Windows", browser: "Chrome", channel: "qr", campaign: "old-flyer", createdAt: "2026-10-01T10:00:00+05:30" },
    ];
    const orders = [
      { id: "o1", status: "delivered", date: "2027-01-02", customerNumber: "9876543210", source: "bot_api", amount: 300 },
      { id: "o2", status: "processing", date: "2027-01-02", customerNumber: "9876543210", source: "bot_api", amount: 200 },
      { id: "o3", status: "cancelled", date: "2027-01-02", customerNumber: "9111222333", utm_source: "instagram", amount: 150 },
    ];

    const res = computeSystemFlowMetrics({ orders, qrScans, periodDays: 7, nowMs });
    expect(res.totalClicks).toBe(3);
    expect(res.whatsappClicks).toBe(2);
    expect(res.byPlatform.android).toBe(1);
    expect(res.byPlatform.ios).toBe(1);
    expect(res.byPlatform.desktop).toBe(1);
    expect(res.stageCounts.discovery).toBe(3);
    expect(res.stageCounts.register).toBe(2);
    expect(res.stageCounts.placed).toBe(3);
    expect(res.stageCounts.store_ops).toBe(1);
    expect(res.stageCounts.delivery_payment).toBe(1);
    expect(res.stageCounts.reconcile_repeat).toBe(1);
    expect(res.stageCounts.cancelled).toBe(1);

    const waRow = res.customerJourney.find((j) => j.source === ACQUISITION_SOURCES.WHATSAPP);
    expect(waRow.clicks).toBe(2);
    expect(waRow.customers).toBe(1);
    expect(waRow.orders).toBe(2);
    expect(waRow.repeatPct).toBe(100);
    expect(waRow.revenue).toBe(500);
  });

  test("buildGoLinkShareAssets builds clean /go URLs and WhatsApp welcome copy", () => {
    const assets = buildGoLinkShareAssets({
      origin: "https://andes.co.in",
      campaign: "New Register!",
      customerName: "Priya",
    });
    expect(assets.slug).toBe("new-register");
    expect(assets.url).toBe("https://andes.co.in/go/new-register");
    expect(assets.previewUrl).toBe("https://andes.co.in/go/new-register?preview=1");
    expect(assets.whatsappWelcomeText).toContain("Hey Priya,");
    expect(assets.whatsappWelcomeText).toContain("https://andes.co.in/go/new-register");
    expect(assets.androidDest).toContain("play.google.com");
    expect(assets.iosDest).toContain("apps.apple.com");
  });

  test("registers /admin/system-flow route and backfills saved allowedTabs accounts", () => {
    expect(ADMIN_TAB_ROUTES.systemFlow).toBe("/admin/system-flow");
    const groups = getNavGroupsForUser({ role: "admin", adminPermissions: true });
    const exec = groups.find((g) => g.label === "Executive");
    expect(exec.items.some(([key]) => key === "systemFlow")).toBe(true);

    const savedDevGroups = getNavGroupsForUser({
      role: "developer",
      adminPermissions: true,
      allowedTabs: ["overview", "analytics"],
    });
    const savedExec = savedDevGroups.find((g) => g.label === "Executive");
    expect(savedExec.items.some(([key]) => key === "systemFlow")).toBe(true);
  });
});
