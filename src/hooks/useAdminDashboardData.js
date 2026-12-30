import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, deleteDoc, doc, getCountFromServer, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "../firebase";
import { recordDeletionReport } from "../utils/deletionReports";
import { logStaffActivity } from "../utils/staffActivityLog";
import { ORDER_CATEGORIES, ORDER_TYPES } from "../constants/orders";
import { getTodayString, getMonthStartString } from "../utils/dateUtils";
import { canCancelOrDeleteOrder } from "../utils/partialDelivery";

// getTodayString and getMonthStartString are imported from ../utils/dateUtils

function buildDaysInRange(dateFrom, dateTo) {
  const from = new Date(dateFrom || getTodayString());
  const to = new Date(dateTo || getTodayString());
  const dates = [];

  for (let day = new Date(from); day <= to; day.setDate(day.getDate() + 1)) {
    const year = day.getFullYear();
    const month = String(day.getMonth() + 1).padStart(2, "0");
    const date = String(day.getDate()).padStart(2, "0");
    dates.push(`${year}-${month}-${date}`);
  }

  return dates;
}

// Helper to remove undefined fields which Firestore doesn't support
const cleanObject = (obj) => {
  const newObj = { ...obj };
  Object.keys(newObj).forEach((key) => {
    if (newObj[key] === undefined) delete newObj[key];
  });
  return newObj;
};

function isHotelOrder(order) {
  const propertyName = String(order.property || "").toLowerCase();
  return order.type === ORDER_TYPES.AIRBNB
    || order.category === ORDER_CATEGORIES.AIRBNB
    || propertyName.includes("airbnb")
    || propertyName.includes("hotel");
}

