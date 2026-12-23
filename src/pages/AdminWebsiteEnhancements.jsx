import { useEffect, useMemo, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  FiAlertCircle,
  FiCheckCircle,
  FiClock,
  FiCloudRain,
  FiExternalLink,
  FiLock,
  FiMenu,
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

const WINTER_EFFECTS = [
  "Falling snow & settled snow drifts across cards, hero, and footer",
  "Static warm fairy lights beneath the top navigation bar",
  "Santa-hat Andes logo (bubbles-only Easter egg on click)",
  "Footer pine trees, empty sleigh, Rudolph nose glow & reindeer",
  "Waving snowman cameo on Contact Us and Shreya chat",
  "Winter Wear & Blankets filter pill on the Services catalog",
  "Sleigh fly-by Easter egg, snow-globe 404 & winter order card",
  "Compact circular snowflake toggle for visitors to pause snow",
];

const UPCOMING_THEMES = [
  {
    key: "new_year",
    name: "New Year's Eve",
    window: "Dec 31 to Jan 2",
    description: "Midnight sparkle accents, subtle champagne confetti header, and fresh year greeting.",
    icon: FiStar,
    accent: "bg-amber-50 text-amber-700 border-amber-200",
  },
  {
    key: "holi",
    name: "Holi: Festival of Colors",
    window: "March",
    description: "Soft pastel gulal bursts on interactions, festive logo splash, and stain-care spotlight.",
    icon: FiZap,
    accent: "bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200",
  },
  {
    key: "monsoon",
    name: "Monsoon: Rainy Pune",
    window: "June to September",
    description: "Gentle rain streaks, umbrella mascot cameo, and express drying care reminders.",
    icon: FiCloudRain,
    accent: "bg-sky-50 text-sky-700 border-sky-200",
  },
  {
    key: "diwali",
    name: "Diwali: Festival of Lights",
    window: "October to November",
    description: "Warm diya string lights, subtle gold roof accents, and festive ethnic-wear care banner.",
    icon: FiStar,
    accent: "bg-orange-50 text-orange-700 border-orange-200",
  },
  {
    key: "summer_fresh",
    name: "Summer Fresh",
    window: "April to May",
    description: "Crisp sky and citrus accents, linen and cotton wardrobe highlights, and lighter motion.",
    icon: FiSun,
    accent: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
];

function formatIst(value) {
  if (!value) return "Not changed yet";
  let ms = 0;
  if (typeof value === "number") ms = value;
  else if (typeof value?.toMillis === "function") ms = value.toMillis();
  else if (typeof value?.toDate === "function") ms = value.toDate().getTime();
  else if (typeof value === "object" && Number.isFinite(value.seconds)) ms = value.seconds * 1000;
  else if (typeof value === "string") {
    const parsed = Date.parse(value);
    ms = Number.isNaN(parsed) ? 0 : parsed;
  }
  if (!ms) return "Not changed yet";
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function parseRemoteWinter(raw) {
  if (!raw || typeof raw !== "object") {
    return {
      winterEnabled: true,
      activeTheme: "winter_christmas",
      updatedAt: null,
      updatedBy: "",
    };
  }
  const activeRaw = String(raw.active_seasonal_theme ?? "").trim();
  const winterEnabled =
    typeof raw.winter_christmas_enabled === "boolean"
      ? raw.winter_christmas_enabled
      : activeRaw
        ? activeRaw !== "none"
        : true;
  const updatedBy = String(raw.updated_by_name || raw.updated_by_email || "").trim();
  return {
    winterEnabled,
    activeTheme: activeRaw || (winterEnabled ? "winter_christmas" : "none"),
    updatedAt: raw.updated_at_ms || raw.updated_at || null,
    updatedBy,
  };
}

export default function AdminWebsiteEnhancements() {
  const { client, logout, hasAdminPermissions } = useHostelAuth();
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [winterEnabled, setWinterEnabled] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [updatedBy, setUpdatedBy] = useState("");
  const [notice, setNotice] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");

  const canEdit = useMemo(
    () =>
      Boolean(
        hasAdminPermissions ||
          isSuperAdminEmail(client) ||
          client?.role === "admin" ||
          client?.role === "developer"
      ),
    [hasAdminPermissions, client]
  );

  useEffect(() => {
    const ref = doc(db, "store_settings", "config");
    const unsub = onSnapshot(
      ref,
      (snap) => {
        const data = snap.exists() ? snap.data() || {} : {};
        const parsed = parseRemoteWinter(data.website_enhancements);
        setWinterEnabled(parsed.winterEnabled);
        setUpdatedAt(parsed.updatedAt);
        setUpdatedBy(parsed.updatedBy);
        setLoading(false);
        setErrorMsg("");
      },
      (err) => {
        console.error("Failed to read website_enhancements:", err);
        setErrorMsg("Could not load live website settings right now. Refresh to try again.");
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const handleToggleWinter = async () => {
    if (!canEdit || saving) return;
    const nextEnabled = !winterEnabled;
    const nextTheme = nextEnabled ? "winter_christmas" : "none";
    const actorEmail = String(client?.email || "").trim();
    const actorName = String(client?.name || client?.displayName || actorEmail.split("@")[0] || "Admin").trim();
    const nowMs = Date.now();

    setSaving(true);
    setNotice(null);
    setErrorMsg("");

    try {
      await setDoc(
        doc(db, "store_settings", "config"),
        {
          website_enhancements: {
            winter_christmas_enabled: nextEnabled,
            active_seasonal_theme: nextTheme,
            updated_at: serverTimestamp(),
            updated_at_ms: nowMs,
            updated_by_email: actorEmail,
            updated_by_name: actorName,
          },
        },
        { merge: true }
      );

      setWinterEnabled(nextEnabled);
      setUpdatedAt(nowMs);
      setUpdatedBy(actorName || actorEmail);

      await logStaffActivity({
        action: "website_seasonal_theme_toggle",
        portal: "b2b",
        category: "settings",
        role: client?.role || "",
        emailOverride: actorEmail,
        nameOverride: actorName,
        details: nextEnabled
          ? "Turned ON Winter / Christmas theme for andes.co.in and preview.andes.co.in"
          : "Turned OFF Winter / Christmas theme for andes.co.in and preview.andes.co.in",
        metadata: {
          theme: "winter_christmas",
          winter_christmas_enabled: nextEnabled,
          active_seasonal_theme: nextTheme,
        },
      });

      setNotice({
        type: nextEnabled ? "on" : "off",
        text: nextEnabled
          ? "Winter / Christmas is now live. Open or refresh andes.co.in and preview.andes.co.in to see it."
          : "Winter / Christmas is now turned off. Both websites revert to the clean default look on reload or tab focus.",
      });
    } catch (err) {
      console.error("Failed to update website_enhancements:", err);
      setErrorMsg(
        err?.code === "permission-denied"
          ? "You do not have permission to change live website enhancements."
          : "Could not save that change. Check your connection and try again."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f3f6f2] text-[#112d25]" style={{ fontFamily: "DM Sans, sans-serif" }}>
      <AdminSidebar
        activeTab="websiteEnhancements"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      {/* Sticky mobile header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#dde6df] bg-[#f3f6f2]/90 px-4 py-3 backdrop-blur-md lg:hidden">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setIsMobileOpen(true)}
            aria-label="Open menu"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#d4dfd7] bg-white text-[#112d25] shadow-sm"
          >
            <FiMenu size={18} />
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-[16px] font-extrabold leading-tight tracking-tight text-[#112d25]">
              Website Enhancements
            </h1>
            <p className="truncate text-[11px] font-medium text-[#527065]">Seasonal themes & live controls</p>
          </div>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold ${
            winterEnabled
              ? "border-emerald-200 bg-[#e6f6da] text-[#164b2f]"
              : "border-slate-200 bg-white text-slate-600"
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${winterEnabled ? "bg-emerald-600" : "bg-slate-400"}`}
          />
          {winterEnabled ? "Winter ON" : "All OFF"}
        </span>
      </header>

      <main className="px-4 pb-24 pt-5 sm:px-6 lg:pl-[242px] lg:pr-8 lg:pb-12 lg:pt-8">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* Desktop header */}
          <div className="flex flex-col gap-4 rounded-2xl border border-[#dce6de] bg-white p-5 shadow-sm sm:p-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#112d25] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#bceb90]">
                  <FiStar size={11} />
                  Website
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                    winterEnabled
                      ? "border-emerald-200 bg-[#e6f6da] text-[#164b2f]"
                      : "border-slate-200 bg-slate-50 text-slate-600"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${winterEnabled ? "bg-emerald-600" : "bg-slate-400"}`}
                  />
                  {loading ? "Syncing..." : winterEnabled ? "Winter / Christmas Live" : "Default Theme Live"}
                </span>
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight text-[#112d25]">
                Website Enhancements
              </h1>
              <p className="max-w-2xl text-sm text-[#4e695f]">
                Turn seasonal themes on or off across the main customer website and preview site instantly, with no code changes or redeploys.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href="https://andes.co.in"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#d4dfd7] bg-[#f7faf7] px-3.5 py-2 text-xs font-bold text-[#112d25] transition hover:border-[#112d25] hover:bg-white"
              >
                andes.co.in
                <FiExternalLink size={12} />
              </a>
              <a
                href="https://preview.andes.co.in"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#d4dfd7] bg-[#f7faf7] px-3.5 py-2 text-xs font-bold text-[#112d25] transition hover:border-[#112d25] hover:bg-white"
              >
                preview.andes.co.in
                <FiExternalLink size={12} />
              </a>
            </div>
          </div>

          {!canEdit && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
              <FiLock size={15} className="mt-0.5 shrink-0 text-amber-700" />
              <span>View-only mode. Only admins and developers can turn seasonal themes on or off.</span>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-800">
              <FiAlertCircle size={15} className="mt-0.5 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {notice && (
            <div
              className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold ${
                notice.type === "on"
                  ? "border-emerald-200 bg-[#e6f6da] text-[#14432a]"
                  : "border-slate-200 bg-white text-[#1f3b32]"
              }`}
            >
              <FiCheckCircle
                size={15}
                className={`mt-0.5 shrink-0 ${notice.type === "on" ? "text-emerald-700" : "text-slate-500"}`}
              />
              <span>{notice.text}</span>
            </div>
          )}

          {/* Active seasonal theme section */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h2 className="text-sm font-extrabold uppercase tracking-[0.09em] text-[#35554a]">
                  Active Season
                </h2>
                <p className="text-xs text-[#607b71]">
                  Changes apply immediately on new loads and when visitors return to the tab.
                </p>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#dce6de] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#4e695f]">
                <FiClock size={12} className="text-[#112d25]" />
                <span>
                  Last updated: {formatIst(updatedAt)}
                  {updatedBy ? ` by ${updatedBy}` : ""}
                </span>
              </div>
            </div>

            <div
              className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition-colors ${
                winterEnabled ? "border-[#8fc773] ring-1 ring-[#bceb90]/60" : "border-[#dce6de]"
              }`}
            >
              <div
                className={`flex flex-col gap-5 p-5 sm:p-6 md:flex-row md:items-center md:justify-between ${
                  winterEnabled
                    ? "bg-gradient-to-br from-[#112d25] via-[#173a30] to-[#1e493d] text-white"
                    : "bg-[#f9fbf9] text-[#112d25]"
                }`}
              >
                <div className="flex items-start gap-4">
                  <div
                    className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl border ${
                      winterEnabled
                        ? "border-[#bceb90]/40 bg-[#bceb90]/20 text-[#bceb90]"
                        : "border-[#d4dfd7] bg-white text-[#4e695f]"
                    }`}
                  >
                    <FaSnowflake size={20} />
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-extrabold tracking-tight">Winter / Christmas</h3>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] ${
                          winterEnabled
                            ? "bg-[#bceb90] text-[#112d25]"
                            : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {winterEnabled ? "Enabled" : "Disabled"}
                      </span>
                    </div>
                    <p
                      className={`max-w-xl text-sm ${
                        winterEnabled ? "text-[#d5e7df]" : "text-[#4e695f]"
                      }`}
                    >
                      Snowfall, fairy lights, Santa-hat logo, sleigh and reindeer footer, waving snowman, and Winter Wear catalog filter across both live and preview sites.
                    </p>
                  </div>
                </div>

                {/* Accessible Switch */}
                <div className="flex items-center justify-between gap-3 rounded-xl border border-current/15 px-4 py-3 md:justify-end md:border-0 md:p-0">
                  <div className="text-left md:text-right">
                    <p
                      className={`text-xs font-extrabold ${
                        winterEnabled ? "text-white" : "text-[#112d25]"
                      }`}
                    >
                      {saving ? "Saving..." : winterEnabled ? "Live on site" : "Turned off"}
                    </p>
                    <p
                      className={`text-[11px] ${
                        winterEnabled ? "text-[#b8d3c9]" : "text-[#607b71]"
                      }`}
                    >
                      {canEdit ? "Tap to toggle" : "Admin only"}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={winterEnabled}
                    aria-label="Toggle Winter / Christmas theme on the website"
                    disabled={loading || saving || !canEdit}
                    onClick={handleToggleWinter}
                    className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#bceb90] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-55 ${
                      winterEnabled
                        ? "border-[#bceb90] bg-[#bceb90]"
                        : "border-slate-300 bg-slate-200"
                    }`}
                  >
                    <span
                      className={`inline-block h-6 w-6 transform rounded-full shadow-sm transition-transform ${
                        winterEnabled
                          ? "translate-x-7 bg-[#112d25]"
                          : "translate-x-1 bg-white"
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="border-t border-[#e5ede7] bg-white p-5 sm:p-6">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-[0.09em] text-[#4e695f]">
                    Included Effects
                  </h4>
                  <span className="text-[11px] font-medium text-[#607b71]">
                    Visitors can still pause snow locally via the corner snowflake button.
                  </span>
                </div>
                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {WINTER_EFFECTS.map((effect) => (
                    <li
                      key={effect}
                      className="flex items-start gap-2 rounded-xl border border-[#e9f0eb] bg-[#f8fbf8] px-3 py-2 text-xs font-medium text-[#214237]"
                    >
                      <FiCheckCircle
                        size={13}
                        className={`mt-0.5 shrink-0 ${
                          winterEnabled ? "text-emerald-600" : "text-slate-400"
                        }`}
                      />
                      <span>{effect}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          {/* Disabled roadmap themes */}
          <section className="space-y-3">
            <div className="px-1">
              <h2 className="text-sm font-extrabold uppercase tracking-[0.09em] text-[#35554a]">
                Upcoming Seasonal Themes
              </h2>
              <p className="text-xs text-[#607b71]">
                Planned slots for future festivals and seasons. These stay disabled until built and approved.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
              {UPCOMING_THEMES.map((theme) => {
                const Icon = theme.icon;
                return (
                  <div
                    key={theme.key}
                    aria-disabled="true"
                    className="flex flex-col justify-between gap-4 rounded-2xl border border-[#dde6df] bg-white/75 p-4 opacity-75"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${theme.accent}`}
                          >
                            <Icon size={16} />
                          </span>
                          <div>
                            <h3 className="text-sm font-extrabold leading-tight text-[#1c3930]">
                              {theme.name}
                            </h3>
                            <p className="text-[11px] font-medium text-[#607b71]">{theme.window}</p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] text-slate-600">
                          Coming soon
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-[#526d63]">{theme.description}</p>
                    </div>

                    <div className="flex items-center justify-between border-t border-[#e9f0eb] pt-3">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                        <FiLock size={11} />
                        Not built yet
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked="false"
                        aria-label={`${theme.name} (coming soon)`}
                        disabled
                        className="relative inline-flex h-6 w-11 cursor-not-allowed items-center rounded-full border border-slate-200 bg-slate-100 opacity-70"
                      >
                        <span className="inline-block h-4 w-4 translate-x-1 rounded-full bg-white shadow-sm" />
                      </button>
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
