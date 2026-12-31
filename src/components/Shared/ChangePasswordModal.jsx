import { useEffect, useState } from "react";
import { EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { useNavigate } from "react-router-dom";
import { FiAlertTriangle, FiEye, FiEyeOff, FiKey, FiLock, FiX } from "react-icons/fi";
import { auth, functions } from "../../firebase";
import { useHostelAuth } from "../../context/HostelAuthContext";

const changeOwnPasswordFn = httpsCallable(functions, "changeOwnPassword", { timeout: 60000 });

export default function ChangePasswordModal({ open, onClose }) {
  const { client, clearAuthAckForUid, forceSignOutWithNotice } = useHostelAuth();
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowCurrent(false);
    setShowNew(false);
    setBusy(false);
    setError("");
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape" && !busy) onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (!currentPassword) {
      setError("Enter your current password.");
      return;
    }
    if (newPassword.length < 6) {
      setError("New password must be at least 6 characters.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("New password must be different from your current password.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New password and confirmation do not match.");
      return;
    }

    const user = auth.currentUser;
    const email = user?.email || client?.email || "";
    if (!user || !email) {
      setError("Your session is not signed in with an email/password account.");
      return;
    }

    setBusy(true);
    try {
      const cred = EmailAuthProvider.credential(email, currentPassword);
      await reauthenticateWithCredential(user, cred);
      await user.getIdToken(true);
      await changeOwnPasswordFn({ newPassword, portal: "b2b" });

      clearAuthAckForUid?.(user.uid);
      onClose?.();
      await forceSignOutWithNotice?.(
        "Your password was changed. For security, all active sessions were signed out. Please sign in with your new password.",
        user.uid,
      );
      navigate("/login", { replace: true });
    } catch (err) {
      const code = err?.code || "";
      if (code === "auth/wrong-password" || code === "auth/invalid-credential") {
        setError("Current password is incorrect.");
      } else if (code === "auth/too-many-requests") {
        setError("Too many attempts. Wait a moment and try again.");
      } else if (code === "auth/requires-recent-login") {
        setError("Please sign out and sign back in before changing your password.");
      } else {
        setError(err?.message || "Could not update password. Please try again.");
      }
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center p-4 backdrop-blur-sm"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={() => !busy && onClose?.()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Change Password"
        className="w-full max-w-md overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--shadow-lg)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="console-medallion"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              <FiKey size={16} />
            </span>
            <div>
              <h3 className="font-display text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                Change Password
              </h3>
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                {client?.email || auth.currentUser?.email || ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => onClose?.()}
            className="console-btn-secondary h-8 w-8 p-0 disabled:opacity-40"
          >
            <FiX size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div
            className="flex items-start gap-2.5 rounded-xl border p-3 text-xs"
            style={{
              backgroundColor: "var(--sem-amber-bg)",
              borderColor: "var(--sem-amber-bd)",
              color: "var(--sem-amber-fg)",
            }}
          >
            <FiAlertTriangle className="mt-0.5 shrink-0" size={15} />
            <div>
              <p className="font-semibold">All active sessions will be signed out</p>
              <p className="mt-0.5 text-[11px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                Changing your password immediately signs you out of every open Admin Portal, Manager Dashboard, and connected app session. You will need to sign in again with your new password.
                {!(String(client?.role || "").trim() === "developer" && Boolean(client?.adminPermissions))
                  ? " For security, you also won't be able to change other people's passwords for 24 hours."
                  : ""}
              </p>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
              Current Password
            </label>
            <div className="relative">
              <FiLock className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" size={14} style={{ color: "var(--text-muted)" }} />
              <input
                type={showCurrent ? "text" : "password"}
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="console-input py-2.5 pl-9 pr-10 text-xs"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2"
                style={{ color: "var(--text-muted)" }}
                tabIndex={-1}
              >
                {showCurrent ? <FiEyeOff size={15} /> : <FiEye size={15} />}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
              New Password
            </label>
            <div className="relative">
              <FiKey className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" size={14} style={{ color: "var(--text-muted)" }} />
              <input
                type={showNew ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="console-input py-2.5 pl-9 pr-10 text-xs"
              />
              <button
                type="button"
                onClick={() => setShowNew((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2"
                style={{ color: "var(--text-muted)" }}
                tabIndex={-1}
              >
                {showNew ? <FiEyeOff size={15} /> : <FiEye size={15} />}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
              Confirm New Password
            </label>
            <input
              type={showNew ? "text" : "password"}
              autoComplete="new-password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="console-input py-2.5 text-xs"
            />
          </div>

          {error && (
            <p
              className="rounded-lg border px-3 py-2 text-xs font-semibold"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => onClose?.()}
              className="console-btn-secondary px-3.5 py-2 text-xs disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="console-btn-primary px-4 py-2 text-xs disabled:opacity-50"
            >
              {busy ? "Updating & signing out…" : "Update Password"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
