import {
  ACQUISITION_SOURCES,
  detectAcquisitionSource,
  getCustomerKey,
} from "../api/customerAcquisitionApi";

const PLAY_STORE_BASE =
  "https://play.google.com/store/apps/details?id=com.andes.laundry";
const APP_STORE_BASE =
  "https://apps.apple.com/in/app/andes/id6747010488";

export const ORDER_TECH_TREE_STAGES = [
  {
    id: "discovery",
    step: 1,
    title: "Discovery & GoLink",
    subtitle: "QR, WhatsApp, Instagram, Search",
    apps: ["Website", "Backend"],
    touches: [
      "Customer taps andes.co.in/go/<tag> or scans a flyer/store QR",
      "Logs device (Android, iOS, PC), browser, channel, and campaign",
      "Redirects Android to Play Store, iOS to App Store, PC to Website",
    ],
    collections: ["qr_scans", "localStorage first-touch"],
    adminJump: "/admin/system-flow?tab=golink",
    managerJump: null,
  },
  {
    id: "register",
    step: 2,
    title: "Account & Attribution",
    subtitle: "Phone OTP, Google, WhatsApp Bot",
    apps: ["User App", "Website", "Backend"],
    touches: [
      "Customer signs up via phone OTP, Google, Apple, or WhatsApp bot",
      "Saves acquisition source, UTM tags, and landing device on profile",
      "Enforces real customer name before any order can be placed",
    ],
    collections: ["users/{uid}", "customer_sources"],
    adminJump: "/admin/analytics?tab=customers",
    managerJump: null,
  },
  {
    id: "placed",
    step: 3,
    title: "Order Placed",
    subtitle: "Cart, Plan / Pass, Slot",
    apps: ["User App", "Website", "Manager Web"],
    touches: [
      "Customer books 48h Standard or 4h Instant pickup slot",
      "Server applies live delivery policy, Andes Pass, or Subscription cover",
      "Order appears instantly in Manager Orders & Dispatch Board",
    ],
    collections: ["cartdetails", "store_settings/config", "coupons"],
    adminJump: "/admin/regular-orders",
    managerJump: "orders",
  },
  {
    id: "pickup",
    step: 4,
    title: "Pickup & Doorstep OTP",
    subtitle: "Auto-assign & 6-digit handoff",
    apps: ["Rider App", "Manager Web", "Backend"],
    touches: [
      "Rider assigned by area/load or manually in Manager Dispatch",
      "6-digit pickup OTP sent on WhatsApp and inside User App / Website",
      "Rider collects clothes, logs bag count, and marks Order Picked Up",
    ],
    collections: ["cartdetails/{id}/private/otp", "riders", "rider_shifts"],
    adminJump: "/admin/riders",
    managerJump: "dispatch",
  },
  {
    id: "store_ops",
    step: 5,
    title: "Dark Store & Racks",
    subtitle: "QR bag tagging & 5-lane wash",
    apps: ["Store App", "Manager Web", "Admin Web"],
    touches: [
      "Floor crew scans 60x60mm jute bag QR codes and assigns Racks A-J",
      "Routes bags into Wash & Fold, Wash & Iron, Iron Only, Dry Clean, or Shoes",
      "Weighs/counts clothes and flags any bag or billing mismatches",
    ],
    collections: ["jute_bags", "rack_slots", "managerVerifications"],
    adminJump: "/admin/dark-store",
    managerJump: "floor",
  },
  {
    id: "ready_dispatch",
    step: 6,
    title: "Ready & Out for Delivery",
    subtitle: "QA ready, rack pickup & live GPS",
    apps: ["Store App", "Rider App", "Manager Web"],
    touches: [
      "All active bags marked ready move order into Ready for Delivery",
      "Delivery rider scans bags off rack and heads out with live GPS pings",
      "Manager tracks SLA delays, priority queue, and unassigned legs",
    ],
    collections: ["jute_bags", "rider_locations", "cartdetails"],
    adminJump: "/admin/live-tracking",
    managerJump: "delays_issues",
  },
  {
    id: "delivery_payment",
    step: 7,
    title: "Delivery OTP & Payment",
    subtitle: "Proof, UPI / Online / Wallet",
    apps: ["Rider App", "User App", "Backend"],
    touches: [
      "Customer shares 6-digit delivery OTP; manual overrides trigger payment gate",
      "Collects remaining due via UPI, online gateway, wallet, or plan cover",
      "Releases linked jute bags back to Unassigned automatically",
    ],
    collections: ["cartdetails", "wallets", "payment_webhooks"],
    adminJump: "/admin/wallets",
    managerJump: "orders",
  },
  {
    id: "reconcile_repeat",
    step: 8,
    title: "Reconciliation & Repeat",
    subtitle: "Audit trail, KPIs & retention",
    apps: ["Admin Web", "Manager Web", "Backend"],
    touches: [
      "Unified Activity Log records every staff edit, override, and deletion",
      "Admin Overview & Analytics compute net revenue, Rev/kg, and repeat cohorts",
      "Cashback, referrals, and WhatsApp follow-ups bring customers back to Step 1",
    ],
    collections: ["activity_logs", "deletion_reports", "subscriptions"],
    adminJump: "/admin/analytics",
    managerJump: "overview",
  },
];

