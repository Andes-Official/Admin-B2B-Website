import { useEffect, useState } from "react";
import { FiCheckCircle, FiRotateCcw, FiSliders, FiX } from "react-icons/fi";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { auth } from "../../firebase";
import { computeQrLabelMetrics, DEFAULT_QR_PRINT_DIMS, generateQrDataUrl, normalizeQrPrintDims } from "../../utils/darkStore";
import {
  loadProfileQrPrintDims,
  QR_PRINT_PRESETS,
  readCachedQrPrintDims,
  saveProfileQrPrintDims,
} from "../../utils/qrPrintSettings";

export default function PrintSettingsModal({ open, onClose }) {
  const { client } = useHostelAuth();
  const uid = client?.uid || auth.currentUser?.uid || null;
  const profileEmail = client?.email || auth.currentUser?.email || "";

  const [widthMm, setWidthMm] = useState(DEFAULT_QR_PRINT_DIMS.widthMm);
  const [heightMm, setHeightMm] = useState(DEFAULT_QR_PRINT_DIMS.heightMm);
  const [marginMm, setMarginMm] = useState(DEFAULT_QR_PRINT_DIMS.marginMm);
  const [sampleQr, setSampleQr] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    if (!open) return undefined;
    setError("");
    setSavedNotice("");
    const cached = readCachedQrPrintDims(uid);
    setWidthMm(cached.widthMm);
    setHeightMm(cached.heightMm);
    setMarginMm(cached.marginMm);

    loadProfileQrPrintDims(uid).then((loaded) => {
      if (!alive) return;
      setWidthMm(loaded.widthMm);
      setHeightMm(loaded.heightMm);
      setMarginMm(loaded.marginMm);
    });
    generateQrDataUrl("A7K2", 260).then((url) => {
      if (alive) setSampleQr(url);
    });
    return () => {
      alive = false;
    };
  }, [open, uid]);

  if (!open) return null;

  const previewDims = normalizeQrPrintDims({ widthMm, heightMm, marginMm });
  const metrics = computeQrLabelMetrics(previewDims, "A7K2");
  const scalePxPerMm = Math.min(168 / previewDims.widthMm, 168 / previewDims.heightMm);
  const boxW = Math.round(previewDims.widthMm * scalePxPerMm);
  const boxH = Math.round(previewDims.heightMm * scalePxPerMm);
  const padPx = Math.max(1, Math.round(previewDims.marginMm * scalePxPerMm));
  const qrPx = Math.max(24, Math.round(metrics.qrMm * scalePxPerMm));
  const codePx = Math.max(10, Math.round(metrics.fontPt * 0.3528 * scalePxPerMm));

  const applyPreset = (preset) => {
    setWidthMm(preset.widthMm);
    setHeightMm(preset.heightMm);
    setMarginMm(preset.marginMm);
    setSavedNotice("");
    setError("");
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError("");
    setSavedNotice("");
    setBusy(true);
    try {
      const saved = await saveProfileQrPrintDims({ widthMm, heightMm, marginMm }, uid);
      setWidthMm(saved.widthMm);
      setHeightMm(saved.heightMm);
      setMarginMm(saved.marginMm);
      setSavedNotice(`Saved ${saved.widthMm} × ${saved.heightMm} mm (${saved.marginMm} mm margin) to your profile.`);
    } catch (err) {
      setError(err?.message || "Could not save print settings to your profile.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onClick={() => !busy && onClose?.()}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800">
              <FiSliders size={18} />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Default QR Print Settings</h3>
              <p className="text-[11px] font-medium text-slate-500">
                {profileEmail ? `Saved for ${profileEmail}` : "Saved to your profile"}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => onClose?.()}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40"
          >
            <FiX size={18} />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-5">
          <p className="text-xs leading-relaxed text-slate-600">
            Default printer size is <span className="font-bold text-slate-900">60 × 60 mm</span> (1 mm margin). Any change you save stays on your profile across logins and portals.
          </p>

          <div className="flex flex-wrap gap-1.5">
            {QR_PRINT_PRESETS.map((p) => {
              const active =
                Number(widthMm) === p.widthMm &&
                Number(heightMm) === p.heightMm &&
                Number(marginMm) === p.marginMm;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                    active
                      ? "border-[#1390f1] bg-[#1390f1] text-white"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Width (mm)
              </label>
              <input
                type="number"
                step="0.5"
                min={15}
                max={210}
                value={widthMm}
                onChange={(e) => {
                  setWidthMm(e.target.value);
                  setSavedNotice("");
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Height (mm)
              </label>
              <input
                type="number"
                step="0.5"
                min={15}
                max={297}
                value={heightMm}
                onChange={(e) => {
                  setHeightMm(e.target.value);
                  setSavedNotice("");
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Margin (mm)
              </label>
              <input
                type="number"
                step="0.5"
                min={0}
                max={10}
                value={marginMm}
                onChange={(e) => {
                  setMarginMm(e.target.value);
                  setSavedNotice("");
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600"
                required
              />
            </div>
          </div>

          <div className="flex flex-col items-center justify-center rounded-xl bg-[var(--bg-surface-2)] p-4">
            <div
              data-preserve-theme="true"
              className="flex flex-col items-center justify-center overflow-hidden bg-white text-center shadow-sm"
              style={{ width: boxW, height: boxH, padding: padPx, gap: Math.max(1, Math.round(metrics.gapMm * scalePxPerMm)) }}
            >
              {sampleQr ? (
                <img
                  src={sampleQr}
                  alt="Preview QR"
                  style={{ width: qrPx, height: qrPx, objectFit: "contain", display: "block", imageRendering: "pixelated" }}
                />
              ) : (
                <div className="animate-pulse bg-slate-100" style={{ width: qrPx, height: qrPx }} />
              )}
              <div
                className="font-mono font-black uppercase leading-none tracking-[0.12em] text-black"
                style={{ fontSize: codePx }}
              >
                A7K2
              </div>
            </div>
            <p className="mt-2 text-[11px] font-semibold text-slate-500">
              Preview: {previewDims.widthMm} × {previewDims.heightMm} mm (QR {metrics.qrMm} mm, no borders)
            </p>
          </div>

          {savedNotice && (
            <p className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
              <FiCheckCircle size={14} className="shrink-0" />
              <span>{savedNotice}</span>
            </p>
          )}

          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => applyPreset(DEFAULT_QR_PRINT_DIMS)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <FiRotateCcw size={13} /> Reset 60×60
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onClose?.()}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1] disabled:opacity-50"
              >
                {busy ? "Saving…" : "Save Default"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
