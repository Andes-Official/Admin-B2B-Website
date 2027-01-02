import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useUrlState } from "../hooks/useUrlState";
import { useStoreConfig } from "../hooks/useStoreConfig";
import { ADMIN_CACHE_KEYS, getOrFetchCached } from "../utils/adminDataCache";
import { logStaffActivity } from "../utils/staffActivityLog";
import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  deleteDoc,
  Timestamp,
  query,
  limit,
  orderBy,
  getDocs,
} from "firebase/firestore";
import {
  FiPlus,
  FiSearch,
  FiTag,
  FiEdit2,
  FiTrash2,
  FiCopy,
  FiCheck,
  FiX,
  FiAlertCircle,
  FiCheckCircle,
  FiPercent,
  FiShoppingBag,
  FiLayers,
  FiEye,
  FiEyeOff,
  FiSave,
  FiRefreshCw,
} from "react-icons/fi";
import { db } from "../firebase";
import { recordDeletionReport } from "../utils/deletionReports";
import DeletionReportModal from "../components/Shared/DeletionReportModal";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { ConsoleSkeleton, RollingNumber, SlidingTabs, StatusPill } from "../components/ui";
import { useHostelAuth } from "../context/HostelAuthContext";
import { lazyWithRetry } from "../utils/lazyWithRetry";
const HomeScreenManager = lazyWithRetry(() => import("../components/Offers/HomeScreenManager"));
const CashbackSettings = lazyWithRetry(() => import("../components/Offers/CashbackSettings"));
import { resolvePaymentInfo } from "../utils/orderNormalization";
import { tsToMs } from "../utils/canonicalAnalytics";

// ─── Helpers ─────────────────────────────────────────────────────────────────
function formatDisplayDate(val) {
  if (!val) return "Permanent";
  if (val?.toDate) return val.toDate().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  if (typeof val === "string") {
    const d = new Date(val);
    if (!isNaN(d.getTime())) return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }
  return String(val);
}

function toInputDate(val) {
  if (!val) return "";
  if (val?.toDate) return val.toDate().toISOString().split("T")[0];
  if (typeof val === "string") {
    const d = new Date(val);
    if (!isNaN(d.getTime())) return d.toISOString().split("T")[0];
  }
  return "";
}

const PLACEHOLDER_COUPON_PATTERNS = [
  /full text shown in ui/i,
  /\blorem\b/i,
  /\btodo\b/i,
  /\bplaceholder\b/i,
  /\btbd\b/i,
];

export function hasPlaceholderCouponCopy(text) {
  const s = String(text || "").trim();
  if (!s) return false;
  return PLACEHOLDER_COUPON_PATTERNS.some((re) => re.test(s));
}

function getCouponExpiryMs(coupon) {
  const v = coupon?.validUntil;
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.toDate === "function") return v.toDate().getTime();
  if (typeof v === "object" && Number.isFinite(v.seconds)) return v.seconds * 1000;
  return Date.parse(v) || 0;
}

function getCouponLifecycle(coupon, nowMs = Date.now()) {
  const expMs = getCouponExpiryMs(coupon);
  const startMs = (() => {
    const v = coupon?.validFrom || coupon?.startsAt;
    if (!v) return 0;
    if (typeof v === "number") return v;
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.toDate === "function") return v.toDate().getTime();
    if (typeof v === "object" && Number.isFinite(v.seconds)) return v.seconds * 1000;
    return Date.parse(v) || 0;
  })();
  if (coupon?.archived || coupon?.status === "expired" || (expMs > 0 && expMs < nowMs)) return "expired";
  if (startMs > nowMs) return "scheduled";
  if (coupon?.isActive) return "active";
  return "inactive";
}

