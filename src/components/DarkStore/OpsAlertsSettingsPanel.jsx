import { useEffect, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiMessageCircle,
  FiSave,
  FiSend,
  FiShield,
  FiSliders,
} from "react-icons/fi";
import { db, functions } from "../../firebase";
import { logStaffActivity } from "../../utils/staffActivityLog";
import { useStoreConfig } from "../../hooks/useStoreConfig";
import { StatusPill } from "../ui";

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

  const { config: storeCfg, loaded: storeCfgLoaded } = useStoreConfig();

  useEffect(() => {
    if (!storeCfgLoaded) return;
    const d = storeCfg || {};
    const rawCap = Number(d.riderDailyOrderCap);
    setCap(Number.isFinite(rawCap) && rawCap > 0 ? Math.round(rawCap) : 20);
    setSlaCfg({
      ...DEFAULT_SLA_CONFIG,
      ...(d.slaApologyConfig && typeof d.slaApologyConfig === "object" ? d.slaApologyConfig : {}),
    });
  }, [storeCfg, storeCfgLoaded]);

  useEffect(() => {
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
      <div className="console-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display flex items-center gap-2 text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
              <FiSliders size={14} style={{ color: "var(--text-muted)" }} />
              Operations &amp; Alerts Settings
            </h2>
            <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
              Configure Rider Daily Order Cap, SLA Auto-Priority &amp; WhatsApp Apology messages, and Telegram Conflict Alerts.
            </p>
          </div>
          {!canEdit && (
            <span
              className="rounded-lg border px-2.5 py-1 text-[11px] font-medium"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-muted)",
              }}
            >
              View Only
            </span>
          )}
        </div>
        {errMsg && (
          <div
            className="mt-3 rounded-xl border px-3 py-2 text-xs font-semibold"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {errMsg}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Rider Daily Order Cap + SLA Apology */}
        <form onSubmit={handleSaveOpsConfig} className="console-card space-y-4 p-5">
          <div className="flex items-center gap-2.5 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
            <span
              className="console-medallion"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              <FiShield size={14} />
            </span>
            <div>
              <h3 className="font-display text-[13.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                Rider Daily Cap &amp; SLA Auto-Priority
              </h3>
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>Active rider daily limit (default fallback: 30)</p>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
              Rider Daily Order Cap
            </label>
            <input
              type="number"
              min={1}
              max={200}
              disabled={!canEdit || savingOps}
              value={cap}
              onChange={(e) => setCap(e.target.value)}
              className="console-input tabular w-36 py-2 font-mono text-sm font-semibold disabled:opacity-60"
            />
            <p className="mt-1 text-[11px]" style={{ color: "var(--text-muted)" }}>
              Default is <strong style={{ color: "var(--text-primary)" }}>20</strong> open orders per rider per day. Enforced by auto-assign and manual assign callables.
            </p>
          </div>

          <div
            className="space-y-2.5 rounded-xl border p-3.5"
            style={{
              backgroundColor: "var(--bg-surface-2)",
              borderColor: "var(--border-hairline)",
            }}
          >
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold" style={{ color: "var(--text-primary)" }}>
              <span>Enable SLA Auto-Priority Escalation</span>
              <input
                type="checkbox"
                disabled={!canEdit || savingOps}
                checked={Boolean(slaCfg.enabled)}
                onChange={(e) => setSlaCfg((prev) => ({ ...prev, enabled: e.target.checked }))}
                className="h-4 w-4 accent-[var(--accent)]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold" style={{ color: "var(--text-primary)" }}>
              <span>Send WhatsApp SLA Apology Automatically</span>
              <input
                type="checkbox"
                disabled={!canEdit || savingOps || !slaCfg.enabled}
                checked={Boolean(slaCfg.whatsAppEnabled)}
                onChange={(e) => setSlaCfg((prev) => ({ ...prev, whatsAppEnabled: e.target.checked }))}
                className="h-4 w-4 accent-[var(--accent)]"
              />
            </label>

            <div>
              <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                Meta WhatsApp Template Name (Optional)
              </label>
              <input
                type="text"
                disabled={!canEdit || savingOps}
                value={slaCfg.metaTemplateName || ""}
                onChange={(e) => setSlaCfg((prev) => ({ ...prev, metaTemplateName: e.target.value }))}
                placeholder="e.g. sla_delay_apology_v1"
                className="console-input py-2 font-mono text-xs disabled:opacity-60"
              />
            </div>

            <div>
              <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                Apology Message Template
              </label>
              <textarea
                rows={4}
                disabled={!canEdit || savingOps}
                value={slaCfg.messageTemplate || ""}
                onChange={(e) => setSlaCfg((prev) => ({ ...prev, messageTemplate: e.target.value }))}
                placeholder="Use {{name}} and {{orderNumber}} placeholders..."
                className="console-input py-2 text-xs disabled:opacity-60"
              />
            </div>
          </div>

          {canEdit && (
            <button
              type="submit"
              disabled={savingOps}
              className="console-btn-primary px-4 py-2 text-xs disabled:opacity-50"
            >
              <FiSave size={13} /> {savingOps ? "Saving..." : "Save Cap & SLA Settings"}
            </button>
          )}
        </form>

        {/* Telegram Conflict Alerts */}
        <form onSubmit={handleSaveTelegram} className="console-card space-y-4 p-5">
          <div className="flex items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
            <div className="flex items-center gap-2.5">
              <span
                className="console-medallion"
                style={{
                  backgroundColor: "var(--bg-surface-2)",
                  borderColor: "var(--border-hairline)",
                  color: "var(--text-secondary)",
                }}
              >
                <FiMessageCircle size={14} />
              </span>
              <div>
                <h3 className="font-display text-[13.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                  Telegram Conflict Alerts
                </h3>
                <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                  Token is stored server-side only (via adminSaveTelegramBotConfig)
                </p>
              </div>
            </div>
            <StatusPill tone={tgHasToken ? "emerald" : "amber"} label={tgHasToken ? "Token Set" : "No Token"} size="xs" />
          </div>

          <label
            className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold"
            style={{
              backgroundColor: "var(--bg-surface-2)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
            }}
          >
            <span>Enable Telegram Alerts</span>
            <input
              type="checkbox"
              disabled={!canEdit || savingTg}
              checked={tgEnabled}
              onChange={(e) => setTgEnabled(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
              Telegram Chat IDs (comma or space separated)
            </label>
            <input
              type="text"
              disabled={!canEdit || savingTg}
              value={tgChatIdsText}
              onChange={(e) => setTgChatIdsText(e.target.value)}
              placeholder="e.g. -1001234567890, 987654321"
              className="console-input py-2 font-mono text-xs disabled:opacity-60"
            />
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
              Bot Token {tgHasToken ? "(leave blank to keep existing)" : "(required)"}
            </label>
            <input
              type="password"
              autoComplete="new-password"
              disabled={!canEdit || savingTg}
              value={tgBotTokenInput}
              onChange={(e) => setTgBotTokenInput(e.target.value)}
              placeholder={tgHasToken ? "••••••••••••••••••" : "Paste Telegram bot token"}
              className="console-input py-2 font-mono text-xs disabled:opacity-60"
            />
            <p className="mt-1 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
              Never readable from client Firestore — only `hasToken` is exposed in system alert settings.
            </p>
          </div>

          <div
            className="space-y-2 rounded-xl border p-3 text-xs font-medium"
            style={{
              backgroundColor: "var(--bg-surface-2)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-secondary)",
            }}
          >
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                disabled={!canEdit || savingTg}
                checked={tgIncludeBagHistory}
                onChange={(e) => setTgIncludeBagHistory(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>Include recent bag history in alert payload</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                disabled={!canEdit || savingTg}
                checked={tgIncludeOrderHistory}
                onChange={(e) => setTgIncludeOrderHistory(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>Include order status history in alert payload</span>
            </label>
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={savingTg}
                className="console-btn-primary px-4 py-2 text-xs disabled:opacity-50"
              >
                <FiSave size={13} /> {savingTg ? "Saving..." : "Save Telegram Config"}
              </button>
              <button
                type="button"
                disabled={testingTg || !tgHasToken}
                onClick={handleTestTelegram}
                className="console-btn-secondary px-4 py-2 text-xs disabled:opacity-45"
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
