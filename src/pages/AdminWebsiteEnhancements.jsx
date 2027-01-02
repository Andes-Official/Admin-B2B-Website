import { useEffect, useMemo, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  FiAlertCircle,
  FiCalendar,
  FiCheck,
  FiCloudRain,
  FiCopy,
  FiExternalLink,
  FiLock,
  FiPlus,
  FiRotateCcw,
  FiSmartphone,
  FiStar,
  FiSun,
  FiX,
  FiZap,
} from "react-icons/fi";
import { FaSnowflake } from "react-icons/fa6";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import ParticleCalibrationPanel, {
  DEFAULT_NY_DAILY_SCHEDULE,
  NY_CALIBRATION_PRESETS,
  SNOW_CALIBRATION_PRESETS,
  normalizeNyCalibration,
  normalizeNyDailySchedule,
  normalizeSnowCalibration,
} from "../components/ParticleCalibrationPanel";
import { SlidingTabs, StatusPill } from "../components/ui";
import { isDeveloperWithAdminAccess, isStrictAdminUser } from "../config/adminTabs";
import { useConsoleNotice } from "../context/ConsoleNoticeContext";
import { useHostelAuth } from "../context/HostelAuthContext";
import { db } from "../firebase";
import { logStaffActivity } from "../utils/staffActivityLog";
import { useStoreConfig } from "../hooks/useStoreConfig";

const DEFAULT_ENV_CONFIG = {
  winter_christmas_enabled: true,
  new_year_enabled: false,
  active_seasonal_theme: "winter_christmas",
  snowfall: true,
  snow_intensity: "normal",
  snow_calibration: { ...SNOW_CALIBRATION_PRESETS.normal },
  fairy_lights: true,
  santa_hat_logo: true,
  footer_scene: true,
  snowman_mascot: true,
  winter_wear_filter: true,
  festive_accents: true,
  visitor_toggle: true,
  ny_confetti_sparkles: true,
  ny_snow_enabled: true,
  ny_snow_pct: 45,
  ny_daily_schedule: { ...DEFAULT_NY_DAILY_SCHEDULE, days: DEFAULT_NY_DAILY_SCHEDULE.days.map((d) => ({ ...d })) },
  ny_intensity: "normal",
  ny_style: "champagne_gold",
  ny_calibration: { ...NY_CALIBRATION_PRESETS.normal },
  ny_gala_lights: true,
  ny_logo_crown: true,
  ny_footer_scene: true,
  ny_mascot: true,
  ny_party_wear_filter: true,
  ny_festive_accents: true,
  ny_visitor_toggle: true,
};

const VALID_INTENSITIES = ["gentle", "normal", "blizzard"];
const VALID_NY_INTENSITIES = ["gentle", "normal", "celebration"];
const VALID_NY_STYLES = ["champagne_gold", "sapphire_silver", "firework_carnival"];
const VALID_THEMES = ["none", "winter_christmas", "new_year"];

const NEW_YEAR_STYLE_OPTIONS = [
  {
    key: "champagne_gold",
    label: "Midnight Champagne & Gold",
    desc: "Warm ivory, brushed gold & amber gala glow",
    swatches: ["#081B33", "#FDE68A", "#D4AF37"],
  },
  {
    key: "sapphire_silver",
    label: "Midnight Sapphire & Silver",
    desc: "Cool starlight blue, platinum & diamond white",
    swatches: ["#0A1E3F", "#93C5FD", "#E2E8F0"],
  },
  {
    key: "firework_carnival",
    label: "Firework Carnival",
    desc: "Bold gold, rose-magenta & electric cyan bursts",
    swatches: ["#111834", "#F472B6", "#67E8F9"],
  },
];

const EFFECT_OPTIONS = [
  { key: "snowfall", label: "Falling Snow & Card Pile-Up", description: "Drifting flakes across pages with settled snow caps on cards and pills." },
  { key: "fairy_lights", label: "Top Fairy Lights", description: "Static lights draped beneath the top navigation bar." },
  { key: "santa_hat_logo", label: "Santa-Hat Logo & Sky Sleigh", description: "Festive logo cap and 10-click sleigh fly-by Easter egg." },
  { key: "footer_scene", label: "Footer Winter Scene", description: "Snowbank, pine trees, reindeer, parked sleigh, and Season's Greetings." },
  { key: "snowman_mascot", label: "Snowman Mascot", description: "Waving snowman on Contact Us and the Shreya chat welcome bubble." },
  { key: "winter_wear_filter", label: "Winter Wear Filter", description: "Seasonal category pill for coats, sweaters, and blankets on Services." },
  { key: "festive_accents", label: "Festive Accents & Special Screens", description: "Hero winter badge, Alpine watermark, snow-globe 404, and order sparkles." },
  { key: "visitor_toggle", label: "Visitor Pause Button", description: "Allow visitors to pause snow locally with the corner snowflake button." },
];

const NEW_YEAR_EFFECT_OPTIONS = [
  { key: "ny_confetti_sparkles", label: "Champagne Confetti & Sparkles", description: "Rising effervescent bubbles, metallic gold/ivory confetti ribbons, and star glints." },
  { key: "ny_snow_enabled", label: "Snowflakes in New Year", description: "Layer gentle falling snowflakes alongside New Year confetti (tuned in Daily Snow -> NY below)." },
  { key: "ny_gala_lights", label: "Champagne Gala String Lights", description: "Warm ivory, champagne gold, and amber globe lights draped below the navbar." },
  { key: "ny_logo_crown", label: "2027 Party-Hat Logo & 3D Globe", description: "Midnight-navy and gold hat plus 10-click 3D New Year globe with wish & fireworks explosion." },
  { key: "ny_footer_scene", label: "Midnight Skyline & 2027 Footer", description: "Layered city skyline, lit windows, interactive 2027 crest, and fireworks flutes." },
  { key: "ny_mascot", label: "2027 Seasonal Icons", description: "Midnight clock on Meet Shreya, confetti popper on Order Help, and crystal ball in Shreya chat." },
  { key: "ny_party_wear_filter", label: "Party & Gala Wear Filter", description: "Seasonal gold category pill for blazers, sarees, lehengas, suits, and shoes on Services." },
  { key: "ny_festive_accents", label: "Live Countdown & Special Screens", description: "New Year 2027 hero banner, sunburst download banner, 2027 orb 404, and gold stars." },
  { key: "ny_visitor_toggle", label: "Visitor Pause Button", description: "Allow visitors to pause New Year effects locally with the corner sparkle button." },
];

const THEME_LABELS = {
  none: "OFF",
  winter_christmas: "Christmas",
  new_year: "New Year",
};

const UPCOMING_THEMES = [
  { key: "holi", name: "Holi: Festival of Colors", window: "March", icon: FiZap },
  { key: "summer_fresh", name: "Summer Fresh", window: "April to May", icon: FiSun },
  { key: "monsoon", name: "Monsoon: Rainy Pune", window: "June to September", icon: FiCloudRain },
  { key: "diwali", name: "Diwali: Festival of Lights", window: "October to November", icon: FiStar },
];

const CHRISTMAS_LOGO_URL =
  "https://firebasestorage.googleapis.com/v0/b/andesuser-792d4.firebasestorage.app/o/home_config%2Fchristmas%2Fheader_logo_christmas_2026.png?alt=media&token=9cec9d0a-06de-424d-99d1-d297ff0747f6";

const MOBILE_PRESETS = {
  christmas: {
    label: "Christmas / Winter",
    websiteOn: true,
    websiteTheme: "winter_christmas",
    festive: {
      enabled: true,
      greeting: "Merry Christmas 🎄",
      greetingBg: "#33FFFFFF",
      greetingColor: "#FFFFFF",
      particles: ["❄️", "❄️", "✨"],
      stickers: ["🎄", "🎅", "🎁", "⛄"],
      count: 16,
      speed: 0.7,
      stickerCount: 4,
      stickerSize: 56,
      stickerOpacity: 0.9,
    },
  },
  new_year: {
    label: "New Year 2027",
    websiteOn: true,
    websiteTheme: "new_year",
    festive: {
      enabled: true,
      greeting: "Happy New Year 2027 ✨",
      greetingBg: "#33F59E0B",
      greetingColor: "#FFFFFF",
      particles: ["🎉", "✨", "🥂"],
      stickers: ["🎆", "🥳", "✨", "🎊"],
      count: 18,
      speed: 0.9,
      stickerCount: 4,
      stickerSize: 54,
      stickerOpacity: 0.9,
    },
  },
  republic_day: {
    label: "Republic Day",
    websiteOn: false,
    festive: {
      enabled: true,
      greeting: "Happy Republic Day 🇮🇳",
      greetingBg: "#33FF9933",
      greetingColor: "#FFFFFF",
      particles: ["🧡", "🤍", "💚"],
      stickers: ["🇮🇳", "✨", "🕊️", "🎉"],
      count: 14,
      speed: 0.7,
      stickerCount: 3,
      stickerSize: 52,
      stickerOpacity: 0.85,
    },
  },
  holi: {
    label: "Holi",
    websiteOn: false,
    festive: {
      enabled: true,
      greeting: "Happy Holi 🎨",
      greetingBg: "#33EC4899",
      greetingColor: "#FFFFFF",
      particles: ["🎨", "💜", "💛", "💚"],
      stickers: ["🌈", "🎨", "✨", "💦"],
      count: 20,
      speed: 0.9,
      stickerCount: 4,
      stickerSize: 54,
      stickerOpacity: 0.9,
    },
  },
  diwali: {
    label: "Diwali",
    websiteOn: false,
    festive: {
      enabled: true,
      greeting: "Happy Diwali 🪔",
      greetingBg: "#33F59E0B",
      greetingColor: "#FFFFFF",
      particles: ["🪔", "✨", "🌟"],
      stickers: ["🪔", "🎆", "✨", "🎁"],
      count: 16,
      speed: 0.75,
      stickerCount: 4,
      stickerSize: 54,
      stickerOpacity: 0.9,
    },
  },
};

const DEFAULT_MOBILE_FESTIVE = { ...MOBILE_PRESETS.christmas.festive };
const DEFAULT_MOBILE_HEADER = {
  brandText: "Andes",
  tagline: "Laundry made easy",
  searchPlaceholder: "Search laundry services",
  logoUrl: CHRISTMAS_LOGO_URL,
};
const DEFAULT_BANNER = {
  visible: false,
  title: "FRESHNESS",
  titleHighlight: "FEST",
  ctaText: "Book now",
};
const DEFAULT_SCRATCH = {
  enabled: false,
  title: "Scratch & Win",
  subtitle: "A new surprise every day 🎁",
};
const DEFAULT_SCHEDULE = {
  enabled: false,
  startAtMs: 0,
  endAtMs: 0,
  autoTurnOff: true,
  syncWebsite: true,
  syncMobile: true,
  syncBanner: false,
  mobilePreset: "christmas",
  lastState: "",
};

