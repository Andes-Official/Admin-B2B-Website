import { useEffect, useMemo, useRef, useState } from "react";
import { FiCalendar, FiCheck, FiPlus, FiRotateCcw, FiSliders, FiStar, FiTrash2, FiTrendingDown } from "react-icons/fi";
import { FaSnowflake } from "react-icons/fa6";

export const SNOW_CALIBRATION_PRESETS = {
  gentle: { count: 24, mobile_count: 14, speed: 0.72, size: 0.85, wind: 0.7, opacity: 0.75 },
  normal: { count: 48, mobile_count: 26, speed: 0.95, size: 0.95, wind: 0.9, opacity: 0.88 },
  blizzard: { count: 95, mobile_count: 48, speed: 1.35, size: 1.1, wind: 1.4, opacity: 0.95 },
};

export const NY_CALIBRATION_PRESETS = {
  gentle: { confetti_count: 18, mobile_confetti_count: 10, bubbles_count: 8, speed: 0.75, size: 0.85, sway: 0.75, opacity: 0.75 },
  normal: { confetti_count: 34, mobile_confetti_count: 18, bubbles_count: 14, speed: 0.95, size: 0.95, sway: 0.95, opacity: 0.88 },
  celebration: { confetti_count: 68, mobile_confetti_count: 34, bubbles_count: 26, speed: 1.25, size: 1.1, sway: 1.25, opacity: 0.96 },
};

export const DEFAULT_NY_DAILY_SCHEDULE = {
  enabled: false,
  days: [
    { date: "2026-12-28", snow_pct: 65, confetti_pct: 55, label: "Winter meets New Year" },
    { date: "2026-12-29", snow_pct: 50, confetti_pct: 70, label: "Sparkles rising" },
    { date: "2026-12-30", snow_pct: 35, confetti_pct: 85, label: "Countdown building" },
    { date: "2026-12-31", snow_pct: 20, confetti_pct: 100, label: "New Year's Eve peak" },
    { date: "2027-01-01", snow_pct: 15, confetti_pct: 100, label: "New Year's Day 2027" },
    { date: "2027-01-02", snow_pct: 10, confetti_pct: 65, label: "Fresh start glow" },
  ],
};

