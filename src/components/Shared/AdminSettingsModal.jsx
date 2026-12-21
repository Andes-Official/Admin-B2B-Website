import { useEffect, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { FiCheckCircle, FiEye, FiEyeOff, FiKey, FiMap, FiRotateCcw, FiSettings, FiSliders, FiX } from "react-icons/fi";
import { isSuperAdminEmail } from "../../config/adminTabs";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { auth, db } from "../../firebase";
import { computeQrLabelMetrics, DEFAULT_QR_PRINT_DIMS, generateQrDataUrl, normalizeQrPrintDims } from "../../utils/darkStore";
import {
  loadProfileQrPrintDims,
  QR_PRINT_PRESETS,
  readCachedQrPrintDims,
  saveProfileQrPrintDims,
} from "../../utils/qrPrintSettings";

export default function AdminSettingsModal({ open, onClose }) {
  const { client } = useHostelAuth();
  const uid = client?.uid || auth.currentUser?.uid || null;
  const profileEmail = client?.email || auth.currentUser?.email || "";
  const isStrictAdmin = Boolean(
    client && (isSuperAdminEmail(client) || client.role === "admin" || client.adminPermissions === true)
  );

  const [tab, setTab] = useState("print"); // 'print' | 'maps'

  // Print Settings state
  const [widthMm, setWidthMm] = useState(DEFAULT_QR_PRINT_DIMS.widthMm);
  const [heightMm, setHeightMm] = useState(DEFAULT_QR_PRINT_DIMS.heightMm);
  const [marginMm, setMarginMm] = useState(DEFAULT_QR_PRINT_DIMS.marginMm);
  const [sampleQr, setSampleQr] = useState("");
  const [printBusy, setPrintBusy] = useState(false);
  const [printNotice, setPrintNotice] = useState("");
  const [printError, setPrintError] = useState("");

  // Maps & Integrations state (Admin only)
  const [gmapsKey, setGmapsKey] = useState("");
  const [savedGmapsKey, setSavedGmapsKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [mapBusy, setMapBusy] = useState(false);
  const [mapNotice, setMapNotice] = useState("");
  const [mapError, setMapError] = useState("");

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setPrintError("");
    setPrintNotice("");
    setMapError("");
    setMapNotice("");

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
    generateQrDataUrl("A7K2", 240).then((url) => {
      if (alive) setSampleQr(url);
    });

    let unsubMap = () => {};
    if (isStrictAdmin) {
      unsubMap = onSnapshot(
        doc(db, "feature_flags", "rider_tracking"),
        (snap) => {
          if (!alive) return;
          const k = String(snap.data()?.googleMapsApiKey || "").trim();
          setSavedGmapsKey(k);
          setGmapsKey(k);
        },
        () => {}
      );
    }

    return () => {
      alive = false;
      unsubMap();
    };
  }, [open, uid, isStrictAdmin]);

  if (!open) return null;

  const previewDims = normalizeQrPrintDims({ widthMm, heightMm, marginMm });
  const metrics = computeQrLabelMetrics(previewDims, "A7K2");
  const scalePxPerMm = Math.min(148 / previewDims.widthMm, 148 / previewDims.heightMm);
  const boxW = Math.round(previewDims.widthMm * scalePxPerMm);
  const boxH = Math.round(previewDims.heightMm * scalePxPerMm);
  const padPx = Math.max(1, Math.round(previewDims.marginMm * scalePxPerMm));
  const qrPx = Math.max(24, Math.round(metrics.qrMm * scalePxPerMm));
  const codePx = Math.max(10, Math.round(metrics.fontPt * 0.3528 * scalePxPerMm));

  const applyPreset = (preset) => {
    setWidthMm(preset.widthMm);
    setHeightMm(preset.heightMm);
    setMarginMm(preset.marginMm);
    setPrintNotice("");
    setPrintError("");
  };

  const handleSavePrint = async (e) => {
    e.preventDefault();
    setPrintError("");
    setPrintNotice("");
    setPrintBusy(true);
    try {
      const saved = await saveProfileQrPrintDims({ widthMm, heightMm, marginMm }, uid);
      setWidthMm(saved.widthMm);
      setHeightMm(saved.heightMm);
      setMarginMm(saved.marginMm);
      setPrintNotice(`Saved ${saved.widthMm} × ${saved.heightMm} mm (${saved.marginMm} mm margin) to your profile.`);
    } catch (err) {
      setPrintError(err?.message || "Could not save print settings.");
    } finally {
      setPrintBusy(false);
    }
  };

  const handleSaveMapsKey = async (e) => {
    e.preventDefault();
    if (!isStrictAdmin || mapBusy) return;
    setMapBusy(true);
    setMapError("");
    setMapNotice("");
    try {
      const trimmed = gmapsKey.trim();
      await setDoc(
        doc(db, "feature_flags", "rider_tracking"),
        {
          googleMapsApiKey: trimmed,
          updatedAt: serverTimestamp(),
          updatedBy: profileEmail || uid || "admin",
        },
        { merge: true }
      );
      setSavedGmapsKey(trimmed);
      setMapNotice(
        trimmed
          ? "Google Maps API key saved. Live Map will use Google Maps automatically."
          : "Google Maps API key cleared. Live Map will use the built-in free Esri / OpenStreetMap tiles."
      );
    } catch (err) {
      setMapError(err?.message || "Could not save Google Maps API key.");
    } finally {
      setMapBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onClick={() => !printBusy && !mapBusy && onClose?.()}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#112d25] text-[#bceb90]">
              <FiSettings size={17} />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Settings</h3>
              <p className="text-[11px] font-medium text-slate-500">
                {profileEmail || "Workspace preferences"}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={printBusy || mapBusy}
            onClick={() => onClose?.()}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40"
          >
            <FiX size={18} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-slate-100 bg-slate-50/50 px-5 pt-2">
          <button
            type="button"
            onClick={() => setTab("print")}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-extrabold transition ${
              tab === "print"
                ? "border-[#112d25] text-[#112d25]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <FiSliders size={13} /> Print Settings
          </button>
          {isStrictAdmin && (
            <button
              type="button"
              onClick={() => setTab("maps")}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-extrabold transition ${
                tab === "maps"
                  ? "border-[#112d25] text-[#112d25]"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <FiMap size={13} /> Maps &amp; API Key
            </button>
          )}
        </div>

        {/* Print Tab */}
        {tab === "print" && (
          <form onSubmit={handleSavePrint} className="space-y-4 p-5 text-xs">
            <p className="leading-relaxed text-slate-600">
              Default thermal sticker size is <strong className="text-slate-900">60 × 60 mm</strong> (1 mm margin). Changes save to your profile across logins.
            </p>

            <div className="flex flex-wrap gap-1.5">
              {QR_PRINT_PRESETS.map((preset) => {
                const active =
                  Number(widthMm) === preset.widthMm &&
                  Number(heightMm) === preset.heightMm &&
                  Number(marginMm) === preset.marginMm;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-extrabold transition ${
                      active
                        ? "border-[#112d25] bg-[#112d25] text-[#bceb90]"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="mb-1 block text-[10px] font-black uppercase text-slate-400">Width (mm)</label>
                <input
                  type="number"
                  min={20}
                  max={150}
                  step="1"
                  value={widthMm}
                  onChange={(e) => setWidthMm(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-bold text-slate-900 outline-none focus:border-emerald-600"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-black uppercase text-slate-400">Height (mm)</label>
                <input
                  type="number"
                  min={20}
                  max={150}
                  step="1"
                  value={heightMm}
                  onChange={(e) => setHeightMm(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-bold text-slate-900 outline-none focus:border-emerald-600"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-black uppercase text-slate-400">Margin (mm)</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  step="0.5"
                  value={marginMm}
                  onChange={(e) => setMarginMm(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-bold text-slate-900 outline-none focus:border-emerald-600"
                />
              </div>
            </div>

            <div className="flex items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 py-3">
              <div
                style={{ width: boxW, height: boxH, padding: padPx }}
                className="flex flex-col items-center justify-between bg-white shadow-sm ring-1 ring-slate-200"
              >
                {sampleQr ? (
                  <img src={sampleQr} alt="Sample QR" style={{ width: qrPx, height: qrPx }} className="object-contain" />
                ) : (
                  <div style={{ width: qrPx, height: qrPx }} className="bg-slate-100" />
                )}
                <span style={{ fontSize: codePx, lineHeight: 1 }} className="font-mono font-black tracking-wider text-black">
                  A7K2
                </span>
              </div>
            </div>

            {printNotice && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 font-bold text-emerald-800">
                <FiCheckCircle size={14} /> {printNotice}
              </div>
            )}
            {printError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-700">
                {printError}
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => applyPreset(DEFAULT_QR_PRINT_DIMS)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 font-bold text-slate-600 hover:bg-slate-50"
              >
                <FiRotateCcw size={13} /> Reset 60×60
              </button>
              <button
                type="submit"
                disabled={printBusy}
                className="rounded-xl bg-[#112d25] px-4 py-2 font-extrabold text-[#bceb90] hover:bg-[#1a4337] disabled:opacity-50"
              >
                {printBusy ? "Saving..." : "Save Print Settings"}
              </button>
            </div>
          </form>
        )}

        {/* Maps & API Key Tab (Admin Only) */}
        {tab === "maps" && isStrictAdmin && (
          <form onSubmit={handleSaveMapsKey} className="space-y-4 p-5 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-extrabold text-slate-900">
                  <FiKey size={13} className="text-emerald-700" /> Google Maps API Key (Optional)
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                    savedGmapsKey ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {savedGmapsKey ? "Configured" : "Free Esri / OSM Active"}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600">
                All maps already work with zero API key using high-resolution Esri &amp; OpenStreetMap tiles. Add a Google Maps JavaScript API key only if you want Google Road / Satellite / Traffic layers on Live Map.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-[10px] font-black uppercase text-slate-400">API Key</label>
              <div className="relative">
                <input
                  type={showKey ? "text" : "password"}
                  autoComplete="off"
                  value={gmapsKey}
                  onChange={(e) => setGmapsKey(e.target.value)}
                  placeholder="AIzaSy... (leave blank to use free maps)"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-3 pr-9 font-mono text-[11.5px] font-semibold text-slate-900 outline-none focus:border-emerald-600"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  title={showKey ? "Hide key" : "Show key"}
                >
                  {showKey ? <FiEyeOff size={14} /> : <FiEye size={14} />}
                </button>
              </div>
            </div>

            {mapNotice && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 font-bold text-emerald-800">
                <FiCheckCircle size={14} /> {mapNotice}
              </div>
            )}
            {mapError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-bold text-rose-700">
                {mapError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              {savedGmapsKey && (
                <button
                  type="button"
                  disabled={mapBusy}
                  onClick={() => setGmapsKey("")}
                  className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600 hover:bg-slate-50"
                >
                  Clear Key
                </button>
              )}
              <button
                type="submit"
                disabled={mapBusy}
                className="rounded-xl bg-[#112d25] px-4 py-2 font-extrabold text-[#bceb90] hover:bg-[#1a4337] disabled:opacity-50"
              >
                {mapBusy ? "Saving..." : "Save Map Settings"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
