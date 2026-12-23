import { useEffect, useMemo, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  FiAlertCircle,
  FiCheck,
  FiCloudRain,
  FiCopy,
  FiExternalLink,
  FiLock,
  FiMenu,
  FiRotateCcw,
  FiStar,
  FiSun,
  FiZap,
} from "react-icons/fi";
import { FaSnowflake } from "react-icons/fa6";
import AdminSidebar from "../components/Layout/AdminSidebar";
import { isSuperAdminEmail } from "../config/adminTabs";
import { useHostelAuth } from "../context/HostelAuthContext";
import { db } from "../firebase";
import { logStaffActivity } from "../utils/staffActivityLog";

const DEFAULT_ENV_CONFIG = {
  winter_christmas_enabled: true,
  active_seasonal_theme: "winter_christmas",
  snowfall: true,
  snow_intensity: "normal",
  fairy_lights: true,
  santa_hat_logo: true,
  footer_scene: true,
  snowman_mascot: true,
  winter_wear_filter: true,
  festive_accents: true,
  visitor_toggle: true,
};

const VALID_INTENSITIES = ["gentle", "normal", "blizzard"];

const EFFECT_OPTIONS = [
  {
    key: "snowfall",
    label: "Falling Snow & Card Pile-Up",
    description: "Drifting flakes across pages with settled snow caps on cards and pills.",
  },
  {
    key: "fairy_lights",
    label: "Top Fairy Lights",
    description: "Static lights draped beneath the top navigation bar.",
  },
  {
    key: "santa_hat_logo",
    label: "Santa-Hat Logo & Sky Sleigh",
    description: "Festive logo cap and 10-click sleigh fly-by Easter egg.",
  },
  {
    key: "footer_scene",
    label: "Footer Winter Scene",
    description: "Snowbank, pine trees, reindeer, parked sleigh, and Season's Greetings.",
  },
  {
    key: "snowman_mascot",
    label: "Snowman Mascot",
    description: "Waving snowman on Contact Us and the Shreya chat welcome bubble.",
  },
  {
    key: "winter_wear_filter",
    label: "Winter Wear Filter",
    description: "Seasonal category pill for coats, sweaters, and blankets on Services.",
  },
  {
    key: "festive_accents",
    label: "Festive Accents & Special Screens",
    description: "Hero winter badge, Alpine watermark, snow-globe 404, and order sparkles.",
  },
  {
    key: "visitor_toggle",
    label: "Visitor Pause Button",
    description: "Allow visitors to pause snow locally with the corner snowflake button.",
  },
];

const UPCOMING_THEMES = [
  { key: "new_year", name: "New Year's Eve", window: "Dec 31 to Jan 2", icon: FiStar },
  { key: "holi", name: "Holi: Festival of Colors", window: "March", icon: FiZap },
  { key: "monsoon", name: "Monsoon: Rainy Pune", window: "June to September", icon: FiCloudRain },
  { key: "diwali", name: "Diwali: Festival of Lights", window: "October to November", icon: FiStar },
  { key: "summer_fresh", name: "Summer Fresh", window: "April to May", icon: FiSun },
];

const ENV_META = {
  production: {
    key: "production",
    label: "Production",
    domain: "andes.co.in",
    url: "https://andes.co.in",
    accessLabel: "Admins & Developers",
    activeDot: "bg-emerald-500",
  },
  preview: {
    key: "preview",
    label: "Preview",
    domain: "preview.andes.co.in",
    url: "https://preview.andes.co.in",
    accessLabel: "Developer role only",
    activeDot: "bg-sky-500",
  },
};

function parseBool(primary, fallback, defVal = true) {
  if (typeof primary === "boolean") return primary;
  if (typeof fallback === "boolean") return fallback;
  return defVal;
}

