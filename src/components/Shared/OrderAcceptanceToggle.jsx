import { useState, useEffect, useRef } from "react";
import {
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  Timestamp,
} from "firebase/firestore";
import { db } from "../../firebase";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import { useStoreConfig } from "../../hooks/useStoreConfig";
import { logStaffActivity } from "../../utils/staffActivityLog";
import { isTestOrder } from "../../utils/canonicalAnalytics";
import { isWalkInOrder } from "../../utils/orderPricing";
import { FiCheck, FiChevronDown, FiClock } from "react-icons/fi";

function getStartOfTodayIST() {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const istDateStr = formatter.format(new Date()); // YYYY-MM-DD
  return new Date(`${istDateStr}T00:00:00+05:30`);
}

export default function OrderAcceptanceToggle() {
  const { isViewer } = useHostelAuth();
  const { notify } = useConsoleNotice();
  const [isAccepting, setIsAccepting] = useState(true);
  const [limitEnabled, setLimitEnabled] = useState(false);
  const [maxOrders, setMaxOrders] = useState(20);
  const [inputLimit, setInputLimit] = useState("20");
  const [isSavingLimit, setIsSavingLimit] = useState(false);
  const [todayOrderCount, setTodayOrderCount] = useState(0);
  const [countLoaded, setCountLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);

  const serverSyncRef = useRef({ loaded: false, isReached: null, todayCount: null, dateStr: null });
  const inputFocusedRef = useRef(false);
  const wrapRef = useRef(null);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // 1. Read / Sync Config from shared store_settings/config listener
  const { config: storeCfg, exists: storeCfgExists, loaded: storeCfgLoaded, error: storeCfgError } = useStoreConfig();

  useEffect(() => {
    if (!storeCfgLoaded) return;
    if (storeCfgError) {
      console.error("Error fetching store settings:", storeCfgError);
      setLoading(false);
      return;
    }
    if (storeCfgExists) {
      const data = storeCfg || {};
      setIsAccepting(data.is_accepting_orders ?? true);
      setLimitEnabled(data.daily_order_limit_enabled ?? false);
      const limit = data.max_daily_orders ?? 20;
      setMaxOrders(limit);
      if (!inputFocusedRef.current) {
        setInputLimit(String(limit));
      }
      serverSyncRef.current = {
        loaded: true,
        isReached: Boolean(data.is_daily_limit_reached),
        todayCount: typeof data.today_order_count === "number" ? data.today_order_count : null,
        dateStr: data.daily_limit_date || null,
      };
    } else if (!isViewer) {
      setDoc(
        doc(db, "store_settings", "config"),
        {
          is_accepting_orders: true,
          daily_order_limit_enabled: false,
          max_daily_orders: 20,
        },
        { merge: true }
      );
    }
    setLoading(false);
  }, [storeCfg, storeCfgExists, storeCfgLoaded, storeCfgError, isViewer]);

  // 2. Listen to Today's Customer App Orders (cartdetails) in Real Time
  useEffect(() => {
    try {
      const startOfToday = getStartOfTodayIST();
      const todayQuery = query(
        collection(db, "cartdetails"),
        where("createdAt", ">=", Timestamp.fromDate(startOfToday))
      );

      const unsubscribe = onSnapshot(
        todayQuery,
        (snapshot) => {
          const activeOrders = snapshot.docs.filter((d) => {
            const data = d.data() || {};
            const id = String(d.id || "").toLowerCase();
            if (data.isB2bRoomSync === true || id.startsWith("rider_tracking")) return false;
            if (data.deleted === true || data.isDeleted === true || data.archived === true) return false;
            if (isTestOrder(data) || isWalkInOrder({ id: d.id, ...data })) return false;
            const status = String(data.status || "").toLowerCase().trim();
            if (["cancelled", "canceled", "rejected", "abandoned", "initiated", "failed", "deleted", "archived"].includes(status)) {
              return false;
            }
            return true;
          });
          setTodayOrderCount(activeOrders.length);
          setCountLoaded(true);
        },
        (error) => {
          console.error("Error fetching today's orders count:", error);
          setCountLoaded(true);
        }
      );

      return () => unsubscribe();
    } catch (err) {
      console.error("Setup today's orders listener error:", err);
    }
  }, []);

  // 3. Keep is_daily_limit_reached synchronized in store_settings/config (only on real diff, loaded count & non-viewer)
  useEffect(() => {
    if (loading || !countLoaded || isViewer || !serverSyncRef.current.loaded) return;
    const isReached = limitEnabled && todayOrderCount >= maxOrders;
    const todayIst = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
    }).format(new Date());

    const srv = serverSyncRef.current;
    if (
      srv.isReached === isReached &&
      srv.todayCount === todayOrderCount &&
      srv.dateStr === todayIst
    ) {
      return;
    }

    const configDocRef = doc(db, "store_settings", "config");
    updateDoc(configDocRef, {
      is_daily_limit_reached: isReached,
      today_order_count: todayOrderCount,
      daily_limit_date: todayIst,
    }).catch((err) => {
      console.warn("Could not sync is_daily_limit_reached:", err);
    });
  }, [loading, countLoaded, isViewer, limitEnabled, todayOrderCount, maxOrders]);

  // 4. Toggle Store Status
  const handleToggleStoreStatus = async () => {
    if (isViewer) return;
    const configDocRef = doc(db, "store_settings", "config");
    const newState = !isAccepting;
    setIsAccepting(newState);

    try {
      await updateDoc(configDocRef, {
        is_accepting_orders: newState,
      });
      logStaffActivity({
        action: "store_accepting_toggled",
        details: `${newState ? "Opened" : "Paused"} online order acceptance`,
        metadata: { is_accepting_orders: newState },
      });
    } catch (error) {
      console.error("Error updating store status:", error);
      setIsAccepting(!newState);
      notify.error(error, {
        code: "ANDES-FS-500",
        title: "Failed to update store status",
        action: "store_accepting_toggled",
      });
    }
  };

  // 5. Toggle Daily Limit Switch
  const handleToggleDailyLimit = async () => {
    if (isViewer) return;
    const configDocRef = doc(db, "store_settings", "config");
    const newState = !limitEnabled;
    setLimitEnabled(newState);

    try {
      await updateDoc(configDocRef, {
        daily_order_limit_enabled: newState,
        is_daily_limit_reached: newState && todayOrderCount >= maxOrders,
      });
      logStaffActivity({
        action: "daily_limit_toggled",
        details: `${newState ? "Enabled" : "Disabled"} daily order limit`,
        metadata: { enabled: newState },
      });
    } catch (error) {
      console.error("Error updating daily limit status:", error);
      setLimitEnabled(!newState);
      notify.error(error, {
        code: "ANDES-FS-500",
        title: "Failed to update daily order limit",
        action: "daily_limit_toggled",
      });
    }
  };

  // 6. Save Max Orders Limit
  const handleSaveMaxOrders = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (isViewer) return;
    const val = parseInt(inputLimit, 10);
    if (isNaN(val) || val <= 0) return;
    setIsSavingLimit(true);
    try {
      const configDocRef = doc(db, "store_settings", "config");
      await updateDoc(configDocRef, {
        max_daily_orders: val,
        is_daily_limit_reached: limitEnabled && todayOrderCount >= val,
      });
      setMaxOrders(val);
      logStaffActivity({
        action: "daily_limit_updated",
        details: `Set max daily orders to ${val}`,
        metadata: { max_daily_orders: val },
      });
    } catch (error) {
      console.error("Error updating max daily orders:", error);
      notify.error(error, {
        code: "ANDES-FS-500",
        title: "Failed to save max daily orders",
        action: "daily_limit_updated",
      });
    } finally {
      setIsSavingLimit(false);
    }
  };

  if (loading) {
    return (
      <div className="inline-flex h-8 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-muted)]">
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-subtle)] animate-pulse" />
        <span className="tabular">Status</span>
      </div>
    );
  }

  const isLimitReached = countLoaded && limitEnabled && todayOrderCount >= maxOrders;
  const capacityPercent =
    countLoaded && limitEnabled && maxOrders > 0
      ? Math.min(100, Math.round((todayOrderCount / maxOrders) * 100))
      : 0;

  const dotColor = !isAccepting || isLimitReached
    ? "#f43f5e"
    : limitEnabled && capacityPercent >= 80
      ? "#f59e0b"
      : "#1390f1";

  const countText = countLoaded ? String(todayOrderCount) : "—";
  const pillLabel = !isAccepting
    ? "Paused"
    : limitEnabled
      ? `Accepting · ${countText}/${maxOrders} online`
      : `Accepting · ${countText} online today`;

  return (
    <div ref={wrapRef} className="relative console-font">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex h-8 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] whitespace-nowrap"
      >
        <span
          className="h-[6px] w-[6px] shrink-0 rounded-full"
          style={{ backgroundColor: dotColor }}
          aria-hidden="true"
        />
        <span className="tabular">{pillLabel}</span>
        <FiChevronDown
          size={12}
          className={`text-[var(--text-muted)] transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Online intake controls"
          className="absolute right-0 top-[calc(100%+6px)] z-50 w-[290px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
        >
          {/* Accepting Orders row */}
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--border-hairline)]">
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                Accepting online orders
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                {isAccepting ? "Customers can schedule new pickups." : "Intake paused across web and app."}
              </p>
            </div>
            <button
              type="button"
              disabled={isViewer}
              onClick={handleToggleStoreStatus}
              role="switch"
              aria-checked={isAccepting}
              aria-label="Accepting online orders"
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                isViewer ? "cursor-not-allowed opacity-50" : "cursor-pointer"
              }`}
              style={{
                backgroundColor: isAccepting ? "var(--accent)" : "var(--text-subtle)",
              }}
            >
              <span
                aria-hidden="true"
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                  isAccepting ? "translate-x-[19px]" : "translate-x-[3px]"
                }`}
              />
            </button>
          </div>

          {/* Daily Order Cap row */}
          <div className="pt-3 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Daily order cap
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  Shifts overflow pickups to tomorrow.
                </p>
              </div>
              <button
                type="button"
                disabled={isViewer}
                onClick={handleToggleDailyLimit}
                role="switch"
                aria-checked={limitEnabled}
                aria-label="Daily order cap"
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  isViewer ? "cursor-not-allowed opacity-50" : "cursor-pointer"
                }`}
                style={{
                  backgroundColor: limitEnabled ? "var(--accent)" : "var(--text-subtle)",
                }}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                    limitEnabled ? "translate-x-[19px]" : "translate-x-[3px]"
                  }`}
                />
              </button>
            </div>

            <form onSubmit={handleSaveMaxOrders} className="flex items-center justify-between gap-2">
              <label htmlFor="andes-max-daily-orders" className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                Max / day
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="andes-max-daily-orders"
                  type="number"
                  min="1"
                  step="1"
                  value={inputLimit}
                  disabled={isViewer || !limitEnabled}
                  onFocus={() => {
                    inputFocusedRef.current = true;
                  }}
                  onChange={(e) => setInputLimit(e.target.value)}
                  onBlur={() => {
                    inputFocusedRef.current = false;
                  }}
                  className="console-input tabular !w-16 !py-1 !px-2 text-center !text-[12px]"
                />
                {!isViewer && limitEnabled && (
                  <button
                    type="submit"
                    disabled={isSavingLimit || inputLimit === String(maxOrders)}
                    className="console-btn-primary !h-[28px] !px-2.5 !py-0 !text-[11.5px]"
                  >
                    <FiCheck size={12} />
                    Save
                  </button>
                )}
              </div>
            </form>

            {/* Live progress bar */}
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-[var(--text-secondary)]">Today&apos;s intake</span>
                <span className="tabular font-semibold text-[var(--text-primary)]">
                  {countLoaded ? todayOrderCount : "—"}
                  {limitEnabled ? ` / ${maxOrders}${countLoaded ? ` (${capacityPercent}%)` : ""}` : countLoaded ? " orders" : ""}
                </span>
              </div>
              {limitEnabled && (
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-hairline)]">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${capacityPercent}%`,
                      backgroundColor: isLimitReached
                        ? "#f43f5e"
                        : capacityPercent >= 80
                          ? "#f59e0b"
                          : "var(--accent)",
                    }}
                  />
                </div>
              )}
              {isLimitReached && (
                <p className="mt-1.5 flex items-center gap-1 text-[10.5px] font-medium text-[var(--sem-amber-fg)]">
                  <FiClock size={11} className="shrink-0" />
                  Cap reached. New orders scheduled for next day.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