export const PLATFORM_OWNERSHIP_MATRIX = [
  {
    platform: "User App & Website",
    focus: "Customer Acquisition & Booking",
    owns: "GoLink redirects, signup/login, OTPs, live pricing, plans/Pass, cart, wallet, ratings",
    data: "users, cartdetails, qr_scans, wallets",
    accent: "var(--accent)",
  },
  {
    platform: "Rider App",
    focus: "Doorstep Pickups & Deliveries",
    owns: "Shift check-in, route stops, pickup/delivery OTPs, bag pickup/drop, live GPS pings",
    data: "cartdetails, rider_shifts, rider_locations",
    accent: "var(--sem-emerald-fg)",
  },
  {
    platform: "Store App",
    focus: "Dark Store Floor Execution",
    owns: "Bag QR scanning, Rack A-J placement, weighing/piece verification, conflicts, walk-ins",
    data: "jute_bags, rack_slots, managerVerifications",
    accent: "var(--sem-amber-fg)",
  },
  {
    platform: "Manager Web",
    focus: "Day-to-Day Store Operations",
    owns: "Shift pipeline, Orders & Walk-Ins, Dispatch board, Floor map, SLA delays, team & B2B",
    data: "cartdetails, riders, workers, jute_bags",
    accent: "var(--sem-violet-fg)",
  },
  {
    platform: "Admin Web",
    focus: "Revenue, Policy & Governance",
    owns: "Unit economics, Subscriptions & Pass revenue, GoLink/journey analytics, wallets, audit log",
    data: "analytics aggregates, qr_scans, store_settings, activity_logs",
    accent: "var(--sem-rose-fg)",
  },
];

function toMs(raw) {
  if (!raw) return 0;
  if (typeof raw === "number") return raw < 1e12 ? raw * 1000 : raw;
  if (typeof raw?.toMillis === "function") return raw.toMillis();
  if (typeof raw?.seconds === "number") return raw.seconds * 1000;
  const parsed = Date.parse(String(raw));
  return Number.isFinite(parsed) ? parsed : 0;
}

function toIstDay(ms) {
  if (!ms || !Number.isFinite(ms)) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(ms)
  );
}

function shiftIstDays(dayStr, delta) {
  const ms = Date.parse(`${dayStr}T12:00:00+05:30`);
  if (!Number.isFinite(ms)) return dayStr;
  return toIstDay(ms + delta * 86400000);
}