function hasMeaningfulHotelData(order) {
  const detailCount = Object.values(order.details || {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
  return (order.amount || 0) > 0 || detailCount > 0;
}

// isHiddenHotelRecord removed - record should be soft-deleted in Firestore instead

function buildDashboardStats({ activeTab, allManagers, daysInRange, orders }) {
  let totalRevenue = 0, totalOrders = 0, totalKg = 0;
  let hostelRevenue = 0, retailRevenue = 0, hotelRevenue = 0;
  let b2cPickups = 0, b2cDeliveries = 0, b2cKg = 0;
  let b2bPickups = 0, b2bDeliveries = 0, b2bKg = 0;
  let openIssuesCount = 0;
  
  const clientSet = new Set();
  const b2cServicesKg = {};
  
  const trendsByDate = {};
  daysInRange.forEach(d => trendsByDate[d] = { sparkVal: 0, issues: 0 });

  orders.forEach(order => {
    if (!order) return;
    if (order.category === "ISSUES" || order.type === "issue" || order.isIssue) {
      const rs = String(order.resolveStatus || order.status || "").toLowerCase();
      if (rs !== "resolved" && rs !== "closed") openIssuesCount += 1;
      return;
    }
    
    if (order.status === "Cancelled" || order.status === "Abandoned" || order.type === "abandoned") return;

    const amt = order.amount || 0;
    const wt = order.weight || 0;
    const isHotel = isHotelOrder(order);
    const hasHotelData = hasMeaningfulHotelData(order);
    const s = String(order.status || "").toLowerCase();

    // Breakdowns
    const isB2COrder = (order.type === "regular" || order.source === "cartdetails" || order.source === "website" || order.category === "B2C_RETAIL") && order.type !== "rider_tracking";
    const isHostelOrder = (order.type === "student" || order.type === "linen" || order.type === "hostel" || order.category === "STUDENT_LAUNDRY" || order.category === "LINEN" || order.source === "hostels" || order.source === "b2b");

    if (isHostelOrder) hostelRevenue += amt;
    if (isB2COrder) retailRevenue += amt;
    if (isHotel && hasHotelData) hotelRevenue += amt;

    // Focus Filtering (Active Tab)
    let inFocus = true;
    if (activeTab === "regular") inFocus = isB2COrder;
    else if (activeTab === "hostels") inFocus = isHostelOrder;
    else if (activeTab === "hotels") inFocus = (isHotel && hasHotelData);

    if (inFocus) {
      totalRevenue += amt;
      totalOrders++;
      totalKg += wt;
      
      const orderIdStr = String(order.id || "");
      if (activeTab === "regular" && order.customerName && !orderIdStr.includes("adj")) {
        clientSet.add(order.customerName);
      } else if ((activeTab === "hostels" || activeTab === "hotels") && order.property) {
        clientSet.add(order.property);
      }
      
      if (trendsByDate[order.date]) trendsByDate[order.date].sparkVal += (amt || wt || 1);
    }

    // B2C vs B2B Metrics
    const isB2C = isB2COrder;
    const isB2B = isHostelOrder || order.type === "airbnb";
    
    if (isB2C) {
      b2cKg += wt;
      if (["processing", "delivered", "completed", "picked up", "pickup done"].includes(s)) b2cPickups++;
      if (["delivered", "completed"].includes(s)) b2cDeliveries++;
      
      const bd = order.serviceBreakdown;
      if (bd && Array.isArray(bd) && bd.length > 0) {
        bd.forEach(item => {
          const name = item.name || "Other";
          if (!b2cServicesKg[name]) b2cServicesKg[name] = { weight: 0, quantity: 0 };
          b2cServicesKg[name].weight += (Number(item.weight) || 0);
          b2cServicesKg[name].quantity += (Number(item.quantity) || 0);
        });
      } else {
        const name = order.service || "Other";
        if (!b2cServicesKg[name]) b2cServicesKg[name] = { weight: 0, quantity: 0 };
        b2cServicesKg[name].weight += wt;
        b2cServicesKg[name].quantity += (Number(order.items) || 0);
      }
    }
    
    if (isB2B) {
      b2bKg += wt;
      b2bPickups++;
      if (["delivered", "completed"].includes(s)) b2bDeliveries++;
    }
  });

  const totalClients = ["regular", "hostels", "hotels"].includes(activeTab) ? clientSet.size : allManagers.length;
  const sparklines = {
    revenue: daysInRange.map(d => ({ v: trendsByDate[d].sparkVal })),
    orders: daysInRange.map(d => ({ v: trendsByDate[d].sparkVal })),
    kg: daysInRange.map(d => ({ v: trendsByDate[d].sparkVal })),
    clients: daysInRange.map((_, index) => ({ v: 10 + Math.sin(index) * 2 })),
    issues: daysInRange.map(d => ({ v: trendsByDate[d].issues }))
  };

  return {
    totalRevenue, totalOrders, totalKg, totalClients, openIssuesCount,
    breakdown: { hostelRevenue, retailRevenue, hotelRevenue },
    b2cPickups, b2cDeliveries, b2bPickups, b2bDeliveries,
    b2cKg, b2bKg, b2cServicesKg, sparklines
  };
}

export function useAdminDashboardData({ activeTab, baseOrders, dateFrom, dateTo }) {
  const [allManagers, setAllManagers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [screenStats, setScreenStats] = useState([]);
  const [searchStats, setSearchStats] = useState([]);
  const [totalUsers, setTotalUsers] = useState(0);
  const [registeredUserIds, setRegisteredUserIds] = useState(null);

  const needOverviewSidecar =
    activeTab === "overview" || activeTab === "analytics" || activeTab === "kpis" || activeTab === "regular";

  useEffect(() => {
    let activeSubscriptions = [];

    const clearSubscriptions = () => {
      activeSubscriptions.forEach((unsubscribe) => unsubscribe());
      activeSubscriptions = [];
    };

    const resetRealtimeState = () => {
      setAllManagers([]);
      setScreenStats([]);
      setSearchStats([]);
      setTotalUsers(0);
      setLoading(false);
    };

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      clearSubscriptions();

      if (!user) {
        resetRealtimeState();
        return;
      }

      if (!needOverviewSidecar) {
        setLoading(false);
        return;
      }

      // Use server-side count() (1 read) instead of downloading the entire `users` collection in realtime.
      getCountFromServer(collection(db, "users"))
        .then((snap) => {
          setTotalUsers(snap.data().count || 0);
        })
        .catch((error) => console.error("Error counting users:", error));

      activeSubscriptions = [
        onSnapshot(collection(db, "b2b_managers"), (snapshot) => {
          const managers = snapshot.docs
            .map((docSnapshot) => ({ uid: docSnapshot.id, ...docSnapshot.data() }))
            .filter((manager) => manager.role !== "admin");
          setAllManagers(managers);
        }, (error) => console.error("Error fetching managers list:", error)),
        onSnapshot(
          query(collection(db, "analytics", "screens", "popular"), orderBy("visitCount", "desc"), limit(10)),
          (snapshot) => setScreenStats(snapshot.docs.map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }))),
          (error) => console.error("Error fetching screen stats:", error),
        ),
        onSnapshot(
          query(collection(db, "analytics", "searches", "popular"), orderBy("count", "desc"), limit(50)),
          (snapshot) => {
            const rawSearches = snapshot.docs.map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }));
            
            const filteredSearches = [];
            for (const search of rawSearches) {
              const queryStr = (search.query || "").toLowerCase().trim();
              if (queryStr.length < 3) continue; // skip 1-2 char queries like 'b', 'bl'
              
              // Check if this query is just a partial typing of another longer query in the list
              const isPartial = rawSearches.some(other => {
                 if (other.id === search.id) return false;
                 const otherStr = (other.query || "").toLowerCase().trim();
                 return otherStr.length > queryStr.length && otherStr.startsWith(queryStr);
              });

              if (!isPartial) {
                 filteredSearches.push(search);
              }
            }
            
            // Set the top 10 meaningful, complete searches
            setSearchStats(filteredSearches.slice(0, 10));
          },
          (error) => console.error("Error fetching search stats:", error),
        ),
      ];

      // Orders already come from the auth context, so the dashboard only needs these sidecar listeners here.
      setLoading(false);
    });

    return () => {
      unsubscribeAuth();
      clearSubscriptions();
    };
  }, [needOverviewSidecar]);

  const orders = useMemo(() => {
    if (activeTab === "issues") return [];
    if (!dateFrom && !dateTo) return baseOrders;

    return baseOrders.filter((order) => {
      if (!order.date) return true;
      if (dateFrom && order.date < dateFrom) return false;
      if (dateTo && order.date > dateTo) return false;
      return true;
    });
  }, [activeTab, baseOrders, dateFrom, dateTo]);

  const daysInRange = useMemo(() => buildDaysInRange(dateFrom, dateTo), [dateFrom, dateTo]);
  const liveOpenIssuesCount = useMemo(() => {
    let count = 0;
    for (const order of baseOrders || []) {
      if (order.type === "issue" || order.category === "ISSUES") {
        const rs = String(order.resolveStatus || order.status || "").toLowerCase();
        if (rs !== "resolved" && rs !== "closed") count += 1;
      }
    }
    return count;
  }, [baseOrders]);

  const stats = useMemo(
    () => {
      if (activeTab === "issues") {
        return {
          totalRevenue: 0, totalOrders: 0, totalKg: 0, totalClients: 0, openIssuesCount: liveOpenIssuesCount,
          breakdown: { hostelRevenue: 0, retailRevenue: 0, hotelRevenue: 0 },
          b2cPickups: 0, b2cDeliveries: 0, b2bPickups: 0, b2bDeliveries: 0,
          b2cKg: 0, b2bKg: 0, b2cServicesKg: {}, sparklines: { revenue: [], orders: [], kg: [], clients: [], issues: [] },
        };
      }
      return buildDashboardStats({ activeTab, allManagers, daysInRange, orders });
    },
    [activeTab, allManagers, daysInRange, orders, liveOpenIssuesCount],
  );
  const clients = useMemo(() => allManagers.filter((manager) => manager.role !== "admin"), [allManagers]);
  const managers = useMemo(() => allManagers, [allManagers]);

  const [pendingDelete, setPendingDelete] = useState(null); // { kind: "data" | "manager", target, label, consequences }

  const handleUpsertManager = useCallback(async (manager) => {
    try {
      const uid = String(manager?.uid || "").trim();
      if (!uid) throw new Error("Manager UID is required.");

      const payload = cleanObject({ ...manager });
      delete payload.uid;
      await setDoc(doc(db, "b2b_managers", uid), payload, { merge: true });
      logStaffActivity({
        action: "client_profile_saved",
        details: `Saved client/manager profile ${manager?.name || manager?.email || uid} (${uid})`,
        metadata: { uid, role: manager?.role || "" },
      });
    } catch (error) {
      console.error("Failed to save manager profile", error);
      throw error;
    }
  }, []);

  const handleDeleteManager = useCallback((uid) => {
    if (!uid) return;
    const mgr = allManagers.find((m) => String(m.uid) === String(uid));
    setPendingDelete({
      kind: "manager",
      target: String(uid),
      label: mgr ? `${mgr.name || mgr.email || uid}` : String(uid),
      consequences: [
        "Deletes this client profile document from b2b_managers in Firestore.",
        "The user loses access to the B2B Client Portal (Firebase Auth account itself is not deleted).",
        "Archived permanently in Deletion Reports.",
      ],
    });
  }, [allManagers]);

  const handleAddOrder = useCallback(async (order) => {
    try {
      let targetCollection = "b2b_admin_edits";
      
      if (order.category === ORDER_CATEGORIES.STUDENT_LAUNDRY || order.category === "STUDENT_LAUNDRY") {
        targetCollection = "hostels_orders";
      } else if (
        order.category === ORDER_CATEGORIES.LINEN ||
        order.category === ORDER_CATEGORIES.AIRBNB ||
        order.category === "LINEN" ||
        order.category === "AIRBNB"
      ) {
        targetCollection = "b2b_orders";
      }

      await setDoc(doc(db, targetCollection, order.id), cleanObject(order), { merge: true });
      logStaffActivity({
        action: "order_created",
        details: `Created order ${order.orderNumber ? `#${order.orderNumber}` : order.id} in ${targetCollection} (${order.customerName || order.hostelName || order.name || ""})`,
        metadata: { orderId: order.id, collection: targetCollection, category: order.category || "" },
      });
    } catch (error) {
      console.error("Failed to add order", error);
    }
  }, []);

  const SOURCE_COLLECTION_MAP = {
    hostels: "hostels_orders",
    cartdetails: "cartdetails",
    website: "orders",
    b2b: "b2b_orders",
    admin: "b2b_admin_edits",
    complaint: "complaint",
    normal_complaint: "normal_complaint",
    manager_issues: "manager_issues",
    manager_b2b: "managerB2bEntries"
  };

  const getTargetCollection = (item) => {
    if (item.source && SOURCE_COLLECTION_MAP[item.source]) {
      return SOURCE_COLLECTION_MAP[item.source];
    }
    const isB2B =
      item.category === ORDER_CATEGORIES.STUDENT_LAUNDRY ||
      item.category === ORDER_CATEGORIES.LINEN ||
      item.category === ORDER_CATEGORIES.AIRBNB ||
      item.category === "STUDENT_LAUNDRY" ||
      item.category === "LINEN" ||
      item.category === "AIRBNB";
    return isB2B ? "b2b_orders" : "b2b_admin_edits";
  };

  const handleEditOrder = useCallback(async (updatedOrder) => {
    try {
      if (!updatedOrder.id) throw new Error("Order ID missing");
      const id = String(updatedOrder.id);
      const targetCollection = getTargetCollection(updatedOrder);

      await setDoc(doc(db, targetCollection, id), cleanObject(updatedOrder), { merge: true });
      logStaffActivity({
        action: "order_edited",
        details: `Edited order ${updatedOrder.orderNumber ? `#${updatedOrder.orderNumber}` : id} in ${targetCollection}`,
        metadata: { orderId: id, collection: targetCollection, status: updatedOrder.status || "" },
      });
    } catch (error) {
      console.error("Failed to edit order", error);
      throw error;
    }
  }, []);

  const handleAddIssue = useCallback(async (issue) => {
    try {
      await setDoc(doc(db, "b2b_admin_edits", issue.id), cleanObject(issue));
      logStaffActivity({
        action: "issue_created",
        details: `Created issue "${issue.title || issue.subject || issue.id}"`,
        metadata: { issueId: issue.id, severity: issue.severity || "" },
      });
    } catch (error) {
      console.error("Failed to add issue", error);
      throw error;
    }
  }, []);

  const handleEditIssue = useCallback(async (updatedIssue) => {
    try {
      if (!updatedIssue.id) throw new Error("Issue ID missing");

      const batch = writeBatch(db);

      // 1. Always save the full edit to b2b_admin_edits (admin override layer)
      const editRef = doc(db, "b2b_admin_edits", String(updatedIssue.id));
      batch.set(editRef, cleanObject(updatedIssue));

      // 2. Write status back to original source collection if applicable
      const source = updatedIssue.source;
      if (source === "complaint" || source === "normal_complaint") {
        const complaintRef = doc(db, source, String(updatedIssue.id));
        const firestoreStatus =
          updatedIssue.resolveStatus === "Resolved" ? "closed" :
          updatedIssue.resolveStatus === "Checking" ? "checking" : "open";

        batch.set(complaintRef, {
          status: firestoreStatus,
          flagged: updatedIssue.severity === "critical",
          updatedAt: serverTimestamp(),
        }, { merge: true });
      } else if (source === "manager_issues") {
        const managerIssueRef = doc(db, "manager_issues", String(updatedIssue.id));
        const firestoreStatus =
          updatedIssue.resolveStatus === "Resolved" ? "resolved" :
          updatedIssue.resolveStatus === "Checking" ? "checking" : "pending";

        batch.set(managerIssueRef, {
          status: firestoreStatus,
          resolveStatus: updatedIssue.resolveStatus,
          solution: updatedIssue.solution || "",
          severity: updatedIssue.severity || "pending",
          updatedAt: serverTimestamp(),
        }, { merge: true });
      }

      await batch.commit();
      logStaffActivity({
        action: "issue_updated",
        details: `Updated issue "${updatedIssue.title || updatedIssue.subject || updatedIssue.id}" → ${updatedIssue.resolveStatus || "updated"}`,
        metadata: { issueId: updatedIssue.id, source: updatedIssue.source || "", resolveStatus: updatedIssue.resolveStatus || "" },
      });
    } catch (error) {
      console.error("Failed to edit issue", error);
      throw error;
    }
  }, []);

  const handleDeleteData = useCallback((item) => {
    if (!item?.id) return;
    const isIssue = item.type === "issue" || item.isIssue || getTargetCollection(item) === "complaint";
    if (!isIssue) {
      const guard = canCancelOrDeleteOrder(item);
      if (!guard.allowed) {
        window.alert(guard.reason);
        return;
      }
    }
    const id = String(item.id);
    const label = isIssue
      ? `${item.title || item.subject || id}`
      : `${item.customerName || item.name || item.hostelName || "Order"} (#${item.orderNumber || id})`;
    setPendingDelete({
      kind: "data",
      target: item,
      label,
      consequences: isIssue
        ? [
            `Permanently removes issue "${label}" from Firestore (${getTargetCollection(item)} & b2b_admin_edits).`,
            "Customers and ops teams will no longer see this issue ticket.",
            "A backup snapshot will be archived under Deletion Reports.",
          ]
        : [
            `Permanently removes order "${label}" from Firestore (${getTargetCollection(item)} & b2b_admin_edits).`,
            "Revenue totals and customer/order tables will no longer count this record.",
            "A backup snapshot will be archived under Deletion Reports.",
          ],
    });
  }, []);

  const confirmPendingDelete = useCallback(async (reason = "") => {
    if (!pendingDelete) return;
    if (pendingDelete.kind === "manager") {
      const uid = pendingDelete.target;
      await deleteDoc(doc(db, "b2b_managers", uid));
      await recordDeletionReport({
        category: "manager_delete",
        actionLabel: `Deleted manager/client profile (${pendingDelete.label || uid})`,
        reason,
        records: [{ id: uid, title: pendingDelete.label || uid, collection: "b2b_managers", status: "deleted" }],
      }).catch(() => {});
      return;
    }
    const item = pendingDelete.target;
    if (!item?.id) throw new Error("ID missing for delete action");
    const id = String(item.id);
    const targetCollection = getTargetCollection(item);
    const batch = writeBatch(db);
    batch.delete(doc(db, targetCollection, id));
    if (targetCollection !== "b2b_admin_edits") {
      batch.delete(doc(db, "b2b_admin_edits", id));
    }
    await batch.commit();

    const isIssue = item.type === "issue" || item.isIssue || targetCollection === "complaint";
    const amt = Number(item.totalAmount ?? item.totalPrice ?? item.price ?? item.amount);
    await recordDeletionReport({
      category: isIssue ? "issue_delete" : "order_delete",
      actionLabel: isIssue
        ? `Deleted Issue ${item.title || item.subject || id}`
        : `Deleted Order ${item.orderNumber ? `#${item.orderNumber}` : id}`,
      reason,
      totalAmount: !isIssue && Number.isFinite(amt) && amt > 0 ? amt : null,
      records: [
        {
          id,
          title: item.customerName || item.name || item.hostelName || item.title || item.orderNumber || id,
          mobile: item.customerPhone || item.userMobile || item.phone || "",
          orderNumber: item.orderNumber || "",
          collection: targetCollection,
          amount: Number.isFinite(amt) ? amt : "",
          status: item.status || "deleted",
          details: item.description || item.issue || item.serviceName || item.category || "",
        },
      ],
    }).catch(() => {});
  }, [pendingDelete]);

  const cancelPendingDelete = useCallback(() => setPendingDelete(null), []);

  return {
    clients,
    daysInRange,
    handleAddIssue,
    handleAddOrder,
    handleDeleteManager,
    handleDeleteData,
    pendingDelete,
    confirmPendingDelete,
    cancelPendingDelete,
    handleEditIssue,
    handleEditOrder,
    handleUpsertManager,
    loading,
    managers,
    orders,
    screenStats,
    searchStats,
    stats,
    totalUsers,
    registeredUserIds,
  };
}

export { getMonthStartString, getTodayString };
