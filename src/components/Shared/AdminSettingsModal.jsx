import { useEffect, useState } from "react";
import { EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiEye,
  FiEyeOff,
  FiKey,
  FiLock,
  FiMap,
  FiRotateCcw,
  FiSettings,
  FiSliders,
  FiX,
} from "react-icons/fi";
import { isSuperAdminEmail } from "../../config/adminTabs";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { auth, db, functions } from "../../firebase";
import {
  computeQrLabelMetrics,
  DEFAULT_QR_PRINT_DIMS,
  generateQrDataUrl,
  normalizeQrPrintDims,
} from "../../utils/darkStore";
import {
  loadProfileQrPrintDims,
  QR_PRINT_PRESETS,
  readCachedQrPrintDims,
  saveProfileQrPrintDims,
} from "../../utils/qrPrintSettings";

const changeOwnPasswordFn = httpsCallable(functions, "changeOwnPassword", { timeout: 60000 });
const MODAL_EASE = [0.22, 0.8, 0.2, 1];

export default function AdminSettingsModal({ open, onClose }) {
  const { client, hasAdminPermissions, clearAuthAckForUid, forceSignOutWithNotice } = useHostelAuth();
  const navigate = useNavigate();
  const uid = client?.uid || auth.currentUser?.uid || null;
  const profileEmail = client?.email || auth.currentUser?.email || "";

  // Security & Password is strictly Admin-only (never manager/ops/finance/viewer/non-admin developer).
  const canEditSecurity = Boolean(
    client &&
      (isSuperAdminEmail(client) ||
        client.role === "admin" ||
        client.role === "dashboardAdmin" ||
        client.adminPermissions === true ||
        hasAdminPermissions)
  );

  // Maps & API Key is strictly Developer-only.
  const canEditApiKeys = Boolean(client && client.role === "developer");

  const [tab, setTab] = useState("print"); // 'print' | 'password' | 'maps'

  // Print Settings state
  const [widthMm, setWidthMm] = useState(DEFAULT_QR_PRINT_DIMS.widthMm);
  const [heightMm, setHeightMm] = useState(DEFAULT_QR_PRINT_DIMS.heightMm);
  const [marginMm, setMarginMm] = useState(DEFAULT_QR_PRINT_DIMS.marginMm);
  const [sampleQr, setSampleQr] = useState("");
  const [printBusy, setPrintBusy] = useState(false);
  const [printNotice, setPrintNotice] = useState("");
  const [printError, setPrintError] = useState("");

  // Maps & Integrations state (Developer only)
  const [gmapsKey, setGmapsKey] = useState("");
  const [savedGmapsKey, setSavedGmapsKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [mapBusy, setMapBusy] = useState(false);
  const [mapNotice, setMapNotice] = useState("");
  const [mapError, setMapError] = useState("");

  // Change Password state (Admin only)
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState("");

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setTab("print");
    setPrintError("");
    setPrintNotice("");
    setMapError("");
    setMapNotice("");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowCurrentPw(false);
    setShowNewPw(false);
    setPwBusy(false);
    setPwError("");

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
    if (canEditApiKeys) {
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

    const onKeyDown = (e) => {
      if (e.key === "Escape" && !printBusy && !mapBusy && !pwBusy) {
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      alive = false;
      unsubMap();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, uid, canEditApiKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  // Guard against stale tab state if permissions change
  const activeTab =
    tab === "password" && !canEditSecurity
      ? "print"
      : tab === "maps" && !canEditApiKeys
        ? "print"
        : tab;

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
    if (!canEditApiKeys || mapBusy) return;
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
          updatedBy: profileEmail || uid || "developer",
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

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (!canEditSecurity) return;
    setPwError("");
    if (!currentPassword) return setPwError("Enter your current password.");
    if (newPassword.length < 6) return setPwError("New password must be at least 6 characters.");
    if (newPassword === currentPassword) return setPwError("New password must be different from your current password.");
    if (newPassword !== confirmPassword) return setPwError("New password and confirmation do not match.");

    const user = auth.currentUser;
    const email = user?.email || client?.email || "";
    if (!user || !email) return setPwError("Your session is not signed in with an email/password account.");

    setPwBusy(true);
    try {
      const cred = EmailAuthProvider.credential(email, currentPassword);
      await reauthenticateWithCredential(user, cred);
      await user.getIdToken(true);
      await changeOwnPasswordFn({ newPassword, portal: "b2b" });
      clearAuthAckForUid?.(user.uid);
      onClose?.();
      await forceSignOutWithNotice?.(
        "Your password was changed. For security, all active sessions were signed out. Please sign in with your new password.",
        user.uid
      );
      navigate("/login", { replace: true });
    } catch (err) {
      const code = err?.code || "";
      if (code === "auth/wrong-password" || code === "auth/invalid-credential") {
        setPwError("Current password is incorrect.");
      } else if (code === "auth/too-many-requests") {
        setPwError("Too many attempts. Wait a moment and try again.");
      } else if (code === "auth/requires-recent-login") {
        setPwError("Please sign out and sign back in before changing your password.");
      } else {
        setPwError(err?.message || "Could not update password. Please try again.");
      }
      setPwBusy(false);
    }
  };

  const tabs = [
    { id: "print", label: "Thermal Printer", icon: FiSliders },
    ...(canEditSecurity ? [{ id: "password", label: "Security & Password", icon: FiKey }] : []),
    ...(canEditApiKeys ? [{ id: "maps", label: "Maps API Key", icon: FiMap }] : []),
  ];

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 console-font"
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: MODAL_EASE }}
            className="fixed inset-0 bg-[var(--bg-overlay)] backdrop-blur-[3px]"
            onClick={() => !printBusy && !mapBusy && !pwBusy && onClose?.()}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: MODAL_EASE }}
            className="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]">
                  <FiSettings size={17} />
                </span>
                <div>
                  <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Console Settings</h3>
                  <p className="text-[11.5px] font-medium text-[var(--text-muted)]">
                    {profileEmail || "Workspace preferences"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={printBusy || mapBusy || pwBusy}
                onClick={() => onClose?.()}
                aria-label="Close settings"
                className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <FiX size={18} />
              </button>
            </div>

            {/* Tabs */}
            <div className="flex gap-1 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50 px-5 pt-2">
              {tabs.map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-[12px] font-semibold transition-colors ${
                      active
                        ? "border-[var(--accent)] text-[var(--text-primary)]"
                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon size={13} /> {t.label}
                  </button>
                );
              })}
            </div>

            {/* Print Tab (Available to all signed-in staff) */}
            {activeTab === "print" && (
              <form onSubmit={handleSavePrint} className="space-y-4 p-5 text-[12.5px]">
                <p className="leading-relaxed text-[var(--text-secondary)]">
                  Default thermal sticker size is <strong className="tabular text-[var(--text-primary)]">60 × 60 mm</strong> (1 mm margin). Supports <span className="tabular">45–80 mm</span> rolls and syncs to your profile.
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
                        className={`tabular rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                          active
                            ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Width (mm)</label>
                    <input
                      type="number"
                      min={45}
                      max={80}
                      step="1"
                      value={widthMm}
                      onChange={(e) => setWidthMm(e.target.value)}
                      className="console-input tabular font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Height (mm)</label>
                    <input
                      type="number"
                      min={45}
                      max={80}
                      step="1"
                      value={heightMm}
                      onChange={(e) => setHeightMm(e.target.value)}
                      className="console-input tabular font-mono"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Margin (mm)</label>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      step="0.5"
                      value={marginMm}
                      onChange={(e) => setMarginMm(e.target.value)}
                      className="console-input tabular font-mono"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-center rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/60 py-3">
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
                  <div
                    className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-semibold"
                    style={{
                      backgroundColor: "var(--sem-emerald-bg)",
                      borderColor: "var(--sem-emerald-bd)",
                      color: "var(--sem-emerald-fg)",
                    }}
                  >
                    <FiCheckCircle size={14} /> {printNotice}
                  </div>
                )}
                {printError && (
                  <div
                    className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
                    style={{
                      backgroundColor: "var(--sem-rose-bg)",
                      borderColor: "var(--sem-rose-bd)",
                      color: "var(--sem-rose-fg)",
                    }}
                  >
                    {printError}
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => applyPreset(DEFAULT_QR_PRINT_DIMS)}
                    className="console-btn-secondary"
                  >
                    <FiRotateCcw size={13} /> Reset 60×60
                  </button>
                  <button
                    type="submit"
                    disabled={printBusy}
                    className="console-btn-primary"
                  >
                    {printBusy ? "Saving…" : "Save Print Settings"}
                  </button>
                </div>
              </form>
            )}

            {/* Security & Password Tab (Strictly Admin-only) */}
            {activeTab === "password" && canEditSecurity && (
              <form onSubmit={handleChangePassword} className="space-y-3.5 p-5 text-[12.5px]">
                <div
                  className="flex items-start gap-2 rounded-xl border p-3 text-[11.5px] font-medium leading-relaxed"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <FiAlertTriangle size={15} className="mt-0.5 shrink-0" />
                  <span>
                    Changing your password immediately signs out <strong>all active sessions</strong> across Admin and Manager portals. You will need to sign back in with the new password.
                  </span>
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    Current Password
                  </label>
                  <div className="relative">
                    <input
                      type={showCurrentPw ? "text" : "password"}
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="console-input pr-9"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPw((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      {showCurrentPw ? <FiEyeOff size={14} /> : <FiEye size={14} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPw ? "text" : "password"}
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="console-input pr-9"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPw((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      {showNewPw ? <FiEyeOff size={14} /> : <FiEye size={14} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    Confirm New Password
                  </label>
                  <input
                    type={showNewPw ? "text" : "password"}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="console-input"
                    required
                  />
                </div>
                {pwError && (
                  <div
                    className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
                    style={{
                      backgroundColor: "var(--sem-rose-bg)",
                      borderColor: "var(--sem-rose-bd)",
                      color: "var(--sem-rose-fg)",
                    }}
                  >
                    {pwError}
                  </div>
                )}
                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={pwBusy}
                    className="console-btn-primary"
                  >
                    <FiLock size={13} /> {pwBusy ? "Updating…" : "Update Password & Sign Out"}
                  </button>
                </div>
              </form>
            )}

            {/* Maps API Key Tab (Strictly Developer-only) */}
            {activeTab === "maps" && canEditApiKeys && (
              <form onSubmit={handleSaveMapsKey} className="space-y-4 p-5 text-[12.5px]">
                <div className="space-y-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                      <FiKey size={13} className="text-[var(--accent)]" /> Google Maps API Key (Developer Only)
                    </span>
                    <span
                      className="rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase"
                      style={
                        savedGmapsKey
                          ? {
                              backgroundColor: "var(--sem-emerald-bg)",
                              borderColor: "var(--sem-emerald-bd)",
                              color: "var(--sem-emerald-fg)",
                            }
                          : {
                              backgroundColor: "var(--sem-slate-bg)",
                              borderColor: "var(--sem-slate-bd)",
                              color: "var(--sem-slate-fg)",
                            }
                      }
                    >
                      {savedGmapsKey ? "Configured" : "Free Esri / OSM Active"}
                    </span>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                    All maps already run with zero API key using Esri &amp; OpenStreetMap tiles. Add a Google Maps JavaScript API key only when enabling Google Road / Satellite / Traffic layers.
                  </p>
                </div>

                <div>
                  <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    API Key
                  </label>
                  <div className="relative">
                    <input
                      type={showKey ? "text" : "password"}
                      autoComplete="off"
                      value={gmapsKey}
                      onChange={(e) => setGmapsKey(e.target.value)}
                      placeholder="AIzaSy… (leave blank for free maps)"
                      className="console-input pr-9 font-mono text-[12px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      title={showKey ? "Hide key" : "Show key"}
                    >
                      {showKey ? <FiEyeOff size={14} /> : <FiEye size={14} />}
                    </button>
                  </div>
                </div>

                {mapNotice && (
                  <div
                    className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-semibold"
                    style={{
                      backgroundColor: "var(--sem-emerald-bg)",
                      borderColor: "var(--sem-emerald-bd)",
                      color: "var(--sem-emerald-fg)",
                    }}
                  >
                    <FiCheckCircle size={14} /> {mapNotice}
                  </div>
                )}
                {mapError && (
                  <div
                    className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
                    style={{
                      backgroundColor: "var(--sem-rose-bg)",
                      borderColor: "var(--sem-rose-bd)",
                      color: "var(--sem-rose-fg)",
                    }}
                  >
                    {mapError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  {savedGmapsKey && (
                    <button
                      type="button"
                      disabled={mapBusy}
                      onClick={() => setGmapsKey("")}
                      className="console-btn-secondary"
                    >
                      Clear Key
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={mapBusy}
                    className="console-btn-primary"
                  >
                    {mapBusy ? "Saving…" : "Save Map Settings"}
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