function clampVal(v, min, max, fallback) {
  if (v === "" || v === null || v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function getTodayIstKey() {
  const ist = new Date(Date.now() + 5.5 * 3600000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function nextDateKey(isoDate) {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return getTodayIstKey();
  const next = new Date(ms + 86400000);
  return next.toISOString().slice(0, 10);
}

function shortDateLabel(isoDate) {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(ms)) return isoDate;
  return new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function normalizeSnowCalibration(raw, fallback = null, intensity = "normal") {
  const preset = SNOW_CALIBRATION_PRESETS[intensity] || SNOW_CALIBRATION_PRESETS.normal;
  const src = raw && typeof raw === "object" ? raw : {};
  const fb = fallback && typeof fallback === "object" ? fallback : {};
  const pick = (snake, camel) =>
    src[snake] !== undefined ? src[snake] : src[camel] !== undefined ? src[camel] : fb[snake] !== undefined ? fb[snake] : fb[camel];
  return {
    count: Math.round(clampVal(pick("count", "count"), 0, 160, preset.count)),
    mobile_count: Math.round(clampVal(pick("mobile_count", "mobileCount"), 0, 90, preset.mobile_count)),
    speed: Number(clampVal(pick("speed", "speed"), 0.25, 2.5, preset.speed).toFixed(2)),
    size: Number(clampVal(pick("size", "size"), 0.4, 2.0, preset.size).toFixed(2)),
    wind: Number(clampVal(pick("wind", "wind"), 0, 2.0, preset.wind).toFixed(2)),
    opacity: Number(clampVal(pick("opacity", "opacity"), 0.15, 1.0, preset.opacity).toFixed(2)),
  };
}

export function normalizeNyCalibration(raw, fallback = null, intensity = "normal") {
  const preset = NY_CALIBRATION_PRESETS[intensity] || NY_CALIBRATION_PRESETS.normal;
  const src = raw && typeof raw === "object" ? raw : {};
  const fb = fallback && typeof fallback === "object" ? fallback : {};
  const pick = (snake, camel) =>
    src[snake] !== undefined ? src[snake] : src[camel] !== undefined ? src[camel] : fb[snake] !== undefined ? fb[snake] : fb[camel];
  return {
    confetti_count: Math.round(clampVal(pick("confetti_count", "confettiCount"), 0, 140, preset.confetti_count)),
    mobile_confetti_count: Math.round(clampVal(pick("mobile_confetti_count", "mobileConfettiCount"), 0, 80, preset.mobile_confetti_count)),
    bubbles_count: Math.round(clampVal(pick("bubbles_count", "bubblesCount"), 0, 60, preset.bubbles_count)),
    speed: Number(clampVal(pick("speed", "speed"), 0.25, 2.5, preset.speed).toFixed(2)),
    size: Number(clampVal(pick("size", "size"), 0.4, 2.0, preset.size).toFixed(2)),
    sway: Number(clampVal(pick("sway", "sway"), 0, 2.0, preset.sway).toFixed(2)),
    opacity: Number(clampVal(pick("opacity", "opacity"), 0.15, 1.0, preset.opacity).toFixed(2)),
  };
}

export function normalizeNyDailySchedule(raw, fallback = null) {
  const base = fallback && typeof fallback === "object" ? fallback : DEFAULT_NY_DAILY_SCHEDULE;
  const src = raw && typeof raw === "object" ? raw : base;
  const enabled = typeof src.enabled === "boolean" ? src.enabled : Boolean(base.enabled);
  const rawDays = Array.isArray(src.days) ? src.days : Array.isArray(base.days) ? base.days : DEFAULT_NY_DAILY_SCHEDULE.days;
  const byDate = new Map();
  for (const entry of rawDays) {
    if (!entry || typeof entry !== "object") continue;
    const date = String(entry.date || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const snowRaw = entry.snow_pct !== undefined ? entry.snow_pct : entry.snowPct;
    const confRaw = entry.confetti_pct !== undefined ? entry.confetti_pct : entry.confettiPct;
    byDate.set(date, {
      date,
      snow_pct: Math.round(clampVal(snowRaw, 0, 100, 45)),
      confetti_pct: Math.round(clampVal(confRaw, 0, 100, 100)),
      label: String(entry.label || "").trim().slice(0, 60),
    });
  }
  const days = Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 31);
  return {
    enabled,
    days: days.length > 0 ? days : DEFAULT_NY_DAILY_SCHEDULE.days.map((d) => ({ ...d })),
  };
}

function shallowCalEqual(a, b) {
  if (!a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => Math.abs(Number(a[k]) - Number(b[k])) < 0.001);
}

function schedulesEqual(a, b) {
  const na = normalizeNyDailySchedule(a);
  const nb = normalizeNyDailySchedule(b);
  if (na.enabled !== nb.enabled) return false;
  if (na.days.length !== nb.days.length) return false;
  return na.days.every(
    (d, i) =>
      d.date === nb.days[i].date &&
      d.snow_pct === nb.days[i].snow_pct &&
      d.confetti_pct === nb.days[i].confetti_pct &&
      d.label === nb.days[i].label
  );
}

function findMatchingPreset(cal, presets) {
  for (const [k, p] of Object.entries(presets)) {
    if (shallowCalEqual(cal, p)) return k;
  }
  return "custom";
}

const PREVIEW_NY_PALETTES = {
  champagne_gold: {
    bg: "border-amber-300/40 bg-gradient-to-b from-[#051226] via-[#0B2040] to-[#163056]",
    dot: "bg-amber-300",
    label: "Champagne & Gold",
    bubbleStroke: "#FDE68A",
    bubbleFill: "rgba(255, 251, 235, 0.35)",
    ribbonA: "#FDE047",
    ribbonB: "#FFFDF5",
    ribbonC: "#38BDF8",
  },
  sapphire_silver: {
    bg: "border-sky-300/40 bg-gradient-to-b from-[#041024] via-[#0A2248] to-[#173A6B]",
    dot: "bg-sky-300",
    label: "Sapphire & Silver",
    bubbleStroke: "#93C5FD",
    bubbleFill: "rgba(240, 249, 255, 0.35)",
    ribbonA: "#E2E8F0",
    ribbonB: "#BFDBFE",
    ribbonC: "#38BDF8",
  },
  firework_carnival: {
    bg: "border-pink-300/40 bg-gradient-to-b from-[#0B1026] via-[#1B173D] to-[#2B1F4E]",
    dot: "bg-pink-300",
    label: "Firework Carnival",
    bubbleStroke: "#F472B6",
    bubbleFill: "rgba(253, 242, 248, 0.32)",
    ribbonA: "#FDE047",
    ribbonB: "#F472B6",
    ribbonC: "#67E8F9",
  },
};

function MiniParticleCanvas({ mode, nyStyle = "champagne_gold", snowCal, nyCal, snowPct = 100, confettiPct = 100 }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return undefined;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(200, Math.round(rect.width));
      const h = Math.max(120, Math.round(rect.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w, h };
    };

    let { w, h } = resize();
    const showSnow = mode === "snow" || mode === "blend";
    const showNy = mode === "new_year" || mode === "blend";
    const sScale = mode === "blend" ? Math.max(0, Math.min(1, snowPct / 100)) : 1;
    const cScale = mode === "blend" ? Math.max(0, Math.min(1, confettiPct / 100)) : 1;

    const snowTarget = showSnow ? Math.round((snowCal.count || 0) * sScale * 0.65) : 0;
    const confTarget = showNy ? Math.round((nyCal.confetti_count || 0) * cScale * 0.65) : 0;
    const bubTarget = showNy ? Math.round((nyCal.bubbles_count || 0) * cScale * 0.65) : 0;

    const snowParticles = Array.from({ length: Math.min(110, Math.max(0, snowTarget)) }, () => {
      const z = 0.3 + Math.random() * 0.7;
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        z,
        vy: (22 + Math.random() * 28) * (0.55 + z * 0.7) * snowCal.speed,
        size: (Math.random() > 0.78 ? 6 + z * 6 : 2.5 + z * 3.8) * snowCal.size,
        crystal: Math.random() > 0.76,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 1.4,
        alpha: 0.45 + z * 0.5,
      };
    });

    const nyParticles = Array.from({ length: Math.min(100, Math.max(0, confTarget)) }, () => {
      const z = 0.3 + Math.random() * 0.7;
      const roll = Math.random();
      const kind = roll > 0.85 ? "sapphire" : roll > 0.62 ? "star" : roll > 0.35 ? "ivory" : "gold";
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        z,
        vy: (20 + Math.random() * 28) * (0.55 + z * 0.7) * nyCal.speed,
        size: (kind === "star" ? 6 + z * 6 : 2.5 + z * 3.8) * nyCal.size,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 2.2,
        tilt: Math.random() * Math.PI * 2,
        kind,
        alpha: 0.45 + z * 0.5,
      };
    });

    const bubbles = Array.from({ length: Math.min(48, Math.max(0, bubTarget)) }, () => {
      const z = 0.3 + Math.random() * 0.6;
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        vy: -(16 + Math.random() * 18) * nyCal.speed,
        r: (1.2 + z * 2.0) * nyCal.size,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.25 + z * 0.35,
      };
    });

    const nyp = PREVIEW_NY_PALETTES[nyStyle] || PREVIEW_NY_PALETTES.champagne_gold;
    let rafId = null;
    let last = performance.now();
    let elapsed = 0;

    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      elapsed += dt;
      ctx.clearRect(0, 0, w, h);

      // Rising champagne bubbles
      for (let i = 0; i < bubbles.length; i++) {
        const b = bubbles[i];
        b.y += b.vy * dt;
        b.x += Math.sin(elapsed * 1.4 + b.phase) * 8 * nyCal.sway * dt;
        if (b.y < -6) {
          b.y = h + 6;
          b.x = Math.random() * w;
        }
        ctx.globalAlpha = Math.min(1, b.alpha * nyCal.opacity);
        ctx.strokeStyle = nyp.bubbleStroke;
        ctx.lineWidth = 0.8;
        ctx.fillStyle = nyp.bubbleFill;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Snowflakes
      for (let i = 0; i < snowParticles.length; i++) {
        const p = snowParticles[i];
        p.y += p.vy * dt;
        p.x += Math.sin(elapsed * 1.3 + p.phase) * 18 * snowCal.wind * p.z * dt;
        p.rot += p.rotSpeed * dt;
        if (p.x < -10) p.x = w + 10;
        else if (p.x > w + 10) p.x = -10;
        if (p.y > h + 10) {
          p.y = -10;
          p.x = Math.random() * w;
        }
        ctx.globalAlpha = Math.min(1, p.alpha * snowCal.opacity);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        if (p.crystal) {
          ctx.strokeStyle = "#E0F2FE";
          ctx.lineWidth = 1.1;
          for (let k = 0; k < 3; k++) {
            ctx.rotate(Math.PI / 3);
            ctx.beginPath();
            ctx.moveTo(0, -p.size * 0.55);
            ctx.lineTo(0, p.size * 0.55);
            ctx.stroke();
          }
        } else {
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(0, 0, p.size * 0.52, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // New Year confetti ribbons & stars
      for (let i = 0; i < nyParticles.length; i++) {
        const p = nyParticles[i];
        p.y += p.vy * dt;
        p.x += Math.sin(elapsed * 1.3 + p.phase) * 18 * nyCal.sway * p.z * dt;
        p.rot += p.rotSpeed * dt;
        p.tilt += 2.2 * dt;
        if (p.x < -10) p.x = w + 10;
        else if (p.x > w + 10) p.x = -10;
        if (p.y > h + 10) {
          p.y = -10;
          p.x = Math.random() * w;
        }
        ctx.globalAlpha = Math.min(1, p.alpha * nyCal.opacity);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        if (p.kind === "star") {
          ctx.fillStyle = "#FFFBEB";
          ctx.beginPath();
          for (let k = 0; k < 8; k++) {
            const r = k % 2 === 0 ? p.size * 0.58 : p.size * 0.14;
            const a = (Math.PI / 4) * k;
            if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
            else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          }
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(p.tilt)));
          ctx.fillStyle = p.kind === "sapphire" ? nyp.ribbonC : p.kind === "ivory" ? nyp.ribbonB : nyp.ribbonA;
          ctx.fillRect(-p.size * 0.65, -p.size * 0.28, p.size * 1.3, p.size * 0.56);
        }
        ctx.restore();
      }

      ctx.globalAlpha = 1;
      rafId = window.requestAnimationFrame(tick);
    };

    const onResize = () => {
      const next = resize();
      w = next.w;
      h = next.h;
    };
    window.addEventListener("resize", onResize, { passive: true });
    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, [mode, nyStyle, snowCal, nyCal, snowPct, confettiPct]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Live particle calibration preview"
      className="block h-36 w-full sm:h-40"
    />
  );
}

function CalibrationRow({ label, hint, value, min, max, step, unit = "", formatValue, disabled, onChange }) {
  const display = formatValue ? formatValue(value) : `${value}${unit}`;
  return (
    <div className="space-y-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[var(--text-primary)]">{label}</p>
          {hint && <p className="text-[10.5px] text-[var(--text-muted)]">{hint}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <input
            type="number"
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            value={value}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === "") return;
              const n = Number(raw);
              if (!Number.isFinite(n)) return;
              const clamped = Math.min(max, Math.max(min, n));
              onChange(step < 1 ? Number(clamped.toFixed(2)) : Math.round(clamped));
            }}
            aria-label={label}
            className="console-input tabular w-16 px-2 py-1 text-right font-mono text-xs font-semibold"
          />
          {unit && <span className="w-5 text-[10.5px] font-semibold text-[var(--text-secondary)]">{unit}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          value={value}
          onChange={(e) => {
            const n = Number(e.target.value);
            onChange(step < 1 ? Number(n.toFixed(2)) : Math.round(n));
          }}
          className="h-1.5 w-full cursor-pointer accent-[#1390f1] disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span className="tabular w-12 shrink-0 text-right font-mono text-[10.5px] text-[var(--text-muted)]">{display}</span>
      </div>
    </div>
  );
}

