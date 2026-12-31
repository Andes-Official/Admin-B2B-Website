export const INITIAL_VISIBLE_COUNT = 30;
export const VISIBLE_STEP = 30;

export function classifyLogPortal(entry) {
  const portal = String(entry?.portal || "").trim().toLowerCase();
  const source = String(entry?.sourceCollection || "").trim().toLowerCase();
  if (portal === "b2b" || portal === "admin" || portal === "admin_portal" || portal === "b2b_portal") {
    return "b2b";
  }
  if (portal === "manager" || portal === "manager_dashboard") {
    return "manager";
  }
  if (portal === "store_app" || portal === "store") {
    return "store_app";
  }
  if (portal === "rider_app" || portal === "rider") {
    return "rider_app";
  }
  if (portal === "admin_functions" || portal === "system" || portal === "functions" || portal === "cloud_function" || portal === "floor_bags") {
    return "system";
  }
  if (source.includes("store_app")) return "store_app";
  if (source.includes("rider")) return "rider_app";
  if (source.includes("manager")) return "manager";
  if (source.startsWith("b2b") || source.includes("staff_admin")) return "b2b";
  return "system";
}

export function countPortalBuckets(list = []) {
  let adminCount = 0;
  let managerCount = 0;
  let storeAppCount = 0;
  let riderAppCount = 0;
  let systemCount = 0;
  for (const e of list) {
    const bucket = classifyLogPortal(e);
    if (bucket === "b2b") adminCount += 1;
    else if (bucket === "manager") managerCount += 1;
    else if (bucket === "store_app") storeAppCount += 1;
    else if (bucket === "rider_app") riderAppCount += 1;
    else systemCount += 1;
  }
  const totalCount = adminCount + managerCount + storeAppCount + riderAppCount + systemCount;
  return { adminCount, managerCount, storeAppCount, riderAppCount, systemCount, totalCount };
}

function safeSearchJson(obj) {
  try {
    return JSON.stringify(obj).toLowerCase();
  } catch {
    return String(obj || "").toLowerCase();
  }
}

export function filterActivityEntries(
  entries = [],
  {
    search = "",
    categoryFilter = "all",
    roleFilter = "all",
    actorFilter = "all",
    datePreset = "all",
    dateFrom = "",
    dateTo = "",
    portalFilter = "all",
    todayStartMs = 0,
    formatAction = (a) => String(a || ""),
  } = {}
) {
  const q = String(search || "").trim().toLowerCase();
  const hasNonPortalFilter = Boolean(
    q ||
      categoryFilter !== "all" ||
      roleFilter !== "all" ||
      actorFilter !== "all" ||
      datePreset !== "all"
  );

  let minMs = 0;
  let maxMs = Infinity;
  if (datePreset === "today") minMs = todayStartMs;
  else if (datePreset === "7d") minMs = todayStartMs - 6 * 86400_000;
  else if (datePreset === "30d") minMs = todayStartMs - 29 * 86400_000;
  else if (datePreset === "custom") {
    if (dateFrom) minMs = Date.parse(`${dateFrom}T00:00:00+05:30`) || 0;
    if (dateTo) maxMs = Date.parse(`${dateTo}T23:59:59+05:30`) || Infinity;
  }

  const nonPortalFiltered = entries.filter((e) => {
    if (categoryFilter !== "all" && e.category !== categoryFilter) return false;
    if (roleFilter !== "all") {
      const er = String(e.byRole || "").toLowerCase();
      if (roleFilter === "admin" && er !== "admin") return false;
      if (roleFilter === "developer" && er !== "developer") return false;
      if (roleFilter === "manager" && !er.includes("manager")) return false;
      if (roleFilter === "ops" && er !== "ops") return false;
      if (roleFilter === "finance" && er !== "finance") return false;
      if (roleFilter === "worker" && !er.includes("worker") && e.portal !== "floor_bags") return false;
    }
    if (actorFilter !== "all" && e.by !== actorFilter) return false;
    if (e.atMs && (e.atMs < minMs || e.atMs > maxMs)) return false;
    if (!q) return true;
    const metaText = e.metadata ? safeSearchJson(e.metadata) : "";
    const hay = [
      e.by,
      e.byName,
      e.byRole,
      e.action,
      formatAction(e.action),
      e.details,
      e.portal,
      classifyLogPortal(e),
      e.device,
      e.sourceCollection,
      metaText,
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  const filtered =
    portalFilter === "all"
      ? nonPortalFiltered
      : nonPortalFiltered.filter((e) => {
          if (portalFilter === "floor_bags") return e.portal === "floor_bags";
          if (portalFilter === "admin_functions") return classifyLogPortal(e) === "system";
          return classifyLogPortal(e) === portalFilter;
        });

  const activePortalCounts = countPortalBuckets(nonPortalFiltered);
  const allPortalCounts = countPortalBuckets(entries);

  return {
    nonPortalFiltered,
    filtered,
    activePortalCounts,
    allPortalCounts,
    hasNonPortalFilter,
  };
}
