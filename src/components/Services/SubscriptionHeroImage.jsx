import { useEffect, useState } from "react";
import { collection, deleteField, doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { FiAlertTriangle, FiUpload, FiX } from "react-icons/fi";
import { auth, db } from "../../firebase";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import { useStoreConfig } from "../../hooks/useStoreConfig";
import { uploadServiceImage } from "../../utils/serviceCatalog";

/**
 * The picture at the top of the app's Subscription screen (the towels):
 * store_settings/config subscription_hero_image. Empty means the app's own
 * picture. Customers on an app version that has this screen pick it up
 * straight away.
 */
export default function SubscriptionHeroImage({ isViewer }) {
  const { notify } = useConsoleNotice();
  const [url, setUrl] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const { config: storeCfg, loaded: storeCfgLoaded, error: storeCfgErr } = useStoreConfig();

  useEffect(() => {
    if (!storeCfgLoaded) return;
    if (storeCfgErr) {
      setError(storeCfgErr.message);
      notify.error(storeCfgErr, { title: "Could not load hero picture", action: "load_subscription_hero" });
      return;
    }
    setUrl(String((storeCfg || {}).subscription_hero_image || ""));
  }, [storeCfg, storeCfgLoaded, storeCfgErr, notify]);

  const save = async (next, action) => {
    setBusy(true);
    setError("");
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "store_settings", "config"),
        { subscription_hero_image: next || deleteField(), updatedAt: serverTimestamp() }, { merge: true });
      batch.set(doc(collection(db, "admin_settings_audit")), {
        kind: "subscription_hero_image", target: "store_settings/config", action,
        before: { subscription_hero_image: url || null }, after: { subscription_hero_image: next || null },
        by: auth.currentUser?.email || null, byUid: auth.currentUser?.uid || null, at: serverTimestamp(),
      });
      await batch.commit();
      setConfirmResetOpen(false);
      notify.success(action === "reset" ? "Reset to app default" : "Subscription picture updated", {
        message: action === "reset"
          ? "The app's default Subscription screen picture will now be shown."
          : "Customers on the latest app version will see the new picture straight away.",
      });
    } catch (e) {
      const denied = e?.code === "permission-denied" || e?.code === "storage/unauthorized";
      const msg = denied
        ? "Your account can't change this. Only the owner accounts can."
        : e?.message || "Couldn't save.";
      setError(msg);
      notify.error(e, {
        code: denied ? "ANDES-SUB-403" : "ANDES-FS-500",
        title: "Could not update picture",
        action: "save_subscription_hero",
      });
    } finally {
      setBusy(false);
    }
  };

  const pick = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!/^image\//.test(f.type)) {
      const msg = "Choose an image file.";
      setError(msg);
      notify.warn("Unsupported file", { code: "ANDES-SUB-422", message: msg });
      return;
    }
    if (f.size > 8 * 1024 * 1024) {
      const msg = "That image is too large. Use one under 8 MB.";
      setError(msg);
      notify.warn("Image too large", { code: "ANDES-SUB-422", message: msg });
      return;
    }
    setBusy(true);
    setError("");
    try {
      const uploaded = await uploadServiceImage(f, "subscription-hero");
      await save(uploaded, "set");
    } catch (err) {
      setError(err?.message || "Couldn't upload the picture.");
      notify.error(err, { title: "Could not upload picture", action: "upload_subscription_hero" });
      setBusy(false);
    }
  };

  if (url === null) {
    return error ? (
      <p
        className="rounded-xl border px-3.5 py-3 text-[12.5px] font-semibold"
        style={{
          backgroundColor: "var(--sem-rose-bg)",
          borderColor: "var(--sem-rose-bd)",
          color: "var(--sem-rose-fg)",
        }}
      >
        {error}
      </p>
    ) : null;
  }

  return (
    <div className="console-bento flex flex-wrap items-center justify-between gap-4 p-5">
      <div className="flex min-w-0 items-center gap-4">
        <div
          className="flex h-20 w-28 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-hairline)]"
          style={{ backgroundColor: "#1390f1" }}
        >
          {url ? (
            <img src={url} alt="Subscription header preview" loading="lazy" decoding="async" className="h-full w-full object-contain" />
          ) : (
            <span className="px-2 text-center text-[11px] font-semibold text-white/90">App default</span>
          )}
        </div>
        <div className="min-w-0">
          <h2 className="font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
            Subscription screen picture
          </h2>
          <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
            The picture on the blue header of the Subscription screen in the app. A PNG with a transparent background looks best.
          </p>
          {error && (
            <p className="mt-1 text-[12px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
              {error}
            </p>
          )}
        </div>
      </div>

      {!isViewer && (
        <div className="flex flex-wrap items-center gap-2">
          <label
            className={`console-btn-primary cursor-pointer px-3 py-2 text-[12px] ${busy ? "pointer-events-none opacity-50" : ""}`}
          >
            <FiUpload size={13} />
            <span>{busy ? "Saving…" : url ? "Change picture" : "Upload picture"}</span>
            <input type="file" accept="image/*" className="hidden" onChange={pick} />
          </label>
          {url && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmResetOpen(true)}
              className="console-btn-secondary px-3 py-2 text-[12px]"
            >
              Use app default
            </button>
          )}
        </div>
      )}

      {confirmResetOpen && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !busy && setConfirmResetOpen(false)}
        >
          <div
            className="console-bento w-full max-w-md overflow-hidden p-0 shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-start justify-between gap-3 border-b px-5 py-4"
              style={{
                backgroundColor: "var(--sem-amber-bg)",
                borderColor: "var(--sem-amber-bd)",
              }}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <FiAlertTriangle size={15} />
                </span>
                <div>
                  <h3 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                    Use the app&apos;s default picture?
                  </h3>
                  <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
                    Removes the custom hero image from <span className="font-mono">store_settings/config</span>.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmResetOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <FiX size={16} />
              </button>
            </div>
            <div className="space-y-4 p-5 text-[12.5px] text-[var(--text-secondary)]">
              <p>
                The Subscription screen header in the customer app will switch back to the built-in default artwork right away.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmResetOpen(false)}
                  className="console-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => save("", "reset")}
                  className="console-btn-primary"
                >
                  {busy ? "Resetting…" : "Use app default"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