const ENV_META = {
  production: { key: "production", label: "Production", domain: "andes.co.in", url: "https://andes.co.in", accessLabel: "Admins & Dev + Admin" },
  preview: { key: "preview", label: "Preview", domain: "preview.andes.co.in", url: "https://preview.andes.co.in", accessLabel: "Developer + Admin only" },
};

export function validateFestiveEndDate(enabled, endAtMs, nowMs = Date.now()) {
  if (!enabled) return { ok: true };
  const numericEnd = Number(endAtMs);
  if (!Number.isFinite(numericEnd) || numericEnd <= 0) {
    return {
      ok: false,
      error: "Set a mandatory Auto-End Date & Time before turning on a festive theme.",
    };
  }
  if (numericEnd <= nowMs) {
    return {
      ok: false,
      error: "Auto-End Date & Time must be in the future so festive themes do not stay stuck on.",
    };
  }
  return { ok: true };
}

function parseBool(primary, fallback, defVal = true) {
  if (typeof primary === "boolean") return primary;
  if (typeof fallback === "boolean") return fallback;
  return defVal;
}

function normalizeEnvConfig(node, fallbackNode = null) {
  const src = node && typeof node === "object" ? node : {};
  const fb = fallbackNode && typeof fallbackNode === "object" ? fallbackNode : {};
  const activeRaw = String(src.active_seasonal_theme ?? fb.active_seasonal_theme ?? "").toLowerCase().trim();
  let activeTheme = "winter_christmas";
  if (VALID_THEMES.includes(activeRaw)) {
    activeTheme = activeRaw;
  } else if (typeof src.new_year_enabled === "boolean" && src.new_year_enabled) {
    activeTheme = "new_year";
  } else if (typeof src.winter_christmas_enabled === "boolean") {
    activeTheme = src.winter_christmas_enabled ? "winter_christmas" : "none";
  } else if (typeof fb.winter_christmas_enabled === "boolean") {
    activeTheme = fb.winter_christmas_enabled ? "winter_christmas" : "none";
  }
  const rawIntensity = String(src.snow_intensity ?? fb.snow_intensity ?? "normal").toLowerCase().trim();
  const snowIntensity = VALID_INTENSITIES.includes(rawIntensity) ? rawIntensity : "normal";
  const rawNyIntensity = String(src.ny_intensity ?? fb.ny_intensity ?? "normal").toLowerCase().trim();
  const nyIntensity = VALID_NY_INTENSITIES.includes(rawNyIntensity) ? rawNyIntensity : "normal";
  const rawNyStyle = String(src.ny_style ?? fb.ny_style ?? "champagne_gold").toLowerCase().trim();
  const nyStyle = VALID_NY_STYLES.includes(rawNyStyle) ? rawNyStyle : "champagne_gold";
  return {
    winter_christmas_enabled: activeTheme === "winter_christmas",
    new_year_enabled: activeTheme === "new_year",
    active_seasonal_theme: activeTheme,
    snowfall: parseBool(src.snowfall, fb.snowfall, true),
    snow_intensity: snowIntensity,
    snow_calibration: normalizeSnowCalibration(src.snow_calibration, fb.snow_calibration, snowIntensity),
    fairy_lights: parseBool(src.fairy_lights, fb.fairy_lights, true),
    santa_hat_logo: parseBool(src.santa_hat_logo, fb.santa_hat_logo, true),
    footer_scene: parseBool(src.footer_scene, fb.footer_scene, true),
    snowman_mascot: parseBool(src.snowman_mascot, fb.snowman_mascot, true),
    winter_wear_filter: parseBool(src.winter_wear_filter, fb.winter_wear_filter, true),
    festive_accents: parseBool(src.festive_accents, fb.festive_accents, true),
    visitor_toggle: parseBool(src.visitor_toggle, fb.visitor_toggle, true),
    ny_confetti_sparkles: parseBool(src.ny_confetti_sparkles, fb.ny_confetti_sparkles, true),
    ny_snow_enabled: parseBool(src.ny_snow_enabled, fb.ny_snow_enabled, true),
    ny_snow_pct: Math.min(100, Math.max(0, Math.round(Number(src.ny_snow_pct ?? fb.ny_snow_pct ?? 45) || 0))),
    ny_daily_schedule: normalizeNyDailySchedule(src.ny_daily_schedule, fb.ny_daily_schedule),
    ny_intensity: nyIntensity,
    ny_style: nyStyle,
    ny_calibration: normalizeNyCalibration(src.ny_calibration, fb.ny_calibration, nyIntensity),
    ny_gala_lights: parseBool(src.ny_gala_lights, fb.ny_gala_lights, true),
    ny_logo_crown: parseBool(src.ny_logo_crown, fb.ny_logo_crown, true),
    ny_footer_scene: parseBool(src.ny_footer_scene, fb.ny_footer_scene, true),
    ny_mascot: parseBool(src.ny_mascot, fb.ny_mascot, true),
    ny_party_wear_filter: parseBool(src.ny_party_wear_filter, fb.ny_party_wear_filter, true),
    ny_festive_accents: parseBool(src.ny_festive_accents, fb.ny_festive_accents, true),
    ny_visitor_toggle: parseBool(src.ny_visitor_toggle, fb.ny_visitor_toggle, true),
    end_at_ms: Number(src.end_at_ms ?? fb.end_at_ms ?? 0) || 0,
    updatedAt: src.updated_at_ms || src.updated_at || fb.updated_at_ms || fb.updated_at || null,
    updatedBy: String(src.updated_by_name || src.updated_by_email || fb.updated_by_name || fb.updated_by_email || "").trim(),
  };
}

function pickWritableFields(cfg) {
  const rawTheme = String(cfg?.active_seasonal_theme || "").toLowerCase().trim();
  const activeTheme = VALID_THEMES.includes(rawTheme)
    ? rawTheme
    : cfg?.new_year_enabled
    ? "new_year"
    : cfg?.winter_christmas_enabled
    ? "winter_christmas"
    : "none";
  const snowIntensity = VALID_INTENSITIES.includes(cfg?.snow_intensity) ? cfg.snow_intensity : "normal";
  const nyIntensity = VALID_NY_INTENSITIES.includes(cfg?.ny_intensity) ? cfg.ny_intensity : "normal";
  const nyStyle = VALID_NY_STYLES.includes(cfg?.ny_style) ? cfg.ny_style : "champagne_gold";
  return {
    winter_christmas_enabled: activeTheme === "winter_christmas",
    new_year_enabled: activeTheme === "new_year",
    active_seasonal_theme: activeTheme,
    snowfall: Boolean(cfg.snowfall),
    snow_intensity: snowIntensity,
    snow_calibration: normalizeSnowCalibration(cfg.snow_calibration, null, snowIntensity),
    fairy_lights: Boolean(cfg.fairy_lights),
    santa_hat_logo: Boolean(cfg.santa_hat_logo),
    footer_scene: Boolean(cfg.footer_scene),
    snowman_mascot: Boolean(cfg.snowman_mascot),
    winter_wear_filter: Boolean(cfg.winter_wear_filter),
    festive_accents: Boolean(cfg.festive_accents),
    visitor_toggle: Boolean(cfg.visitor_toggle),
    ny_confetti_sparkles: cfg.ny_confetti_sparkles !== false,
    ny_snow_enabled: cfg.ny_snow_enabled !== false,
    ny_snow_pct: Math.min(100, Math.max(0, Math.round(Number(cfg.ny_snow_pct ?? 45) || 0))),
    ny_daily_schedule: normalizeNyDailySchedule(cfg.ny_daily_schedule),
    ny_intensity: nyIntensity,
    ny_style: nyStyle,
    ny_calibration: normalizeNyCalibration(cfg.ny_calibration, null, nyIntensity),
    ny_gala_lights: cfg.ny_gala_lights !== false,
    ny_logo_crown: cfg.ny_logo_crown !== false,
    ny_footer_scene: cfg.ny_footer_scene !== false,
    ny_mascot: cfg.ny_mascot !== false,
    ny_party_wear_filter: cfg.ny_party_wear_filter !== false,
    ny_festive_accents: cfg.ny_festive_accents !== false,
    ny_visitor_toggle: cfg.ny_visitor_toggle !== false,
    end_at_ms: Number(cfg.end_at_ms || 0) || 0,
  };
}

function areObjectsEqual(a, b) {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return a === b;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  return keysA.every((k) => a[k] === b[k]);
}

function areConfigsEqual(a, b) {
  const x = pickWritableFields(a || DEFAULT_ENV_CONFIG);
  const y = pickWritableFields(b || DEFAULT_ENV_CONFIG);
  return Object.keys(x).every((k) => {
    if (k === "snow_calibration" || k === "ny_calibration") {
      return areObjectsEqual(x[k], y[k]);
    }
    if (k === "ny_daily_schedule") {
      return JSON.stringify(x[k]) === JSON.stringify(y[k]);
    }
    return x[k] === y[k];
  });
}

function formatIst(value) {
  if (!value) return "Not updated yet";
  let ms = 0;
  if (typeof value === "number") ms = value;
  else if (typeof value?.toMillis === "function") ms = value.toMillis();
  else if (typeof value?.toDate === "function") ms = value.toDate().getTime();
  else if (typeof value === "object" && Number.isFinite(value.seconds)) ms = value.seconds * 1000;
  else if (typeof value === "string") ms = Date.parse(value) || 0;
  if (!ms) return "Not updated yet";
  return new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
}

function msToIstInput(ms) {
  if (!ms) return "";
  const d = new Date(ms + 5.5 * 3600000);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 16);
}