export default function ParticleCalibrationPanel({
  activeTheme,
  nyStyle = "champagne_gold",
  domain,
  savedSnow,
  savedNy,
  savedNySnowEnabled = true,
  savedNySnowPct = 45,
  savedDailySchedule,
  canEdit,
  saving,
  onSave,
  onSaveSchedule,
}) {
  const [mode, setMode] = useState(activeTheme === "new_year" ? "blend" : "snow");
  const [snowDraft, setSnowDraft] = useState(() => normalizeSnowCalibration(savedSnow));
  const [nyDraft, setNyDraft] = useState(() => normalizeNyCalibration(savedNy));
  const [manualSnowPctDraft, setManualSnowPctDraft] = useState(() => Math.round(clampVal(savedNySnowPct, 0, 100, 45)));
  const [schedDraft, setSchedDraft] = useState(() => normalizeNyDailySchedule(savedDailySchedule));
  const [previewDayKey, setPreviewDayKey] = useState("manual");

  useEffect(() => {
    setSnowDraft(normalizeSnowCalibration(savedSnow));
  }, [savedSnow?.count, savedSnow?.mobile_count, savedSnow?.speed, savedSnow?.size, savedSnow?.wind, savedSnow?.opacity]);

  useEffect(() => {
    setNyDraft(normalizeNyCalibration(savedNy));
  }, [savedNy?.confetti_count, savedNy?.mobile_confetti_count, savedNy?.bubbles_count, savedNy?.speed, savedNy?.size, savedNy?.sway, savedNy?.opacity]);

  useEffect(() => {
    setManualSnowPctDraft(Math.round(clampVal(savedNySnowPct, 0, 100, 45)));
  }, [savedNySnowPct]);

  const savedSchedNorm = useMemo(() => normalizeNyDailySchedule(savedDailySchedule), [savedDailySchedule]);
  const savedSchedKey = JSON.stringify(savedSchedNorm);
  useEffect(() => {
    setSchedDraft(normalizeNyDailySchedule(savedDailySchedule));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedSchedKey]);

  const todayIst = getTodayIstKey();
  const isSnow = mode === "snow";
  const isBlend = mode === "blend";
  const nyp = PREVIEW_NY_PALETTES[nyStyle] || PREVIEW_NY_PALETTES.champagne_gold;

  const currentDraft = isSnow ? snowDraft : nyDraft;
  const currentSaved = useMemo(
    () => (isSnow ? normalizeSnowCalibration(savedSnow) : normalizeNyCalibration(savedNy)),
    [isSnow, savedSnow, savedNy]
  );
  const presets = isSnow ? SNOW_CALIBRATION_PRESETS : NY_CALIBRATION_PRESETS;
  const activePreset = findMatchingPreset(currentDraft, presets);
  const isCalDirty = !shallowCalEqual(currentDraft, currentSaved);
  const isBlendDirty =
    manualSnowPctDraft !== Math.round(clampVal(savedNySnowPct, 0, 100, 45)) ||
    !schedulesEqual(schedDraft, savedSchedNorm);

  const selectedDayObj =
    previewDayKey === "manual"
      ? null
      : schedDraft.days.find((d) => d.date === previewDayKey) || null;
  const previewSnowPct = selectedDayObj ? selectedDayObj.snow_pct : manualSnowPctDraft;
  const previewConfettiPct = selectedDayObj ? selectedDayObj.confetti_pct : 100;

  const updateField = (key, val) => {
    if (isSnow) setSnowDraft((p) => ({ ...p, [key]: val }));
    else setNyDraft((p) => ({ ...p, [key]: val }));
  };

  const applyPreset = (presetKey) => {
    const p = presets[presetKey];
    if (!p) return;
    if (isSnow) setSnowDraft({ ...p });
    else setNyDraft({ ...p });
  };

  const updateDay = (idx, patch) => {
    setSchedDraft((prev) => {
      const nextDays = prev.days.map((d, i) => (i === idx ? { ...d, ...patch } : d));
      return { ...prev, days: nextDays };
    });
  };

  const handleAutoRamp = () => {
    setSchedDraft((prev) => {
      const count = prev.days.length;
      if (count === 0) return prev;
      const startSnow = 70;
      const endSnow = 10;
      const startConf = 50;
      const endConf = 100;
      const days = prev.days.map((d, i) => {
        const t = count === 1 ? 1 : i / (count - 1);
        return {
          ...d,
          snow_pct: Math.round(startSnow + (endSnow - startSnow) * t),
          confetti_pct: Math.round(startConf + (endConf - startConf) * t),
        };
      });
      return { ...prev, days };
    });
  };

  const handleAddDay = () => {
    setSchedDraft((prev) => {
      if (prev.days.length >= 31) return prev;
      const lastDate = prev.days.length > 0 ? prev.days[prev.days.length - 1].date : todayIst;
      const nd = nextDateKey(lastDate);
      const last = prev.days[prev.days.length - 1] || { snow_pct: 40, confetti_pct: 80 };
      return {
        ...prev,
        days: [
          ...prev.days,
          {
            date: nd,
            snow_pct: Math.max(0, last.snow_pct - 10),
            confetti_pct: Math.min(100, last.confetti_pct + 10),
            label: "",
          },
        ],
      };
    });
  };

  const handleRemoveDay = (idx) => {
    setSchedDraft((prev) => {
      if (prev.days.length <= 1) return prev;
      const removed = prev.days[idx];
      if (removed && removed.date === previewDayKey) setPreviewDayKey("manual");
      return { ...prev, days: prev.days.filter((_, i) => i !== idx) };
    });
  };

  const handleSave = () => {
    if (!canEdit || saving) return;
    if (isBlend) {
      if (!isBlendDirty || !onSaveSchedule) return;
      onSaveSchedule({
        ny_snow_pct: manualSnowPctDraft,
        ny_daily_schedule: normalizeNyDailySchedule(schedDraft),
      });
      return;
    }
    if (!isCalDirty) return;
    const matchedPreset = findMatchingPreset(currentDraft, presets);
    onSave(mode, currentDraft, matchedPreset === "custom" ? null : matchedPreset);
  };

  const effectiveSnowDesktop = Math.round(snowDraft.count * (previewSnowPct / 100));
  const effectiveConfDesktop = Math.round(nyDraft.confetti_count * (previewConfettiPct / 100));

  return (
    <section className="console-bento overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] px-5 py-4 lg:flex-row lg:items-center lg:justify-between sm:px-6">
        <div className="flex items-start gap-3">
          <span
            className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border"
            style={{
              backgroundColor: "var(--accent-soft)",
              borderColor: "var(--accent-border)",
              color: "var(--accent-ink)",
            }}
          >
            <FiSliders size={15} />
          </span>
          <div>
            <h2 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
              Particle Calibration &amp; Daily Snow → NY ({domain})
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Keep snow falling during New Year, tune exact flake and confetti counts, or ramp gradually day by day in IST.
            </p>
          </div>
        </div>

        <div className="inline-flex flex-wrap gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-1">
          <button
            type="button"
            onClick={() => setMode("snow")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              isSnow ? "bg-[#1390f1] text-white shadow-[var(--accent-glow)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FaSnowflake size={11} />
            <span>Snowflakes</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("new_year")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              mode === "new_year" ? "bg-[#1390f1] text-white shadow-[var(--accent-glow)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FiStar size={11} />
            <span>Confetti &amp; Sparkles</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("blend")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              isBlend ? "bg-[#1390f1] text-white shadow-[var(--accent-glow)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FiCalendar size={11} />
            <span>Daily Snow → NY</span>
          </button>
        </div>
      </div>

      <div className="space-y-4 px-5 py-4 sm:px-6 sm:py-5">
        {/* Live Mini Canvas Preview (preserve true festive night sky palette) */}
        <div
          data-preserve-theme="true"
          className={`relative overflow-hidden rounded-xl border ${
            isSnow
              ? "border-sky-200/60 bg-gradient-to-b from-[#0A2540] via-[#123A63] to-[#1E5080]"
              : nyp.bg
          }`}
        >
          <MiniParticleCanvas
            mode={mode}
            nyStyle={nyStyle}
            snowCal={snowDraft}
            nyCal={nyDraft}
            snowPct={previewSnowPct}
            confettiPct={previewConfettiPct}
          />
          <div className="pointer-events-none absolute inset-x-3 top-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/35 px-2.5 py-0.5 text-[10.5px] font-semibold text-white backdrop-blur-sm">
              <span className={`h-1.5 w-1.5 rounded-full ${isSnow ? "bg-sky-300" : nyp.dot}`} />
              {isBlend
                ? selectedDayObj
                  ? `${shortDateLabel(selectedDayObj.date)} · Snow ${selectedDayObj.snow_pct}% / NY ${selectedDayObj.confetti_pct}%`
                  : `Manual Blend · Snow ${manualSnowPctDraft}% / NY 100%`
                : `Live Preview · ${isSnow ? "Winter Snow" : nyp.label}`}
            </span>
            <span className="rounded-full bg-black/35 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-white/95 backdrop-blur-sm">
              {isBlend
                ? `~${effectiveSnowDesktop} flakes · ~${effectiveConfDesktop} confetti`
                : isSnow
                ? `${snowDraft.count} desktop · ${snowDraft.mobile_count} mobile`
                : `${nyDraft.confetti_count} confetti · ${nyDraft.mobile_confetti_count} mobile · ${nyDraft.bubbles_count} bubbles`}
            </span>
          </div>
          {((isSnow && snowDraft.count === 0) ||
            (mode === "new_year" && nyDraft.confetti_count === 0 && nyDraft.bubbles_count === 0) ||
            (isBlend && effectiveSnowDesktop === 0 && effectiveConfDesktop === 0)) && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <span className="rounded-full bg-black/50 px-3 py-1 text-xs font-semibold text-white/90">
                0 particles (completely clear)
              </span>
            </div>
          )}
        </div>

        {/* MODE: DAILY SNOW -> NEW YEAR BLEND & SCHEDULE */}
        {isBlend ? (
          <div className="space-y-4">
            {/* Scrubber chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Preview:</span>
              <button
                type="button"
                onClick={() => setPreviewDayKey("manual")}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                  previewDayKey === "manual"
                    ? "border-[#1390f1] bg-[#1390f1] text-white"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                }`}
              >
                Manual ({manualSnowPctDraft}%)
              </button>
              {schedDraft.days.map((d) => (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => setPreviewDayKey(d.date)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    previewDayKey === d.date
                      ? "border-[#1390f1] bg-[#1390f1] text-white"
                      : d.date === todayIst
                      ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)] hover:border-[#1390f1]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  {shortDateLabel(d.date)}{d.date === todayIst ? " · Today" : ""} ({d.snow_pct}% / {d.confetti_pct}%)
                </button>
              ))}
            </div>

            {!savedNySnowEnabled && (
              <div
                className="rounded-xl border px-3.5 py-2 text-xs font-medium"
                style={{
                  backgroundColor: "var(--sem-amber-bg)",
                  borderColor: "var(--sem-amber-bd)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                Note: &quot;Snowflakes in New Year&quot; toggle above is currently OFF, so live snow stays at 0% until you flip it ON.
              </div>
            )}

            {/* Manual Snow-in-New-Year Blend Slider */}
            <CalibrationRow
              label="Manual Snow Amount in New Year"
              hint={
                schedDraft.enabled
                  ? "Used only when the Daily Schedule below is switched OFF"
                  : `Active now: ~${Math.round(snowDraft.count * (manualSnowPctDraft / 100))} desktop / ~${Math.round(snowDraft.mobile_count * (manualSnowPctDraft / 100))} mobile flakes alongside 100% confetti`
              }
              value={manualSnowPctDraft}
              min={0}
              max={100}
              step={5}
              unit="%"
              disabled={!canEdit || saving}
              onChange={(v) => {
                setManualSnowPctDraft(v);
                setPreviewDayKey("manual");
              }}
            />

            {/* Daily Gradual Schedule Controls */}
            <div className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-[var(--text-primary)]">Daily Gradual Transition Schedule (IST)</p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Automatically swaps snow &amp; confetti ratio at midnight India time each day (interpolates between dates).
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(schedDraft.enabled)}
                  aria-label="Enable daily gradual snow transition"
                  disabled={!canEdit || saving}
                  onClick={() => setSchedDraft((prev) => ({ ...prev, enabled: !prev.enabled }))}
                  className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-45"
                  style={{
                    backgroundColor: schedDraft.enabled ? "var(--accent)" : "var(--bg-surface)",
                    borderColor: schedDraft.enabled ? "var(--accent)" : "var(--border-strong)",
                  }}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
                      schedDraft.enabled ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!canEdit || saving}
                  onClick={handleAutoRamp}
                  className="console-btn-secondary h-8 rounded-lg px-2.5 text-[11px] font-semibold"
                >
                  <FiTrendingDown size={12} /> Auto-Ramp (Snow ↓ · NY ↑)
                </button>
                <button
                  type="button"
                  disabled={!canEdit || saving || schedDraft.days.length >= 31}
                  onClick={handleAddDay}
                  className="console-btn-secondary h-8 rounded-lg px-2.5 text-[11px] font-semibold"
                >
                  <FiPlus size={12} /> Add Day
                </button>
              </div>

              <div className="space-y-2">
                {schedDraft.days.map((day, idx) => {
                  const isToday = day.date === todayIst;
                  const snowCountEst = Math.round(snowDraft.count * (day.snow_pct / 100));
                  const confCountEst = Math.round(nyDraft.confetti_count * (day.confetti_pct / 100));
                  return (
                    <div
                      key={`${day.date}-${idx}`}
                      className={`grid grid-cols-1 gap-3 rounded-xl border bg-[var(--bg-surface)] p-3 sm:grid-cols-12 sm:items-center ${
                        isToday ? "border-[var(--accent-border)] ring-1 ring-[var(--accent-soft)]" : "border-[var(--border-hairline)]"
                      }`}
                    >
                      <div className="flex items-center gap-2 sm:col-span-3">
                        <input
                          type="date"
                          disabled={!canEdit || saving}
                          value={day.date}
                          onChange={(e) => updateDay(idx, { date: e.target.value })}
                          className="console-input tabular px-2 py-1.5 text-xs font-semibold"
                        />
                        {isToday && (
                          <span
                            className="shrink-0 rounded-full border px-2 py-0.5 text-[9.5px] font-bold"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--accent-border)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            Today
                          </span>
                        )}
                      </div>

                      <div className="space-y-1 sm:col-span-4">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold" style={{ color: "var(--accent-ink)" }}>Snow ({snowCountEst} flakes)</span>
                          <span className="tabular font-mono font-bold text-[var(--text-primary)]">{day.snow_pct}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          disabled={!canEdit || saving}
                          value={day.snow_pct}
                          onChange={(e) => {
                            updateDay(idx, { snow_pct: Number(e.target.value) });
                            setPreviewDayKey(day.date);
                          }}
                          className="h-1.5 w-full cursor-pointer accent-[#1390f1] disabled:opacity-50"
                        />
                      </div>

                      <div className="space-y-1 sm:col-span-4">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold" style={{ color: "var(--sem-amber-fg)" }}>New Year ({confCountEst} confetti)</span>
                          <span className="tabular font-mono font-bold text-[var(--text-primary)]">{day.confetti_pct}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          disabled={!canEdit || saving}
                          value={day.confetti_pct}
                          onChange={(e) => {
                            updateDay(idx, { confetti_pct: Number(e.target.value) });
                            setPreviewDayKey(day.date);
                          }}
                          className="h-1.5 w-full cursor-pointer accent-amber-500 disabled:opacity-50"
                        />
                      </div>

                      <div className="flex items-center justify-end gap-1 sm:col-span-1">
                        <button
                          type="button"
                          disabled={!canEdit || saving || schedDraft.days.length <= 1}
                          onClick={() => handleRemoveDay(idx)}
                          aria-label={`Remove ${day.date}`}
                          className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] transition-colors hover:border-[var(--sem-rose-bd)] hover:bg-[var(--sem-rose-bg)] hover:text-[var(--sem-rose-fg)] disabled:opacity-35"
                        >
                          <FiTrash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Preset Chips */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Presets:</span>
                {isSnow
                  ? [
                      ["gentle", "Gentle (24)"],
                      ["normal", "Balanced (48)"],
                      ["blizzard", "Blizzard (95)"],
                    ].map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        disabled={!canEdit || saving}
                        onClick={() => applyPreset(k)}
                        className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                          activePreset === k
                            ? "border-[#1390f1] bg-[#1390f1] text-white"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))
                  : [
                      ["gentle", "Gentle (18+8)"],
                      ["normal", "Balanced (34+14)"],
                      ["celebration", "Celebration (68+26)"],
                    ].map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        disabled={!canEdit || saving}
                        onClick={() => applyPreset(k)}
                        className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                          activePreset === k
                            ? "border-[#1390f1] bg-[#1390f1] text-white"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                {activePreset === "custom" && (
                  <span
                    className="rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold"
                    style={{
                      backgroundColor: "var(--sem-amber-bg)",
                      borderColor: "var(--sem-amber-bd)",
                      color: "var(--sem-amber-fg)",
                    }}
                  >
                    Custom
                  </span>
                )}
              </div>
            </div>

            {/* Sliders + Exact Number Inputs */}
            {isSnow ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <CalibrationRow
                  label="Desktop Flakes"
                  hint="Exact snowflakes on screens ≥ 768px (0 to disable)"
                  value={snowDraft.count}
                  min={0}
                  max={160}
                  step={1}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("count", v)}
                />
                <CalibrationRow
                  label="Mobile Flakes"
                  hint="Exact snowflakes on phones & narrow screens"
                  value={snowDraft.mobile_count}
                  min={0}
                  max={90}
                  step={1}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("mobile_count", v)}
                />
                <CalibrationRow
                  label="Fall Speed"
                  hint="Vertical drift multiplier"
                  value={snowDraft.speed}
                  min={0.25}
                  max={2.5}
                  step={0.05}
                  unit="x"
                  formatValue={(v) => `${Number(v).toFixed(2)}x`}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("speed", v)}
                />
                <CalibrationRow
                  label="Flake Size"
                  hint="Scale dots, pellets, and frost crystals"
                  value={snowDraft.size}
                  min={0.4}
                  max={2.0}
                  step={0.05}
                  unit="x"
                  formatValue={(v) => `${Number(v).toFixed(2)}x`}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("size", v)}
                />
                <CalibrationRow
                  label="Wind & Sway"
                  hint="Horizontal breeze and side-to-side drift"
                  value={snowDraft.wind}
                  min={0}
                  max={2.0}
                  step={0.05}
                  unit="x"
                  formatValue={(v) => `${Number(v).toFixed(2)}x`}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("wind", v)}
                />
                <CalibrationRow
                  label="Opacity"
                  hint="Subtle background feel vs crisp foreground"
                  value={Math.round(snowDraft.opacity * 100)}
                  min={15}
                  max={100}
                  step={5}
                  unit="%"
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("opacity", Number((v / 100).toFixed(2)))}
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <CalibrationRow
                  label="Desktop Confetti & Stars"
                  hint="Exact ribbons & glints on screens ≥ 768px"
                  value={nyDraft.confetti_count}
                  min={0}
                  max={140}
                  step={1}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("confetti_count", v)}
                />
                <CalibrationRow
                  label="Mobile Confetti & Stars"
                  hint="Exact ribbons & glints on phones"
                  value={nyDraft.mobile_confetti_count}
                  min={0}
                  max={80}
                  step={1}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("mobile_confetti_count", v)}
                />
                <CalibrationRow
                  label="Rising Bubbles"
                  hint="Slow champagne effervescence bubbles (desktop)"
                  value={nyDraft.bubbles_count}
                  min={0}
                  max={60}
                  step={1}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("bubbles_count", v)}
                />
                <CalibrationRow
                  label="Drift Speed"
                  hint="Speed of confetti falling & bubbles rising"
                  value={nyDraft.speed}
                  min={0.25}
                  max={2.5}
                  step={0.05}
                  unit="x"
                  formatValue={(v) => `${Number(v).toFixed(2)}x`}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("speed", v)}
                />
                <CalibrationRow
                  label="Particle Size"
                  hint="Scale metallic ribbons, stars, and bubbles"
                  value={nyDraft.size}
                  min={0.4}
                  max={2.0}
                  step={0.05}
                  unit="x"
                  formatValue={(v) => `${Number(v).toFixed(2)}x`}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("size", v)}
                />
                <CalibrationRow
                  label="Breeze & Sway"
                  hint="Side-to-side flutter of tumbling ribbons"
                  value={nyDraft.sway}
                  min={0}
                  max={2.0}
                  step={0.05}
                  unit="x"
                  formatValue={(v) => `${Number(v).toFixed(2)}x`}
                  disabled={!canEdit || saving}
                  onChange={(v) => updateField("sway", v)}
                />
                <div className="sm:col-span-2">
                  <CalibrationRow
                    label="Opacity"
                    hint="Keep sparkles understated behind copy or dial up for midnight"
                    value={Math.round(nyDraft.opacity * 100)}
                    min={15}
                    max={100}
                    step={5}
                    unit="%"
                    disabled={!canEdit || saving}
                    onChange={(v) => updateField("opacity", Number((v / 100).toFixed(2)))}
                  />
                </div>
              </div>
            )}
          </>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            {(isBlend ? isBlendDirty : isCalDirty) ? (
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold"
                style={{
                  backgroundColor: "var(--sem-amber-bg)",
                  borderColor: "var(--sem-amber-bd)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                Unsaved changes
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                <FiCheck size={12} /> Synced with {domain}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {isBlend ? (
              <button
                type="button"
                disabled={!canEdit || saving}
                onClick={() => {
                  setManualSnowPctDraft(45);
                  setSchedDraft(normalizeNyDailySchedule(DEFAULT_NY_DAILY_SCHEDULE));
                }}
                className="console-btn-secondary rounded-xl px-3 py-2 text-xs font-semibold"
              >
                <FiRotateCcw size={12} />
                Reset Default Ramp
              </button>
            ) : (
              <button
                type="button"
                disabled={!canEdit || saving || activePreset === "normal"}
                onClick={() => applyPreset("normal")}
                className="console-btn-secondary rounded-xl px-3 py-2 text-xs font-semibold"
              >
                <FiRotateCcw size={12} />
                Reset to Balanced
              </button>
            )}
            <button
              type="button"
              disabled={!canEdit || saving || !(isBlend ? isBlendDirty : isCalDirty)}
              onClick={handleSave}
              className="console-btn-primary rounded-xl px-4 py-2 text-xs font-bold"
            >
              {saving ? "Saving…" : isBlend ? "Save Blend & Schedule" : "Save Calibration"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
