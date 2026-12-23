import { useEffect, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiCheckCircle,
  FiMessageCircle,
  FiSave,
  FiSend,
  FiShield,
  FiSliders,
} from "react-icons/fi";
import { db, functions } from "../../firebase";
import { logStaffActivity } from "../../utils/staffActivityLog";

const DEFAULT_SLA_CONFIG = {
  enabled: true,
  whatsAppEnabled: true,
  messageTemplate:
    "Hi {{name}}, your Andes Laundry order #{{orderNumber}} is taking slightly longer than expected. Our team has prioritized it and will deliver it at the earliest. Apologies for the delay!",
  metaTemplateName: "",
};

export default function OpsAlertsSettingsPanel({ canEdit = false, onToast }) {
  const [cap, setCap] = useState(20);
  const [slaCfg, setSlaCfg] = useState(DEFAULT_SLA_CONFIG);
  const [savingOps, setSavingOps] = useState(false);

  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgChatIdsText, setTgChatIdsText] = useState("");
  const [tgIncludeBagHistory, setTgIncludeBagHistory] = useState(true);
  const [tgIncludeOrderHistory, setTgIncludeOrderHistory] = useState(true);
  const [tgHasToken, setTgHasToken] = useState(false);
  const [tgBotTokenInput, setTgBotTokenInput] = useState("");
  const [savingTg, setSavingTg] = useState(false);
  const [testingTg, setTestingTg] = useState(false);
  const [errMsg, setErrMsg] = useState("");

  useEffect(() => {
    const unsubCfg = onSnapshot(
      doc(db, "store_settings", "config"),
      (snap) => {
        const d = snap.data() || {};
        const rawCap = Number(d.riderDailyOrderCap);
        setCap(Number.isFinite(rawCap) && rawCap > 0 ? Math.round(rawCap) : 20);
        setSlaCfg({
          ...DEFAULT_SLA_CONFIG,
          ...(d.slaApologyConfig && typeof d.slaApologyConfig === "object" ? d.slaApologyConfig : {}),
        });
      },
      () => {}
    );

    const unsubTg = onSnapshot(
      doc(db, "store_settings", "telegram_alerts"),
      (snap) => {
        const d = snap.data() || {};
        setTgEnabled(Boolean(d.enabled));
        setTgChatIdsText(Array.isArray(d.chatIds) ? d.chatIds.join(", ") : "");
        setTgIncludeBagHistory(d.includeBagHistory !== false);
        setTgIncludeOrderHistory(d.includeOrderHistory !== false);
        setTgHasToken(Boolean(d.hasToken));
      },
      () => {}
    );

    return () => {
      unsubCfg();
      unsubTg();
    };
  }, []);

  const handleSaveOpsConfig = async (e) => {
    e?.preventDefault?.();
    if (!canEdit) return;
    setErrMsg("");
    const cleanCap = Math.max(1, Math.min(200, Math.round(Number(cap) || 20)));
    setSavingOps(true);
    try {
      await setDoc(
        doc(db, "store_settings", "config"),
        {
          riderDailyOrderCap: cleanCap,
          slaApologyConfig: {
            enabled: Boolean(slaCfg.enabled),
            whatsAppEnabled: Boolean(slaCfg.whatsAppEnabled),
            messageTemplate: String(slaCfg.messageTemplate || "").trim(),
            metaTemplateName: String(slaCfg.metaTemplateName || "").trim(),
          },
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setCap(cleanCap);
      logStaffActivity({
        action: "ops_settings_updated",
        details: `Saved Rider Daily Cap (${cleanCap}) & SLA Apology settings`,
        metadata: { riderDailyOrderCap: cleanCap, slaEnabled: Boolean(slaCfg.enabled) },
      });
      onToast?.(`Saved Rider Daily Cap (${cleanCap}) & SLA Apology settings`);
    } catch (err) {
      setErrMsg(err?.message || "Failed to save Operations & SLA settings.");
    } finally {
      setSavingOps(false);
    }
  };

  const handleSaveTelegram = async (e) => {
    e?.preventDefault?.();
    if (!canEdit) return;
    setErrMsg("");
    setSavingTg(true);
    try {
      const chatIds = tgChatIdsText
        .split(/[\s,;]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      const payload = {
        enabled: Boolean(tgEnabled),
        chatIds,
        includeBagHistory: Boolean(tgIncludeBagHistory),
        includeOrderHistory: Boolean(tgIncludeOrderHistory),
      };
      if (tgBotTokenInput.trim()) {
        payload.botToken = tgBotTokenInput.trim();
      }
      await httpsCallable(functions, "adminSaveTelegramBotConfig")(payload);
      setTgBotTokenInput("");
      logStaffActivity({
        action: "telegram_config_updated",
        details: `Updated Telegram conflict alerts (${payload.enabled ? "enabled" : "disabled"})`,
        metadata: { enabled: payload.enabled, chatCount: chatIds.length },
      });
      onToast?.("Saved Telegram conflict alert configuration securely.");
    } catch (err) {
      setErrMsg(err?.message || "Failed to save Telegram alert settings.");
    } finally {
      setSavingTg(false);
    }
  };

  const handleTestTelegram = async () => {
    if (!canEdit || testingTg) return;
    setErrMsg("");
    setTestingTg(true);
    try {
      await httpsCallable(functions, "adminTestTelegramAlert")({});
      onToast?.("Test Telegram alert sent!");
    } catch (err) {
      setErrMsg(err?.message || "Telegram test alert failed.");
    } finally {
      setTestingTg(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
              <FiSliders size={15} className="text-emerald-700" />
              Operations &amp; Alerts Settings
            </h2>
            <p className="text-xs text-slate-500">
              Configure Rider Daily Order Cap, SLA Auto-Priority &amp; WhatsApp Apology messages, and Telegram Conflict Alerts.
            </p>
          </div>
          {!canEdit && (
            <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-500">
              View Only
            </span>
          )}
        </div>
        {errMsg && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
            {errMsg}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Rider Daily Order Cap + SLA Apology */}
        <form
          onSubmit={handleSaveOpsConfig}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
            <span className="rounded-xl bg-emerald-50 p-2 text-emerald-700">
              <FiShield size={15} />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Rider Daily Cap &amp; SLA Auto-Priority
              </h3>
              <p className="text-[11px] text-slate-500">Stored in store_settings/config</p>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">
              Rider Daily Order Cap
            </label>
            <input
              type="number"
              min={1}
              max={200}
              disabled={!canEdit || savingOps}
              value={cap}
              onChange={(e) => setCap(e.target.value)}
              className="w-36 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-black text-slate-900 disabled:opacity-60"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Default is <strong>20</strong> open orders per rider per day. Enforced by auto-assign and manual assign callables.
            </p>
          </div>

          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-bold text-slate-800">
              <span>Enable SLA Auto-Priority Escalation</span>
              <input
                type="checkbox"
                disabled={!canEdit || savingOps}
                checked={Boolean(slaCfg.enabled)}
                onChange={(e) => setSlaCfg((prev) => ({ ...prev, enabled: e.target.checked }))}
                className="h-4 w-4 accent-emerald-700"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-bold text-slate-800">
              <span>Send WhatsApp SLA Apology Automatically</span>
              <input
                type="checkbox"
                disabled={!canEdit || savingOps || !slaCfg.enabled}
                checked={Boolean(slaCfg.whatsAppEnabled)}
                onChange={(e) => setSlaCfg((prev) => ({ ...prev, whatsAppEnabled: e.target.checked }))}
                className="h-4 w-4 accent-emerald-700"
              />
            </label>

            <div>
              <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">
                Meta WhatsApp Template Name (Optional)
              </label>
              <input
                type="text"
                disabled={!canEdit || savingOps}
                value={slaCfg.metaTemplateName || ""}
                onChange={(e) => setSlaCfg((prev) => ({ ...prev, metaTemplateName: e.target.value }))}
                placeholder="e.g. sla_delay_apology_v1"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800 disabled:opacity-60"
              />
            </div>

            <div>
              <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">
                Apology Message Template
              </label>
              <textarea
                rows={4}
                disabled={!canEdit || savingOps}
                value={slaCfg.messageTemplate || ""}
                onChange={(e) => setSlaCfg((prev) => ({ ...prev, messageTemplate: e.target.value }))}
                placeholder="Use {{name}} and {{orderNumber}} placeholders..."
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 disabled:opacity-60"
              />
            </div>
          </div>

          {canEdit && (
            <button
              type="submit"
              disabled={savingOps}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#112d25] px-4 py-2 text-xs font-extrabold text-[#bceb90] hover:bg-[#1a4337] disabled:opacity-50"
            >
              <FiSave size={13} /> {savingOps ? "Saving..." : "Save Cap & SLA Settings"}
            </button>
          )}
        </form>

        {/* Telegram Conflict Alerts */}
        <form
          onSubmit={handleSaveTelegram}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <span className="rounded-xl bg-sky-50 p-2 text-sky-700">
                <FiMessageCircle size={15} />
              </span>
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Telegram Conflict Alerts
                </h3>
                <p className="text-[11px] text-slate-500">
                  Token is stored server-side only (via adminSaveTelegramBotConfig)
                </p>
              </div>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
                tgHasToken ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
              }`}
            >
              {tgHasToken ? (
                <>
                  <FiCheckCircle size={10} /> Token Set
                </>
              ) : (
                "No Token"
              )}
            </span>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs font-bold text-slate-800">
            <span>Enable Telegram Alerts</span>
            <input
              type="checkbox"
              disabled={!canEdit || savingTg}
              checked={tgEnabled}
              onChange={(e) => setTgEnabled(e.target.checked)}
              className="h-4 w-4 accent-sky-700"
            />
          </label>

          <div>
            <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">
              Telegram Chat IDs (comma or space separated)
            </label>
            <input
              type="text"
              disabled={!canEdit || savingTg}
              value={tgChatIdsText}
              onChange={(e) => setTgChatIdsText(e.target.value)}
              placeholder="e.g. -1001234567890, 987654321"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 disabled:opacity-60"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">
              Bot Token {tgHasToken ? "(leave blank to keep existing)" : "(required)"}
            </label>
            <input
              type="password"
              autoComplete="new-password"
              disabled={!canEdit || savingTg}
              value={tgBotTokenInput}
              onChange={(e) => setTgBotTokenInput(e.target.value)}
              placeholder={tgHasToken ? "••••••••••••••••••" : "Paste Telegram bot token"}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 disabled:opacity-60"
            />
            <p className="mt-1 text-[10.5px] text-slate-500">
              Never readable from client Firestore — only `hasToken` is exposed in store_settings/telegram_alerts.
            </p>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs font-semibold text-slate-700">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                disabled={!canEdit || savingTg}
                checked={tgIncludeBagHistory}
                onChange={(e) => setTgIncludeBagHistory(e.target.checked)}
                className="accent-sky-700"
              />
              <span>Include recent bag history in alert payload</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                disabled={!canEdit || savingTg}
                checked={tgIncludeOrderHistory}
                onChange={(e) => setTgIncludeOrderHistory(e.target.checked)}
                className="accent-sky-700"
              />
              <span>Include order status history in alert payload</span>
            </label>
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={savingTg}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-4 py-2 text-xs font-extrabold text-white hover:bg-sky-800 disabled:opacity-50"
              >
                <FiSave size={13} /> {savingTg ? "Saving..." : "Save Telegram Config"}
              </button>
              <button
                type="button"
                disabled={testingTg || !tgHasToken}
                onClick={handleTestTelegram}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-extrabold text-sky-900 hover:bg-sky-100 disabled:opacity-45"
              >
                <FiSend size={13} /> {testingTg ? "Sending..." : "Send Test Alert"}
              </button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