function istInputToMs(val) {
  if (!val) return 0;
  const parsed = Date.parse(`${val}:00+05:30`);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function ToggleSwitch({ checked, disabled, onClick, label, size = "md" }) {
  const isSm = size === "sm";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-45 ${
        isSm ? "h-6 w-11" : "h-7 w-12"
      }`}
      style={{
        backgroundColor: checked ? "var(--accent)" : "var(--bg-surface-2)",
        borderColor: checked ? "var(--accent)" : "var(--border-strong)",
      }}
    >
      <span
        className={`inline-block transform rounded-full bg-white shadow-sm transition-transform ${
          isSm ? "h-4 w-4" : "h-5 w-5"
        } ${checked ? "translate-x-6" : "translate-x-1"}`}
      />
    </button>
  );
}

const END_DATE_PRESETS = [
  { id: "+3d", label: "+3d" },
  { id: "+7d", label: "+7d" },
  { id: "jan2", label: "Jan 2" },
  { id: "jan5", label: "Jan 5" },
  { id: "jan10", label: "Jan 10" },
];

function buildIstPreset(presetId, nowMs = Date.now()) {
  const istOffsetMs = 5.5 * 3600000;
  const nowIst = new Date(nowMs + istOffsetMs);
  const pad = (n) => String(n).padStart(2, "0");
  const fmt = (y, m, d) => `${y}-${pad(m)}-${pad(d)}T23:59`;

  if (presetId === "+3d" || presetId === "+7d") {
    const addDays = presetId === "+3d" ? 3 : 7;
    const target = new Date(nowIst.getTime() + addDays * 86400000);
    const input = fmt(target.getUTCFullYear(), target.getUTCMonth() + 1, target.getUTCDate());
    return { input, ms: istInputToMs(input) };
  }

  const dayMap = { jan2: 2, jan5: 5, jan10: 10 };
  if (dayMap[presetId]) {
    const targetDay = dayMap[presetId];
    let year = nowIst.getUTCFullYear();
    let input = fmt(year, 1, targetDay);
    let ms = istInputToMs(input);
    if (ms <= nowMs) {
      year += 1;
      input = fmt(year, 1, targetDay);
      ms = istInputToMs(input);
    }
    return { input, ms };
  }

  return { input: "", ms: 0 };
}

function formatIstFull(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function AutoEndDateModal({
  open,
  pending,
  value,
  saving,
  onChange,
  onClose,
  onConfirm,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, saving, onClose]);

  if (!open || !pending) return null;

  const parsedMs = istInputToMs(value);
  const validation = validateFestiveEndDate(true, parsedMs);
  const isSetDateOnly = pending.kind === "set_date_only";
  const presets = END_DATE_PRESETS.map((p) => ({
    ...p,
    ...buildIstPreset(p.id),
  }));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="andes-end-date-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--bg-overlay)", backdropFilter: "blur(8px)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="console-bento w-full max-w-md overflow-hidden p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span
              className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border"
              style={{
                backgroundColor: "var(--sem-amber-bg)",
                borderColor: "var(--sem-amber-bd)",
                color: "var(--sem-amber-fg)",
              }}
            >
              <FiCalendar size={16} />
            </span>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3
                  id="andes-end-date-modal-title"
                  className="font-display text-[15px] font-semibold text-[var(--text-primary)]"
                >
                  {pending.title || "Set Production Auto-End Date"}
                </h3>
                <span
                  className="inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-tight"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  ANDES-THEME-001
                </span>
              </div>
              <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">
                {pending.description ||
                  "Production themes require a future auto-end date (IST) so overlays never stay stuck live."}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close modal"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-45"
          >
            <FiX size={14} />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div className="space-y-2">
            <span className="block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Quick Presets (23:59 IST)
            </span>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => {
                const selected = value === p.input;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={saving}
                    onClick={() => onChange(p.input)}
                    className={`rounded-full border px-3 py-1.5 text-[11.5px] font-semibold transition-all disabled:opacity-45 ${
                      selected
                        ? "border-[var(--accent)] bg-[var(--accent)] text-white shadow-[var(--accent-glow)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="andes-modal-end-date-input"
              className="block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]"
            >
              Custom Date &amp; Time (IST)
            </label>
            <input
              id="andes-modal-end-date-input"
              type="datetime-local"
              value={value}
              disabled={saving}
              onChange={(e) => onChange(e.target.value)}
              className="console-input tabular"
              aria-label="Custom festive auto-end date and time in IST"
            />
            {validation.ok ? (
              <p className="flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: "var(--sem-emerald-fg)" }}>
                <FiCheck size={12} className="shrink-0" />
                <span>Auto-ends on {formatIstFull(parsedMs)} IST</span>
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: "var(--sem-amber-fg)" }}>
                <FiAlertCircle size={12} className="shrink-0" />
                <span>{validation.error}</span>
              </p>
            )}
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-4">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="console-btn-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || !validation.ok}
            onClick={() => onConfirm(parsedMs)}
            className="console-btn-primary"
          >
            {saving
              ? "Saving…"
              : isSetDateOnly
              ? "Save End Date"
              : "Save Date & Activate Theme"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AdminWebsiteEnhancements() {
  const { client, logout, hasAdminPermissions } = useHostelAuth();
  const { notify } = useConsoleNotice();
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const [tab, setTab] = useState("production"); // production | mobile | preview
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState("");
  const [configs, setConfigs] = useState({
    production: { ...DEFAULT_ENV_CONFIG, updatedAt: null, updatedBy: "" },
    preview: { ...DEFAULT_ENV_CONFIG, updatedAt: null, updatedBy: "" },
  });

  // Mobile app home_config states
  const [mobileFestive, setMobileFestive] = useState(DEFAULT_MOBILE_FESTIVE);
  const [mobileHeader, setMobileHeader] = useState(DEFAULT_MOBILE_HEADER);
  const [festBanner, setFestBanner] = useState(DEFAULT_BANNER);
  const [scratchCard, setScratchCard] = useState(DEFAULT_SCRATCH);
  const [particleInput, setParticleInput] = useState("");
  const [stickerInput, setStickerInput] = useState("");

  // Automation schedule state
  const [schedule, setSchedule] = useState(DEFAULT_SCHEDULE);
  const [schedStartInput, setSchedStartInput] = useState("");
  const [schedEndInput, setSchedEndInput] = useState("");

  // Interactive Auto-End Date Modal state
  const [pendingActivation, setPendingActivation] = useState(null);
  const [modalEndInput, setModalEndInput] = useState("");

  const isDevAdmin = isDeveloperWithAdminAccess(client);
  const canEditProduction = useMemo(() => isStrictAdminUser(client) || Boolean(hasAdminPermissions), [client, hasAdminPermissions]);
  const canEditPreview = isDevAdmin;
  const canEditActiveEnv = tab === "preview" ? canEditPreview : canEditProduction;

  const openEndDateModal = (pending) => {
    const currentProdMs = Number(configs.production.end_at_ms || istInputToMs(schedEndInput) || schedule.endAtMs || 0);
    const currentValid = validateFestiveEndDate(true, currentProdMs).ok;
    const prefill = currentValid ? msToIstInput(currentProdMs) : buildIstPreset("+7d").input;
    setModalEndInput(prefill);
    setPendingActivation(pending);
  };

  const { config: sharedStoreCfg, loaded: sharedStoreCfgLoaded, error: sharedStoreCfgErr } = useStoreConfig();

  useEffect(() => {
    if (!sharedStoreCfgLoaded) return;
    if (sharedStoreCfgErr) {
      notify.error(sharedStoreCfgErr, {
        code: "ANDES-FS-500",
        title: "Could not load live theme settings",
        action: "website_enhancements_snapshot",
      });
      setLoading(false);
      return;
    }
    const data = sharedStoreCfg || {};
    const raw = data.website_enhancements;
    setConfigs({
      production: normalizeEnvConfig(raw?.production, raw),
      preview: normalizeEnvConfig(raw?.preview, raw?.production || raw),
    });
    if (data.festive_schedule && typeof data.festive_schedule === "object") {
      const s = { ...DEFAULT_SCHEDULE, ...data.festive_schedule };
      setSchedule(s);
      setSchedStartInput(msToIstInput(s.startAtMs));
      setSchedEndInput(msToIstInput(s.endAtMs));
    }
    setLoading(false);
  }, [sharedStoreCfg, sharedStoreCfgLoaded, sharedStoreCfgErr, notify]);

  useEffect(() => {
    const u2 = onSnapshot(doc(db, "home_config", "layout"), (snap) => {
      if (!snap.exists()) return;
      const d = snap.data() || {};
      const f = d.theme?.festive;
      if (f && typeof f === "object") {
        setMobileFestive({
          ...DEFAULT_MOBILE_FESTIVE,
          ...f,
          particles: Array.isArray(f.particles) ? f.particles : DEFAULT_MOBILE_FESTIVE.particles,
          stickers: Array.isArray(f.stickers) ? f.stickers : DEFAULT_MOBILE_FESTIVE.stickers,
        });
      }
      if (d.header && typeof d.header === "object") {
        setMobileHeader({ ...DEFAULT_MOBILE_HEADER, ...d.header });
      }
    }, () => {});

    const u3 = onSnapshot(doc(db, "home_config", "festBanner"), (snap) => {
      if (!snap.exists()) return;
      const d = snap.data() || {};
      setFestBanner({
        visible: d.visible === true,
        title: d.title ?? DEFAULT_BANNER.title,
        titleHighlight: d.titleHighlight ?? DEFAULT_BANNER.titleHighlight,
        ctaText: d.ctaText ?? DEFAULT_BANNER.ctaText,
      });
    }, () => {});

    const u4 = onSnapshot(doc(db, "home_config", "scratchCard"), (snap) => {
      if (!snap.exists()) return;
      const d = snap.data() || {};
      setScratchCard({
        enabled: d.enabled === true,
        title: d.title ?? DEFAULT_SCRATCH.title,
        subtitle: d.subtitle ?? DEFAULT_SCRATCH.subtitle,
      });
    }, () => {});

    return () => { u2(); u3(); u4(); };
  }, []);

  const actorEmail = String(client?.email || "").trim();
  const actorName = String(client?.name || client?.displayName || actorEmail.split("@")[0] || "Admin").trim();

  const saveProductionEndDateOnly = async (chosenMs) => {
    if (!canEditProduction) {
      notify.error("Admin permissions required to update Production end date.", {
        code: "ANDES-FS-403",
        title: "Permission required",
        action: "website_enhancements_end_date",
      });
      return false;
    }
    const check = validateFestiveEndDate(true, chosenMs);
    if (!check.ok) {
      notify.warn("Set a valid future end date", {
        code: "ANDES-THEME-001",
        message: check.error,
      });
      return false;
    }
    const nowMs = Date.now();
    const clean = { ...pickWritableFields(configs.production), end_at_ms: chosenMs };
    setSavingKey("prod_end_date");
    try {
      await setDoc(
        doc(db, "store_settings", "config"),
        {
          website_enhancements: {
            production: {
              ...clean,
              updated_at: serverTimestamp(),
              updated_at_ms: nowMs,
              updated_by_email: actorEmail,
              updated_by_name: actorName,
            },
          },
          festive_schedule: { endAtMs: chosenMs },
        },
        { merge: true }
      );
      setConfigs((prev) => ({
        ...prev,
        production: { ...prev.production, end_at_ms: chosenMs, updatedAt: nowMs, updatedBy: actorName || actorEmail },
      }));
      setSchedule((prev) => ({ ...prev, endAtMs: chosenMs }));
      setSchedEndInput(msToIstInput(chosenMs));
      await logStaffActivity({
        action: "website_enhancements_end_date_update",
        portal: "b2b",
        category: "settings",
        role: client?.role || "",
        emailOverride: actorEmail,
        nameOverride: actorName,
        details: `Updated Production festive auto-end date to ${formatIstFull(chosenMs)} IST`,
        metadata: { environment: "production", end_at_ms: chosenMs },
      });
      notify.success("Auto-End Date saved", {
        message: `Production theme will auto-end on ${formatIstFull(chosenMs)} IST.`,
      });
      return true;
    } catch (err) {
      notify.error(err, {
        code: err?.code === "permission-denied" ? "ANDES-FS-403" : "ANDES-FS-500",
        title: "Could not save Auto-End Date",
        action: "website_enhancements_end_date",
      });
      return false;
    } finally {
      setSavingKey("");
    }
  };

  const saveEnvState = async (
    targetEnv,
    nextFields,
    { changeKey, summary, actionName = "website_enhancements_update", overrideEndMs = 0 }
  ) => {
    if (savingKey) return false;
    if (targetEnv === "preview" && !canEditPreview) {
      notify.error("Developer role + Admin permissions required for Preview.", {
        code: "ANDES-THEME-403",
        title: "Preview access restricted",
        action: "website_enhancements_preview_guard",
      });
      return false;
    }
    if (targetEnv === "production" && !canEditProduction) {
      notify.error("Admin permissions required to edit Production settings.", {
        code: "ANDES-FS-403",
        title: "Permission required",
        action: "website_enhancements_prod_guard",
      });
      return false;
    }
    const prevSnapshot = configs[targetEnv];
    const clean = pickWritableFields(nextFields);
    const turningOnTheme =
      (prevSnapshot?.active_seasonal_theme === "none" || !prevSnapshot?.active_seasonal_theme) &&
      clean.active_seasonal_theme !== "none";
    const switchingBetweenThemes =
      String(changeKey || "").startsWith("theme_") && clean.active_seasonal_theme !== "none";
    const syncingToProd = changeKey === "sync_preview_to_prod" && clean.active_seasonal_theme !== "none";

    // Preview theme switching is completely unlocked; enforce Auto-End Date for Production ONLY.
    let syncedProdEndMs = 0;
    if (targetEnv === "production" && (turningOnTheme || switchingBetweenThemes || syncingToProd)) {
      const effectiveEndMs = Number(
        overrideEndMs || clean.end_at_ms || istInputToMs(schedEndInput) || schedule.endAtMs || 0
      );
      const check = validateFestiveEndDate(true, effectiveEndMs);
      if (!check.ok) {
        const pending = {
          kind: "env",
          title: `Activate ${THEME_LABELS[clean.active_seasonal_theme] || "Theme"} on Production`,
          description: `Choose when ${ENV_META.production.domain} should automatically turn off ${THEME_LABELS[clean.active_seasonal_theme] || "this festive theme"}.`,
          targetEnv,
          nextFields: clean,
          changeKey,
          summary,
          actionName,
        };
        openEndDateModal(pending);
        notify.warn("Auto-End Date required for Production", {
          code: "ANDES-THEME-001",
          message: check.error,
          cta: { label: "Set End Date", onClick: () => openEndDateModal(pending) },
        });
        return false;
      }
      clean.end_at_ms = effectiveEndMs;
      if (overrideEndMs) syncedProdEndMs = overrideEndMs;
    }

    const nowMs = Date.now();
    const payload = { ...clean, updated_at: serverTimestamp(), updated_at_ms: nowMs, updated_by_email: actorEmail, updated_by_name: actorName };
    const writeBody = targetEnv === "production"
      ? {
          winter_christmas_enabled: clean.winter_christmas_enabled,
          new_year_enabled: clean.new_year_enabled,
          active_seasonal_theme: clean.active_seasonal_theme,
          production: payload,
        }
      : { preview: payload };
    setSavingKey(changeKey);
    setConfigs((prev) => ({ ...prev, [targetEnv]: { ...clean, updatedAt: nowMs, updatedBy: actorName || actorEmail } }));
    try {
      const docPayload = { website_enhancements: writeBody };
      if (syncedProdEndMs) {
        docPayload.festive_schedule = { endAtMs: syncedProdEndMs };
      }
      await setDoc(doc(db, "store_settings", "config"), docPayload, { merge: true });
      if (syncedProdEndMs) {
        setSchedule((prev) => ({ ...prev, endAtMs: syncedProdEndMs }));
        setSchedEndInput(msToIstInput(syncedProdEndMs));
      }
      await logStaffActivity({ action: actionName, portal: "b2b", category: "settings", role: client?.role || "", emailOverride: actorEmail, nameOverride: actorName, details: summary, metadata: { environment: targetEnv, changeKey, ...clean } });
      notify.success(summary, syncedProdEndMs ? { message: `Auto-end date set to ${formatIstFull(syncedProdEndMs)} IST.` } : undefined);
      return true;
    } catch (err) {
      setConfigs((prev) => ({ ...prev, [targetEnv]: prevSnapshot }));
      const isDenied = err?.code === "permission-denied";
      notify.error(err, {
        code: isDenied ? (targetEnv === "preview" ? "ANDES-THEME-403" : "ANDES-FS-403") : "ANDES-FS-500",
        title: isDenied
          ? targetEnv === "preview"
            ? "Developer role + Admin permissions required for Preview."
            : "Admin permissions required."
          : "Could not save theme change.",
        action: actionName,
      });
      return false;
    } finally {
      setSavingKey("");
    }
  };

  const saveMobileLayout = async (patch, summary, key = "mobile_layout") => {
    if (!canEditProduction) return;
    setSavingKey(key);
    try {
      await setDoc(doc(db, "home_config", "layout"), { ...patch, updatedAt: serverTimestamp() }, { merge: true });
      await logStaffActivity({ action: "mobile_home_config_update", portal: "b2b", category: "settings", role: client?.role || "", emailOverride: actorEmail, nameOverride: actorName, details: summary });
      notify.success(summary);
    } catch (err) {
      notify.error(err, {
        code: err?.code === "permission-denied" ? "ANDES-FS-403" : "ANDES-FS-500",
        title: err?.code === "permission-denied" ? "Admin permissions required to edit mobile app themes." : "Could not save mobile app theme.",
        action: "mobile_home_config_update",
      });
    } finally {
      setSavingKey("");
    }
  };

  const saveBanner = async (e) => {
    e?.preventDefault();
    if (!canEditProduction) return;
    setSavingKey("fest_banner");
    try {
      await setDoc(doc(db, "home_config", "festBanner"), {
        visible: Boolean(festBanner.visible),
        title: String(festBanner.title || "").trim(),
        titleHighlight: String(festBanner.titleHighlight || "").trim(),
        ctaText: String(festBanner.ctaText || "").trim(),
      }, { merge: true });
      await logStaffActivity({ action: "mobile_fest_banner_update", portal: "b2b", category: "settings", role: client?.role || "", emailOverride: actorEmail, nameOverride: actorName, details: `Updated mobile Fest Banner (visible: ${festBanner.visible})` });
      notify.success("Mobile Fest Banner updated live.");
    } catch (err) {
      notify.error(err, {
        code: err?.code === "permission-denied" ? "ANDES-FS-403" : "ANDES-FS-500",
        title: "Could not save Fest Banner.",
        action: "mobile_fest_banner_update",
      });
    } finally {
      setSavingKey("");
    }
  };

  const saveScratch = async (e) => {
    e?.preventDefault();
    if (!canEditProduction) return;
    setSavingKey("scratch_card");
    try {
      await setDoc(doc(db, "home_config", "scratchCard"), {
        enabled: Boolean(scratchCard.enabled),
        title: String(scratchCard.title || "").trim(),
        subtitle: String(scratchCard.subtitle || "").trim(),
      }, { merge: true });
      await logStaffActivity({ action: "mobile_scratch_card_update", portal: "b2b", category: "settings", role: client?.role || "", emailOverride: actorEmail, nameOverride: actorName, details: `Updated Scratch & Win (enabled: ${scratchCard.enabled})` });
      notify.success("Mobile Scratch & Win updated live.");
    } catch (err) {
      notify.error(err, {
        code: err?.code === "permission-denied" ? "ANDES-FS-403" : "ANDES-FS-500",
        title: "Could not save Scratch & Win.",
        action: "mobile_scratch_card_update",
      });
    } finally {
      setSavingKey("");
    }
  };

  const prodThemeOn = configs.production.active_seasonal_theme !== "none";
  const previewThemeOn = configs.preview.active_seasonal_theme !== "none";
  const allPlatformsOn = prodThemeOn && Boolean(mobileFestive.enabled);

  const handleOneSwitchAll = async (overrideEndMs = 0) => {
    if (!canEditProduction || savingKey) return false;
    const nextOn = overrideEndMs ? true : !allPlatformsOn;
    const preferredTheme = configs.production.active_seasonal_theme === "new_year" ? "new_year" : "winter_christmas";
    const nextTheme = nextOn ? preferredTheme : "none";
    const effectiveEndMs = Number(
      overrideEndMs || configs.production.end_at_ms || istInputToMs(schedEndInput) || schedule.endAtMs || 0
    );
    if (nextOn) {
      const check = validateFestiveEndDate(true, effectiveEndMs);
      if (!check.ok) {
        const pending = {
          kind: "one_switch",
          title: "Turn ON All Platforms",
          description: "Pick an auto-end date (IST) before enabling festive themes across Website Production and Mobile App.",
        };
        openEndDateModal(pending);
        notify.warn("Auto-End Date required for Production", {
          code: "ANDES-THEME-001",
          message: check.error,
          cta: { label: "Set End Date", onClick: () => openEndDateModal(pending) },
        });
        return false;
      }
    }
    setSavingKey("all_switch");
    try {
      const docPayload = {
        website_enhancements: {
          winter_christmas_enabled: nextTheme === "winter_christmas",
          new_year_enabled: nextTheme === "new_year",
          active_seasonal_theme: nextTheme,
          production: { ...pickWritableFields(configs.production), winter_christmas_enabled: nextTheme === "winter_christmas", new_year_enabled: nextTheme === "new_year", active_seasonal_theme: nextTheme, ...(nextOn ? { end_at_ms: effectiveEndMs } : {}), updated_at: serverTimestamp(), updated_at_ms: Date.now(), updated_by_email: actorEmail, updated_by_name: actorName },
        },
        ...(nextOn && overrideEndMs ? { festive_schedule: { endAtMs: effectiveEndMs } } : {}),
      };
      await Promise.all([
        setDoc(doc(db, "store_settings", "config"), docPayload, { merge: true }),
        setDoc(doc(db, "home_config", "layout"), {
          theme: { festive: { enabled: nextOn } },
          updatedAt: serverTimestamp(),
        }, { merge: true }),
      ]);
      if (nextOn && overrideEndMs) {
        setSchedule((prev) => ({ ...prev, endAtMs: effectiveEndMs }));
        setSchedEndInput(msToIstInput(effectiveEndMs));
        setConfigs((prev) => ({ ...prev, production: { ...prev.production, end_at_ms: effectiveEndMs } }));
      }
      setMobileFestive((prev) => ({ ...prev, enabled: nextOn }));
      await logStaffActivity({ action: "all_platforms_festive_switch", portal: "b2b", category: "settings", role: client?.role || "", emailOverride: actorEmail, nameOverride: actorName, details: `Turned ${nextOn ? "ON" : "OFF"} festive themes across Website & Mobile App` });
      if (nextOn) {
        notify.success("Turned ON festive themes across Website & Mobile App.", {
          message: `Auto-end date: ${formatIstFull(effectiveEndMs)} IST.`,
        });
      } else {
        notify.info("Turned OFF festive themes across Website & Mobile App.");
      }
      return true;
    } catch (err) {
      notify.error(err, {
        code: err?.code === "permission-denied" ? "ANDES-FS-403" : "ANDES-FS-500",
        title: "Could not toggle all platforms.",
        action: "all_platforms_festive_switch",
      });
      return false;
    } finally {
      setSavingKey("");
    }
  };

  const applyPresetAll = async (presetKey, overrideEndMs = 0) => {
    if (!canEditProduction || savingKey) return false;
    if (presetKey === "off") {
      setSavingKey("preset_off");
      try {
        await Promise.all([
          setDoc(doc(db, "store_settings", "config"), {
            website_enhancements: {
              winter_christmas_enabled: false,
              new_year_enabled: false,
              active_seasonal_theme: "none",
              production: { ...pickWritableFields(configs.production), winter_christmas_enabled: false, new_year_enabled: false, active_seasonal_theme: "none", updated_at: serverTimestamp(), updated_at_ms: Date.now(), updated_by_email: actorEmail, updated_by_name: actorName },
            },
          }, { merge: true }),
          setDoc(doc(db, "home_config", "layout"), { theme: { festive: { enabled: false } }, updatedAt: serverTimestamp() }, { merge: true }),
          setDoc(doc(db, "home_config", "festBanner"), { visible: false }, { merge: true }),
        ]);
        setMobileFestive((p) => ({ ...p, enabled: false }));
        setFestBanner((b) => ({ ...b, visible: false }));
        notify.info("Turned off all festive overlays across Website & Mobile App.");
        return true;
      } catch (err) {
        notify.error(err, {
          code: err?.code === "permission-denied" ? "ANDES-FS-403" : "ANDES-FS-500",
          title: "Could not turn off festive themes.",
          action: "festive_preset_off",
        });
        return false;
      } finally {
        setSavingKey("");
      }
    }
    const preset = MOBILE_PRESETS[presetKey];
    if (!preset) return false;
    const effectiveEndMs = Number(
      overrideEndMs || configs.production.end_at_ms || istInputToMs(schedEndInput) || schedule.endAtMs || 0
    );
    const check = validateFestiveEndDate(true, effectiveEndMs);
    if (!check.ok) {
      const pending = {
        kind: "preset",
        presetKey,
        title: `Activate ${preset.label} Preset`,
        description: `Choose an auto-end date (IST) before applying the ${preset.label} preset${preset.websiteOn ? " across Website Production & Mobile App" : " on Mobile App"}.`,
      };
      openEndDateModal(pending);
      notify.warn("Auto-End Date required for preset", {
        code: "ANDES-THEME-001",
        message: check.error,
        cta: { label: "Set End Date", onClick: () => openEndDateModal(pending) },
      });
      return false;
    }
    setSavingKey(`preset_${presetKey}`);
    const targetWebTheme = preset.websiteTheme || "winter_christmas";
    try {
      const webPayload = {
        ...(preset.websiteOn
          ? {
              website_enhancements: {
                winter_christmas_enabled: targetWebTheme === "winter_christmas",
                new_year_enabled: targetWebTheme === "new_year",
                active_seasonal_theme: targetWebTheme,
                production: { ...pickWritableFields(configs.production), winter_christmas_enabled: targetWebTheme === "winter_christmas", new_year_enabled: targetWebTheme === "new_year", active_seasonal_theme: targetWebTheme, end_at_ms: effectiveEndMs, updated_at: serverTimestamp(), updated_at_ms: Date.now(), updated_by_email: actorEmail, updated_by_name: actorName },
              },
            }
          : {}),
        ...(overrideEndMs ? { festive_schedule: { endAtMs: effectiveEndMs } } : {}),
      };
      await Promise.all([
        setDoc(doc(db, "home_config", "layout"), { theme: { festive: preset.festive }, updatedAt: serverTimestamp() }, { merge: true }),
        ...(Object.keys(webPayload).length > 0
          ? [setDoc(doc(db, "store_settings", "config"), webPayload, { merge: true })]
          : []),
      ]);
      if (overrideEndMs) {
        setSchedule((prev) => ({ ...prev, endAtMs: effectiveEndMs }));
        setSchedEndInput(msToIstInput(effectiveEndMs));
        setConfigs((prev) => ({ ...prev, production: { ...prev.production, end_at_ms: effectiveEndMs } }));
      }
      setMobileFestive(preset.festive);
      await logStaffActivity({ action: "festive_preset_applied", portal: "b2b", category: "settings", role: client?.role || "", emailOverride: actorEmail, nameOverride: actorName, details: `Applied ${preset.label} preset${preset.websiteOn ? " (Website + Mobile)" : " (Mobile App)"}` });
      notify.success(`Applied ${preset.label} preset${preset.websiteOn ? " across Website & Mobile App" : " on Mobile App"}.`, {
        message: `Auto-end date: ${formatIstFull(effectiveEndMs)} IST.`,
      });
      return true;
    } catch (err) {
      notify.error(err, {
        code: err?.code === "permission-denied" ? "ANDES-FS-403" : "ANDES-FS-500",
        title: "Could not apply preset.",
        action: "festive_preset_applied",
      });
      return false;
    } finally {
      setSavingKey("");
    }
  };

  const saveSchedule = async (e, overrideEndMs = 0) => {
    e?.preventDefault();
    if (!canEditProduction) return false;
    const endMs = Number(overrideEndMs || istInputToMs(schedEndInput));
    if (schedule.enabled) {
      const check = validateFestiveEndDate(true, endMs);
      if (!check.ok) {
        const pending = {
          kind: "schedule",
          title: "Set Auto-Schedule End Date",
          description: "Choose a future end date (IST) before enabling the festive auto-schedule.",
        };
        openEndDateModal(pending);
        notify.warn("Auto-End Date required for schedule", {
          code: "ANDES-THEME-001",
          message: check.error,
          cta: { label: "Set End Date", onClick: () => openEndDateModal(pending) },
        });
        return false;
      }
    }
    const payload = {
      enabled: Boolean(schedule.enabled),
      startAtMs: istInputToMs(schedStartInput),
      endAtMs: endMs,
      autoTurnOff: Boolean(schedule.autoTurnOff),
      syncWebsite: Boolean(schedule.syncWebsite),
      syncMobile: Boolean(schedule.syncMobile),
      syncBanner: Boolean(schedule.syncBanner),
      mobilePreset: schedule.mobilePreset || "christmas",
      lastState: "",
      updatedAtMs: Date.now(),
      updatedBy: actorName || actorEmail,
    };
    setSavingKey("schedule");
    try {
      await setDoc(doc(db, "store_settings", "config"), { festive_schedule: payload }, { merge: true });
      if (overrideEndMs) {
        setSchedule((prev) => ({ ...prev, endAtMs: overrideEndMs }));
        setSchedEndInput(msToIstInput(overrideEndMs));
        setConfigs((prev) => ({ ...prev, production: { ...prev.production, end_at_ms: overrideEndMs } }));
      }
      await logStaffActivity({ action: "festive_schedule_saved", portal: "b2b", category: "settings", role: client?.role || "", emailOverride: actorEmail, nameOverride: actorName, details: `Saved festive auto-schedule (enabled: ${payload.enabled}, preset: ${payload.mobilePreset})` });
      notify.success(payload.enabled ? "Auto-schedule saved! Syncs automatically every 15 minutes." : "Auto-schedule paused.");
      return true;
    } catch (err) {
      notify.error(err, {
        code: err?.code === "permission-denied" ? "ANDES-FS-403" : "ANDES-FS-500",
        title: "Could not save auto-schedule.",
        action: "festive_schedule_saved",
      });
      return false;
    } finally {
      setSavingKey("");
    }
  };

  const handleConfirmEndDateModal = async (chosenMs) => {
    if (!pendingActivation) return;
    const action = pendingActivation;
    let ok = false;
    if (action.kind === "set_date_only") {
      ok = await saveProductionEndDateOnly(chosenMs);
    } else if (action.kind === "env") {
      ok = await saveEnvState(action.targetEnv, { ...action.nextFields, end_at_ms: chosenMs }, {
        changeKey: action.changeKey,
        summary: action.summary,
        actionName: action.actionName,
        overrideEndMs: chosenMs,
      });
    } else if (action.kind === "one_switch") {
      ok = await handleOneSwitchAll(chosenMs);
    } else if (action.kind === "preset") {
      ok = await applyPresetAll(action.presetKey, chosenMs);
    } else if (action.kind === "schedule") {
      ok = await saveSchedule(null, chosenMs);
    }
    if (ok) {
      setPendingActivation(null);
    }
  };

  const activeEnv = tab === "preview" ? "preview" : "production";
  const activeMeta = ENV_META[activeEnv];
  const activeConfig = configs[activeEnv];
  const activeTheme = activeConfig.active_seasonal_theme || (activeConfig.winter_christmas_enabled ? "winter_christmas" : "none");
  const isWinterActive = activeTheme === "winter_christmas";
  const isNewYearActive = activeTheme === "new_year";
  const activeEffectsList = isNewYearActive ? NEW_YEAR_EFFECT_OPTIONS : EFFECT_OPTIONS;
  const isDirtyVsDefault = !areConfigsEqual(
    activeConfig,
    {
      ...DEFAULT_ENV_CONFIG,
      active_seasonal_theme: activeTheme,
      winter_christmas_enabled: isWinterActive,
      new_year_enabled: isNewYearActive,
    }
  );
  const previewDiffersFromProd = !areConfigsEqual(configs.preview, configs.production);
  const labelCls = "mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]";

  const prodEndMs = Number(configs.production.end_at_ms || schedule.endAtMs || 0);
  const prodEndCheck = prodThemeOn ? validateFestiveEndDate(true, prodEndMs) : { ok: true };
  const hasEndDateWarning = !prodEndCheck.ok;

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar activeTab="websiteEnhancements" user={client} onLogout={logout} isMobileOpen={isMobileOpen} setIsMobileOpen={setIsMobileOpen} />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-24 lg:pb-12 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Website & App Themes"
          subtitle="Control Website snow, New Year 2027, Mobile App festive overlays, banners, and auto-schedules from one place."
          hideStoreSwitcher
          onMenuClick={() => setIsMobileOpen(true)}
          actions={
            <StatusPill
              tone={allPlatformsOn ? "emerald" : "slate"}
              label={allPlatformsOn ? "All ON" : "Custom"}
              size="xs"
            />
          }
        />

        {/* Hairline Environment & One-Switch Hero Band */}
        <section className="console-band console-hero-aura hairline-t">
          <div className="mx-auto max-w-6xl space-y-4 px-4 py-4 lg:px-6 lg:py-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                    One-Switch All Platforms
                  </h2>
                  <StatusPill
                    tone={prodThemeOn ? (configs.production.active_seasonal_theme === "new_year" ? "amber" : "emerald") : "slate"}
                    label={`Web: ${THEME_LABELS[configs.production.active_seasonal_theme] || "OFF"}`}
                    size="xs"
                  />
                  <StatusPill
                    tone={mobileFestive.enabled ? "blue" : "slate"}
                    label={`App: ${mobileFestive.enabled ? "ON" : "OFF"}`}
                    size="xs"
                  />
                  <StatusPill
                    tone={previewThemeOn ? (configs.preview.active_seasonal_theme === "new_year" ? "amber" : "violet") : "slate"}
                    label={`Preview: ${THEME_LABELS[configs.preview.active_seasonal_theme] || "OFF"}`}
                    size="xs"
                  />
                </div>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Flip Production website and Mobile App festive mode on or off together, or apply a 1-click festival preset.
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="text-[12px] font-semibold text-[var(--text-primary)]">{allPlatformsOn ? "All ON" : "Off / Mixed"}</span>
                <ToggleSwitch checked={allPlatformsOn} disabled={loading || Boolean(savingKey) || !canEditProduction} onClick={() => handleOneSwitchAll()} label="Toggle festive mode across all platforms" />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-[var(--border-hairline)] pt-3">
              <label className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Production Auto-End Date (IST)
              </label>
              <input
                type="datetime-local"
                value={schedEndInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setSchedEndInput(val);
                  const ms = istInputToMs(val);
                  setConfigs((prev) => ({
                    ...prev,
                    production: { ...prev.production, end_at_ms: ms },
                  }));
                }}
                disabled={!canEditProduction}
                className="console-input tabular w-auto py-1.5 px-3 text-[12px]"
                aria-label="Production festive auto-end date and time"
              />
              <span className="text-[11.5px] text-[var(--text-muted)]">
                Required for Production &amp; presets only. Preview switches are unrestricted.
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-3">
              <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Presets</span>
              {Object.entries(MOBILE_PRESETS).map(([k, p]) => (
                <button
                  key={k}
                  type="button"
                  disabled={Boolean(savingKey) || !canEditProduction}
                  onClick={() => applyPresetAll(k)}
                  className="console-btn-secondary h-7 rounded-full px-3 text-[11.5px]"
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                disabled={Boolean(savingKey) || !canEditProduction}
                onClick={() => applyPresetAll("off")}
                className="rounded-full border px-3 py-1 text-[11.5px] font-semibold transition-colors disabled:opacity-45"
                style={{
                  backgroundColor: "var(--sem-rose-bg)",
                  borderColor: "var(--sem-rose-bd)",
                  color: "var(--sem-rose-fg)",
                }}
              >
                Turn All Off
              </button>
            </div>
          </div>
        </section>

        {/* Hairline Production / Mobile / Preview Switcher Bar */}
        <section className="console-band px-4 py-2.5 lg:px-6">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <SlidingTabs
              layoutId="website-env-tabs"
              activeId={tab}
              onChange={(k) => setTab(k)}
              tabs={[
                { id: "production", label: "Production", icon: !canEditProduction ? FiLock : undefined },
                { id: "mobile", label: "Mobile App", icon: !canEditProduction ? FiLock : FiSmartphone },
                { id: "preview", label: "Preview", icon: !canEditPreview ? FiLock : undefined },
              ]}
            />

            {(tab === "production" || tab === "preview") && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-muted)]">
                <a href={activeMeta.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)] hover:text-[var(--accent-ink)]">
                  <span>{activeMeta.domain}</span>
                  <FiExternalLink size={11} />
                </a>
                <span>·</span>
                <span>{activeMeta.accessLabel}</span>
                <span>·</span>
                <span className="tabular">Updated {formatIst(activeConfig.updatedAt)}{activeConfig.updatedBy ? ` by ${activeConfig.updatedBy}` : ""}</span>
                {isDevAdmin && tab === "preview" && previewDiffersFromProd && (
                  <button
                    type="button"
                    disabled={Boolean(savingKey)}
                    onClick={() => saveEnvState("production", configs.preview, { changeKey: "sync_preview_to_prod", actionName: "website_enhancements_sync_to_prod", summary: "Copied Preview settings to andes.co.in" })}
                    className="console-btn-secondary h-7 px-2.5 text-[11px]"
                  >
                    <FiCopy size={11} /> Copy Preview to Production
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-5 lg:px-6">
          {hasEndDateWarning && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[12.5px] font-medium"
              style={{
                backgroundColor: "var(--sem-amber-bg)",
                borderColor: "var(--sem-amber-bd)",
                color: "var(--sem-amber-fg)",
              }}
            >
              <div className="flex flex-wrap items-center gap-2.5">
                <FiAlertCircle size={15} className="shrink-0" />
                <span
                  className="inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-bold tracking-tight"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  ANDES-THEME-001
                </span>
                <span>
                  Production theme is active without a valid future end date: {prodEndCheck.error}
                </span>
              </div>
              {canEditProduction && (
                <button
                  type="button"
                  disabled={Boolean(savingKey)}
                  onClick={() =>
                    openEndDateModal({
                      kind: "set_date_only",
                      title: "Set Production Auto-End Date",
                      description: `Choose a valid future end date (IST) so ${ENV_META.production.domain} automatically disables the active festive theme.`,
                    })
                  }
                  className="console-btn-primary h-8 shrink-0 px-3 text-[11.5px]"
                >
                  <FiCalendar size={12} /> Set End Date
                </button>
              )}
            </div>
          )}

          {!canEditActiveEnv && (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3.5 py-2.5 text-[12px] font-medium text-[var(--text-secondary)]">
              <FiLock size={13} className="shrink-0 text-[var(--text-muted)]" />
              <span>
                {tab === "preview"
                  ? "Developer role with Admin permissions required to edit Preview settings. Viewing read-only."
                  : "Admin permissions required to edit live settings. Viewing read-only."}
              </span>
            </div>
          )}

          {/* TAB 1 & 3: Website Production / Preview */}
          {(tab === "production" || tab === "preview") && (
            <div className="space-y-4">
              <section className="console-card divide-y divide-[var(--border-hairline)] overflow-hidden">
                <div className="space-y-4 p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border"
                        style={
                          isNewYearActive
                            ? { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }
                            : isWinterActive
                              ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent-ink)" }
                              : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-muted)" }
                        }
                      >
                        {isNewYearActive ? <FiStar size={16} /> : <FaSnowflake size={16} />}
                      </span>
                      <div className="min-w-0">
                        <h2 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                          Active Seasonal Theme ({activeMeta.domain})
                        </h2>
                        <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                          {isNewYearActive
                            ? "New Year 2027 Midnight Champagne & Gold theme active. Individual toggles are saved separately from Winter."
                            : isWinterActive
                            ? "Winter / Christmas theme active. Seasonal snowfall, lights, logo hat, footer scene, and catalog filter."
                            : "No seasonal theme active. Standard clean Andes storefront look is shown."}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* 3-way Theme Selector */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {[
                      { key: "none", label: "Off (Standard)", desc: "Clean default site", icon: FiX, tone: "slate" },
                      { key: "winter_christmas", label: "Winter / Christmas", desc: "Snowfall, lights & sleigh", icon: FaSnowflake, tone: "blue" },
                      { key: "new_year", label: "New Year 2027", desc: "Champagne gold & fireworks", icon: FiStar, tone: "amber", badge: tab === "production" ? "Preview first" : "Live on preview" },
                    ].map((opt) => {
                      const Icon = opt.icon;
                      const selected = activeTheme === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          disabled={loading || Boolean(savingKey) || !canEditActiveEnv}
                          onClick={() => {
                            if (selected) return;
                            saveEnvState(
                              activeEnv,
                              {
                                ...activeConfig,
                                active_seasonal_theme: opt.key,
                                winter_christmas_enabled: opt.key === "winter_christmas",
                                new_year_enabled: opt.key === "new_year",
                              },
                              {
                                changeKey: `theme_${opt.key}`,
                                summary: `Switched ${activeMeta.domain} theme to ${opt.label}`,
                              }
                            );
                          }}
                          className="flex items-start gap-2.5 rounded-xl border p-3.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-50"
                          style={
                            selected
                              ? opt.tone === "amber"
                                ? {
                                    backgroundColor: "var(--sem-amber-bg)",
                                    borderColor: "var(--sem-amber-bd)",
                                  }
                                : opt.tone === "blue"
                                  ? {
                                      backgroundColor: "var(--accent-soft)",
                                      borderColor: "var(--accent-border)",
                                    }
                                  : {
                                      backgroundColor: "var(--bg-surface-2)",
                                      borderColor: "var(--border-strong)",
                                    }
                              : {
                                  backgroundColor: "var(--bg-surface)",
                                  borderColor: "var(--border-hairline)",
                                }
                          }
                        >
                          <span
                            className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border"
                            style={
                              selected
                                ? opt.tone === "amber"
                                  ? { backgroundColor: "#d97706", borderColor: "transparent", color: "#ffffff" }
                                  : opt.tone === "blue"
                                    ? { backgroundColor: "var(--accent)", borderColor: "transparent", color: "#ffffff" }
                                    : { backgroundColor: "var(--text-primary)", borderColor: "transparent", color: "var(--bg-surface)" }
                                : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-muted)" }
                            }
                          >
                            <Icon size={13} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">{opt.label}</span>
                              {opt.badge && (
                                <StatusPill tone={tab === "production" ? "amber" : "violet"} label={opt.badge} size="xs" />
                              )}
                            </span>
                            <span className="mt-0.5 block text-[11.5px] text-[var(--text-secondary)]">{opt.desc}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* New Year Visual Style Selector */}
                  {isNewYearActive && (
                    <div className="space-y-2.5 border-t border-[var(--border-hairline)] pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                          New Year Visual Style
                        </p>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Updates lights, confetti, icons, 3D globe &amp; fireworks live
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        {NEW_YEAR_STYLE_OPTIONS.map((st) => {
                          const currentStyle = activeConfig.ny_style || "champagne_gold";
                          const selected = currentStyle === st.key;
                          return (
                            <button
                              key={st.key}
                              type="button"
                              disabled={loading || Boolean(savingKey) || !canEditActiveEnv}
                              onClick={() => {
                                if (selected) return;
                                saveEnvState(
                                  activeEnv,
                                  { ...activeConfig, ny_style: st.key },
                                  {
                                    changeKey: `ny_style_${st.key}`,
                                    summary: `Switched New Year visual style to ${st.label} on ${activeMeta.domain}`,
                                  }
                                );
                              }}
                              className="flex flex-col gap-1.5 rounded-xl border p-3.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-50"
                              style={
                                selected
                                  ? {
                                      backgroundColor: "var(--accent-soft)",
                                      borderColor: "var(--accent-border)",
                                    }
                                  : {
                                      backgroundColor: "var(--bg-surface)",
                                      borderColor: "var(--border-hairline)",
                                    }
                              }
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1" data-preserve-theme="true">
                                  {st.swatches.map((hex) => (
                                    <span
                                      key={hex}
                                      className="h-3.5 w-3.5 rounded-full border border-black/15"
                                      style={{ backgroundColor: hex }}
                                    />
                                  ))}
                                </div>
                                {selected && <StatusPill tone="blue" label="Active" size="xs" />}
                              </div>
                              <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">{st.label}</span>
                              <span className="text-[11px] leading-snug text-[var(--text-secondary)]">{st.desc}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {activeTheme !== "none" ? activeEffectsList.map((opt) => {
                  const checked = Boolean(activeConfig[opt.key]);
                  const isIntensityRow = opt.key === "snowfall" || opt.key === "ny_confetti_sparkles";
                  const intensityField = opt.key === "ny_confetti_sparkles" ? "ny_intensity" : "snow_intensity";
                  const intensityLevels = opt.key === "ny_confetti_sparkles" ? VALID_NY_INTENSITIES : VALID_INTENSITIES;
                  return (
                    <div key={opt.key} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">{opt.label}</p>
                        <p className="text-[12px] text-[var(--text-secondary)]">{opt.description}</p>
                      </div>
                      <div className="flex items-center justify-between gap-3 sm:justify-end">
                        {isIntensityRow && checked && (
                          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5">
                            {intensityLevels.map((level) => {
                              const activeLvl = activeConfig[intensityField] === level;
                              return (
                                <button
                                  key={level}
                                  type="button"
                                  disabled={loading || Boolean(savingKey) || !canEditActiveEnv}
                                  onClick={() => {
                                    const calField = opt.key === "ny_confetti_sparkles" ? "ny_calibration" : "snow_calibration";
                                    const presetCal = opt.key === "ny_confetti_sparkles"
                                      ? { ...NY_CALIBRATION_PRESETS[level] }
                                      : { ...SNOW_CALIBRATION_PRESETS[level] };
                                    saveEnvState(
                                      activeEnv,
                                      { ...activeConfig, [intensityField]: level, [calField]: presetCal },
                                      { changeKey: intensityField, summary: `Set ${opt.key === "ny_confetti_sparkles" ? "New Year sparkle" : "snow"} intensity to ${level} on ${activeMeta.domain}` }
                                    );
                                  }}
                                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                                    activeLvl
                                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)]"
                                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                  }`}
                                >
                                  {level}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <ToggleSwitch
                          size="sm"
                          checked={checked}
                          disabled={loading || Boolean(savingKey) || !canEditActiveEnv}
                          onClick={() => saveEnvState(activeEnv, { ...activeConfig, [opt.key]: !checked }, { changeKey: opt.key, summary: `${!checked ? "Enabled" : "Disabled"} ${opt.label} on ${activeMeta.domain}` })}
                          label={opt.label}
                        />
                      </div>
                    </div>
                  );
                }) : (
                  <div className="px-5 py-5 text-[12px] text-[var(--text-secondary)] sm:px-6">
                    Choose Winter / Christmas or New Year 2027 above to customize individual effects.
                  </div>
                )}

                {canEditActiveEnv && isDirtyVsDefault && (
                  <div className="flex items-center justify-between bg-[var(--bg-surface-2)] px-5 py-3 sm:px-6">
                    <span className="text-[11.5px] text-[var(--text-muted)]">Changes apply on reload or tab focus.</span>
                    <button
                      type="button"
                      disabled={Boolean(savingKey)}
                      onClick={() => saveEnvState(activeEnv, { ...DEFAULT_ENV_CONFIG, active_seasonal_theme: activeTheme, winter_christmas_enabled: isWinterActive, new_year_enabled: isNewYearActive }, { changeKey: "reset_defaults", summary: `Reset ${THEME_LABELS[activeTheme] || "theme"} effect settings on ${activeMeta.domain}` })}
                      className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <FiRotateCcw size={11} /> Reset effects to defaults
                    </button>
                  </div>
                )}
              </section>

              <ParticleCalibrationPanel
                activeTheme={activeTheme}
                nyStyle={activeConfig.ny_style || "champagne_gold"}
                domain={activeMeta.domain}
                savedSnow={activeConfig.snow_calibration}
                savedNy={activeConfig.ny_calibration}
                savedNySnowEnabled={activeConfig.ny_snow_enabled !== false}
                savedNySnowPct={activeConfig.ny_snow_pct ?? 45}
                savedDailySchedule={activeConfig.ny_daily_schedule}
                canEdit={canEditActiveEnv}
                saving={Boolean(savingKey)}
                onSave={(modeKey, nextCal, matchedPreset) => {
                  const isSnowCal = modeKey === "snow";
                  const calField = isSnowCal ? "snow_calibration" : "ny_calibration";
                  const intField = isSnowCal ? "snow_intensity" : "ny_intensity";
                  const patch = {
                    ...activeConfig,
                    [calField]: nextCal,
                    ...(matchedPreset ? { [intField]: matchedPreset } : {}),
                  };
                  const detail = isSnowCal
                    ? `Calibrated snowflakes (${nextCal.count} desktop / ${nextCal.mobile_count} mobile, ${nextCal.speed}x speed) on ${activeMeta.domain}`
                    : `Calibrated confetti (${nextCal.confetti_count} desktop / ${nextCal.mobile_confetti_count} mobile / ${nextCal.bubbles_count} bubbles) on ${activeMeta.domain}`;
                  saveEnvState(activeEnv, patch, {
                    changeKey: calField,
                    actionName: "website_particle_calibration_update",
                    summary: detail,
                  });
                }}
                onSaveSchedule={({ ny_snow_pct, ny_daily_schedule }) => {
                  const patch = {
                    ...activeConfig,
                    ny_snow_pct,
                    ny_daily_schedule,
                  };
                  const detail = ny_daily_schedule.enabled
                    ? `Enabled Daily Snow -> NY ramp (${ny_daily_schedule.days.length} days) on ${activeMeta.domain}`
                    : `Set manual New Year snow blend to ${ny_snow_pct}% on ${activeMeta.domain}`;
                  saveEnvState(activeEnv, patch, {
                    changeKey: "ny_daily_schedule",
                    actionName: "website_ny_daily_schedule_update",
                    summary: detail,
                  });
                }}
              />
            </div>
          )}

          {/* TAB 2: Mobile App home_config */}
          {tab === "mobile" && (
            <div className="grid gap-5 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-8">
                {/* Festive Overlay */}
                <section className="console-card space-y-4 p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="grid h-9 w-9 place-items-center rounded-xl border"
                        style={{
                          backgroundColor: "var(--accent-soft)",
                          borderColor: "var(--accent-border)",
                          color: "var(--accent-ink)",
                        }}
                      >
                        <FiSmartphone size={16} />
                      </span>
                      <div>
                        <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">Festive Overlay (home_config/layout)</h2>
                        <p className="text-[11.5px] text-[var(--text-muted)]">Controls particles, greeting pill, and corner stickers on the customer mobile app.</p>
                      </div>
                    </div>
                    <ToggleSwitch checked={Boolean(mobileFestive.enabled)} disabled={!canEditProduction} onClick={() => setMobileFestive((f) => ({ ...f, enabled: !f.enabled }))} label="Toggle mobile festive overlay" />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Greeting Text</label>
                      <input className="console-input" disabled={!canEditProduction} value={mobileFestive.greeting || ""} onChange={(e) => setMobileFestive((f) => ({ ...f, greeting: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Greeting BG Color (Hex / ARGB)</label>
                      <input className="console-input font-mono" disabled={!canEditProduction} value={mobileFestive.greetingBg || "#33FFFFFF"} onChange={(e) => setMobileFestive((f) => ({ ...f, greetingBg: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Greeting Text Color</label>
                      <input className="console-input font-mono" disabled={!canEditProduction} value={mobileFestive.greetingColor || "#FFFFFF"} onChange={(e) => setMobileFestive((f) => ({ ...f, greetingColor: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Particle Count ({mobileFestive.count})</label>
                      <input type="range" min="4" max="40" step="1" disabled={!canEditProduction} value={mobileFestive.count ?? 16} onChange={(e) => setMobileFestive((f) => ({ ...f, count: Number(e.target.value) }))} className="w-full accent-[var(--accent)]" />
                    </div>
                    <div>
                      <label className={labelCls}>Fall Speed ({mobileFestive.speed})</label>
                      <input type="range" min="0.3" max="2.0" step="0.05" disabled={!canEditProduction} value={mobileFestive.speed ?? 0.7} onChange={(e) => setMobileFestive((f) => ({ ...f, speed: Number(e.target.value) }))} className="w-full accent-[var(--accent)]" />
                    </div>
                    <div>
                      <label className={labelCls}>Sticker Count ({mobileFestive.stickerCount ?? 4})</label>
                      <input type="range" min="0" max="8" step="1" disabled={!canEditProduction} value={mobileFestive.stickerCount ?? 4} onChange={(e) => setMobileFestive((f) => ({ ...f, stickerCount: Number(e.target.value) }))} className="w-full accent-[var(--accent)]" />
                    </div>
                    <div>
                      <label className={labelCls}>Sticker Size ({mobileFestive.stickerSize ?? 56}px)</label>
                      <input type="range" min="24" max="96" step="2" disabled={!canEditProduction} value={mobileFestive.stickerSize ?? 56} onChange={(e) => setMobileFestive((f) => ({ ...f, stickerSize: Number(e.target.value) }))} className="w-full accent-[var(--accent)]" />
                    </div>
                  </div>

                  {/* Particles & Stickers */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Particles</label>
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {(mobileFestive.particles || []).map((p, i) => (
                          <button
                            key={`${p}-${i}`}
                            type="button"
                            onClick={() => canEditProduction && setMobileFestive((f) => ({ ...f, particles: f.particles.filter((_, idx) => idx !== i) }))}
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-0.5 text-sm"
                          >
                            {p} <FiX size={10} className="text-[var(--text-muted)]" />
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-1.5">
                        <input className="console-input" placeholder="Add emoji (e.g. ❄️)" disabled={!canEditProduction} value={particleInput} onChange={(e) => setParticleInput(e.target.value)} />
                        <button
                          type="button"
                          disabled={!canEditProduction || !particleInput.trim()}
                          onClick={() => { setMobileFestive((f) => ({ ...f, particles: [...(f.particles || []), particleInput.trim()] })); setParticleInput(""); }}
                          className="console-btn-secondary px-3"
                        >
                          <FiPlus size={14} />
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className={labelCls}>Corner Stickers</label>
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {(mobileFestive.stickers || []).map((p, i) => (
                          <button
                            key={`${p}-${i}`}
                            type="button"
                            onClick={() => canEditProduction && setMobileFestive((f) => ({ ...f, stickers: f.stickers.filter((_, idx) => idx !== i) }))}
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-0.5 text-sm"
                          >
                            {p} <FiX size={10} className="text-[var(--text-muted)]" />
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-1.5">
                        <input className="console-input" placeholder="Add emoji (e.g. 🎄)" disabled={!canEditProduction} value={stickerInput} onChange={(e) => setStickerInput(e.target.value)} />
                        <button
                          type="button"
                          disabled={!canEditProduction || !stickerInput.trim()}
                          onClick={() => { setMobileFestive((f) => ({ ...f, stickers: [...(f.stickers || []), stickerInput.trim()] })); setStickerInput(""); }}
                          className="console-btn-secondary px-3"
                        >
                          <FiPlus size={14} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {canEditProduction && (
                    <button
                      type="button"
                      disabled={Boolean(savingKey)}
                      onClick={() => saveMobileLayout({ theme: { festive: mobileFestive } }, `Saved mobile festive overlay (${mobileFestive.enabled ? "ON" : "OFF"})`, "mobile_festive")}
                      className="console-btn-primary"
                    >
                      {savingKey === "mobile_festive" ? "Saving…" : "Save Mobile Festive Overlay"}
                    </button>
                  )}
                </section>

                {/* App Header */}
                <section className="console-card space-y-3 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">App Header &amp; Logo</h2>
                    {canEditProduction && (
                      <div className="flex gap-1.5">
                        <button type="button" onClick={() => setMobileHeader((h) => ({ ...h, logoUrl: CHRISTMAS_LOGO_URL }))} className="console-btn-secondary h-7 px-2.5 text-[11px]">Use Christmas Logo</button>
                        <button type="button" onClick={() => setMobileHeader((h) => ({ ...h, logoUrl: "" }))} className="console-btn-secondary h-7 px-2.5 text-[11px]">Default Logo</button>
                      </div>
                    )}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Brand Text</label>
                      <input className="console-input" disabled={!canEditProduction} value={mobileHeader.brandText || ""} onChange={(e) => setMobileHeader((h) => ({ ...h, brandText: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Tagline</label>
                      <input className="console-input" disabled={!canEditProduction} value={mobileHeader.tagline || ""} onChange={(e) => setMobileHeader((h) => ({ ...h, tagline: e.target.value }))} />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Header Logo URL (blank = default)</label>
                      <input className="console-input" disabled={!canEditProduction} value={mobileHeader.logoUrl || ""} onChange={(e) => setMobileHeader((h) => ({ ...h, logoUrl: e.target.value }))} />
                    </div>
                  </div>
                  {canEditProduction && (
                    <button
                      type="button"
                      disabled={Boolean(savingKey)}
                      onClick={() => saveMobileLayout({ header: mobileHeader }, "Updated mobile app header & logo", "mobile_header")}
                      className="console-btn-primary"
                    >
                      Save App Header
                    </button>
                  )}
                </section>

                {/* Banner & Scratch Card */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <form onSubmit={saveBanner} className="console-card space-y-3 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">Fest Banner</h2>
                      <ToggleSwitch size="sm" checked={Boolean(festBanner.visible)} disabled={!canEditProduction} onClick={() => setFestBanner((b) => ({ ...b, visible: !b.visible }))} label="Toggle fest banner" />
                    </div>
                    <input className="console-input" disabled={!canEditProduction} placeholder="Title (e.g. FRESHNESS)" value={festBanner.title} onChange={(e) => setFestBanner((b) => ({ ...b, title: e.target.value }))} />
                    <input className="console-input" disabled={!canEditProduction} placeholder="Highlight (e.g. FEST)" value={festBanner.titleHighlight} onChange={(e) => setFestBanner((b) => ({ ...b, titleHighlight: e.target.value }))} />
                    <input className="console-input" disabled={!canEditProduction} placeholder="CTA text" value={festBanner.ctaText} onChange={(e) => setFestBanner((b) => ({ ...b, ctaText: e.target.value }))} />
                    {canEditProduction && <button type="submit" disabled={Boolean(savingKey)} className="console-btn-primary">Save Banner</button>}
                  </form>

                  <form onSubmit={saveScratch} className="console-card space-y-3 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">Scratch &amp; Win</h2>
                      <ToggleSwitch size="sm" checked={Boolean(scratchCard.enabled)} disabled={!canEditProduction} onClick={() => setScratchCard((s) => ({ ...s, enabled: !s.enabled }))} label="Toggle scratch card" />
                    </div>
                    <input className="console-input" disabled={!canEditProduction} placeholder="Title" value={scratchCard.title} onChange={(e) => setScratchCard((s) => ({ ...s, title: e.target.value }))} />
                    <input className="console-input" disabled={!canEditProduction} placeholder="Subtitle" value={scratchCard.subtitle} onChange={(e) => setScratchCard((s) => ({ ...s, subtitle: e.target.value }))} />
                    {canEditProduction && <button type="submit" disabled={Boolean(savingKey)} className="console-btn-primary">Save Scratch Card</button>}
                  </form>
                </div>
              </div>

              {/* Live Mobile Header Preview (preserve customer blue gradient) */}
              <aside className="lg:col-span-4">
                <div
                  data-preserve-theme="true"
                  className="sticky top-20 space-y-4 rounded-2xl border border-[#065FA3]/40 bg-gradient-to-b from-[#0A89E6] to-[#065FA3] p-5 text-white shadow-[var(--shadow-lg)]"
                >
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/75">App Header Preview</p>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      {mobileHeader.logoUrl ? (
                        <img src={mobileHeader.logoUrl} alt="Logo" className="h-9 w-9 rounded-xl bg-white/95 p-0.5 object-contain" />
                      ) : (
                        <div className="grid h-9 w-9 place-items-center rounded-xl bg-white/20 font-black">A</div>
                      )}
                      <div>
                        <p className="text-sm font-extrabold leading-tight">{mobileHeader.brandText || "Andes"}</p>
                        <p className="text-[11px] text-white/80">{mobileHeader.tagline || "Laundry made easy"}</p>
                      </div>
                    </div>
                  </div>
                  {mobileFestive.enabled && mobileFestive.greeting && (
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/20 px-3 py-1 text-xs font-bold">
                      <span>{mobileFestive.greeting}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between border-t border-white/15 pt-2.5 text-xl">
                    <span>{(mobileFestive.particles || []).join(" ")}</span>
                    <span className="text-xs font-medium text-white/80">{mobileFestive.enabled ? `${mobileFestive.count} particles` : "Overlay OFF"}</span>
                  </div>
                  <div className="flex items-center gap-2 text-2xl">
                    {(mobileFestive.stickers || []).slice(0, mobileFestive.stickerCount ?? 4).map((s, i) => <span key={i}>{s}</span>)}
                  </div>
                </div>
              </aside>
            </div>
          )}

          {/* Auto-Schedule Automation Card */}
          <form onSubmit={saveSchedule} className="console-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="grid h-9 w-9 place-items-center rounded-xl border"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <FiCalendar size={16} />
                </span>
                <div>
                  <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">Auto-Schedule Automation (IST)</h2>
                  <p className="text-[12px] text-[var(--text-secondary)]">Automatically turns festive themes ON when the window starts and OFF when it ends (checks every 15 min).</p>
                </div>
              </div>
              <ToggleSwitch checked={Boolean(schedule.enabled)} disabled={!canEditProduction} onClick={() => setSchedule((s) => ({ ...s, enabled: !s.enabled }))} label="Enable festive auto-schedule" />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className={labelCls}>Start Date &amp; Time (IST)</label>
                <input type="datetime-local" className="console-input tabular" disabled={!canEditProduction} value={schedStartInput} onChange={(e) => setSchedStartInput(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>End Date &amp; Time (IST)</label>
                <input type="datetime-local" className="console-input tabular" disabled={!canEditProduction} value={schedEndInput} onChange={(e) => setSchedEndInput(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Mobile Festival Preset</label>
                <select className="console-input" disabled={!canEditProduction} value={schedule.mobilePreset || "christmas"} onChange={(e) => setSchedule((s) => ({ ...s, mobilePreset: e.target.value }))}>
                  {Object.entries(MOBILE_PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-[12px] font-medium text-[var(--text-primary)]">
              <label className="inline-flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-[var(--accent)]" disabled={!canEditProduction} checked={schedule.syncWebsite !== false} onChange={(e) => setSchedule((s) => ({ ...s, syncWebsite: e.target.checked }))} /> Sync Website</label>
              <label className="inline-flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-[var(--accent)]" disabled={!canEditProduction} checked={schedule.syncMobile !== false} onChange={(e) => setSchedule((s) => ({ ...s, syncMobile: e.target.checked }))} /> Sync Mobile App</label>
              <label className="inline-flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-[var(--accent)]" disabled={!canEditProduction} checked={Boolean(schedule.syncBanner)} onChange={(e) => setSchedule((s) => ({ ...s, syncBanner: e.target.checked }))} /> Hide Fest Banner on End</label>
              <label className="inline-flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-[var(--accent)]" disabled={!canEditProduction} checked={schedule.autoTurnOff !== false} onChange={(e) => setSchedule((s) => ({ ...s, autoTurnOff: e.target.checked }))} /> Auto turn off at end</label>
            </div>

            {canEditProduction && (
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
                <span className="text-[11.5px] text-[var(--text-muted)]">
                  {schedule.lastState ? `Last sync state: ${schedule.lastState}` : "No scheduled run yet"}
                </span>
                <button type="submit" disabled={Boolean(savingKey)} className="console-btn-primary">
                  {savingKey === "schedule" ? "Saving…" : "Save Auto-Schedule"}
                </button>
              </div>
            )}
          </form>

          {/* Compact Upcoming Seasons */}
          <section className="space-y-2.5">
            <h2 className="px-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Upcoming Seasons</h2>
            <div className="console-card divide-y divide-[var(--border-hairline)] overflow-hidden">
              {UPCOMING_THEMES.map((theme) => {
                const Icon = theme.icon;
                return (
                  <div key={theme.key} className="flex items-center justify-between gap-3 px-5 py-3 opacity-80 sm:px-6">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-muted)]">
                        <Icon size={14} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]">{theme.name}</p>
                        <p className="text-[11.5px] text-[var(--text-muted)]">{theme.window}</p>
                      </div>
                    </div>
                    <StatusPill tone="slate" label="Coming soon" size="xs" />
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </main>
      <AutoEndDateModal
        open={Boolean(pendingActivation)}
        pending={pendingActivation}
        value={modalEndInput}
        saving={Boolean(savingKey)}
        onChange={setModalEndInput}
        onClose={() => !savingKey && setPendingActivation(null)}
        onConfirm={handleConfirmEndDateModal}
      />
    </div>
  );
}