function windowBounds(periodDays, nowMs = Date.now()) {
  const today = toIstDay(nowMs);
  if (periodDays === "all") return { start: "0000-01-01", end: today, isAll: true };
  if (periodDays === "mtd") return { start: `${today.slice(0, 7)}-01`, end: today, isAll: false };
  const n = Math.max(1, Number(periodDays) || 30);
  return { start: shiftIstDays(today, -(n - 1)), end: today, isAll: false };
}

function normalizeChannelLabel(raw) {
  const k = String(raw || "").trim().toLowerCase();
  if (!k || k === "direct") return "Direct";
  if (k.includes("whatsapp") || k === "wa") return ACQUISITION_SOURCES.WHATSAPP;
  if (k.includes("register") || k.includes("signup") || k.includes("welcome")) return "Register / Welcome";
  if (k.includes("instagram") || k === "ig") return ACQUISITION_SOURCES.INSTAGRAM;
  if (k.includes("facebook") || k === "fb" || k.includes("meta")) return ACQUISITION_SOURCES.PAID_ADS;
  if (k.includes("google")) return ACQUISITION_SOURCES.GOOGLE_SEARCH;
  if (k.includes("qr") || k.includes("flyer") || k.includes("poster")) return "QR / Print";
  if (k.includes("sms")) return "SMS";
  if (k.includes("ref")) return ACQUISITION_SOURCES.WORD_OF_MOUTH;
  return k.charAt(0).toUpperCase() + k.slice(1);
}

function mapChannelToJourneySource(channelLabel) {
  if (channelLabel === ACQUISITION_SOURCES.WHATSAPP) return ACQUISITION_SOURCES.WHATSAPP;
  if (channelLabel === ACQUISITION_SOURCES.INSTAGRAM) return ACQUISITION_SOURCES.INSTAGRAM;
  if (channelLabel === ACQUISITION_SOURCES.PAID_ADS) return ACQUISITION_SOURCES.PAID_ADS;
  if (channelLabel === ACQUISITION_SOURCES.GOOGLE_SEARCH) return ACQUISITION_SOURCES.GOOGLE_SEARCH;
  if (channelLabel === ACQUISITION_SOURCES.WORD_OF_MOUTH) return ACQUISITION_SOURCES.WORD_OF_MOUTH;
  return ACQUISITION_SOURCES.WEBSITE;
}

function normStatus(order) {
  return String(order?.rawStatus || order?.status || "")
    .trim()
    .toLowerCase()
    .replace(/_/g, " ");
}

function orderNetAmount(order) {
  const val = Number(
    order?.amount ?? order?.totalCost ?? order?.totalAmount ?? order?.finalAmount ?? 0
  );
  return Number.isFinite(val) ? Math.max(0, val) : 0;
}