function normalizeEnvConfig(node, fallbackNode = null) {
  const src = node && typeof node === "object" ? node : {};
  const fb = fallbackNode && typeof fallbackNode === "object" ? fallbackNode : {};
  const activeRaw = String(src.active_seasonal_theme ?? fb.active_seasonal_theme ?? "").trim();
  const winterEnabled =
    typeof src.winter_christmas_enabled === "boolean"
      ? src.winter_christmas_enabled
      : typeof fb.winter_christmas_enabled === "boolean"
        ? fb.winter_christmas_enabled
        : activeRaw
          ? activeRaw !== "none"
          : true;
  const rawIntensity = String(src.snow_intensity ?? fb.snow_intensity ?? "normal")
    .toLowerCase()
    .trim();
  const snowIntensity = VALID_INTENSITIES.includes(rawIntensity) ? rawIntensity : "normal";

  return {
    winter_christmas_enabled: winterEnabled,
    active_seasonal_theme: activeRaw || (winterEnabled ? "winter_christmas" : "none"),
    snowfall: parseBool(src.snowfall, fb.snowfall, true),
    snow_intensity: snowIntensity,
    fairy_lights: parseBool(src.fairy_lights, fb.fairy_lights, true),
    santa_hat_logo: parseBool(src.santa_hat_logo, fb.santa_hat_logo, true),
    footer_scene: parseBool(src.footer_scene, fb.footer_scene, true),
    snowman_mascot: parseBool(src.snowman_mascot, fb.snowman_mascot, true),
    winter_wear_filter: parseBool(src.winter_wear_filter, fb.winter_wear_filter, true),
    festive_accents: parseBool(src.festive_accents, fb.festive_accents, true),
    visitor_toggle: parseBool(src.visitor_toggle, fb.visitor_toggle, true),
    updatedAt: src.updated_at_ms || src.updated_at || fb.updated_at_ms || fb.updated_at || null,
    updatedBy: String(
      src.updated_by_name || src.updated_by_email || fb.updated_by_name || fb.updated_by_email || ""
    ).trim(),
  };
}

function pickWritableFields(cfg) {
  return {
    winter_christmas_enabled: Boolean(cfg.winter_christmas_enabled),
    active_seasonal_theme: cfg.winter_christmas_enabled ? "winter_christmas" : "none",
    snowfall: Boolean(cfg.snowfall),
    snow_intensity: VALID_INTENSITIES.includes(cfg.snow_intensity) ? cfg.snow_intensity : "normal",
    fairy_lights: Boolean(cfg.fairy_lights),
    santa_hat_logo: Boolean(cfg.santa_hat_logo),
    footer_scene: Boolean(cfg.footer_scene),
    snowman_mascot: Boolean(cfg.snowman_mascot),
    winter_wear_filter: Boolean(cfg.winter_wear_filter),
    festive_accents: Boolean(cfg.festive_accents),
    visitor_toggle: Boolean(cfg.visitor_toggle),
  };
}

function areConfigsEqual(a, b) {
  const x = pickWritableFields(a || DEFAULT_ENV_CONFIG);
  const y = pickWritableFields(b || DEFAULT_ENV_CONFIG);
  return Object.keys(x).every((k) => x[k] === y[k]);
}

