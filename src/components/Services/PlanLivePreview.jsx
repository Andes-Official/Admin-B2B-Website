import { useMemo, useState } from "react";
import {
  FiArrowLeft,
  FiArrowRight,
  FiAward,
  FiCheck,
  FiCheckCircle,
  FiClock,
  FiFeather,
  FiFileText,
  FiGift,
  FiHeadphones,
  FiMonitor,
  FiShield,
  FiSmartphone,
  FiStar,
  FiTruck,
  FiWifi,
  FiZap,
} from "react-icons/fi";

const ICON_MAP = {
  truck: { Icon: FiTruck, box: "bg-[#E6F2FF] text-[#0A6FD8]" },
  shield: { Icon: FiShield, box: "bg-[#E7F8EE] text-[#15803D]" },
  sparkles: { Icon: FiStar, box: "bg-[#FFF5D6] text-[#B45309]" },
  bolt: { Icon: FiZap, box: "bg-[#EAF3FF] text-[#0A6FD8]" },
  leaf: { Icon: FiFeather, box: "bg-[#E8F8EE] text-[#15803D]" },
  headset: { Icon: FiHeadphones, box: "bg-[#EEF2FF] text-[#3730A3]" },
  clock: { Icon: FiClock, box: "bg-[#FEF3C7] text-[#B45309]" },
  check: { Icon: FiCheckCircle, box: "bg-[#EEF5FC] text-[#084A94]" },
  gift: { Icon: FiGift, box: "bg-[#FFF5D6] text-[#B45309]" },
  crown: { Icon: FiAward, box: "bg-[#FFF5D6] text-[#92400E]" },
};

const VALID_HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const safeHex = (v, fallback) => (VALID_HEX.test(String(v || "").trim()) ? String(v).trim() : fallback);

function contrastText(hex) {
  const clean = safeHex(hex, "#F5C542").replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luma > 0.62 ? "#082449" : "#FFFFFF";
}

function renderIconTile(iconName, size = "md") {
  const entry = ICON_MAP[String(iconName || "").toLowerCase()] || ICON_MAP.check;
  const { Icon, box } = entry;
  const dims = size === "sm" ? "h-7 w-7 rounded-lg" : "h-9 w-9 rounded-xl";
  const px = size === "sm" ? 13 : 15;
  return (
    <div className={`flex shrink-0 items-center justify-center ${dims} ${box}`}>
      <Icon size={px} />
    </div>
  );
}

function resolveTierStyle(form) {
  const tier = String(form.tier || "").trim().toLowerCase();
  const label = String(form.label || "").toLowerCase();
  const price = Number(form.price) || 0;
  let key = tier;
  if (!["starter", "plus", "premium", "pass"].includes(key)) {
    if (form.kind === "perks") key = "pass";
    else if (label.includes("premium") || price >= 900) key = "premium";
    else if (label.includes("plus") || price >= 550) key = "plus";
    else key = "starter";
  }
  if (key === "premium") {
    return {
      key,
      code: "TIER 03 · PREMIUM",
      isDark: true,
      surface: "bg-[#14253D] border-[#C5B089]/30 text-[#F8FAFC]",
      spine: "bg-[#C2AC84]/85",
      rule: "border-white/10",
      eyebrow: "text-[#CFBA92]",
      muted: "text-[#9FB1C7]",
      pill: "bg-white/10 text-[#E2D2B2] border-white/15",
      cta: "bg-[#F7F5F0] text-[#102038]",
      checkout: "bg-[#FAF7F0] border-[#DFD2B5] text-[#14253D]",
      checkoutMuted: "text-[#526071]",
      bannerDot: "bg-[#BFA575]",
    };
  }
  if (key === "plus") {
    return {
      key,
      code: "TIER 02 · PLUS",
      isDark: false,
      surface: "bg-[#F0F6FC] border-[#B8D2EE] text-[#081B33]",
      spine: "bg-[#0A5EC2]",
      rule: "border-[#D4E3F4]",
      eyebrow: "text-[#0A5EC2]",
      muted: "text-[#4B6078]",
      pill: "bg-[#E1EEF9] text-[#08458A] border-[#B8D2EE]",
      cta: "bg-[#0B2545] text-white",
      checkout: "bg-[#F0F6FC] border-[#C1D8F2] text-[#081B33]",
      checkoutMuted: "text-[#4B6078]",
      bannerDot: "bg-[#0A6FD8]",
    };
  }
  if (key === "pass") {
    return {
      key,
      code: "ANDES PASS · VIP PERKS",
      isDark: true,
      surface: "bg-[#0B2D5C] border-[#F5C542]/35 text-white",
      spine: "bg-[#F5C542]",
      rule: "border-white/15",
      eyebrow: "text-[#FDE68A]",
      muted: "text-[#C6DAF3]",
      pill: "bg-[#F5C542]/20 text-[#FDE68A] border-[#F5C542]/40",
      cta: "bg-[#0A6FD8] text-white",
      checkout: "bg-[#EEF6FF] border-[#BDD8F7] text-[#082449]",
      checkoutMuted: "text-[#4B6078]",
      bannerDot: "bg-[#F5C542]",
    };
  }
  return {
    key: "starter",
    code: "TIER 01 · STARTER",
    isDark: false,
    surface: "bg-[#FDFCFA] border-[#D8E1EC] text-[#081B33]",
    spine: "bg-[#0A6FD8]",
    rule: "border-[#E6E2D8]",
    eyebrow: "text-[#0A6FD8]",
    muted: "text-[#526071]",
    pill: "bg-[#EEF5FC] text-[#084A94] border-[#C9DDF3]",
    cta: "bg-[#081B33] text-[#FDFCFA]",
    checkout: "bg-[#F6FAFE] border-[#C9DDF3] text-[#081B33]",
    checkoutMuted: "text-[#526071]",
    bannerDot: "bg-[#0A6FD8]",
  };
}