function ToggleSwitch({ checked, disabled, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => onChange(e)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? "bg-[var(--accent)]" : "bg-[var(--border-strong)]"
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-4" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

export default function AdminCouponsOffers() {
  const navigate = useNavigate();
  const { client, logout, isViewer, permissions } = useHostelAuth();
  const canDeleteCoupons = !isViewer && Boolean(permissions?.canDelete);

  // Responsive sidebar
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Sub-view tabs: 'coupons' | 'categories' | 'home' | 'orders'
  const [activeTab, setActiveTab] = useUrlState("tab", "coupons");

  // Coupons State
  const [coupons, setCoupons] = useState(null);
  const [statusFilter, setStatusFilter] = useState("all"); // 'all' | 'active' | 'scheduled' | 'expired'
  const [searchQuery, setSearchQuery] = useState("");
  const [editingCoupon, setEditingCoupon] = useState(undefined); // undefined: closed, null: new, obj: editing
  const [deleteConfirm, setDeleteConfirm] = useState(null); // coupon to delete
  const [deletionReport, setDeletionReport] = useState(null);
  const [copiedCode, setCopiedCode] = useState(null);

  // Category Promotions State (store_settings/config.promotion)
  const [, setPromotionConfig] = useState(null);
  const [promoForm, setPromoForm] = useState(null);
  const [isSavingPromo, setIsSavingPromo] = useState(false);
  const prevPromoJsonRef = useRef(null);

  // Coupon Orders Log State
  const [couponOrders, setCouponOrders] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [orderSearchQuery, setOrderSearchQuery] = useState("");

  // Feedback Toast
  const [toast, setToast] = useState(null);
  const showToast = (type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  // Window resize handler
  useEffect(() => {
    const handleResize = () => {
      const isMobile = window.innerWidth < 1024;
      setIsSidebarCollapsed(isMobile);
      if (!isMobile) setIsMobileMenuOpen(false);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // 1. Live Firestore Sync for available_coupons
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, "available_coupons"),
      (snap) => {
        const list = snap.docs.map((docSnap) => {
          const data = docSnap.data();
          const code = (data.code || data.couponCode || docSnap.id).toString().trim().toUpperCase();
          const isActive = data.isActive === true || data.active === true || data.isActive === "true";
          return {
            id: docSnap.id,
            ...data,
            code,
            isActive,
          };
        });
        setCoupons(list);
      },
      (err) => {
        console.error("Error loading coupons:", err);
        showToast("error", "Failed to load coupons from Firestore.");
        setCoupons([]);
      }
    );
    return () => unsub();
  }, []);

  // 2. Shared Firestore Sync for store_settings/config (Promotion)
  const { config: sharedStoreCfg, loaded: sharedStoreCfgLoaded, error: sharedStoreCfgErr } = useStoreConfig();

  useEffect(() => {
    if (!sharedStoreCfgLoaded) return;
    if (sharedStoreCfgErr) {
      console.error("Error loading promotion config:", sharedStoreCfgErr);
      return;
    }
    const promo = sharedStoreCfg?.promotion || {};
    const nextJson = JSON.stringify(promo);
    setPromotionConfig(promo);
    setPromoForm((cur) => {
      if (!cur || prevPromoJsonRef.current === null || JSON.stringify(cur) === prevPromoJsonRef.current) {
        prevPromoJsonRef.current = nextJson;
        return promo;
      }
      prevPromoJsonRef.current = nextJson;
      return cur;
    });
  }, [sharedStoreCfg, sharedStoreCfgLoaded, sharedStoreCfgErr]);

  // 3. Load Recent Coupon Orders (cached 2m so switching Orders tab doesn't re-read 300 docs)
  const loadRecentCouponOrders = useCallback(async (force = false) => {
    setLoadingOrders(true);
    try {
      const orders = await getOrFetchCached(
        ADMIN_CACHE_KEYS.COUPON_ORDERS,
        async () => {
          try {
            const q = query(collection(db, "cartdetails"), orderBy("createdAt", "desc"), limit(300));
            const snap = await getDocs(q);
            const list = [];
            snap.docs.forEach((d) => {
              const data = d.data();
              const couponDiscount = Number(
                data.couponDiscount ??
                data.coupon_discount ??
                data.breakdown?.couponDiscount ??
                data.breakdown?.fees?.couponDiscount ??
                0
              ) || 0;
              const promotionDiscount = Number(
                data.promotionDiscount ??
                data.promoDiscount ??
                data.serverPromotionDiscount ??
                data.discountAmount ??
                data.breakdown?.promoDiscount ??
                data.breakdown?.promotionDiscount ??
                (data.promotion && data.promotion.discount) ??
                0
              ) || 0;
              const couponCode = (data.couponCode || data.coupon_code || data.breakdown?.coupon?.code || "").toString().trim();
              if (couponDiscount > 0 || promotionDiscount > 0 || couponCode) {
                list.push({
                  id: d.id,
                  ...data,
                  couponDiscount,
                  promotionDiscount,
                  couponCode,
                });
              }
            });
            return list;
          } catch (e) {
            console.warn("Could not load from cartdetails, trying regular orders:", e);
            const q2 = query(collection(db, "orders"), limit(100));
            const snap2 = await getDocs(q2);
            const list = [];
            snap2.docs.forEach((d) => {
              const data = d.data();
              const couponDiscount = Number(data.couponDiscount || data.coupon_discount || 0);
              const couponCode = (data.couponCode || data.coupon_code || "").toString().trim();
              if (couponDiscount > 0 || couponCode) {
                list.push({
                  id: d.id,
                  ...data,
                  couponDiscount,
                  couponCode,
                });
              }
            });
            return list;
          }
        },
        { ttlMs: 2 * 60 * 1000, force }
      );
      setCouponOrders(orders);
    } catch (err) {
      console.error("Error loading coupon orders:", err);
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "orders") {
      loadRecentCouponOrders();
    }
  }, [activeTab, loadRecentCouponOrders]);

  // Sidebar navigation handler
  const handleSidebarTabChange = useCallback(
    (tab) => {
      setIsMobileMenuOpen(false);
      if (tab === "coupons") return;
      if (tab === "services") { navigate("/admin/services"); return; }
      if (tab === "wallets") { navigate("/admin/wallets"); return; }
      if (tab === "dataExport") { navigate("/admin/data-export"); return; }
      if (tab === "b2b") { navigate("/admin/b2b-orders"); return; }
      if (tab === "regular") { navigate("/admin/regular-orders"); return; }
      if (tab === "investors") { navigate("/admin/investors"); return; }
      if (tab === "expenses") { navigate("/admin/expenses"); return; }
      if (tab === "salaries") { navigate("/admin/salaries"); return; }
      if (tab === "calculator") { navigate("/admin/calculator"); return; }
      if (tab === "dailyReport") { navigate("/admin/daily-report"); return; }
      if (tab === "metaleads") { navigate("/admin/meta-leads"); return; }
      navigate("/admin", { state: { initialTab: tab } });
    },
    [navigate]
  );

  // Copy coupon code to clipboard
  const handleCopyCode = (code, e) => {
    e.stopPropagation();
    navigator.clipboard?.writeText?.(code)?.catch(() => {});
    setCopiedCode(code);
    showToast("success", `Coupon code "${code}" copied to clipboard!`);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  // Instant inline toggle for Active/Inactive status
  const handleToggleActive = async (coupon, e) => {
    e.stopPropagation();
    if (isViewer) {
      showToast("error", "Viewer accounts cannot modify coupons.");
      return;
    }
    const newStatus = !coupon.isActive;
    if (newStatus && Number(coupon.discountPercentage) > 50) {
      showToast("error", `Cannot activate ${coupon.code}: discount is ${coupon.discountPercentage}%, above the 50% cap. Lower it first.`);
      return;
    }
    if (newStatus && (hasPlaceholderCouponCopy(coupon.title) || hasPlaceholderCouponCopy(coupon.description))) {
      showToast("error", `Blocked: coupon "${coupon.code}" contains placeholder text. Edit it before activating.`);
      return;
    }
    try {
      await setDoc(
        doc(db, "available_coupons", coupon.id),
        {
          isActive: newStatus,
          active: newStatus,
          updatedAt: Timestamp.now(),
        },
        { merge: true }
      );
      logStaffActivity({
        action: "coupon_toggled",
        details: `${newStatus ? "Activated" : "Paused"} coupon "${coupon.code}"`,
        metadata: { couponId: coupon.id, code: coupon.code, isActive: newStatus },
      });
      showToast("success", `Coupon "${coupon.code}" is now ${newStatus ? "Active" : "Inactive"}.`);
    } catch (err) {
      console.error("Error toggling coupon status:", err);
      showToast("error", "Failed to update coupon status: " + err.message);
    }
  };

  // Delete coupon
  const handleDeleteCoupon = async (reason) => {
    if (!deleteConfirm) return;
    if (!canDeleteCoupons) {
      showToast("error", "Delete permission is required to delete coupons.");
      return;
    }
    const target = deleteConfirm;
    await deleteDoc(doc(db, "available_coupons", target.id));
    const report = await recordDeletionReport({
      category: "coupon_delete",
      actionLabel: `Deleted coupon "${target.code || target.id}"`,
      reason,
      records: [
        {
          id: target.id,
          code: target.code || target.id,
          title: target.title || target.code || target.id,
          collection: "available_coupons",
          amount: target.discountValue ?? target.discount ?? "",
          status: target.isActive ? "was_active" : "was_inactive",
          details: target.description || `${target.discountType || ""} ${target.discountValue || ""}`.trim(),
        },
      ],
    });
    setDeletionReport(report);
    showToast("success", `Coupon "${target.code}" deleted and archived to Deletion Reports.`);
    setDeleteConfirm(null);
  };

  // Save Category Promotion Config
  const handleSavePromotionConfig = async () => {
    if (isViewer) {
      showToast("error", "Viewer accounts cannot modify store promotion settings.");
      return;
    }
    setIsSavingPromo(true);
    try {
      await setDoc(
        doc(db, "store_settings", "config"),
        {
          promotion: promoForm,
          updatedAt: Timestamp.now(),
        },
        { merge: true }
      );
      logStaffActivity({
        action: "promotion_config_updated",
        details: "Updated category promotional offers",
      });
      showToast("success", "Category promotional offers updated successfully!");
    } catch (err) {
      console.error("Error saving promotion config:", err);
      showToast("error", "Failed to update category offers: " + err.message);
    } finally {
      setIsSavingPromo(false);
    }
  };

  // Filtered & Searched coupons list
  const filteredCoupons = useMemo(() => {
    if (!coupons) return [];
    const nowMs = Date.now();
    return coupons.filter((c) => {
      const life = getCouponLifecycle(c, nowMs);
      if (statusFilter === "active" && life !== "active") return false;
      if (statusFilter === "scheduled" && life !== "scheduled") return false;
      if (statusFilter === "expired" && life !== "expired") return false;
      if (statusFilter === "inactive" && c.isActive) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const code = (c.code || "").toLowerCase();
        const title = (c.title || "").toLowerCase();
        const desc = (c.description || "").toLowerCase();
        if (!code.includes(q) && !title.includes(q) && !desc.includes(q)) return false;
      }
      return true;
    });
  }, [coupons, statusFilter, searchQuery]);

  // Hygiene audit: placeholder copy or expired-but-still-active coupons
  const hygiene = useMemo(() => {
    const nowMs = Date.now();
    const list = coupons || [];
    const placeholders = list.filter(
      (c) => hasPlaceholderCouponCopy(c.title) || hasPlaceholderCouponCopy(c.description)
    );
    const expiredUnarchived = list.filter((c) => {
      const expMs = getCouponExpiryMs(c);
      return expMs > 0 && expMs < nowMs && (c.isActive || !c.archived);
    });
    return { placeholders, expiredUnarchived };
  }, [coupons]);

  const handleAutoArchiveExpired = async () => {
    if (isViewer || hygiene.expiredUnarchived.length === 0) return;
    if (!window.confirm(`Archive ${hygiene.expiredUnarchived.length} expired coupon(s) now?`)) return;
    try {
      await Promise.all(
        hygiene.expiredUnarchived.map((c) =>
          setDoc(
            doc(db, "available_coupons", c.id),
            {
              isActive: false,
              active: false,
              archived: true,
              hidden: true,
              status: "expired",
              updatedAt: Timestamp.now(),
            },
            { merge: true }
          )
        )
      );
      await logStaffActivity({
        action: "coupons_auto_archived_expired",
        portal: "b2b",
        category: "settings",
        details: `Auto-archived ${hygiene.expiredUnarchived.length} expired coupon(s)`,
        metadata: { codes: hygiene.expiredUnarchived.map((c) => c.code) },
      });
      showToast("success", `Archived ${hygiene.expiredUnarchived.length} expired coupon(s).`);
    } catch (err) {
      showToast("error", "Failed to auto-archive expired coupons: " + err.message);
    }
  };

  // Key KPI stats
  const stats = useMemo(() => {
    const list = coupons || [];
    const nowMs = Date.now();
    const total = list.length;
    const active = list.filter((c) => getCouponLifecycle(c, nowMs) === "active").length;
    const scheduled = list.filter((c) => getCouponLifecycle(c, nowMs) === "scheduled").length;
    const expired = list.filter((c) => getCouponLifecycle(c, nowMs) === "expired").length;
    const inactive = list.filter((c) => !c.isActive).length;
    const onHome = list.filter((c) => c.showOnHome && c.isActive).length;
    const totalDiscountGiven = couponOrders.reduce((sum, o) => sum + (o.couponDiscount || 0), 0);
    return { total, active, scheduled, expired, inactive, onHome, totalDiscountGiven };
  }, [coupons, couponOrders]);

  // Filtered orders list
  const filteredOrders = useMemo(() => {
    if (!orderSearchQuery.trim()) return couponOrders;
    const q = orderSearchQuery.toLowerCase().trim();
    return couponOrders.filter((o) => {
      const id = (o.id || "").toLowerCase();
      const name = (o.name || o.userName || "").toLowerCase();
      const phone = (o.phone || o.userPhone || o.mobile || "").toLowerCase();
      const code = (o.couponCode || "").toLowerCase();
      return id.includes(q) || name.includes(q) || phone.includes(q) || code.includes(q);
    });
  }, [couponOrders, orderSearchQuery]);

  const discountLabelOf = (coupon) => {
    const isPercentage = Number(coupon.discountPercentage) > 0;
    const isFlat = Number(coupon.discount) > 0;
    const isFreeDel = coupon.freeDelivery === true || /^free[_\s-]*del/i.test(String(coupon.code || ""));
    const perClothRate = Number(coupon.pricePerCloth ?? coupon.ratePerCloth ?? coupon.fixedClothPrice ?? 0);
    const hay = `${coupon.title || ""} ${coupon.description || ""}`;
    if (perClothRate > 0) return `₹${perClothRate} / cloth`;
    if (isPercentage) return `${coupon.discountPercentage}% OFF${Number(coupon.upto) > 0 ? ` (up to ₹${coupon.upto})` : ""}`;
    if (isFlat) return `Flat ₹${coupon.discount} OFF`;
    if (isFreeDel) return "Free Delivery";
    const clothMatch = hay.match(/₹\s*(\d+)\s*(?:per|\/)\s*(?:cloth|pc|piece|item)/i);
    if (clothMatch) return `₹${clothMatch[1]} / cloth`;
    return "Special Offer";
  };

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      {/* Toast Alert */}
      {toast && (
        <div
          className="fixed bottom-6 right-6 z-[110] flex items-center gap-3 rounded-xl border px-4 py-3 text-[12.5px] font-semibold shadow-[var(--shadow-lg)]"
          style={
            toast.type === "error"
              ? {
                  backgroundColor: "var(--sem-rose-bg)",
                  borderColor: "var(--sem-rose-bd)",
                  color: "var(--sem-rose-fg)",
                }
              : {
                  backgroundColor: "var(--bg-surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--text-primary)",
                }
          }
        >
          {toast.type === "error" ? (
            <FiAlertCircle size={16} />
          ) : (
            <FiCheckCircle size={16} style={{ color: "var(--sem-emerald-fg)" }} />
          )}
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="ml-1 opacity-70 transition-opacity hover:opacity-100"
          >
            <FiX size={14} />
          </button>
        </div>
      )}

      {/* Sidebar */}
      <AdminSidebar
        activeTab="coupons"
        setActiveTab={handleSidebarTabChange}
        issuesCount={0}
        user={client}
        onLogout={logout}
        isCollapsed={isSidebarCollapsed}
        setIsCollapsed={setIsSidebarCollapsed}
        isMobileOpen={isMobileMenuOpen}
        setIsMobileOpen={setIsMobileMenuOpen}
      />

      {/* Main Content */}
      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Coupons & Promotional Offers"
          subtitle="Manage active and inactive promo codes, cashback & category deals, home banners, and redemption logs."
          hideStoreSwitcher
          onMenuClick={() => setIsMobileMenuOpen(true)}
          actions={
            !isViewer ? (
              <button
                type="button"
                onClick={() => setEditingCoupon(null)}
                className="console-btn-primary h-8 px-3 text-[12px] whitespace-nowrap"
              >
                <FiPlus size={14} />
                <span>Create Coupon</span>
              </button>
            ) : null
          }
        />

        {/* Hairline 4-Metric KPI Band */}
        <section className="console-band console-hero-aura mt-1">
          <div className="grid grid-cols-2 divide-y divide-[var(--border-hairline)] lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            <div className="px-4 py-4 lg:px-6">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em]">Total Coupons</span>
                <FiTag size={14} className="text-[var(--accent)]" />
              </div>
              <div className="mt-1.5 font-display text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">
                <RollingNumber value={stats.total} formatINR />
              </div>
              <div className="text-[11px] text-[var(--text-subtle)]">Codes created in Firestore</div>
            </div>

            <div className="px-4 py-4 lg:px-6">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em]">Active Coupons</span>
                <FiCheckCircle size={14} style={{ color: "var(--sem-emerald-fg)" }} />
              </div>
              <div className="mt-1.5 font-display text-[24px] font-semibold tracking-tight" style={{ color: "var(--sem-emerald-fg)" }}>
                <RollingNumber value={stats.active} formatINR />
              </div>
              <div className="text-[11px] text-[var(--text-subtle)]">Live &amp; usable in customer app</div>
            </div>

            <div className="px-4 py-4 lg:px-6">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em]">Inactive / Paused</span>
                <FiEyeOff size={14} style={{ color: "var(--sem-amber-fg)" }} />
              </div>
              <div className="mt-1.5 font-display text-[24px] font-semibold tracking-tight" style={{ color: "var(--sem-amber-fg)" }}>
                <RollingNumber value={stats.inactive} formatINR />
              </div>
              <div className="text-[11px] text-[var(--text-subtle)]">Disabled from public checkout</div>
            </div>

            <div className="px-4 py-4 lg:px-6">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em]">Featured on Home</span>
                <FiLayers size={14} style={{ color: "var(--sem-violet-fg)" }} />
              </div>
              <div className="mt-1.5 font-display text-[24px] font-semibold tracking-tight" style={{ color: "var(--sem-violet-fg)" }}>
                <RollingNumber value={stats.onHome} formatINR />
              </div>
              <div className="text-[11px] text-[var(--text-subtle)]">Active on home carousel</div>
            </div>
          </div>
        </section>

        {/* Main Content */}
        <div className="space-y-5 px-4 py-5 lg:px-6">
          {/* Hairline Navigation Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
            <SlidingTabs
              tabs={[
                { id: "coupons", label: "Coupons Directory", icon: FiTag, count: stats.total },
                { id: "categories", label: "Category Offers", icon: FiLayers },
                { id: "home", label: "Home Screen Banners", icon: FiEye },
                { id: "orders", label: "Coupon Orders Log", icon: FiShoppingBag },
              ]}
              activeId={activeTab}
              onChange={setActiveTab}
              layoutId="coupons-main-tabs"
            />
          </div>

          {/* TAB 1: COUPONS DIRECTORY */}
          {activeTab === "coupons" && (
            <div className="space-y-4">
              {/* Hygiene Warning Banner */}
              {(hygiene.placeholders.length > 0 || hygiene.expiredUnarchived.length > 0) && (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[12px] font-medium"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <div className="space-y-0.5">
                    {hygiene.placeholders.length > 0 && (
                      <p>
                        Placeholder copy flagged on <strong>{hygiene.placeholders.length}</strong> coupon(s):{" "}
                        {hygiene.placeholders.slice(0, 4).map((c) => c.code).join(", ")}
                        {hygiene.placeholders.length > 4 ? "…" : ""}.
                      </p>
                    )}
                    {hygiene.expiredUnarchived.length > 0 && (
                      <p>
                        <strong>{hygiene.expiredUnarchived.length}</strong> expired coupon(s) are still unarchived or active.
                      </p>
                    )}
                  </div>
                  {!isViewer && hygiene.expiredUnarchived.length > 0 && (
                    <button
                      type="button"
                      onClick={handleAutoArchiveExpired}
                      className="console-btn-secondary shrink-0 px-3 py-1.5 text-[11.5px]"
                      style={{ borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
                    >
                      Auto-Archive Expired ({hygiene.expiredUnarchived.length})
                    </button>
                  )}
                </div>
              )}

              {/* Search & Filter Bar */}
              <div className="console-card flex flex-col items-stretch justify-between gap-3 p-3.5 sm:flex-row sm:items-center">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    ["all", `All`, stats.total],
                    ["active", `Active`, stats.active],
                    ["scheduled", `Scheduled`, stats.scheduled],
                    ["expired", `Expired / Archived`, stats.expired],
                  ].map(([id, lbl, count]) => {
                    const active = statusFilter === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setStatusFilter(id)}
                        className={`rounded-full border px-3 py-1 text-[12px] font-semibold transition-colors ${
                          active
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {lbl} <span className="tabular opacity-75">{count}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="relative flex-1 sm:max-w-sm">
                  <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={14} />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search code, title, or description…"
                    className="console-input pl-9 pr-8 text-[12px]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)] hover:text-[var(--text-primary)]"
                    >
                      <FiX size={13} />
                    </button>
                  )}
                </div>
              </div>

              {/* Coupons Table (desktop) & Cards (mobile) */}
              {coupons === null ? (
                <ConsoleSkeleton variant="table" rows={6} />
              ) : filteredCoupons.length === 0 ? (
                <div className="console-card border-dashed p-12 text-center">
                  <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-subtle)]">
                    <FiTag size={22} />
                  </div>
                  <h3 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">No coupons found</h3>
                  <p className="mx-auto mt-1 max-w-sm text-[12px] text-[var(--text-muted)]">
                    {searchQuery
                      ? "No coupons match your search query. Try searching for something else."
                      : statusFilter !== "all"
                        ? `There are currently no ${statusFilter} coupons.`
                        : "Create your first promotional coupon to offer discounts to your customers."}
                  </p>
                  {!isViewer && (
                    <button
                      type="button"
                      onClick={() => setEditingCoupon(null)}
                      className="console-btn-primary mt-4"
                    >
                      <FiPlus size={14} />
                      <span>Create New Coupon</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Desktop Hairline Table */}
                  <div className="console-card hidden overflow-hidden md:block">
                    <div className="console-table-wrap">
                      <table className="console-table text-[12px]">
                        <thead>
                          <tr>
                            <th>Code</th>
                            <th>Offer &amp; Copy</th>
                            <th>Discount</th>
                            <th>Rules</th>
                            <th>Lifecycle / Visibility</th>
                            <th className="text-center">Active</th>
                            <th className="text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredCoupons.map((coupon) => {
                            const life = getCouponLifecycle(coupon);
                            const flaggedPlaceholder = hasPlaceholderCouponCopy(coupon.title) || hasPlaceholderCouponCopy(coupon.description);
                            return (
                              <tr key={coupon.id}>
                                <td className="whitespace-nowrap">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className="rounded-lg border px-2.5 py-1 font-mono text-[12px] font-bold tracking-wider select-all"
                                      style={{
                                        backgroundColor: "var(--accent-soft)",
                                        borderColor: "var(--accent-border)",
                                        color: "var(--accent-ink)",
                                      }}
                                    >
                                      {coupon.code}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => handleCopyCode(coupon.code, e)}
                                      title="Copy code"
                                      className="rounded-md p-1.5 text-[var(--text-subtle)] transition-colors hover:bg-[var(--bg-surface-2)] hover:text-[var(--accent)]"
                                    >
                                      {copiedCode === coupon.code ? (
                                        <FiCheck size={13} style={{ color: "var(--sem-emerald-fg)" }} />
                                      ) : (
                                        <FiCopy size={13} />
                                      )}
                                    </button>
                                  </div>
                                </td>
                                <td className="max-w-[260px]">
                                  <p className="truncate font-semibold text-[var(--text-primary)]">{coupon.title || coupon.code}</p>
                                  <p className="line-clamp-1 text-[11px] text-[var(--text-muted)]">
                                    {coupon.description || "No description provided."}
                                  </p>
                                  {flaggedPlaceholder && (
                                    <div className="mt-1">
                                      <StatusPill tone="amber" label="Placeholder copy" size="xs" />
                                    </div>
                                  )}
                                </td>
                                <td className="whitespace-nowrap">
                                  <span
                                    className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11.5px] font-semibold"
                                    style={{
                                      backgroundColor: "var(--accent-soft)",
                                      borderColor: "var(--accent-border)",
                                      color: "var(--accent-ink)",
                                    }}
                                  >
                                    <FiPercent size={11} />
                                    {discountLabelOf(coupon)}
                                  </span>
                                </td>
                                <td className="tabular whitespace-nowrap text-[11.5px] text-[var(--text-secondary)]">
                                  <div>Min: <b className="text-[var(--text-primary)]">{Number(coupon.minOrder) > 0 ? `₹${coupon.minOrder}` : "None"}</b></div>
                                  <div>
                                    {coupon.maxUsesPerUser ? `${coupon.maxUsesPerUser}/user` : "Unlimited"} · {formatDisplayDate(coupon.validUntil)}
                                  </div>
                                </td>
                                <td>
                                  <div className="flex flex-wrap items-center gap-1">
                                    <StatusPill
                                      tone={
                                        life === "active"
                                          ? "emerald"
                                          : life === "scheduled"
                                            ? "blue"
                                            : life === "expired"
                                              ? "amber"
                                              : "slate"
                                      }
                                      label={life}
                                      size="xs"
                                    />
                                    <StatusPill
                                      tone={coupon.hidden ? "amber" : "slate"}
                                      label={coupon.hidden ? "Direct Code" : "Public"}
                                      size="xs"
                                    />
                                    {coupon.showOnHome && (
                                      <StatusPill tone="violet" label="Home Banner" size="xs" />
                                    )}
                                  </div>
                                </td>
                                <td className="text-center">
                                  <div className="inline-flex items-center justify-center">
                                    <ToggleSwitch
                                      checked={coupon.isActive}
                                      disabled={isViewer}
                                      label={coupon.isActive ? `Deactivate ${coupon.code}` : `Activate ${coupon.code}`}
                                      onChange={(e) => handleToggleActive(coupon, e)}
                                    />
                                  </div>
                                </td>
                                <td className="whitespace-nowrap text-right">
                                  {!isViewer && (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => setEditingCoupon(coupon)}
                                        className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                                      >
                                        <FiEdit2 size={12} /> Edit
                                      </button>
                                      {canDeleteCoupons && (
                                        <button
                                          type="button"
                                          onClick={() => setDeleteConfirm(coupon)}
                                          aria-label={`Delete ${coupon.code}`}
                                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors hover:opacity-85"
                                          style={{
                                            backgroundColor: "var(--sem-rose-bg)",
                                            borderColor: "var(--sem-rose-bd)",
                                            color: "var(--sem-rose-fg)",
                                          }}
                                        >
                                          <FiTrash2 size={12} />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Mobile Cards */}
                  <div className="grid grid-cols-1 gap-3 md:hidden">
                    {filteredCoupons.map((coupon) => {
                      const life = getCouponLifecycle(coupon);
                      return (
                        <div key={coupon.id} className="console-card space-y-3 p-4 text-[12px]">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="rounded-lg border px-2.5 py-1 font-mono text-[13px] font-bold tracking-wider"
                                style={{
                                  backgroundColor: "var(--accent-soft)",
                                  borderColor: "var(--accent-border)",
                                  color: "var(--accent-ink)",
                                }}
                              >
                                {coupon.code}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => handleCopyCode(coupon.code, e)}
                                className="rounded-md p-1.5 text-[var(--text-subtle)] hover:text-[var(--accent)]"
                              >
                                {copiedCode === coupon.code ? <FiCheck size={13} /> : <FiCopy size={13} />}
                              </button>
                            </div>
                            <ToggleSwitch
                              checked={coupon.isActive}
                              disabled={isViewer}
                              label={coupon.isActive ? `Deactivate ${coupon.code}` : `Activate ${coupon.code}`}
                              onChange={(e) => handleToggleActive(coupon, e)}
                            />
                          </div>
                          <div>
                            <h4 className="font-semibold text-[var(--text-primary)]">{coupon.title || coupon.code}</h4>
                            <p className="mt-0.5 line-clamp-2 text-[11.5px] text-[var(--text-muted)]">
                              {coupon.description || "No description provided."}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusPill tone="blue" label={discountLabelOf(coupon)} size="xs" />
                            <StatusPill
                              tone={life === "active" ? "emerald" : life === "scheduled" ? "blue" : life === "expired" ? "amber" : "slate"}
                              label={life}
                              size="xs"
                            />
                            {coupon.hidden && <StatusPill tone="amber" label="Direct Code" size="xs" />}
                            {coupon.showOnHome && <StatusPill tone="violet" label="Home Banner" size="xs" />}
                          </div>
                          <div className="tabular flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5 text-[11px] text-[var(--text-muted)]">
                            <span>Min: {Number(coupon.minOrder) > 0 ? `₹${coupon.minOrder}` : "None"}</span>
                            <span>{formatDisplayDate(coupon.validUntil)}</span>
                          </div>
                          {!isViewer && (
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingCoupon(coupon)}
                                className="console-btn-secondary px-3 py-1.5 text-[11.5px]"
                              >
                                <FiEdit2 size={12} /> Edit
                              </button>
                              {canDeleteCoupons && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteConfirm(coupon)}
                                  className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-[11.5px] font-semibold"
                                  style={{
                                    backgroundColor: "var(--sem-rose-bg)",
                                    borderColor: "var(--sem-rose-bd)",
                                    color: "var(--sem-rose-fg)",
                                  }}
                                >
                                  <FiTrash2 size={12} /> Delete
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: CATEGORY PROMOTIONS */}
          {activeTab === "categories" && (
            <div className="console-card space-y-5 p-5">
              <div>
                <h3 className="font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                  Automatic Category Promotions
                </h3>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  These promotional deals are applied automatically to customer carts when qualifying items are added (configured in{" "}
                  <code className="rounded bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--accent-ink)]">
                    Promotion settings
                  </code>
                  ).
                </p>
              </div>

              <Suspense fallback={<ConsoleSkeleton variant="page" rows={3} />}>
                <CashbackSettings isViewer={isViewer} showToast={showToast} />
              </Suspense>

              {promoForm && (
                <div
                  className="flex items-start justify-between gap-4 rounded-xl border p-4"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <div className="space-y-1 text-[12px]">
                    <div className="text-[13px] font-semibold">Offers campaign switch — keep this ON</div>
                    <p className="opacity-90">
                      Each offer below has its own switch. If this main switch is turned OFF, the customer app ignores
                      all of them and falls back to its built-in defaults, where the ₹30 Dry Clean offer is ON. To
                      switch an offer off, use that offer&apos;s own switch.
                    </p>
                    <p className="opacity-75">
                      The laundry, dry cleaning and footwear cards below are no longer used by the current app.
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={Boolean(promoForm.enabled)}
                    disabled={isViewer}
                    label="Offers campaign main switch"
                    onChange={() => setPromoForm((prev) => ({ ...prev, enabled: !prev.enabled }))}
                  />
                </div>
              )}

              {!promoForm ? (
                <ConsoleSkeleton variant="cards" rows={4} />
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {/* 1. Laundry Promotion */}
                  <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-[13.5px] font-semibold text-[var(--text-primary)]">Laundry Promotion</h4>
                        <span className="text-[11px] text-[var(--text-muted)]">e.g. ₹1 Laundry Offer</span>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(promoForm.laundry?.enabled)}
                        disabled={isViewer}
                        label="Toggle laundry promotion"
                        onChange={() =>
                          setPromoForm((prev) => ({
                            ...prev,
                            laundry: { ...prev.laundry, enabled: !prev.laundry?.enabled },
                          }))
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-[12px]">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Promo Quantity (kg)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.laundry?.promotionalQuantity ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              laundry: { ...prev.laundry, promotionalQuantity: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Promo Rate (₹/kg)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.laundry?.promotionalUnitPrice ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              laundry: { ...prev.laundry, promotionalUnitPrice: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Min Order Value (₹)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.laundry?.minimumOrderValue ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              laundry: { ...prev.laundry, minimumOrderValue: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2. Dry Cleaning Promotion */}
                  <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-[13.5px] font-semibold text-[var(--text-primary)]">Dry Cleaning Promotion</h4>
                        <span className="text-[11px] text-[var(--text-muted)]">e.g. ₹30 Dry Clean Items</span>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(promoForm.dryCleaning?.enabled)}
                        disabled={isViewer}
                        label="Toggle dry cleaning promotion"
                        onChange={() =>
                          setPromoForm((prev) => ({
                            ...prev,
                            dryCleaning: { ...prev.dryCleaning, enabled: !prev.dryCleaning?.enabled },
                          }))
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-[12px]">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Promo Quantity (pcs)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.dryCleaning?.promotionalQuantity ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              dryCleaning: { ...prev.dryCleaning, promotionalQuantity: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Promo Rate (₹/pc)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.dryCleaning?.promotionalUnitPrice ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              dryCleaning: { ...prev.dryCleaning, promotionalUnitPrice: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Flat Discount (₹)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.dryCleaning?.flatDiscount ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              dryCleaning: { ...prev.dryCleaning, flatDiscount: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Min Order Value (₹)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.dryCleaning?.minimumOrderValue ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              dryCleaning: { ...prev.dryCleaning, minimumOrderValue: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 3. Footwear Promotion */}
                  <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-[13.5px] font-semibold text-[var(--text-primary)]">Footwear Promotion</h4>
                        <span className="text-[11px] text-[var(--text-muted)]">e.g. Flat ₹50 off shoes</span>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(promoForm.footwear?.enabled)}
                        disabled={isViewer}
                        label="Toggle footwear promotion"
                        onChange={() =>
                          setPromoForm((prev) => ({
                            ...prev,
                            footwear: { ...prev.footwear, enabled: !prev.footwear?.enabled },
                          }))
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-[12px]">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Flat Discount (₹)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.footwear?.flatDiscount ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              footwear: { ...prev.footwear, flatDiscount: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Min Order Value (₹)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.footwear?.minimumOrderValue ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              footwear: { ...prev.footwear, minimumOrderValue: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 3b. ₹30 Dry Clean one-time offer */}
                  <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-[13.5px] font-semibold text-[var(--text-primary)]">₹30 Dry Clean Offer</h4>
                        <span className="text-[11px] text-[var(--text-muted)]">One-time: 1 kurta, 1 shirt &amp; 1 pant at ₹30 each</span>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(promoForm.dryClean30?.enabled)}
                        disabled={isViewer}
                        label="Toggle ₹30 dry clean offer"
                        onChange={() =>
                          setPromoForm((prev) => ({
                            ...prev,
                            dryClean30: { ...prev.dryClean30, enabled: !prev.dryClean30?.enabled },
                          }))
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-[12px]">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Price per item (₹)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.dryClean30?.promotionalUnitPrice ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              dryClean30: { ...prev.dryClean30, promotionalUnitPrice: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Rest of cart must reach (₹)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.dryClean30?.otherItemsMinValue ?? ""}
                          placeholder="199"
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              dryClean30: { ...prev.dryClean30, otherItemsMinValue: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 4. New User Promotion */}
                  <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4 md:col-span-2">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-[13.5px] font-semibold text-[var(--text-primary)]">New User Promotion</h4>
                        <span className="text-[11px] text-[var(--text-muted)]">e.g. ₹99 first order deal</span>
                      </div>
                      <ToggleSwitch
                        checked={Boolean(promoForm.newUser?.enabled)}
                        disabled={isViewer}
                        label="Toggle new user promotion"
                        onChange={() =>
                          setPromoForm((prev) => ({
                            ...prev,
                            newUser: { ...prev.newUser, enabled: !prev.newUser?.enabled },
                          }))
                        }
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 text-[12px] sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Max Kg
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.newUser?.maxKg ?? promoForm.newUser?.promotionalQuantity ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              newUser: { ...prev.newUser, maxKg: Number(e.target.value), promotionalQuantity: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Price per Kg (₹)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.newUser?.pricePerKg ?? promoForm.newUser?.promotionalUnitPrice ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              newUser: { ...prev.newUser, pricePerKg: Number(e.target.value), promotionalUnitPrice: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Min Order Value (₹)
                        </label>
                        <input
                          type="number"
                          disabled={isViewer}
                          value={promoForm.newUser?.minimumOrderValue ?? ""}
                          onChange={(e) =>
                            setPromoForm((prev) => ({
                              ...prev,
                              newUser: { ...prev.newUser, minimumOrderValue: Number(e.target.value) },
                            }))
                          }
                          className="console-input tabular bg-[var(--bg-surface)]"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {!isViewer && (
                <div className="flex justify-end border-t border-[var(--border-hairline)] pt-4">
                  <button
                    type="button"
                    onClick={handleSavePromotionConfig}
                    disabled={isSavingPromo}
                    className="console-btn-primary px-5 py-2.5"
                  >
                    <FiSave size={14} />
                    <span>{isSavingPromo ? "Saving..." : "Save Category Offers"}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB: HOME SCREEN BANNERS & OFFER CARDS */}
          {activeTab === "home" && (
            <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
              <HomeScreenManager isViewer={isViewer} showToast={showToast} />
            </Suspense>
          )}

          {/* TAB 3: COUPON ORDERS LOG */}
          {activeTab === "orders" && (
            <div className="console-card space-y-4 p-5">
              <div className="flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <h3 className="font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                    Orders with Coupons &amp; Promotional Offers
                  </h3>
                  <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    Live log of B2C customer orders where a coupon code or promotion discount was redeemed.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={14} />
                    <input
                      type="text"
                      value={orderSearchQuery}
                      onChange={(e) => setOrderSearchQuery(e.target.value)}
                      placeholder="Search order ID, customer, coupon…"
                      className="console-input pl-8 text-[12px]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => loadRecentCouponOrders(true)}
                    title="Refresh orders"
                    className="console-btn-secondary h-9 w-9 shrink-0 p-0"
                  >
                    <FiRefreshCw size={14} className={loadingOrders ? "animate-spin" : ""} />
                  </button>
                </div>
              </div>

              {loadingOrders ? (
                <ConsoleSkeleton variant="table" rows={6} />
              ) : filteredOrders.length === 0 ? (
                <div className="py-12 text-center text-[12.5px] text-[var(--text-muted)]">
                  No orders with coupon discounts found.
                </div>
              ) : (
                <div className="console-table-wrap rounded-xl border border-[var(--border-hairline)]">
                  <table className="console-table text-[12px]">
                    <thead>
                      <tr>
                        <th>Order ID</th>
                        <th>Date</th>
                        <th>Customer</th>
                        <th>Coupon / Promo</th>
                        <th className="text-right">Items Subtotal</th>
                        <th className="text-right">Discount</th>
                        <th className="text-right">Net Total</th>
                        <th className="text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredOrders.map((order) => {
                        const total = Number(order.totalCost ?? order.total ?? order.amount ?? 0);
                        const discSum = (Number(order.couponDiscount) || 0) + (Number(order.promotionDiscount) || 0);
                        const delFee = Number(order.deliveryFee ?? order.deliveryCharge ?? order.breakdown?.fees?.chargesSubtotal ?? 0) || 0;
                        const convFee = Number(order.convenienceFee ?? order.breakdown?.fees?.convenienceFee ?? 0) || 0;
                        const subtotal = Number(order.breakdown?.subtotal ?? order.itemsTotal ?? order.subtotal) || Math.max(0, total - delFee - convFee + discSum);
                        const rawDateMs = tsToMs(order.createdAt || order.orderTimestamp || order.orderDate || order.date);
                        const dateLabel = rawDateMs
                          ? new Date(rawDateMs).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })
                          : "—";
                        const ordLabel = order.globalOrderNumber && Number(order.globalOrderNumber) > 0
                          ? `#${order.globalOrderNumber}`
                          : order.orderNumber && /^\d+$/.test(String(order.orderNumber).trim())
                            ? `#${String(order.orderNumber).trim()}`
                            : `#${String(order.id || "").slice(-6).toUpperCase()}`;
                        const payInfo = resolvePaymentInfo(order);
                        const isFreeDelCode = /^free[_\s-]*del/i.test(String(order.couponCode || ""));
                        const couponLabel = isFreeDelCode ? "Free Delivery" : order.couponCode;
                        return (
                          <tr key={order.id}>
                            <td className="font-mono font-bold text-[var(--accent-ink)] select-all">
                              {ordLabel}
                            </td>
                            <td className="tabular whitespace-nowrap text-[var(--text-muted)]">
                              {dateLabel}
                            </td>
                            <td>
                              <div className="font-semibold text-[var(--text-primary)]">{order.name || order.userName || order.customerName || "Customer"}</div>
                              <div className="tabular text-[11px] text-[var(--text-muted)]">{order.phone || order.userPhone || order.userMobile || "—"}</div>
                            </td>
                            <td>
                              {couponLabel ? (
                                <span
                                  className="rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold"
                                  style={{
                                    backgroundColor: "var(--accent-soft)",
                                    borderColor: "var(--accent-border)",
                                    color: "var(--accent-ink)",
                                  }}
                                >
                                  {couponLabel}
                                </span>
                              ) : (
                                <StatusPill tone="violet" label="Category Deal" size="xs" />
                              )}
                            </td>
                            <td className="tabular text-right font-mono text-[var(--text-secondary)]">
                              ₹{Math.round(subtotal).toLocaleString("en-IN")}
                            </td>
                            <td
                              className="tabular whitespace-nowrap text-right font-mono font-bold"
                              style={{ color: "var(--sem-emerald-fg)" }}
                            >
                              {discSum > 0 ? `−₹${Math.round(discSum).toLocaleString("en-IN")}` : isFreeDelCode ? "Free Del" : "—"}
                            </td>
                            <td className="tabular whitespace-nowrap text-right font-mono font-bold text-[var(--text-primary)]">
                              ₹{Math.round(total).toLocaleString("en-IN")}
                            </td>
                            <td className="text-center">
                              <StatusPill tone={payInfo.isPaid ? "emerald" : "amber"} label={payInfo.isPaid ? "Paid" : payInfo.paymentStatus || "Pending"} size="xs" />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* ─── CREATE / EDIT MODAL ──────────────────────────────────────────────── */}
      {editingCoupon !== undefined && (
        <CouponEditorModal
          coupon={editingCoupon}
          isOpen={true}
          onClose={() => setEditingCoupon(undefined)}
          onSuccess={(savedCoupon) => {
            setEditingCoupon(undefined);
            showToast("success", `Coupon "${savedCoupon.code}" saved successfully!`);
          }}
        />
      )}

      {/* ─── DELETE CONFIRMATION MODAL ────────────────────────────────────────── */}
      {deletionReport && (
        <DeletionReportModal
          report={deletionReport}
          onClose={() => setDeletionReport(null)}
          onOpenAllReports={() => navigate("/admin/deletion-reports")}
        />
      )}

      <DestructiveConfirmModal
        open={Boolean(deleteConfirm)}
        tone="danger"
        requireReason
        confirmKeyword="DELETE"
        title="Delete Promo Coupon?"
        subtitle="Permanent removal (logged in Deletion Reports)"
        targetLabel={deleteConfirm ? `${deleteConfirm.code}${deleteConfirm.title ? ` (${deleteConfirm.title})` : ""}` : ""}
        defaultReason="Expired / campaign ended"
        consequences={[
          `Permanently removes coupon "${deleteConfirm?.code || ""}" from available_coupons.`,
          "Customers will immediately stop being able to apply this code at checkout.",
          "An audit record is archived under Deletion Reports.",
        ]}
        confirmLabel="Delete Coupon"
        onConfirm={handleDeleteCoupon}
        onClose={() => setDeleteConfirm(null)}
      />
    </div>
  );
}

// ─── COUPON EDITOR MODAL COMPONENT ───────────────────────────────────────────
function CouponEditorModal({ coupon, onClose, onSuccess }) {
  const isNew = !coupon || !coupon.id;

  const [formData, setFormData] = useState({
    code: coupon?.code || "",
    title: coupon?.title || "",
    description: coupon?.description || "",
    discountType: coupon?.discountType || (Number(coupon?.discount) > 0 ? "flat" : coupon?.freeDelivery ? "free_delivery" : "percentage"),
    discountPercentage: coupon?.discountPercentage || "",
    discount: coupon?.discount || "",
    upto: coupon?.upto || "",
    minOrder: coupon?.minOrder ?? "149",
    freeDelivery: Boolean(coupon?.freeDelivery),
    isActive: coupon ? coupon.isActive : true,
    hidden: Boolean(coupon?.hidden),
    showOnHome: Boolean(coupon?.showOnHome),
    maxUsesPerUser: coupon?.maxUsesPerUser ?? "1",
    maxTotalUses: coupon?.maxTotalUses ?? "",
    validUntil: toInputDate(coupon?.validUntil),
  });

  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    const code = formData.code.trim().toUpperCase().replace(/\s+/g, "");
    if (!code) {
      setError("Coupon Code is required.");
      return;
    }

    if (!formData.title.trim()) {
      setError("Please provide a title for the coupon.");
      return;
    }

    if (
      formData.isActive &&
      (hasPlaceholderCouponCopy(formData.title) || hasPlaceholderCouponCopy(formData.description))
    ) {
      setError('Cannot set coupon Active with placeholder text (e.g. "full text shown in UI", "lorem", "todo", "placeholder", "tbd").');
      return;
    }

    const discountPercentage = formData.discountType === "percentage" ? Number(formData.discountPercentage) : 0;
    const flatDiscount = formData.discountType === "flat" ? Number(formData.discount) : 0;
    const isFreeDel = formData.discountType === "free_delivery" || formData.freeDelivery;

    const MAX_COUPON_DISCOUNT_PCT = 50;
    if (formData.discountType === "percentage" && (!discountPercentage || discountPercentage <= 0 || discountPercentage > MAX_COUPON_DISCOUNT_PCT)) {
      setError(`Discount percentage must be between 1% and ${MAX_COUPON_DISCOUNT_PCT}%.`);
      return;
    }

    if (
      formData.isActive &&
      /\bfree\b/i.test(`${formData.title} ${formData.description}`) &&
      /(₹|rs\.?|rupee|per\s+cloth)/i.test(`${formData.title} ${formData.description}`) &&
      !/free\s+delivery/i.test(`${formData.title} ${formData.description}`)
    ) {
      setError('Coupon copy appears contradictory (mentions both "free" and a rupee charge). Please clarify before activating.');
      return;
    }

    if (formData.discountType === "flat" && (!flatDiscount || flatDiscount <= 0)) {
      setError("Please enter a valid flat discount amount in rupees.");
      return;
    }

    setSubmitting(true);
    try {
      const docData = {
        code,
        couponCode: code,
        title: formData.title.trim(),
        description: formData.description.trim(),
        discountType: formData.discountType,
        discountPercentage: discountPercentage > 0 ? discountPercentage : 0,
        discount: flatDiscount > 0 ? flatDiscount : 0,
        upto: Number(formData.upto) || (formData.discountType === "percentage" ? 100 : 0),
        minOrder: Number(formData.minOrder) || 0,
        freeDelivery: isFreeDel,
        isActive: Boolean(formData.isActive),
        active: Boolean(formData.isActive),
        hidden: Boolean(formData.hidden),
        showOnHome: Boolean(formData.showOnHome),
        maxUsesPerUser: formData.maxUsesPerUser ? Number(formData.maxUsesPerUser) : null,
        maxTotalUses: formData.maxTotalUses ? Number(formData.maxTotalUses) : null,
        validUntil: formData.validUntil
          ? Timestamp.fromDate(new Date(`${formData.validUntil}T23:59:59+05:30`))
          : null,
        updatedAt: Timestamp.now(),
      };

      if (isNew || !coupon?.label) {
        if (formData.discountType === "percentage") {
          docData.labelTop = "GET";
          docData.label = `${discountPercentage}% OFF`;
        } else if (formData.discountType === "flat") {
          docData.labelTop = "FLAT";
          docData.label = `₹${flatDiscount} OFF`;
        } else {
          docData.labelTop = "FREE";
          docData.label = "DELIVERY";
        }
      }

      if (isNew) {
        docData.createdAt = Timestamp.now();
      }

      const targetDocId = isNew ? code : (coupon.id || code);
      await setDoc(doc(db, "available_coupons", targetDocId), docData, { merge: true });
      logStaffActivity({
        action: isNew ? "coupon_created" : "coupon_updated",
        details: `${isNew ? "Created" : "Updated"} coupon "${targetDocId}"`,
        metadata: { couponId: targetDocId, discountType: docData.discountType || "", discountValue: docData.discountValue ?? "" },
      });

      onSuccess({ id: targetDocId, ...docData });
    } catch (err) {
      console.error("Error saving coupon:", err);
      setError("Failed to save coupon: " + err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const labelCls = "mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]";

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto p-4 backdrop-blur-[3px]"
      style={{ backgroundColor: "var(--bg-overlay)" }}
    >
      <div className="my-8 w-full max-w-lg space-y-5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-2.5">
            <span
              className="grid h-8 w-8 place-items-center rounded-lg border"
              style={{
                backgroundColor: "var(--accent-soft)",
                borderColor: "var(--accent-border)",
                color: "var(--accent-ink)",
              }}
            >
              <FiTag size={15} />
            </span>
            <h3 className="font-display text-[15.5px] font-bold tracking-tight text-[var(--text-primary)]">
              {isNew ? "Create New Coupon" : "Edit Coupon"}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
          >
            <FiX size={17} />
          </button>
        </div>

        {error && (
          <div
            className="flex items-center gap-2 rounded-xl border p-3 text-[12px] font-semibold"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            <FiAlertCircle size={15} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4 text-[12px]">
          <div>
            <label className={labelCls}>Coupon Code *</label>
            <input
              type="text"
              required
              disabled={!isNew}
              value={formData.code}
              onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase().replace(/\s+/g, "") })}
              placeholder="e.g. FESTIVE50, ANDESFIRST"
              className="console-input font-mono font-bold uppercase tracking-wider"
            />
            {!isNew && <p className="mt-1 text-[11px] text-[var(--text-subtle)]">Code identifier cannot be renamed after creation.</p>}
          </div>

          <div className="grid grid-cols-1 gap-3">
            <div>
              <label className={labelCls}>Display Title *</label>
              <input
                type="text"
                required
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                placeholder="e.g. 50% OFF up to ₹100 on Laundry"
                className="console-input"
              />
            </div>
            <div>
              <label className={labelCls}>Description / Terms</label>
              <textarea
                rows={2}
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="e.g. Valid on all laundry & dry clean orders ₹199 & above"
                className="console-input"
              />
            </div>
          </div>

          <div>
            <label className={labelCls}>Discount Type *</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                ["percentage", "Percentage (%)"],
                ["flat", "Flat Rupee (₹)"],
                ["free_delivery", "Free Delivery"],
              ].map(([val, lbl]) => {
                const active = formData.discountType === val;
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() =>
                      setFormData({
                        ...formData,
                        discountType: val,
                        ...(val === "free_delivery" ? { freeDelivery: true } : {}),
                      })
                    }
                    className={`rounded-xl border p-2.5 text-[12px] font-semibold transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {formData.discountType === "percentage" && (
              <>
                <div>
                  <label className={labelCls}>Discount % *</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={formData.discountPercentage}
                    onChange={(e) => setFormData({ ...formData, discountPercentage: e.target.value })}
                    placeholder="e.g. 50"
                    className="console-input tabular"
                  />
                </div>
                <div>
                  <label className={labelCls}>Max Cap (₹ Upto)</label>
                  <input
                    type="number"
                    min="0"
                    value={formData.upto}
                    onChange={(e) => setFormData({ ...formData, upto: e.target.value })}
                    placeholder="e.g. 100"
                    className="console-input tabular"
                  />
                </div>
              </>
            )}

            {formData.discountType === "flat" && (
              <div className="col-span-2">
                <label className={labelCls}>Flat Discount Amount (₹) *</label>
                <input
                  type="number"
                  min="1"
                  value={formData.discount}
                  onChange={(e) => setFormData({ ...formData, discount: e.target.value })}
                  placeholder="e.g. 75"
                  className="console-input tabular"
                />
              </div>
            )}

            <div>
              <label className={labelCls}>Minimum Order (₹)</label>
              <input
                type="number"
                min="0"
                value={formData.minOrder}
                onChange={(e) => setFormData({ ...formData, minOrder: e.target.value })}
                placeholder="e.g. 199"
                className="console-input tabular"
              />
            </div>

            <div>
              <label className={labelCls}>Max Uses Per Customer</label>
              <input
                type="number"
                min="1"
                value={formData.maxUsesPerUser}
                onChange={(e) => setFormData({ ...formData, maxUsesPerUser: e.target.value })}
                placeholder="1 (empty = unlimited)"
                className="console-input tabular"
              />
            </div>
          </div>

          <div>
            <label className={labelCls}>Expiry Date (optional)</label>
            <input
              type="date"
              value={formData.validUntil}
              onChange={(e) => setFormData({ ...formData, validUntil: e.target.value })}
              className="console-input"
            />
            <p className="mt-1 text-[11px] text-[var(--text-subtle)]">Leave blank for a permanent coupon with no expiry date.</p>
          </div>

          <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="font-semibold text-[var(--text-primary)]">Active Status</span>
                <p className="text-[11px] text-[var(--text-muted)]">Coupon can be applied at checkout</p>
              </div>
              <ToggleSwitch
                checked={formData.isActive}
                label="Active status"
                onChange={() => setFormData({ ...formData, isActive: !formData.isActive })}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="font-semibold text-[var(--text-primary)]">Public in App Coupon List</span>
                <p className="text-[11px] text-[var(--text-muted)]">If unchecked, customers must manually type the code</p>
              </div>
              <ToggleSwitch
                checked={!formData.hidden}
                label="Public in app coupon list"
                onChange={() => setFormData({ ...formData, hidden: !formData.hidden })}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="font-semibold text-[var(--text-primary)]">Feature on Home Screen Banner</span>
                <p className="text-[11px] text-[var(--text-muted)]">Shows in the home screen carousel of the mobile app</p>
              </div>
              <ToggleSwitch
                checked={formData.showOnHome}
                label="Feature on home screen banner"
                onChange={() => setFormData({ ...formData, showOnHome: !formData.showOnHome })}
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5 border-t border-[var(--border-hairline)] pt-3">
            <button type="button" onClick={onClose} className="console-btn-secondary flex-1 py-2.5">
              Cancel
            </button>
            <button type="submit" disabled={submitting} className="console-btn-primary flex-1 py-2.5">
              {submitting ? "Saving..." : isNew ? "Create Coupon" : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
