/**
 * Human-friendly labels for subscription plan IDs and store worker role keys.
 */

const PLAN_NAME_OVERRIDES = {
  andes_pass: "Andes Pass",
  andespass: "Andes Pass",
  andes_pass_49: "Andes Pass (Perks)",
  andes_pass_perks: "Andes Pass (Perks)",
  monthly_essential: "Monthly Essential",
  monthly_standard: "Monthly Standard",
  monthly_pro: "Monthly Pro",
  monthly_plus: "Monthly Plus",
  monthly_premium: "Monthly Premium",
  student_basic: "Student Basic",
  student_standard: "Student Standard",
  student_pro: "Student Pro",
  hostel_basic: "Hostel Basic",
};

export function formatFriendlyPlanName(raw) {
  if (!raw) return "Plan";
  const str = String(raw).trim();
  if (!str) return "Plan";
  const lower = str.toLowerCase();
  if (PLAN_NAME_OVERRIDES[lower]) return PLAN_NAME_OVERRIDES[lower];

  // Already looks human-readable (has spaces, no random trailing token or soc_ prefix)
  if (str.includes(" ") && !/^soc_/i.test(str) && !/_[a-z0-9]{6,}$/i.test(str)) {
    return str;
  }

  // Strip known prefixes like "soc_" / "plan_" / "sub_" and trailing random 6-10 char token (e.g. mx0r0r7w)
  let cleaned = str
    .replace(/^(soc|plan|sub|pkg|legacy)_+/i, "")
    .replace(/_+[a-z0-9]{6,}$/i, (m) => (/\d/.test(m) ? "" : m))
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) cleaned = str.replace(/_+/g, " ").trim();
  return cleaned
    .split(" ")
    .map((w) => {
      const lw = w.toLowerCase();
      if (lw === "b2c" || lw === "b2b" || lw === "vip" || lw === "upi") return lw.toUpperCase();
      if (lw === "kg") return "kg";
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}

const STORE_ROLE_LABELS = {
  ironing_folding: "Ironing & Folding",
  iron_fold: "Ironing & Folding",
  washing_drying: "Washing & Drying",
  wash_dry: "Washing & Drying",
  wash_fold: "Wash & Fold",
  wash_iron: "Wash & Iron",
  pickup_delivery: "Pickup & Delivery",
  store_manager: "Store Manager",
  dark_store_manager: "Dark Store Manager",
  floor_worker: "Floor Worker",
  washer: "Washer",
  ironer: "Ironer",
  folder: "Folder",
  packer: "Packer",
  sorter: "Sorter",
  qc: "Quality Check",
  quality_check: "Quality Check",
  rider: "Delivery Rider",
  rider_manager: "Rider Manager",
  ridermanager: "Rider Manager",
  admin: "Admin",
  developer: "Developer",
  viewer: "Viewer",
  manager: "Manager",
  ops: "Operations",
  finance: "Finance",
  supervisor: "Supervisor",
};

export function formatStoreRoleLabel(raw) {
  if (!raw) return "Staff";
  const s = String(raw).trim();
  const key = s.toLowerCase().replace(/[\s-]+/g, "_");
  if (STORE_ROLE_LABELS[key]) return STORE_ROLE_LABELS[key];
  return s
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