function orderDayStr(order) {
  const d = String(order?.date || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const ms = toMs(order?.createdAt || order?.orderTimestamp);
  return ms ? toIstDay(ms) : "";
}

function isOrderTest(order) {
  return Boolean(order?.isTest || order?.isTestOrder || order?.testOrder);
}

export function buildGoLinkShareAssets({
  origin = "https://andes.co.in",
  campaign = "whatsapp",
  customerName = "",
} = {}) {
  const cleanOrigin = String(origin || "https://andes.co.in").replace(/\/+$/, "");
  const slug =
    String(campaign || "whatsapp")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "whatsapp";
  const url = `${cleanOrigin}/go/${slug}`;
  const previewUrl = `${url}?preview=1`;
  const greeting = customerName && customerName.trim() ? `Hey ${customerName.trim()},` : "Hey,";
  const whatsappWelcomeText = `${greeting} welcome to Andes Laundry. Tap here to open the app (Android or iOS) or book online from PC: ${url}`;
  const androidDest = `${PLAY_STORE_BASE}&referrer=${encodeURIComponent(`utm_source=${slug}&utm_medium=golink&utm_campaign=${slug}`)}`;
  const iosDest = `${APP_STORE_BASE}?pt=andes&ct=${encodeURIComponent(slug)}&mt=8`;
  const desktopDest = `${cleanOrigin}/?utm_source=${encodeURIComponent(slug)}&utm_medium=golink&utm_campaign=${encodeURIComponent(slug)}`;
  return { url, previewUrl, slug, whatsappWelcomeText, androidDest, iosDest, desktopDest };
}

export function computeSystemFlowMetrics({
  orders = [],
  qrScans = [],
  periodDays = 30,
  nowMs = Date.now(),
} = {}) {
  const { start, end, isAll } = windowBounds(periodDays, nowMs);
  const inWin = (day) => isAll || (Boolean(day) && day >= start && day <= end);

  const scopedScans = (qrScans || []).filter((s) => {
    const ms = toMs(s?.createdAt || s?.timestamp);
    return ms ? inWin(toIstDay(ms)) : isAll;
  });

  const byPlatform = { android: 0, ios: 0, desktop: 0 };
  const channelCounts = new Map();
  const browserCounts = new Map();
  const campaignMap = new Map();
  const dailyMap = new Map();
  const journeyClicksBySource = new Map();

  for (const s of scopedScans) {
    const plat = ["android", "ios", "desktop"].includes(s?.platform) ? s.platform : "desktop";
    byPlatform[plat] += 1;

    const chLabel = normalizeChannelLabel(s?.channel || s?.routeType || "direct");
    channelCounts.set(chLabel, (channelCounts.get(chLabel) || 0) + 1);

    const jSrc = mapChannelToJourneySource(chLabel);
    journeyClicksBySource.set(jSrc, (journeyClicksBySource.get(jSrc) || 0) + 1);

    const br = String(s?.browser || "Other").trim() || "Other";
    browserCounts.set(br, (browserCounts.get(br) || 0) + 1);

    const campKey = String(s?.campaign || "direct").trim().toLowerCase() || "direct";
    if (!campaignMap.has(campKey)) {
      campaignMap.set(campKey, {
        campaign: campKey,
        channel: chLabel,
        total: 0,
        android: 0,
        ios: 0,
        desktop: 0,
      });
    }
    const cRow = campaignMap.get(campKey);
    cRow.total += 1;
    cRow[plat] += 1;

    const day = toIstDay(toMs(s?.createdAt || s?.timestamp));
    if (day) {
      if (!dailyMap.has(day)) dailyMap.set(day, { day, total: 0, android: 0, ios: 0, desktop: 0 });
      const dRow = dailyMap.get(day);
      dRow.total += 1;
      dRow[plat] += 1;
    }
  }

  const totalClicks = scopedScans.length;
  const pctOf = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

  const byChannel = Array.from(channelCounts.entries())
    .map(([label, count]) => ({ label, count, pct: pctOf(count, totalClicks) }))
    .sort((a, b) => b.count - a.count);

  const byBrowser = Array.from(browserCounts.entries())
    .map(([label, count]) => ({ label, count, pct: pctOf(count, totalClicks) }))
    .sort((a, b) => b.count - a.count);

  const byCampaign = Array.from(campaignMap.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 20);

  const dailyTrend = Array.from(dailyMap.values()).sort((a, b) => a.day.localeCompare(b.day));

  const recentClicks = [...scopedScans]
    .sort((a, b) => toMs(b?.createdAt || b?.timestamp) - toMs(a?.createdAt || a?.timestamp))
    .slice(0, 40)
    .map((s) => ({
      id: s.id || "",
      createdMs: toMs(s?.createdAt || s?.timestamp),
      platform: s?.platform || "desktop",
      os: s?.os || "Other",
      browser: s?.browser || "Other",
      channel: normalizeChannelLabel(s?.channel || s?.routeType || "direct"),
      campaign: s?.campaign || "direct",
      hostEnv: s?.hostEnv || "production",
      destination: s?.destination || "",
    }));

  // Order tech-tree counts & customer journey
  const cleanOrders = (orders || []).filter((o) => {
    if (!o || isOrderTest(o) || o.category === "ISSUES" || o.isB2bRoomSync) return false;
    return inWin(orderDayStr(o));
  });

  const stageCounts = {
    discovery: totalClicks,
    register: 0,
    placed: cleanOrders.length,
    pickup: 0,
    store_ops: 0,
    ready_dispatch: 0,
    delivery_payment: 0,
    reconcile_repeat: 0,
    cancelled: 0,
  };

  const uniqueCustomers = new Set();
  const ordersPerCustomer = new Map();
  const journeyMap = new Map();

  for (const [src, clicks] of journeyClicksBySource.entries()) {
    journeyMap.set(src, {
      source: src,
      clicks,
      customersSet: new Set(),
      orders: 0,
      revenue: 0,
    });
  }

  for (const o of cleanOrders) {
    const st = normStatus(o);
    const cKey = getCustomerKey(o);
    uniqueCustomers.add(cKey);
    ordersPerCustomer.set(cKey, (ordersPerCustomer.get(cKey) || 0) + 1);

    if (st.includes("cancel")) {
      stageCounts.cancelled += 1;
    } else if (st.includes("delivered") || st === "completed") {
      stageCounts.delivery_payment += 1;
    } else if (st.includes("ready") || st.includes("out for delivery") || st.includes("delivery partner")) {
      stageCounts.ready_dispatch += 1;
    } else if (
      st.includes("reached laundry") ||
      st.includes("processing") ||
      st.includes("washing") ||
      st.includes("drying") ||
      st.includes("ironing")
    ) {
      stageCounts.store_ops += 1;
    } else if (st.includes("pickup partner") || st.includes("order picked up") || st === "picked up") {
      stageCounts.pickup += 1;
    }

    const src = detectAcquisitionSource(o);
    if (!journeyMap.has(src)) {
      journeyMap.set(src, {
        source: src,
        clicks: 0,
        customersSet: new Set(),
        orders: 0,
        revenue: 0,
      });
    }
    const jRow = journeyMap.get(src);
    jRow.customersSet.add(cKey);
    if (!st.includes("cancel")) {
      jRow.orders += 1;
      jRow.revenue += orderNetAmount(o);
    }
  }

  stageCounts.register = uniqueCustomers.size;
  let repeatTotal = 0;
  for (const cnt of ordersPerCustomer.values()) {
    if (cnt >= 2) repeatTotal += 1;
  }
  stageCounts.reconcile_repeat = repeatTotal;

  const customerJourney = Array.from(journeyMap.values())
    .map((j) => {
      let repeatCustomers = 0;
      for (const ck of j.customersSet) {
        if ((ordersPerCustomer.get(ck) || 0) >= 2) repeatCustomers += 1;
      }
      const customers = j.customersSet.size;
      return {
        source: j.source,
        clicks: j.clicks,
        customers,
        orders: j.orders,
        repeatCustomers,
        repeatPct: pctOf(repeatCustomers, customers),
        revenue: Math.round(j.revenue),
      };
    })
    .sort((a, b) => b.revenue - a.revenue || b.orders - a.orders || b.clicks - a.clicks);

  return {
    window: { start, end, isAll },
    totalClicks,
    whatsappClicks: channelCounts.get(ACQUISITION_SOURCES.WHATSAPP) || 0,
    byPlatform: {
      ...byPlatform,
      androidPct: pctOf(byPlatform.android, totalClicks),
      iosPct: pctOf(byPlatform.ios, totalClicks),
      desktopPct: pctOf(byPlatform.desktop, totalClicks),
    },
    byChannel,
    byBrowser,
    byCampaign,
    dailyTrend,
    recentClicks,
    stageCounts,
    customerJourney,
  };
}