function getCardLines(form) {
  return String(form.cardLines || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function getTermsLines(form) {
  return String(form.terms || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function getHighlightsLines(form) {
  return String(form.highlights || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 6);
}

function getEnabledOrderPerks(form) {
  return (Array.isArray(form.orderPerks) ? form.orderPerks : []).filter((p) => p && p.enabled !== false && String(p.label || "").trim());
}

function getFreeDeliveryText(form) {
  const raw = form.freeDeliveryAbove;
  if (raw === "" || raw === null || raw === undefined) return "";
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return "";
  return n <= 0 ? "Free pickup & delivery on every order" : `Free pickup & delivery above ₹${n}`;
}

function PassCardPreview({ form, mobile = false }) {
  const heroStart = safeHex(form.heroBgStart, mobile ? "#0A3A82" : "#14253D");
  const heroEnd = safeHex(form.heroBgEnd, mobile ? "#061D42" : "#0B1626");
  const accent = safeHex(form.accentColor, mobile ? "#F5C542" : "#C5B089");
  const accentInk = contrastText(accent);

  const price = Number(form.price) || 0;
  const original = Number(form.originalPrice) || 0;
  const savePct = original > price && original > 0 ? Math.round(((original - price) / original) * 100) : 0;
  const validity = Number(form.validityDays) || 30;
  const featured = (Array.isArray(form.featuredBenefits) ? form.featuredBenefits : []).filter((b) => String(b?.title || "").trim());
  const vipPerks = (Array.isArray(form.vipPerks) ? form.vipPerks : []).filter((b) => String(b?.title || "").trim());
  const trustBadges = (Array.isArray(form.trustBadges) ? form.trustBadges : []).map((s) => String(s || "").trim()).filter(Boolean);
  const eyebrow = String(form.eyebrowText || "").trim();
  const passPill = String(form.passPillText || "").trim();
  const promoTag = String(form.promoTag || "").trim();
  const validityStrip = String(form.validityStripText || "").trim();
  const featuredHeading = String(form.featuredSectionTitle || "").trim();
  const callout = String(form.calloutText || "").trim();
  const vipHeading = String(form.vipSectionTitle || "").trim();
  const vipRight = String(form.vipRightLabel || "").trim();
  const trustRight = String(form.trustRightTag || "").trim();
  const offerLabel = String(form.offerLabel || "").trim();
  const ctaLabel = String(form.ctaLabel || "").trim() || "Unlock Pass Now";
  const label = String(form.label || "").trim() || "Andes Pass";
  const subtitle = String(form.subtitle || "").trim();
  const sizeRaw = String(form.webCardSize || "standard").toLowerCase();
  const webSize = sizeRaw === "compact" || sizeRaw === "expanded" ? sizeRaw : "standard";

  // Website live preview matches the editorial AndesPassCard sizes (compact / standard / expanded)
  if (!mobile) {
    const bgStyle = { background: `linear-gradient(155deg, ${heroStart} 0%, ${heroEnd} 100%)` };

    if (webSize === "compact") {
      return (
        <div data-preserve-theme="true" className="relative overflow-hidden rounded-2xl border border-[#D8E1EC] bg-[#FDFCFA] shadow-sm">
          <span aria-hidden="true" className="absolute bottom-0 left-0 top-0 z-10 w-1" style={{ backgroundColor: accent }} />
          <div className="relative flex flex-wrap items-center justify-between gap-3 py-3 pl-4 pr-3.5 text-white" style={bgStyle}>
            <div className="pointer-events-none absolute inset-0 bg-[#061529]/28" />
            <div className="relative min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {eyebrow && <span className="font-mono text-[8.5px] font-semibold uppercase tracking-[0.18em] text-white/75">{eyebrow}</span>}
                {promoTag && (
                  <span className="rounded-full px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-wider" style={{ backgroundColor: accent, color: accentInk }}>
                    {promoTag}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <img src="/andes-logo.png" alt="Andes" className="h-6 w-6 rounded-md bg-white object-contain p-0.5" />
                <span className="text-base font-bold tracking-tight">{label}</span>
                {passPill && (
                  <span className="rounded px-1.5 py-0.5 text-[10px] font-bold leading-none" style={{ backgroundColor: accent, color: accentInk }}>
                    {passPill}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {featured.slice(0, 2).map((b, i) => (
                  <span key={`wc-${i}`} className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[9.5px] text-white/95">
                    <FiCheck size={8} style={{ color: accent }} />
                    <span className="max-w-[140px] truncate">{b.title}</span>
                  </span>
                ))}
                {(vipPerks.length > 0 || featured.length > 2) && (
                  <span className="rounded-full bg-white/15 px-2 py-0.5 text-[9.5px] font-semibold text-white">
                    +{Math.max(vipPerks.length, featured.length - 2)} perks
                  </span>
                )}
              </div>
            </div>
            <div className="relative flex shrink-0 items-center gap-2.5">
              <div className="text-right">
                <div className="flex items-baseline justify-end gap-1">
                  <span className="text-lg font-bold tabular-nums">₹{price || 0}</span>
                  {original > price && <span className="text-[10px] text-slate-300 line-through">₹{original}</span>}
                </div>
                {offerLabel && <p className="text-[9px] text-slate-200/80">{offerLabel}</p>}
              </div>
              <span className="inline-flex items-center gap-1 rounded-lg bg-[#F7F5F0] px-2.5 py-1.5 text-[10.5px] font-bold text-[#102038]">
                <span>{ctaLabel}</span>
                <FiArrowRight size={10} />
              </span>
            </div>
          </div>
        </div>
      );
    }

    if (webSize === "standard") {
      return (
        <div data-preserve-theme="true" className="relative overflow-hidden rounded-2xl border border-[#D8E1EC] bg-[#FDFCFA] shadow-sm">
          <span aria-hidden="true" className="absolute bottom-0 left-0 top-0 z-10 w-1" style={{ backgroundColor: accent }} />
          <div className="grid grid-cols-1 sm:grid-cols-12">
            <div className="relative flex flex-col justify-between gap-3 py-4 pl-4 pr-3.5 text-white sm:col-span-5" style={bgStyle}>
              <div className="pointer-events-none absolute inset-0 bg-[#061529]/28" />
              <div className="relative space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  {eyebrow && <span className="font-mono text-[8.5px] font-semibold uppercase tracking-[0.18em] text-white/75">{eyebrow}</span>}
                  {promoTag && (
                    <span className="rounded-full px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-wider" style={{ backgroundColor: accent, color: accentInk }}>
                      {promoTag}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <img src="/andes-logo.png" alt="Andes" className="h-6 w-6 rounded-md bg-white object-contain p-0.5" />
                  <span className="text-lg font-bold tracking-tight">{label}</span>
                  {passPill && (
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-bold leading-none" style={{ backgroundColor: accent, color: accentInk }}>
                      {passPill}
                    </span>
                  )}
                </div>
                {subtitle && <p className="text-[10px] leading-snug text-slate-200/85">{subtitle}</p>}
              </div>
              <div className="relative space-y-2 border-t border-white/15 pt-2.5">
                <div className="flex flex-wrap items-baseline gap-1.5">
                  <span className="text-xl font-bold tabular-nums">₹{price || 0}</span>
                  {original > price && <span className="text-[11px] text-slate-300 line-through">₹{original}</span>}
                  <span className="text-[10px] text-slate-300">/ {validity}d</span>
                  {savePct > 0 && (
                    <span className="rounded-full px-1.5 py-0.5 text-[8.5px] font-bold" style={{ backgroundColor: accent, color: accentInk }}>
                      {savePct}% OFF
                    </span>
                  )}
                </div>
                <div className="flex w-full items-center justify-center gap-1 rounded-lg bg-[#F7F5F0] py-1.5 text-[10.5px] font-bold text-[#102038]">
                  <span>{ctaLabel}</span>
                  <FiArrowRight size={10} />
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-between gap-2.5 bg-[#FDFCFA] p-3.5 sm:col-span-7">
              <div className="space-y-2">
                {(featuredHeading || callout) && (
                  <div className="flex flex-wrap items-center justify-between gap-1 border-b border-[#E6E2D8] pb-1.5">
                    <span className="font-mono text-[8.5px] font-semibold uppercase tracking-[0.14em] text-[#0A5EC2]">{featuredHeading}</span>
                    {callout && <span className="text-[9.5px] font-semibold text-emerald-700">{callout}</span>}
                  </div>
                )}
                <div className="space-y-1.5">
                  {featured.map((b, i) => (
                    <div key={`wsf-${i}`} className="flex items-start gap-2">
                      {renderIconTile(b.icon, "sm")}
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold leading-snug text-[#081B33]">{b.title}</p>
                        {b.subtitle && <p className="text-[9.5px] leading-snug text-[#526071]">{b.subtitle}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {vipPerks.length > 0 && (
                <div className="space-y-1.5 border-t border-[#E6E2D8] pt-2">
                  {(vipHeading || vipRight) && (
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-mono text-[8.5px] font-semibold uppercase tracking-[0.12em] text-[#526071]">{vipHeading}</span>
                      {vipRight && <span className="text-[9.5px] font-semibold text-[#0A6FD8]">{vipRight}</span>}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1">
                    {vipPerks.map((p, i) => (
                      <span key={`wsv-${i}`} className="inline-flex items-center gap-1 rounded-full border border-[#E5E1D8] bg-[#F7F5F0] px-2 py-0.5 text-[9.5px] font-semibold text-[#081B33]">
                        <span>{p.title}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(trustBadges.length > 0 || trustRight) && (
                <div className="flex flex-wrap items-center justify-between gap-1 border-t border-[#E6E2D8] pt-2 text-[9px] text-[#526071]">
                  <div className="flex flex-wrap items-center gap-2 font-medium text-[#081B33]">
                    {trustBadges.map((item, i) => (
                      <span key={`wst-${i}`} className="inline-flex items-center gap-0.5">
                        <FiCheck size={8} className="text-[#0A6FD8]" />
                        <span>{item}</span>
                      </span>
                    ))}
                  </div>
                  {trustRight && (
                    <span className="rounded-full border border-[#E0D2B4] bg-[#FAF6ED] px-1.5 py-0.5 text-[8.5px] font-semibold text-[#876B32]">
                      {trustRight}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    // Expanded (Large) editorial showcase preview
    return (
      <div data-preserve-theme="true" className="relative overflow-hidden rounded-2xl border border-[#D8E1EC] bg-[#FDFCFA] shadow-sm">
        <span aria-hidden="true" className="absolute bottom-0 left-0 top-0 z-10 w-1" style={{ backgroundColor: accent }} />
        <div className="relative space-y-1.5 py-4 pl-5 pr-4 text-white" style={bgStyle}>
          <div className="pointer-events-none absolute inset-0 bg-[#061529]/28" />
          <div className="relative flex flex-wrap items-center gap-2">
            {eyebrow && <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-white/75">{eyebrow}</span>}
            {promoTag && (
              <span className="rounded-full px-2 py-0.5 text-[8.5px] font-bold uppercase tracking-wider" style={{ backgroundColor: accent, color: accentInk }}>
                {promoTag}
              </span>
            )}
          </div>
          <div className="relative flex flex-wrap items-center gap-2">
            <img src="/andes-logo.png" alt="Andes" className="h-7 w-7 rounded-lg bg-white object-contain p-0.5" />
            <span className="text-xl font-bold tracking-tight">{label}</span>
            {passPill && (
              <span className="rounded-md px-2 py-0.5 text-xs font-bold leading-none" style={{ backgroundColor: accent, color: accentInk }}>
                {passPill}
              </span>
            )}
          </div>
          {subtitle && <p className="relative text-[10.5px] text-slate-200/85">{subtitle}</p>}
          <p className="relative text-[10px] font-medium text-white/90">
            {validityStrip || `Validity: ${validity} days${savePct > 0 ? ` · ${savePct}% off ₹${original}` : ""} · Get at ₹${price || 0}`}
          </p>
        </div>

        <div className="space-y-3 bg-[#FDFCFA] p-4 pl-5">
          {featured.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {featured.map((b, i) => (
                <div key={`wef-${i}`} className="flex items-start gap-2 rounded-xl border border-[#E6E2D8] bg-white p-2.5">
                  {renderIconTile(b.icon, "sm")}
                  <div className="min-w-0">
                    <p className="text-[10.5px] font-bold leading-snug text-[#081B33]">{b.title}</p>
                    {b.subtitle && <p className="text-[9.5px] leading-snug text-[#526071]">{b.subtitle}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
          {vipPerks.length > 0 && (
            <div className="grid grid-cols-2 gap-2 border-t border-[#E6E2D8] pt-2.5">
              {vipPerks.map((p, i) => (
                <div key={`wev-${i}`} className="flex items-start gap-2 rounded-xl border border-[#E5E1D8] bg-[#F7F5F0]/80 p-2">
                  {renderIconTile(p.icon, "sm")}
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold text-[#081B33]">{p.title}</p>
                    {p.subtitle && <p className="text-[9px] leading-snug text-[#526071]">{p.subtitle}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E6E2D8] pt-2.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl font-bold tabular-nums text-[#081B33]">₹{price || 0}</span>
              {original > price && <span className="text-xs text-slate-400 line-through">₹{original}</span>}
              <span className="text-[10px] text-[#526071]">/ {validity}d</span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-xl bg-[#14253D] px-3.5 py-1.5 text-[11px] font-bold text-white">
              <span>{ctaLabel}</span>
              <FiArrowRight size={10} />
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-preserve-theme="true" className={mobile ? "flex flex-col bg-[#F4F8FD]" : "overflow-hidden rounded-[22px] border border-[#CFE0F5] bg-[#F4F8FD] shadow-sm"}>
      <div
        className={`relative text-white ${mobile ? "px-4 pb-6 pt-3" : "px-5 pb-7 pt-4"}`}
        style={{ background: `linear-gradient(135deg, ${heroStart} 0%, ${heroEnd} 100%)` }}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          {mobile ? (
            <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white">
              <FiArrowLeft size={13} />
            </span>
          ) : (
            <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.22em] text-white/80">
              {eyebrow}
            </span>
          )}
          {promoTag && (
            <span
              className="rounded-full px-2.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider shadow-sm"
              style={{ backgroundColor: accent, color: accentInk }}
            >
              {promoTag}
            </span>
          )}
        </div>

        {mobile && eyebrow && (
          <p className="mb-1.5 text-center font-mono text-[9px] font-semibold uppercase tracking-[0.24em] text-white/75">
            {eyebrow}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2">
          <img
            src="/andes-logo.png"
            alt="Andes"
            className={`${mobile ? "h-8 w-8 rounded-lg" : "h-9 w-9 rounded-xl"} bg-white object-contain p-1 shadow-sm`}
          />
          <span className={`font-extrabold tracking-tight text-white ${mobile ? "text-xl" : "text-2xl"}`}>
            {label}
          </span>
          {passPill && (
            <span
              className={`rounded-lg px-2 py-0.5 font-extrabold leading-none shadow-sm ${mobile ? "text-sm" : "text-base"}`}
              style={{ backgroundColor: accent, color: accentInk }}
            >
              {passPill}
            </span>
          )}
        </div>

        {subtitle && (
          <p className="mx-auto mt-1.5 max-w-xs text-center text-[11px] text-sky-100/85">
            {subtitle}
          </p>
        )}

        <div className="mt-3 flex justify-center">
          <div className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[10px] font-semibold backdrop-blur-sm">
            {validityStrip ? (
              <span>{validityStrip}</span>
            ) : (
              <>
                <span>Validity: {validity} Days</span>
                {savePct > 0 && (
                  <>
                    <span className="opacity-40">|</span>
                    <span>
                      {savePct}% OFF on <span className="line-through opacity-75">₹{original}</span>
                    </span>
                  </>
                )}
                {price > 0 && (
                  <>
                    <span className="opacity-40">|</span>
                    <span style={{ color: accent }} className="font-bold">Get at ₹{price}</span>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className={`${mobile ? "-mt-3 space-y-3 px-3 pb-4" : "-mt-3 space-y-3.5 px-4 pb-4"}`}>
        {(featured.length > 0 || featuredHeading || callout) && (
          <div className="space-y-2 rounded-2xl border border-[#DCE7F4] bg-white p-3.5 shadow-sm">
            {(featuredHeading || callout) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                {featuredHeading ? (
                  <span className="rounded-full bg-[#E8F3FF] px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider text-[#0A5EC2]">
                    {featuredHeading}
                  </span>
                ) : <span />}
                {callout && <span className="text-[10.5px] font-bold text-[#15803D]">{callout}</span>}
              </div>
            )}
            {featured.length > 0 ? (
              <div className="divide-y divide-slate-100">
                {featured.map((b, i) => (
                  <div key={`pf-${i}`} className="flex items-start gap-2.5 py-2 first:pt-0.5 last:pb-0">
                    {renderIconTile(b.icon, mobile ? "sm" : "md")}
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-bold leading-snug text-[#081B33]">{b.title}</p>
                      {b.subtitle && (
                        <p className="mt-0.5 text-[10.5px] leading-snug text-[#526071]">{b.subtitle}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-1 text-[11px] italic text-slate-400">No featured benefits added yet.</p>
            )}
          </div>
        )}

        {(vipPerks.length > 0 || vipHeading || vipRight) && (
          <div className="space-y-2">
            {(vipHeading || vipRight) && (
              <div className="flex flex-wrap items-center justify-between gap-1 px-0.5">
                <span className="text-[9.5px] font-extrabold uppercase tracking-[0.12em] text-[#334155]">
                  {vipHeading}
                </span>
                {vipRight && <span className="text-[10px] font-bold text-[#0A6FD8]">{vipRight}</span>}
              </div>
            )}
            {vipPerks.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {vipPerks.map((p, i) => (
                  <div key={`pv-${i}`} className="rounded-xl border border-[#DCE7F4] bg-white p-2.5">
                    <div className="mb-1.5">{renderIconTile(p.icon, "sm")}</div>
                    <p className="text-[11px] font-bold leading-tight text-[#081B33]">{p.title}</p>
                    {p.subtitle && (
                      <p className="mt-0.5 text-[10px] leading-snug text-[#526071]">{p.subtitle}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {(trustBadges.length > 0 || trustRight) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCE7F4] bg-white px-3 py-2 text-[10px]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-[#081B33]">
              {trustBadges.map((item, i) => (
                <span key={`tb-${i}`} className="inline-flex items-center gap-1">
                  <FiCheck size={10} className="text-[#0A6FD8]" />
                  <span>{item}</span>
                </span>
              ))}
            </div>
            {trustRight && (
              <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2 py-0.5 text-[9.5px] font-bold text-[#92400E]">
                {trustRight}
              </span>
            )}
          </div>
        )}

        <div className={`flex items-center justify-between gap-2 rounded-2xl border border-[#CFE0F5] bg-white ${mobile ? "px-3 py-2.5" : "px-4 py-3"}`}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span className={`font-extrabold tabular-nums text-[#081B33] ${mobile ? "text-lg" : "text-xl"}`}>
                ₹{price || 0}
              </span>
              {original > price && (
                <span className="text-xs tabular-nums text-slate-400 line-through">₹{original}</span>
              )}
              {savePct > 0 && (
                <span className="rounded bg-[#E7F8EE] px-1.5 py-0.5 text-[9px] font-extrabold text-[#15803D]">
                  {savePct}% OFF
                </span>
              )}
            </div>
            {offerLabel && (
              <p className="mt-0.5 truncate text-[10px] text-[#526071]">{offerLabel}</p>
            )}
          </div>
          <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#0A6FD8] font-bold text-white shadow-sm ${mobile ? "px-3 py-2 text-[11px]" : "px-4 py-2 text-xs"}`}>
            <span>{ctaLabel}</span>
            <FiArrowRight size={11} />
          </span>
        </div>
      </div>
    </div>
  );
}

function StandardCardPreview({ form, includes, imagePreview, mobile = false }) {
  const theme = resolveTierStyle(form);
  const price = Number(form.price) || 0;
  const original = Number(form.originalPrice) || 0;
  const validity = Number(form.validityDays) || 30;
  const cardLines = getCardLines(form);
  const highlights = getHighlightsLines(form);
  const terms = getTermsLines(form);
  const ironBonus = Number(form.pieces?.iron) || 0;
  const bullets = cardLines.length > 0 ? cardLines : includes;

  return (
    <div data-preserve-theme="true" className={`relative overflow-hidden rounded-2xl border pl-5 pr-4 py-5 ${theme.surface}`}>
      <span aria-hidden="true" className={`absolute bottom-0 left-0 top-0 w-1 ${theme.spine}`} />
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className={`font-mono text-[9.5px] font-semibold uppercase tracking-[0.16em] ${theme.eyebrow}`}>
            {theme.code}
          </span>
          {form.badge ? (
            <span className={`rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${theme.pill}`}>
              {form.badge}
            </span>
          ) : (
            <span className={`text-[10.5px] ${theme.muted}`}>{validity} days</span>
          )}
        </div>

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="text-lg font-bold leading-tight">{form.label || "Plan Name"}</h4>
            <p className={`mt-0.5 text-xs ${theme.muted}`}>{form.subtitle || includes.join(" + ") || "Plan subtitle"}</p>
          </div>
          {mobile && imagePreview && (
            <img src={imagePreview} alt="" className="h-12 w-12 shrink-0 rounded-xl bg-white/80 object-contain p-1" />
          )}
        </div>

        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-bold tabular-nums">₹{price || 0}</span>
          {original > price && (
            <span className="text-xs tabular-nums line-through opacity-55">₹{original}</span>
          )}
          <span className={`text-[11px] ${theme.muted}`}>/ {validity}d</span>
        </div>

        <ul className={`space-y-1.5 border-t pt-2.5 text-[11.5px] ${theme.rule} ${theme.isDark ? "text-slate-200" : "text-[#475569]"}`}>
          {bullets.map((line, i) => (
            <li key={`cl-${i}`} className="flex items-start gap-2">
              <FiCheckCircle size={11} className={`mt-0.5 shrink-0 ${theme.eyebrow}`} />
              <span>{line}</span>
            </li>
          ))}
          {form.pickupSummary && (
            <li className="flex items-start gap-2">
              <FiCheckCircle size={11} className={`mt-0.5 shrink-0 ${theme.eyebrow}`} />
              <span>{form.pickupSummary}</span>
            </li>
          )}
          {form.bonusText && (
            <li className={`flex items-start gap-2 font-semibold ${theme.eyebrow}`}>
              <FiCheckCircle size={11} className={`mt-0.5 shrink-0 ${theme.eyebrow}`} />
              <span>{form.bonusText}</span>
            </li>
          )}
          {highlights.map((h, i) => (
            <li key={`hl-${i}`} className="flex items-start gap-2">
              <FiCheckCircle size={11} className={`mt-0.5 shrink-0 ${theme.eyebrow}`} />
              <span>{h}</span>
            </li>
          ))}
        </ul>

        {terms.length > 0 && (
          <div className={`space-y-0.5 border-t pt-2 text-[10px] ${theme.rule} ${theme.muted}`}>
            {terms.slice(0, 3).map((t, i) => (
              <p key={`tm-${i}`}>· {t}</p>
            ))}
          </div>
        )}

        {ironBonus > 0 && form.kind !== "perks" && (
          <div className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10.5px] font-semibold ${theme.pill}`}>
            <FiGift size={10} />
            <span>Bonus: {ironBonus} ironing pieces included</span>
          </div>
        )}

        <div className={`w-full rounded-xl py-2 text-center text-xs font-semibold ${theme.cta}`}>
          {mobile ? `Subscribe for ₹${price || 0}` : "Select tier"}
        </div>
      </div>
    </div>
  );
}

export default function PlanLivePreview({
  form,
  includes,
  rules,
  imagePreview,
  groups,
  isPerksPass,
  discountTextFn,
  catLabelFn,
}) {
  const [tab, setTab] = useState("website");
  const enabledOrderPerks = useMemo(() => getEnabledOrderPerks(form), [form]);
  const freeDelText = useMemo(() => getFreeDeliveryText(form), [form]);
  const theme = useMemo(() => resolveTierStyle(form), [form]);
  const cashbackPct = Number(form.walletCashbackPercent) || 0;
  const cashbackMin = form.walletCashbackMinOrder === "" ? 149 : Number(form.walletCashbackMinOrder) || 0;
  const cashbackCap = Number(form.walletCashbackCap) || 0;
  const discountPct = Number(form.discountPercent) || 0;
  const extraPickupFee = form.extraPickupFee === "" ? 30 : Number(form.extraPickupFee) || 0;

  const summaryBits = useMemo(() => {
    const bits = [];
    if (isPerksPass) {
      if (freeDelText) bits.push(freeDelText);
      enabledOrderPerks.slice(0, 2).forEach((p) => bits.push(p.label));
      if (bits.length === 0) bits.push("All VIP pass perks active");
    } else {
      includes.slice(0, 2).forEach((x) => bits.push(x));
      if (cashbackPct > 0) bits.push(`${cashbackPct}% wallet cashback`);
    }
    return bits.join(" · ");
  }, [isPerksPass, freeDelText, enabledOrderPerks, includes, cashbackPct]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Live Preview</p>
        <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 text-[11px] font-semibold">
          {[
            ["website", "Website", FiMonitor],
            ["mobile", "Mobile App", FiSmartphone],
            ["rules", "Order & Rules", FiFileText],
          ].map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 transition-colors ${
                tab === id
                  ? "border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]"
                  : "border border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Icon size={12} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {tab === "website" && (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-subtle)]">Plans page card</p>
            <div data-preserve-theme="true">
              {isPerksPass ? (
                <PassCardPreview form={form} />
              ) : (
                <StandardCardPreview form={form} includes={includes} imagePreview={imagePreview} />
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-subtle)]">Active member banner</p>
            <div data-preserve-theme="true" className={`relative overflow-hidden rounded-2xl border pl-5 pr-4 py-3.5 ${theme.surface}`}>
              <span aria-hidden="true" className={`absolute bottom-0 left-0 top-0 w-1 ${theme.spine}`} />
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className={`font-mono text-[9px] font-semibold uppercase tracking-[0.16em] ${theme.eyebrow}`}>
                    Active pass · {Number(form.validityDays) || 30} days left
                  </p>
                  <p className="truncate text-sm font-bold">{form.label || "Andes Pass"}</p>
                  <p className={`mt-0.5 truncate text-[11px] ${theme.muted}`}>{summaryBits}</p>
                </div>
                <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-semibold ${theme.pill}`}>
                  Manage
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-subtle)]">Checkout strip</p>
            <div data-preserve-theme="true" className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-xs ${theme.checkout}`}>
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 font-bold">
                  <span className={`h-1.5 w-1.5 rounded-full ${theme.bannerDot}`} />
                  <span className="truncate">
                    {form.label || "Andes Pass"} {isPerksPass ? "perks active" : "applied"}
                  </span>
                </p>
                <p className={`mt-0.5 truncate text-[11px] ${theme.checkoutMuted}`}>
                  {isPerksPass
                    ? freeDelText || "VIP pass perks applied to this order"
                    : `${discountPct > 0 ? `${discountPct}% plan discount` : "Eligible items covered ₹0"}${cashbackPct > 0 ? ` · ${cashbackPct}% cashback` : ""}`}
                </p>
              </div>
              <span className="shrink-0 rounded-lg border border-black/10 bg-white/80 px-2 py-0.5 text-[10px] font-bold">
                {isPerksPass ? "Active" : "₹0"}
              </span>
            </div>
          </div>
        </div>
      )}

      {tab === "mobile" && (
        <div className="space-y-3">
          <div data-preserve-theme="true" className="mx-auto w-full max-w-[340px] overflow-hidden rounded-[36px] border-[8px] border-slate-900 bg-[#F4F8FD] shadow-xl">
            <div
              className="flex items-center justify-between px-5 pb-1.5 pt-2 text-[10px] font-bold text-white"
              style={{ backgroundColor: isPerksPass ? safeHex(form.heroBgStart, "#0A3A82") : "#081B33" }}
            >
              <span>9:41</span>
              <span className="h-3.5 w-14 rounded-full bg-slate-950/60" />
              <span className="inline-flex items-center gap-1">
                <FiWifi size={10} />
                <span>5G</span>
              </span>
            </div>

            {isPerksPass ? (
              <PassCardPreview form={form} mobile />
            ) : (
              <div className="space-y-3 bg-[#F8FAFC] p-3.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#081B33]">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white">
                    <FiArrowLeft size={12} />
                  </span>
                  <span>Laundry Plans</span>
                </div>
                <StandardCardPreview form={form} includes={includes} imagePreview={imagePreview} mobile />
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#081B33]">
                    <span className={`h-2 w-2 rounded-full ${theme.bannerDot}`} />
                    <span>{form.label || "Pass"} active</span>
                  </span>
                  <span className="font-semibold text-[#0A6FD8]">Manage</span>
                </div>
              </div>
            )}

            <div className="flex justify-center bg-white pb-2 pt-1">
              <span className="h-1 w-24 rounded-full bg-slate-300" />
            </div>
          </div>
          <p className="text-center text-[10.5px] text-[var(--text-subtle)]">
            Approximate mobile preview using live form values.
          </p>
        </div>
      )}

      {tab === "rules" && (
        <div className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4 text-xs">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Stamped onto orders &amp; checkout
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {freeDelText && (
                <span
                  className="rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  {freeDelText}
                </span>
              )}
              {enabledOrderPerks.map((p, i) => (
                <span
                  key={`op-${p.key}-${i}`}
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--sem-emerald-bg)",
                    borderColor: "var(--sem-emerald-bd)",
                    color: "var(--sem-emerald-fg)",
                  }}
                >
                  <span>{p.label}</span>
                  <span className="font-mono text-[9.5px] opacity-65">({p.key})</span>
                </span>
              ))}
              {cashbackPct > 0 && (
                <span
                  className="rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  {cashbackPct}% wallet cashback (min ₹{cashbackMin}{cashbackCap > 0 ? `, cap ₹${cashbackCap}` : ""})
                </span>
              )}
              {discountPct > 0 && (
                <span
                  className="rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--sem-violet-bg)",
                    borderColor: "var(--sem-violet-bd)",
                    color: "var(--sem-violet-fg)",
                  }}
                >
                  {discountTextFn({
                    discountPercent: form.discountPercent,
                    discountScope: form.discountScope,
                    discountCategoryNames: form.discountCategories.map(catLabelFn),
                    discountServiceNames: groups.flatMap((g) => g.services).filter((x) => form.discountServices.includes(x.id)).map((x) => x.name),
                  })}
                </span>
              )}
              {!isPerksPass && (
                <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)]">
                  Extra pickup fee: ₹{extraPickupFee}
                </span>
              )}
              {!freeDelText && enabledOrderPerks.length === 0 && cashbackPct <= 0 && discountPct <= 0 && isPerksPass && (
                <span className="italic text-[var(--text-subtle)]">No functional order perks enabled yet.</span>
              )}
            </div>
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              What customers see
            </p>
            <p className="mt-1 font-semibold text-[var(--text-primary)]">
              Includes: {includes.join(" + ") || "—"}
            </p>
            {form.bonusText.trim() && (
              <p className="mt-0.5 font-semibold" style={{ color: "var(--sem-amber-fg)" }}>Bonus: {form.bonusText.trim()}</p>
            )}
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[11.5px] text-[var(--text-secondary)]">
              {getHighlightsLines(form).map((h, i) => (
                <li key={`rh-${i}`}>{h}</li>
              ))}
              {rules.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