function formatIst(value) {
  if (!value) return "Not updated yet";
  let ms = 0;
  if (typeof value === "number") ms = value;
  else if (typeof value?.toMillis === "function") ms = value.toMillis();
  else if (typeof value?.toDate === "function") ms = value.toDate().getTime();
  else if (typeof value === "object" && Number.isFinite(value.seconds)) ms = value.seconds * 1000;
  else if (typeof value === "string") {
    const parsed = Date.parse(value);
    ms = Number.isNaN(parsed) ? 0 : parsed;
  }
  if (!ms) return "Not updated yet";
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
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
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#112d25]/30 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-45 ${
        isSm ? "h-6 w-11" : "h-7 w-12"
      } ${checked ? "border-[#112d25] bg-[#112d25]" : "border-slate-300 bg-slate-200"}`}
    >
      <span
        className={`inline-block transform rounded-full bg-white shadow-sm transition-transform ${
          isSm ? "h-4 w-4" : "h-5 w-5"
        } ${checked ? (isSm ? "translate-x-6" : "translate-x-6") : "translate-x-1"}`}
      />
    </button>
  );
}

export default function AdminWebsiteEnhancements() {
  const { client, logout, hasAdminPermissions } = useHostelAuth();
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const [env, setEnv] = useState("production");
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState("");
  const [configs, setConfigs] = useState({
    production: { ...DEFAULT_ENV_CONFIG, updatedAt: null, updatedBy: "" },
    preview: { ...DEFAULT_ENV_CONFIG, updatedAt: null, updatedBy: "" },
  });
  const [notice, setNotice] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const isDeveloper = Boolean(client?.role === "developer");
  const canEditProduction = useMemo(
    () =>
      Boolean(
        isSuperAdminEmail(client) ||
          client?.role === "admin" ||
          client?.role === "developer" ||
          hasAdminPermissions
      ),
    [client, hasAdminPermissions]
  );
  const canEditPreview = isDeveloper;
  const canEditActiveEnv = env === "preview" ? canEditPreview : canEditProduction;

  const activeMeta = ENV_META[env];
  const activeConfig = configs[env];
  const isMasterOn = Boolean(activeConfig.winter_christmas_enabled);
  const isDirtyVsDefault = !areConfigsEqual(activeConfig, DEFAULT_ENV_CONFIG);
  const previewDiffersFromProd = !areConfigsEqual(configs.preview, configs.production);

  useEffect(() => {
    const ref = doc(db, "store_settings", "config");
    const unsub = onSnapshot(
      ref,
      (snap) => {
        const data = snap.exists() ? snap.data() || {} : {};
        const raw = data.website_enhancements;
        const production = normalizeEnvConfig(raw?.production, raw);
        const preview = normalizeEnvConfig(raw?.preview, raw?.production || raw);
        setConfigs({ production, preview });
        setLoading(false);
        setErrorMsg("");
      },
      (err) => {
        console.error("Failed to read website_enhancements:", err);
        setErrorMsg("Could not load live website settings. Refresh to try again.");
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const t = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(t);
  }, [notice]);

  const saveEnvState = async (
    targetEnv,
    nextFields,
    { changeKey, summary, actionName = "website_enhancements_update" }
  ) => {
    if (savingKey) return;
    if (targetEnv === "preview" && !canEditPreview) return;
    if (targetEnv === "production" && !canEditProduction) return;

    const prevSnapshot = configs[targetEnv];
    const clean = pickWritableFields(nextFields);
    const actorEmail = String(client?.email || "").trim();
    const actorName = String(
      client?.name || client?.displayName || actorEmail.split("@")[0] || "Admin"
    ).trim();
    const nowMs = Date.now();

    const payload = {
      ...clean,
      updated_at: serverTimestamp(),
      updated_at_ms: nowMs,
      updated_by_email: actorEmail,
      updated_by_name: actorName,
    };

    const writeBody =
      targetEnv === "production"
        ? {
            winter_christmas_enabled: clean.winter_christmas_enabled,
            active_seasonal_theme: clean.active_seasonal_theme,
            production: payload,
          }
        : {
            preview: payload,
          };

    setSavingKey(changeKey);
    setErrorMsg("");
    setConfigs((prev) => ({
      ...prev,
      [targetEnv]: { ...clean, updatedAt: nowMs, updatedBy: actorName || actorEmail },
    }));

    try {
      await setDoc(
        doc(db, "store_settings", "config"),
        { website_enhancements: writeBody },
        { merge: true }
      );

      await logStaffActivity({
        action: actionName,
        portal: "b2b",
        category: "settings",
        role: client?.role || "",
        emailOverride: actorEmail,
        nameOverride: actorName,
        details: summary,
        metadata: {
          environment: targetEnv,
          changeKey,
          ...clean,
        },
      });

      setNotice(summary);
    } catch (err) {
      console.error("Failed to save website_enhancements:", err);
      setConfigs((prev) => ({ ...prev, [targetEnv]: prevSnapshot }));
      setErrorMsg(
        err?.code === "permission-denied"
          ? targetEnv === "preview"
            ? "Only accounts with the developer role can edit Preview settings."
            : "You do not have permission to edit Production website settings."
          : "Could not save that change. Check your connection and try again."
      );
    } finally {
      setSavingKey("");
    }
  };

  const handleToggleMaster = () => {
    const nextEnabled = !isMasterOn;
    saveEnvState(
      env,
      {
        ...activeConfig,
        winter_christmas_enabled: nextEnabled,
        active_seasonal_theme: nextEnabled ? "winter_christmas" : "none",
      },
      {
        changeKey: "winter_christmas_enabled",
        summary: `Turned ${nextEnabled ? "ON" : "OFF"} Winter / Christmas on ${activeMeta.domain}`,
      }
    );
  };

  const handleToggleOption = (opt) => {
    const nextVal = !activeConfig[opt.key];
    saveEnvState(
      env,
      { ...activeConfig, [opt.key]: nextVal },
      {
        changeKey: opt.key,
        summary: `${nextVal ? "Enabled" : "Disabled"} ${opt.label} on ${activeMeta.domain}`,
      }
    );
  };

  const handleSetIntensity = (level) => {
    if (activeConfig.snow_intensity === level) return;
    const label = level.charAt(0).toUpperCase() + level.slice(1);
    saveEnvState(
      env,
      { ...activeConfig, snow_intensity: level },
      {
        changeKey: "snow_intensity",
        summary: `Set snow intensity to ${label} on ${activeMeta.domain}`,
      }
    );
  };

  const handleResetDefaults = () => {
    saveEnvState(env, DEFAULT_ENV_CONFIG, {
      changeKey: "reset_defaults",
      summary: `Reset Winter / Christmas settings to defaults on ${activeMeta.domain}`,
    });
  };

  const handleCopyPreviewToProd = () => {
    if (!isDeveloper || !canEditProduction) return;
    saveEnvState("production", configs.preview, {
      changeKey: "sync_preview_to_prod",
      actionName: "website_enhancements_sync_to_prod",
      summary: "Copied Preview Winter / Christmas settings to andes.co.in",
    });
  };

  const mobileStatusText = `${env === "preview" ? "Preview" : "Prod"} ${isMasterOn ? "ON" : "OFF"}`;

  return (
    <div
      className="min-h-screen bg-[#f3f6f2] text-[#112d25]"
      style={{ fontFamily: "DM Sans, sans-serif" }}
    >
      <AdminSidebar
        activeTab="websiteEnhancements"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      {/* Sticky mobile header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#dde6df] bg-[#f3f6f2]/95 px-4 py-3 backdrop-blur-md lg:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setIsMobileOpen(true)}
            aria-label="Open menu"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#d6e0d9] bg-white text-[#112d25]"
          >
            <FiMenu size={18} />
          </button>
          <h1 className="truncate text-[16px] font-bold tracking-tight text-[#112d25]">
            Website Enhancements
          </h1>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold ${
            isMasterOn
              ? "border-emerald-200 bg-white text-[#165134]"
              : "border-slate-200 bg-white text-slate-500"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isMasterOn ? activeMeta.activeDot : "bg-slate-400"
            }`}
          />
          {mobileStatusText}
        </span>
      </header>

      <main className="px-4 pb-24 pt-5 sm:px-6 lg:pl-[242px] lg:pr-8 lg:pb-14 lg:pt-9">
        <div className="mx-auto max-w-4xl space-y-6">
          {/* Clean Top Header + Segmented Environment Switcher */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-1">
              <h1 className="hidden text-[26px] font-bold leading-tight tracking-tight text-[#112d25] lg:block">
                Website Enhancements
              </h1>
              <p className="text-sm text-[#546e64]">
                Manage seasonal visuals independently for Production and Preview.
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Website environment"
              className="grid grid-cols-2 gap-1 rounded-xl border border-[#d9e3dc] bg-white p-1 sm:inline-flex"
            >
              {["production", "preview"].map((key) => {
                const meta = ENV_META[key];
                const selected = env === key;
                const enabled = configs[key].winter_christmas_enabled;
                const locked = key === "preview" && !canEditPreview;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setEnv(key);
                      setErrorMsg("");
                    }}
                    className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                      selected
                        ? "bg-[#112d25] text-white"
                        : "text-[#4c675d] hover:bg-[#f3f6f2] hover:text-[#112d25]"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        enabled
                          ? key === "preview"
                            ? selected
                              ? "bg-sky-300"
                              : "bg-sky-500"
                            : selected
                              ? "bg-[#bceb90]"
                              : "bg-emerald-500"
                          : selected
                            ? "bg-white/40"
                            : "bg-slate-300"
                      }`}
                    />
                    <span>{meta.label}</span>
                    {locked && (
                      <FiLock
                        size={11}
                        className={selected ? "text-white/75" : "text-slate-400"}
                        aria-label="Read-only"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Feedback messages */}
          {errorMsg && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              <FiAlertCircle size={14} className="shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {notice && (
            <div className="flex items-center gap-2 rounded-xl border border-[#cde0d3] bg-white px-3.5 py-2.5 text-xs font-medium text-[#1b4a36] shadow-2xs">
              <FiCheck size={14} className="shrink-0 text-emerald-600" />
              <span>{notice}</span>
            </div>
          )}

          {/* Read-only lock line */}
          {!canEditActiveEnv && (
            <div className="flex items-center gap-2 rounded-xl border border-[#dfe8e2] bg-[#f8faf8] px-3.5 py-2.5 text-xs font-medium text-[#4d665c]">
              <FiLock size={13} className="shrink-0 text-[#5e776d]" />
              <span>
                {env === "preview"
                  ? "Developer role required to edit Preview settings. Viewing read-only."
                  : "Admin or developer role required to edit Production settings. Viewing read-only."}
              </span>
            </div>
          )}

          {/* Active Environment Context Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-0.5 text-xs text-[#546e64]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <a
                href={activeMeta.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-semibold text-[#112d25] hover:underline"
              >
                <span>{activeMeta.domain}</span>
                <FiExternalLink size={11} className="text-[#5d776d]" />
              </a>
              <span className="text-[#c5d2c9]">·</span>
              <span>{activeMeta.accessLabel}</span>
              <span className="text-[#c5d2c9]">·</span>
              <span>
                Updated {formatIst(activeConfig.updatedAt)}
                {activeConfig.updatedBy ? ` by ${activeConfig.updatedBy}` : ""}
              </span>
            </div>

            {isDeveloper && env === "preview" && previewDiffersFromProd && (
              <button
                type="button"
                disabled={Boolean(savingKey)}
                onClick={handleCopyPreviewToProd}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4dfd7] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#112d25] transition-colors hover:border-[#112d25] disabled:opacity-50"
              >
                <FiCopy size={11} />
                <span>Copy Preview to Production</span>
              </button>
            )}
          </div>

          {/* Single Clean Settings Card */}
          <section className="overflow-hidden rounded-2xl border border-[#dfe8e2] bg-white shadow-2xs divide-y divide-[#edf2ee]">
            {/* Master Row */}
            <div className="flex items-center justify-between gap-4 px-5 py-4 sm:px-6 sm:py-5">
              <div className="flex min-w-0 items-center gap-3.5">
                <span
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border transition-colors ${
                    isMasterOn
                      ? env === "preview"
                        ? "border-sky-200 bg-sky-50 text-sky-600"
                        : "border-[#cde0d3] bg-[#eef7eb] text-[#112d25]"
                      : "border-[#e2e9e4] bg-[#f7faf7] text-slate-400"
                  }`}
                >
                  <FaSnowflake size={16} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[15px] font-bold text-[#112d25]">Winter / Christmas</h2>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        isMasterOn
                          ? env === "preview"
                            ? "bg-sky-50 text-sky-700"
                            : "bg-[#eaf5e3] text-[#1b5435]"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {loading ? "Syncing" : isMasterOn ? "Live" : "Off"}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-[#5d776d]">
                    Seasonal snowfall, lights, logo hat, footer scene, and catalog filter.
                  </p>
                </div>
              </div>

              <ToggleSwitch
                checked={isMasterOn}
                disabled={loading || Boolean(savingKey) || !canEditActiveEnv}
                onClick={handleToggleMaster}
                label={`Toggle Winter / Christmas on ${activeMeta.domain}`}
              />
            </div>

            {/* Individual Options when Master is ON */}
            {isMasterOn ? (
              <>
                {EFFECT_OPTIONS.map((opt) => {
                  const checked = Boolean(activeConfig[opt.key]);
                  const isSnowRow = opt.key === "snowfall";
                  return (
                    <div
                      key={opt.key}
                      className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-6"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-[13.5px] font-semibold text-[#18372e]">{opt.label}</p>
                        <p className="text-xs text-[#657f75]">{opt.description}</p>
                      </div>

                      <div className="flex items-center justify-between gap-3 sm:justify-end">
                        {isSnowRow && checked && (
                          <div
                            role="group"
                            aria-label="Snow intensity"
                            className="inline-flex rounded-lg border border-[#dfe8e2] bg-[#f6f9f6] p-0.5"
                          >
                            {VALID_INTENSITIES.map((level) => {
                              const active = activeConfig.snow_intensity === level;
                              return (
                                <button
                                  key={level}
                                  type="button"
                                  disabled={loading || Boolean(savingKey) || !canEditActiveEnv}
                                  onClick={() => handleSetIntensity(level)}
                                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors disabled:opacity-50 ${
                                    active
                                      ? "bg-white text-[#112d25] shadow-2xs ring-1 ring-[#d8e3db]"
                                      : "text-[#5f786e] hover:text-[#112d25]"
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
                          onClick={() => handleToggleOption(opt)}
                          label={`${opt.label} on ${activeMeta.domain}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </>
            ) : (
              <div className="px-5 py-5 text-xs text-[#5d776d] sm:px-6">
                Winter / Christmas is off on {activeMeta.domain}. Turn it on above to customize individual effects.
              </div>
            )}

            {/* Subtle card footer when editable and changed */}
            {canEditActiveEnv && isDirtyVsDefault && (
              <div className="flex items-center justify-between bg-[#fafcfa] px-5 py-3 sm:px-6">
                <span className="text-[11px] text-[#657f75]">
                  Changes apply on reload or when visitors return to the tab.
                </span>
                <button
                  type="button"
                  disabled={Boolean(savingKey)}
                  onClick={handleResetDefaults}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#3f5c51] transition-colors hover:text-[#112d25] disabled:opacity-50"
                >
                  <FiRotateCcw size={11} />
                  <span>Reset to defaults</span>
                </button>
              </div>
            )}
          </section>

          {/* Compact Monochrome Upcoming Seasons */}
          <section className="space-y-2.5">
            <h2 className="px-0.5 text-xs font-bold uppercase tracking-[0.09em] text-[#557066]">
              Upcoming Seasons
            </h2>

            <div className="overflow-hidden rounded-2xl border border-[#dfe8e2] bg-white divide-y divide-[#edf2ee]">
              {UPCOMING_THEMES.map((theme) => {
                const Icon = theme.icon;
                return (
                  <div
                    key={theme.key}
                    aria-disabled="true"
                    className="flex items-center justify-between gap-3 px-5 py-3 opacity-70 sm:px-6"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[#e5ece7] bg-[#f7faf7] text-[#6a8178]">
                        <Icon size={14} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-semibold text-[#2a453c]">
                          {theme.name}
                        </p>
                        <p className="text-[11px] text-[#6b8279]">{theme.window}</p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 sm:inline-flex">
                        Coming soon
                      </span>
                      <ToggleSwitch
                        size="sm"
                        checked={false}
                        disabled
                        onClick={() => {}}
                        label={`${theme.name} (coming soon)`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
