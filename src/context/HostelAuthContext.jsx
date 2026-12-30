import { withoutHiddenIssues } from "../utils/hiddenIssues";
import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { signInWithEmailAndPassword, signOut as firebaseSignOut, onAuthStateChanged, setPersistence, browserLocalPersistence } from "firebase/auth";
import { auth, db } from "../firebase";
import { getDoc, doc, onSnapshot, collection, setDoc, query, where, or, limit, orderBy } from "firebase/firestore";
import { ORDER_CATEGORIES, ORDER_TYPES, ORDER_STATUSES } from "../constants/orders";
import { normalizeOrder, normalizePropertyName, CANONICAL_PROPERTY_NAMES } from "../utils/orderNormalization";
import { cleanFirestoreData } from "../utils/cleanFirestoreData";
import { isHostel99Client, calculateBatchRevenue } from "../config/orderRateCard";
import { B2C_OCTOBER_2026_ORDERS } from "../data/b2cVerifiedLedger";
import { logStaffActivity, setActivityActorContext } from "../utils/staffActivityLog";
import { resolveStaffLoginEmail } from "../utils/staffEmailAlias";
import {
  canAccessTab as checkCanAccessTab,
  getEffectiveAllowedTabs,
  getEffectivePermissions,
  hasPermission as checkHasPermission,
  isDeveloperWithAdminAccess,
  isFullAccessStaff,
} from "../config/adminTabs";

const ADMIN_PORTAL_ROLES = new Set(["admin", "dashboardAdmin", "developer", "manager", "ops", "finance", "admin_viewer"]);

function defaultPortalsForRole(role) {
  if (role === "manager") return ["manager"];
  if (role === "admin" || role === "dashboardAdmin" || role === "developer" || role === "ops") return ["b2b", "manager"];
  return ["b2b"];
}

function checkB2bPortalAllowed(userData) {
  if (!userData) return { ok: false, reason: "User record not found in b2b_managers collection." };
  if (userData.disabled === true) {
    return { ok: false, reason: "Your staff account has been disabled. Please contact an administrator." };
  }
  const role = String(userData.role || "client").trim();
  if (role === "client" || isFullAccessStaff(userData)) {
    return { ok: true };
  }
  const portals = Array.isArray(userData.portals) && userData.portals.length > 0
    ? userData.portals
    : defaultPortalsForRole(role);
  if (!portals.includes("b2b")) {
    return {
      ok: false,
      reason: "This account only has access to the Manager Dashboard (not the Admin Portal).",
    };
  }
  return { ok: true };
}

const HostelAuthContext = createContext(null);
const EXTERNAL_ORDER_SOURCES = new Set(["website", "cartdetails"]);

function isVisibleMergedOrder(order) {
  if (order.isDeleted) return false;

  if (!EXTERNAL_ORDER_SOURCES.has(order.source)) return true;

  const isRegularRetailOrder = order.type === ORDER_TYPES.REGULAR || order.category === ORDER_CATEGORIES.B2C_RETAIL;
  if (!isRegularRetailOrder) return true;

  return true;
}

function readSavedClient() {
  try {
    const saved = sessionStorage.getItem("hostelClient");
    return saved ? JSON.parse(saved) : null;
  } catch {
    try { sessionStorage.removeItem("hostelClient"); } catch { /* ignore */ }
    return null;
  }
}

function clearPortalCaches() {
  const keys = [
    "hostelClient",
    "andes_unlocked",
    "andes_b2b_wallets_cache_v2",
    "andes_b2b_subscribers_cache_v1",
    "andes_deletion_reports_session_v1",
    "andes_staff_activity_cache_v1",
  ];
  for (const k of keys) {
    try { sessionStorage.removeItem(k); } catch { /* ignore */ }
  }
}

const AUTH_ACK_PREFIX = "andes_b2b_auth_ack_v1_";
const FORCED_LOGOUT_KEY = "andes_b2b_forced_logout_v1";

function readForcedLogoutNotice() {
  try { return sessionStorage.getItem(FORCED_LOGOUT_KEY) || ""; } catch { return ""; }
}

function readAuthAck(uid) {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(`${AUTH_ACK_PREFIX}${uid}`);
    return raw === null ? null : Number(raw);
  } catch {
    return null;
  }
}

function writeAuthAck(uid, revokedAt = 0) {
  if (!uid) return;
  try { localStorage.setItem(`${AUTH_ACK_PREFIX}${uid}`, String(Number(revokedAt || 0))); } catch { /* ignore */ }
}

function clearAuthAck(uid) {
  if (!uid) return;
  try { localStorage.removeItem(`${AUTH_ACK_PREFIX}${uid}`); } catch { /* ignore */ }
}

function revokeReasonMessage(reason) {
  if (reason === "account_disabled") {
    return "Your account has been disabled by an administrator. All active sessions were signed out.";
  }
  if (reason === "email_changed") {
    return "Your primary login email was changed. For security, all active sessions were signed out. Please sign in with your new email address.";
  }
  return "Your password was changed or reset. For security, all active sessions were signed out. Please sign in with your new password.";
}

export function HostelAuthProvider({ children }) {
  const [client, setClient] = useState(() => readSavedClient());

  const [isAdmin, setIsAdmin] = useState(() => {
    const saved = readSavedClient();
    return saved ? ADMIN_PORTAL_ROLES.has(saved.role) : false;
  });

  const [firestoreEdits, setFirestoreEdits] = useState([]);
  const [forcedLogoutNotice, setForcedLogoutNotice] = useState(() => readForcedLogoutNotice());
  const forcingLogoutRef = useRef(false);
  const signingInRef = useRef(false);
  const lastTokenCheckRef = useRef(0);
  const [b2bOrders, setB2bOrders] = useState([]);
  const [websiteOrders, setWebsiteOrders] = useState([]);
  const [cartOrders, setCartOrders] = useState([]);
  const [hostelsOrders, setHostelsOrders] = useState([]); // NEW
  const [appComplaints, setAppComplaints] = useState([]);
  const [hostelComplaints, setHostelComplaints] = useState([]); // hostel form complaints
  const [managerIssues, setManagerIssues] = useState([]); // manager reported issues (B2B & B2C)
  const [managerB2bEntries, setManagerB2bEntries] = useState([]); // factory & store manager B2B batches
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [isIssuesLoaded, setIsIssuesLoaded] = useState(false);
  const [profileNeedsSetup, setProfileNeedsSetup] = useState(false);
  // Who is signed in, once resolved: { uid, role, allowedProperties }.
  const [session, setSession] = useState(null);
  const [authResolved, setAuthResolved] = useState(false);
  // Order listeners are heavy (every order ever), so they only start once a
  // page that shows orders asks for them via useHostelOrders().
  const [ordersRequested, setOrdersRequested] = useState(false);
  const requestOrders = useCallback(() => setOrdersRequested(true), []);

  const clearAuthAckForUid = useCallback((uid) => {
    clearAuthAck(uid);
  }, []);

  const clearForcedLogoutNotice = useCallback(() => {
    setForcedLogoutNotice("");
    try { sessionStorage.removeItem(FORCED_LOGOUT_KEY); } catch { /* ignore */ }
  }, []);

  const forceSignOutWithNotice = useCallback(async (message, uid = null) => {
    if (forcingLogoutRef.current) return;
    forcingLogoutRef.current = true;
    const msg = String(message || revokeReasonMessage("password_changed"));
    try {
      if (uid) clearAuthAck(uid);
      try { sessionStorage.setItem(FORCED_LOGOUT_KEY, msg); } catch { /* ignore */ }
      setForcedLogoutNotice(msg);
      setClient(null);
      setIsAdmin(false);
      clearPortalCaches();
      setProfileNeedsSetup(false);
      setIsDataLoaded(true);
      setIsIssuesLoaded(true);
      setSession(null);
      setAuthResolved(true);
      await firebaseSignOut(auth).catch(() => {});
    } finally {
      forcingLogoutRef.current = false;
    }
  }, []);

  useEffect(() => {
    let unsubscribeStaffDoc = null;
    let authGeneration = 0;

    const cleanupStaffDoc = () => {
      if (unsubscribeStaffDoc) {
        try { unsubscribeStaffDoc(); } catch { /* ignore */ }
        unsubscribeStaffDoc = null;
      }
    };

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      authGeneration += 1;
      const myGen = authGeneration;
      cleanupStaffDoc();

      if (!firebaseUser) {
        setClient(null);
        setIsAdmin(false);
        setFirestoreEdits([]);
        setB2bOrders([]);
        setWebsiteOrders([]);
        setCartOrders([]);
        setHostelsOrders([]);
        setAppComplaints([]);
        setHostelComplaints([]);
        setManagerIssues([]);
        setManagerB2bEntries([]);
        clearPortalCaches();
        setProfileNeedsSetup(false);
        setIsDataLoaded(true);
        setIsIssuesLoaded(true);
        setSession(null);
        setAuthResolved(true);
        return;
      }

      const currentUid = firebaseUser.uid;
      let resolvedRole = "client";
      let allowedProperties = [];

      const applyUserDocData = (userData) => {
        resolvedRole = userData.role || "client";
        const rawPartnernames = userData.partnernames || userData.properties || [];
        allowedProperties = rawPartnernames.map((name) => normalizePropertyName(name));
        const clientData = {
          email: userData.email || firebaseUser.email || "",
          name: userData.name || (userData.email || firebaseUser.email || "Client"),
          ...userData,
          uid: currentUid,
          role: resolvedRole,
          partnernames: allowedProperties,
          properties: allowedProperties,
        };
        setClient(clientData);
        setIsAdmin(ADMIN_PORTAL_ROLES.has(resolvedRole));
        sessionStorage.setItem("hostelClient", JSON.stringify(clientData));
        const allowed = allowedProperties.filter(Boolean);
        setProfileNeedsSetup(!ADMIN_PORTAL_ROLES.has(resolvedRole) && allowed.length === 0);
      };

      const isRealAuthRevocationError = (err) => {
        const code = String(err?.code || "").toLowerCase();
        return (
          code.includes("auth/user-token-expired") ||
          code.includes("auth/id-token-revoked") ||
          code.includes("auth/user-disabled") ||
          code.includes("auth/user-not-found") ||
          code.includes("auth/invalid-user-token")
        );
      };

      const checkRevocation = async (userData) => {
        const revokedAt = Number(userData.session_revoked_at || 0);
        if (signingInRef.current) {
          writeAuthAck(currentUid, revokedAt);
          return false;
        }
        const ack = readAuthAck(currentUid);
        if (revokedAt > 0) {
          if (ack === null) {
            try {
              await firebaseUser.getIdTokenResult(true);
              writeAuthAck(currentUid, revokedAt);
            } catch (err) {
              if (isRealAuthRevocationError(err)) {
                await forceSignOutWithNotice(revokeReasonMessage(userData.session_revoke_reason), currentUid);
                return true;
              }
              // Transient network/deploy hiccup: keep session alive without screaming auth error
              return false;
            }
          } else if (revokedAt > ack) {
            await forceSignOutWithNotice(revokeReasonMessage(userData.session_revoke_reason), currentUid);
            return true;
          }
        } else if (ack === null) {
          writeAuthAck(currentUid, 0);
        }
        return false;
      };

      try {
        const userDocRef = doc(db, "b2b_managers", currentUid);
        let userDoc;
        try {
          userDoc = await getDoc(userDocRef);
        } catch (firstErr) {
          const code = String(firstErr?.code || "").toLowerCase();
          if (code.includes("permission-denied") || code.includes("unauthenticated")) {
            await firebaseUser.getIdToken(true).catch(() => {});
            userDoc = await getDoc(userDocRef);
          } else {
            throw firstErr;
          }
        }
        if (myGen !== authGeneration) return;

        if (userDoc.exists()) {
          const userData = userDoc.data() || {};
          const portalCheck = checkB2bPortalAllowed(userData);
          if (!portalCheck.ok) {
            await forceSignOutWithNotice(portalCheck.reason, currentUid);
            return;
          }
          if (await checkRevocation(userData)) return;
          if (myGen !== authGeneration) return;

          applyUserDocData(userData);

          // Real-time listener forces immediate logout across open tabs if password changes or account is disabled.
          unsubscribeStaffDoc = onSnapshot(
            userDocRef,
            async (snap) => {
              if (myGen !== authGeneration || auth.currentUser?.uid !== currentUid) return;
              if (signingInRef.current) return;
              if (!snap.exists()) {
                await forceSignOutWithNotice("Your portal access record was removed. All active sessions were signed out.", currentUid);
                return;
              }
              const live = snap.data() || {};
              const livePortal = checkB2bPortalAllowed(live);
              if (!livePortal.ok) {
                await forceSignOutWithNotice(livePortal.reason, currentUid);
                return;
              }
              const liveRevokedAt = Number(live.session_revoked_at || 0);
              const ackNow = Number(readAuthAck(currentUid) || 0);
              if (liveRevokedAt > ackNow) {
                await forceSignOutWithNotice(revokeReasonMessage(live.session_revoke_reason), currentUid);
                return;
              }
              applyUserDocData(live);
            },
            () => {
              // Ignore transient snapshot errors; periodic visibility token check still validates auth.
            },
          );
        } else {
          console.warn("User profile not found in b2b_managers collection.");
          await firebaseSignOut(auth).catch(() => {});
          setClient(null);
          setIsAdmin(false);
          clearPortalCaches();
          setProfileNeedsSetup(false);
          setIsDataLoaded(true);
          setIsIssuesLoaded(true);
          setSession(null);
          setAuthResolved(true);
          return;
        }

        if (!ADMIN_PORTAL_ROLES.has(resolvedRole)) {
          setWebsiteOrders([]);
          setCartOrders([]);
        }
      } catch (error) {
        console.error("Auth initialization error:", error?.message || error);
        const cached = readSavedClient();
        if (cached && cached.uid === currentUid) {
          resolvedRole = cached.role || "client";
          allowedProperties = cached.partnernames || cached.properties || [];
          setClient(cached);
          setIsAdmin(ADMIN_PORTAL_ROLES.has(resolvedRole));
          setProfileNeedsSetup(false);
        } else {
          setProfileNeedsSetup(true);
        }
      }

      if (myGen !== authGeneration) return;
      setIsDataLoaded(false);
      setIsIssuesLoaded(false);
      setSession({ uid: currentUid, role: resolvedRole, allowedProperties });
      setAuthResolved(true);
    });

    return () => {
      authGeneration += 1;
      cleanupStaffDoc();
      unsubscribeAuth();
    };
  }, [forceSignOutWithNotice]);

  useEffect(() => {
    const checkTokenFresh = async (minIntervalMs) => {
      if (document.visibilityState !== "visible") return;
      const curUser = auth.currentUser;
      if (!curUser) return;
      const now = Date.now();
      if (now - lastTokenCheckRef.current < minIntervalMs) return;
      lastTokenCheckRef.current = now;
      try {
        await curUser.getIdToken(true);
      } catch (err) {
        const code = err?.code || "";
        if (
          code === "auth/user-token-expired"
          || code === "auth/invalid-user-token"
          || code === "auth/token-expired"
          || code === "auth/user-disabled"
        ) {
          await forceSignOutWithNotice(
            code === "auth/user-disabled"
              ? revokeReasonMessage("account_disabled")
              : revokeReasonMessage("password_changed"),
            curUser.uid,
          );
        }
      }
    };
    const onVisible = () => checkTokenFresh(60000);
    const intervalId = window.setInterval(() => {
      checkTokenFresh(5 * 60 * 1000);
    }, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [forceSignOutWithNotice]);

  const loadedSetsRef = useRef(new Set());

  useEffect(() => {
    if (!session || !ordersRequested) return undefined;
    const { role: resolvedRole, allowedProperties } = session;
    const activeSubscriptions = [];
    loadedSetsRef.current = new Set();

    // Coalesce state updates across all 8 listeners into a single React pass every 50ms
    const pendingFlushes = new Map();
    let flushTimer = null;
    const scheduleSetter = (setter, value) => {
      pendingFlushes.set(setter, value);
      if (flushTimer !== null) return;
      flushTimer = window.setTimeout(() => {
        flushTimer = null;
        for (const [fn, val] of pendingFlushes.entries()) fn(val);
        pendingFlushes.clear();
      }, 50);
    };

    const ISSUE_COLLECTIONS = ADMIN_PORTAL_ROLES.has(resolvedRole)
      ? ["b2b_admin_edits", "normal_complaint", "complaint", "manager_issues", "cartdetails"]
      : ["b2b_admin_edits", "normal_complaint", "complaint", "manager_issues"];
    const markCollectionLoaded = (name) => {
      loadedSetsRef.current.add(name);
      if (ISSUE_COLLECTIONS.every((c) => loadedSetsRef.current.has(c))) {
        scheduleSetter(setIsIssuesLoaded, true);
      }
      if (loadedSetsRef.current.size >= 8) {
        scheduleSetter(setIsDataLoaded, true);
      }
    };

      const getAllAliases = (canonicalNames) => {
        const aliases = new Set();
        
        canonicalNames.forEach(name => {
          if (!name) return;
          aliases.add(name);
          aliases.add(name.toLowerCase());
          aliases.add(name.toUpperCase());
          
          Object.entries(CANONICAL_PROPERTY_NAMES).forEach(([key, val]) => {
            if (val === name || val.toLowerCase() === name.toLowerCase()) {
              aliases.add(key);
              aliases.add(key.toLowerCase());
              aliases.add(key.toUpperCase());
              
              const words = key.split(' ');
              const titleCase = words.map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
              aliases.add(titleCase);
              aliases.add(key.charAt(0).toUpperCase() + key.slice(1).toLowerCase());
            }
          });
        });
        
        return Array.from(aliases);
      };

      const setupCollectionListener = (collectionName, normalizeType, setOrdersFn) => {
        if (ADMIN_PORTAL_ROLES.has(resolvedRole)) {
          const map = new Map();
          const q = query(collection(db, collectionName), limit(5000));

          const unsub = onSnapshot(
            q,
            (snapshot) => {
              snapshot.docChanges().forEach((change) => {
                if (change.type === "removed") {
                  map.delete(change.doc.id);
                } else {
                  map.set(change.doc.id, normalizeOrder({ id: change.doc.id, ...change.doc.data() }, normalizeType));
                }
              });
              scheduleSetter(setOrdersFn, Array.from(map.values()));
              markCollectionLoaded(collectionName);
            },
            (error) => {
              console.error(`${collectionName} sync error:`, error.message);
              markCollectionLoaded(collectionName);
            }
          );
          activeSubscriptions.push(unsub);
        } else {
          const allowed = allowedProperties.filter(Boolean);
          if (allowed.length === 0) {
            setOrdersFn([]);
            markCollectionLoaded(collectionName);
            return;
          }

          const allPossibleStrings = getAllAliases(allowed);

          const chunks = [];
          for (let i = 0; i < allPossibleStrings.length; i += 5) {
            chunks.push(allPossibleStrings.slice(i, i + 5));
          }

          let fieldsToCheck = ["property", "linkedHostel"];
          if (collectionName === "hostels_orders") {
            fieldsToCheck = ["property", "hostelName", "hostel", "location"];
          } else if (collectionName === "b2b_orders") {
            fieldsToCheck = ["property", "hostel", "partnerName", "partnername"];
          } else if (collectionName === "managerB2bEntries") {
            fieldsToCheck = ["client", "property", "partnerName"];
          }

          const chunksData = new Map();
          let initializedChunks = 0;

          chunks.forEach((chunk, index) => {
            const orConditions = fieldsToCheck.map(field => where(field, "in", chunk));
            const q = query(collection(db, collectionName), or(...orConditions));

            const unsub = onSnapshot(
              q,
              (snapshot) => {
                // Update chunk data
                const currentChunkArr = chunksData.get(index) || [];
                const chunkMap = new Map(currentChunkArr.map(o => [o.id, o]));
                
                snapshot.docChanges().forEach(change => {
                  if (change.type === "removed") {
                    chunkMap.delete(change.doc.id);
                  } else {
                    chunkMap.set(change.doc.id, normalizeOrder({ id: change.doc.id, ...change.doc.data() }, normalizeType));
                  }
                });
                
                chunksData.set(index, Array.from(chunkMap.values()));

                // Merge all chunks back into the main state
                const merged = [];
                chunksData.forEach(list => merged.push(...list));
                scheduleSetter(setOrdersFn, merged);

                if (initializedChunks < chunks.length) {
                  initializedChunks++;
                  if (initializedChunks === chunks.length) {
                    markCollectionLoaded(collectionName);
                  }
                }
              },
              (error) => {
                console.error(`${collectionName} chunk sync error:`, error.message);
                if (initializedChunks < chunks.length) {
                  initializedChunks++;
                  if (initializedChunks === chunks.length) {
                    markCollectionLoaded(collectionName);
                  }
                }
              }
            );
            activeSubscriptions.push(unsub);
          });
        }
      };

      setupCollectionListener("b2b_admin_edits", "admin", setFirestoreEdits);
      setupCollectionListener("hostels_orders", "hostels", setHostelsOrders);
      setupCollectionListener("b2b_orders", "b2b", setB2bOrders);
      if (ADMIN_PORTAL_ROLES.has(resolvedRole)) {
        setupCollectionListener("managerB2bEntries", "manager_b2b", setManagerB2bEntries);
      } else {
        setManagerB2bEntries([]);
        markCollectionLoaded("managerB2bEntries");
      }
      setupCollectionListener("normal_complaint", "complaint", setAppComplaints);
      setupCollectionListener("complaint", "complaint", setHostelComplaints);
      setupCollectionListener("manager_issues", "manager_issues", setManagerIssues);

      if (ADMIN_PORTAL_ROLES.has(resolvedRole)) {
        setWebsiteOrders([]);
        const cartMap = new Map();
        const attachCartListener = (useOrderBy) => {
          const cartQ = useOrderBy
            ? query(collection(db, "cartdetails"), orderBy("createdAt", "desc"), limit(3000))
            : query(collection(db, "cartdetails"), limit(3000));
          return onSnapshot(
            cartQ,
            (snapshot) => {
              snapshot.docChanges().forEach((change) => {
                if (change.type === "removed") {
                  cartMap.delete(change.doc.id);
                } else {
                  cartMap.set(change.doc.id, normalizeOrder({ id: change.doc.id, ...change.doc.data() }, "cartdetails"));
                }
              });
              scheduleSetter(setCartOrders, Array.from(cartMap.values()));
              markCollectionLoaded("cartdetails");
            },
            (error) => {
              console.error("Cartdetails sync error:", error.message);
              if (useOrderBy) {
                activeSubscriptions.push(attachCartListener(false));
              } else {
                markCollectionLoaded("cartdetails");
              }
            }
          );
        };
        activeSubscriptions.push(attachCartListener(true));
      } else {
        markCollectionLoaded("cartdetails");
      }

    return () => {
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      activeSubscriptions.forEach((unsub) => unsub());
    };
  }, [session, ordersRequested]);


  const allOrdersMerged = useMemo(() => {
    const primaryRecordsMap = new Map();
    const aliasMap = new Map(); // maps orderId / globalOrderNumber / alternate id -> primary id

    const STATUS_PRIORITY = {
      Delivered: 6,
      Completed: 6,
      "Out for Delivery": 5,
      "Delivery Partner on the Way": 5,
      "Partially Delivered": 4.5,
      "Ready for Delivery": 4.2,
      "Reached Laundry Facility": 3.5,
      "Pickup Done": 4,
      Processing: 3,
      Confirmed: 2,
      Pending: 1,
      Tracking: 0,
      Abandoned: -1,
      Cancelled: -2,
    };

    const LIVE_PARTIAL_FIELDS = new Set([
      "partialDelivery",
      "partiallyDelivered",
      "isPartiallyDelivered",
      "partialDeliveryReady",
      "partialDeliveries",
      "partialBill",
      "partialPending",
      "deliveredJuteBagIds",
      "pendingJuteBagIds",
      "readyBagIds",
      "deliveryJuteBagIds",
      "receivedJuteBagIds",
      "amountPaid",
      "amountDue",
    ]);

    const smartMergeOrders = (existing, order, { isAdminEditOverlay = false } = {}) => {
      const merged = { ...existing };

      for (const [key, val] of Object.entries(order)) {
        if (val === undefined || val === null || val === "" || Number.isNaN(val)) continue;
        if (Array.isArray(val) && val.length === 0) continue;

        // Never let stale b2b_admin_edits snapshots clobber live server part-delivery fields
        if (isAdminEditOverlay && LIVE_PARTIAL_FIELDS.has(key) && existing[key] !== undefined && existing[key] !== null) {
          continue;
        }
        if (key === "partialDeliveries" && Array.isArray(existing.partialDeliveries) && Array.isArray(val) && val.length < existing.partialDeliveries.length) {
          continue;
        }

        if (key === "service" && ["Web Store Order", "Regular Service", "Order"].includes(val) && existing.service) continue;
        if (key === "customerName" && ["Website Customer", "Regular Customer"].includes(val) && existing.customerName) continue;

        if ((key === "amount" || key === "weight" || key === "items") && val === 0 && (existing[key] > 0)) continue;

        // Preserve higher operational status unless explicitly cancelled
        if (key === "status") {
          const oldPrio = STATUS_PRIORITY[existing.status] ?? 0;
          const newPrio = STATUS_PRIORITY[val] ?? 0;
          if (val === "Cancelled" || existing.status === "Cancelled") {
            merged.status = "Cancelled";
            continue;
          }
          if (newPrio < oldPrio && oldPrio > 0) {
            continue; // keep higher existing status
          }
        }

        merged[key] = val;
      }

      return merged;
    };

    const findExistingKey = (order) => {
      if (primaryRecordsMap.has(order.id)) return order.id;
      if (order.canonicalOrderId && aliasMap.has(order.canonicalOrderId)) return aliasMap.get(order.canonicalOrderId);
      if (order.globalOrderNumber && aliasMap.has(String(order.globalOrderNumber))) return aliasMap.get(String(order.globalOrderNumber));
      if (order.orderId && aliasMap.has(String(order.orderId))) return aliasMap.get(String(order.orderId));
      if (order.orderNumber && aliasMap.has(String(order.orderNumber))) return aliasMap.get(String(order.orderNumber));
      if (aliasMap.has(order.id)) return aliasMap.get(order.id);
      return null;
    };

    const registerAliases = (primaryId, order) => {
      aliasMap.set(primaryId, primaryId);
      if (order.id) aliasMap.set(String(order.id), primaryId);
      if (order.canonicalOrderId) aliasMap.set(String(order.canonicalOrderId), primaryId);
      if (order.globalOrderNumber) aliasMap.set(String(order.globalOrderNumber), primaryId);
      if (order.orderId) aliasMap.set(String(order.orderId), primaryId);
      if (order.orderNumber) aliasMap.set(String(order.orderNumber), primaryId);
    };

    // 1. Process cartOrders (B2C)
    // Map to detect duplicate cart submission retries from mobile app
    const b2cUserSlotFingerprints = new Map();

    // Seed authoritative verified October 2026 audit orders (1–18 Oct)
    const octVerifiedIdSet = new Set(B2C_OCTOBER_2026_ORDERS.map((o) => o.id));
    B2C_OCTOBER_2026_ORDERS.forEach((order) => {
      primaryRecordsMap.set(order.id, order);
      registerAliases(order.id, order);
      const phone = String(order.customerNumber || "").replace(/\D/g, "").slice(-10);
      const day = order.date || order.pickupDate;
      if (phone.length === 10 && day) {
        b2cUserSlotFingerprints.set(`${phone}_${day}`, order.id);
      }
    });

    cartOrders.forEach(order => {
      if (order.type === "rider_tracking" || order.isB2bRoomSync) return;

      const orderDay = order.date || order.pickupDate;
      // For Oct 1-18 2026 audit window, preserve the verified audit records as authoritative
      if (orderDay >= "2026-10-01" && orderDay <= "2026-10-18") {
        if (octVerifiedIdSet.has(order.id)) return;
        const phone = String(order.customerNumber || "").replace(/\D/g, "").slice(-10);
        if (phone.length === 10 && b2cUserSlotFingerprints.has(`${phone}_${orderDay}`)) {
          return;
        }
      }

      const existingKey = findExistingKey(order);
      if (existingKey) {
        if (octVerifiedIdSet.has(existingKey)) return;
        primaryRecordsMap.set(existingKey, smartMergeOrders(primaryRecordsMap.get(existingKey), order));
        registerAliases(existingKey, order);
        return;
      }

      // Only dedupe by exact document/order ID aliases (never collapse distinct same-day orders
      // sharing a phone number, walk-ins, or placeholder phones).
      primaryRecordsMap.set(order.id, order);
      registerAliases(order.id, order);
    });

    // 2. Website Store Orders
    websiteOrders.forEach((order) => {
      const existingKey = findExistingKey(order);
      if (existingKey) {
        primaryRecordsMap.set(existingKey, smartMergeOrders(primaryRecordsMap.get(existingKey), order));
        registerAliases(existingKey, order);
      } else {
        primaryRecordsMap.set(order.id, order);
        registerAliases(order.id, order);
      }
    });

    // 3. Complaints & Issues
    appComplaints.forEach((issue) => {
      const orderKey = issue.orderId ? findExistingKey({ id: issue.orderId, orderId: issue.orderId }) : null;
      if (orderKey) {
        const existing = primaryRecordsMap.get(orderKey);
        primaryRecordsMap.set(orderKey, { ...existing, hasIssue: true, issueDetails: issue });
      } else {
        primaryRecordsMap.set(issue.id, { ...issue, category: ORDER_CATEGORIES.ISSUES, type: ORDER_TYPES.ISSUE });
        registerAliases(issue.id, issue);
      }
    });

    hostelComplaints.forEach((issue) => {
      const orderKey = issue.orderId ? findExistingKey({ id: issue.orderId, orderId: issue.orderId }) : null;
      if (orderKey) {
        const existing = primaryRecordsMap.get(orderKey);
        primaryRecordsMap.set(orderKey, { ...existing, hasIssue: true, issueDetails: issue });
      } else {
        primaryRecordsMap.set(issue.id, { ...issue, category: ORDER_CATEGORIES.ISSUES, type: ORDER_TYPES.ISSUE });
        registerAliases(issue.id, issue);
      }
    });

    managerIssues.forEach((issue) => {
      const orderKey = issue.orderId ? findExistingKey({ id: issue.orderId, orderId: issue.orderId }) : null;
      if (orderKey) {
        const existing = primaryRecordsMap.get(orderKey);
        primaryRecordsMap.set(orderKey, { ...existing, hasIssue: true, issueDetails: issue });
      } else {
        primaryRecordsMap.set(issue.id, { ...issue, category: ORDER_CATEGORIES.ISSUES, type: ORDER_TYPES.ISSUE });
        registerAliases(issue.id, issue);
      }
    });

    // 4. Base Data: B2B Orders
    b2bOrders.forEach(order => {
      const existingKey = findExistingKey(order);
      if (existingKey) {
        primaryRecordsMap.set(existingKey, smartMergeOrders(primaryRecordsMap.get(existingKey), order));
        registerAliases(existingKey, order);
      } else {
        primaryRecordsMap.set(order.id, order);
        registerAliases(order.id, order);
      }
    });
    
    // 5. Hostels Orders
    hostelsOrders.forEach(order => {
      const existingKey = findExistingKey(order);
      if (existingKey) {
        primaryRecordsMap.set(existingKey, smartMergeOrders(primaryRecordsMap.get(existingKey), order));
        registerAliases(existingKey, order);
      } else {
        primaryRecordsMap.set(order.id, order);
        registerAliases(order.id, order);
      }
    });

    // 6. Overrides: Admin Edits
    firestoreEdits.forEach(order => {
      const existingKey = findExistingKey(order);
      if (existingKey) {
        primaryRecordsMap.set(existingKey, smartMergeOrders(primaryRecordsMap.get(existingKey), order, { isAdminEditOverlay: true }));
        registerAliases(existingKey, order);
      } else {
        primaryRecordsMap.set(order.id, order);
        registerAliases(order.id, order);
      }
    });

    // 7. Factory & Store Manager B2B Entries (One 8, Zolo stays, Hostel 99)
    const h99CountsByDate = {};
    managerB2bEntries.forEach((entry) => {
      if (isHostel99Client(entry.client) && entry.status !== "Cancelled" && entry.rawStatus !== "cancelled") {
        const d = entry.date || "unknown";
        h99CountsByDate[d] = (h99CountsByDate[d] || 0) + 1;
      }
    });

    managerB2bEntries.forEach((entry) => {
      const isH99 = isHostel99Client(entry.client);
      const countOnDate = isH99 ? (h99CountsByDate[entry.date] || 1) : 1;
      const rev = calculateBatchRevenue(entry, countOnDate);
      const normalizedEntry = {
        ...entry,
        calculatedRevenue: rev,
        amount: rev,
        h99BatchesOnDate: countOnDate,
      };

      const existingKey = findExistingKey(normalizedEntry);
      if (existingKey) {
        primaryRecordsMap.set(existingKey, smartMergeOrders(primaryRecordsMap.get(existingKey), normalizedEntry));
        registerAliases(existingKey, normalizedEntry);
      } else {
        primaryRecordsMap.set(normalizedEntry.id, normalizedEntry);
        registerAliases(normalizedEntry.id, normalizedEntry);
      }
    });

    const merged = [...primaryRecordsMap.values()];
    // Issues registered before the cutoff are hidden everywhere on the website.
    return withoutHiddenIssues(merged.filter(isVisibleMergedOrder));
  }, [cartOrders, b2bOrders, hostelsOrders, firestoreEdits, websiteOrders, appComplaints, hostelComplaints, managerIssues, managerB2bEntries]);

  const orders = useMemo(() => {
    if (!client) return [];
    if (ADMIN_PORTAL_ROLES.has(client.role)) return allOrdersMerged;

    const allowedProperties = client.properties || client.partnernames || [];
    const normalizedAllowed = allowedProperties
      .map((property) => String(typeof property === "object" ? property?.name || "" : property || "").toLowerCase())
      .filter(Boolean);

    return allOrdersMerged.filter((order) => {
      const propertyName = (order.property || "").toLowerCase();
      const linkedName = (order.linkedHostel || "").toLowerCase();
      const customerName = (order.customerName || "").toLowerCase();
      const serviceName = (order.service || "").toLowerCase();
      const address = (order.address || "").toLowerCase();
      // Check if any of the manager's allowed properties match the order's property (partial match allowed)
      return normalizedAllowed.some((allowed) =>
        propertyName.includes(allowed)
        || linkedName.includes(allowed)
        // For website/cart orders, the "property" can be generic. Matching extra fields lets partners like Treebo see their own orders.
        || (order.source === "website" || order.source === "cartdetails"
          ? (customerName.includes(allowed) || serviceName.includes(allowed) || address.includes(allowed))
          : false)
      );
    });
  }, [allOrdersMerged, client]);

  const addIssue = useCallback(async (newIssue) => {
    try {
      const normalized = normalizeOrder({
        ...newIssue,
        category: ORDER_CATEGORIES.ISSUES,
        type: ORDER_TYPES.ISSUE,
      }, "admin");

      await setDoc(
        doc(db, "b2b_admin_edits", String(newIssue.id)),
        cleanFirestoreData(normalized),
      );
    } catch (error) {
      console.error("Error raising issue to Firestore:", error);
      setFirestoreEdits((current) => [...current.filter((issue) => issue.id !== newIssue.id), normalizeOrder(newIssue, "admin")]);
    }
  }, []);

  const verifyOrder = useCallback(async (orderId, source) => {
    try {
      let collectionName = "b2b_orders";
      if (source === "admin") collectionName = "b2b_admin_edits";
      else if (source === "b2b") collectionName = "b2b_orders";
      else if (source === "hostels") collectionName = "hostels_orders";
      else if (source === "website") collectionName = "orders";
      else if (source === "cartdetails") collectionName = "cartdetails";

      const docRef = doc(db, collectionName, String(orderId));
      await setDoc(docRef, { verifiedByClient: true }, { merge: true });
      console.log(`Order ${orderId} successfully verified in ${collectionName}.`);
    } catch (error) {
      console.warn(`Could not write verification to source collection (${source}), trying b2b_admin_edits fallback:`, error.message);
      try {
        const fallbackRef = doc(db, "b2b_admin_edits", String(orderId));
        await setDoc(fallbackRef, { verifiedByClient: true }, { merge: true });
        console.log(`Order ${orderId} successfully verified in b2b_admin_edits fallback.`);
      } catch (fallbackError) {
        console.error("Fallback verification also failed:", fallbackError);
        throw fallbackError;
      }
    }
  }, []);

  const login = useCallback(async (email, password) => {
    signingInRef.current = true;
    try {
      await setPersistence(auth, browserLocalPersistence);
      const enteredEmail = String(email || "").trim().toLowerCase();
      const { resolvedEmail, isAlias } = await resolveStaffLoginEmail(enteredEmail);
      const userCredential = await signInWithEmailAndPassword(auth, resolvedEmail, password);
      const userDoc = await getDoc(doc(db, "b2b_managers", userCredential.user.uid));

      if (!userDoc.exists()) {
        await firebaseSignOut(auth).catch(() => {});
        throw new Error("User record not found in b2b_managers collection.");
      }

      const userData = userDoc.data() || {};
      const portalCheck = checkB2bPortalAllowed(userData);
      if (!portalCheck.ok) {
        await firebaseSignOut(auth).catch(() => {});
        const portalErr = new Error(portalCheck.reason);
        portalErr.isPortalAccessError = true;
        throw portalErr;
      }

      const rawPartnernames = userData.partnernames || userData.properties || [];
      const partnernames = rawPartnernames.map(name => normalizePropertyName(name));
      clearForcedLogoutNotice();
      writeAuthAck(userCredential.user.uid, userData.session_revoked_at || 0);
      const clientData = {
        uid: userCredential.user.uid,
        ...userData,
        role: userData.role || "client",
        partnernames,
        properties: partnernames,
      };

      setClient(clientData);
      setIsAdmin(ADMIN_PORTAL_ROLES.has(userData.role));
      sessionStorage.setItem("hostelClient", JSON.stringify(clientData));
      setActivityActorContext({
        role: clientData.role,
        name: clientData.name || userCredential.user.displayName || "",
        email: clientData.email || userCredential.user.email || resolvedEmail,
      });

      logStaffActivity({
        action: "login",
        portal: "b2b",
        role: userData.role || "client",
        emailOverride: userData.email || userCredential.user.email || resolvedEmail,
        nameOverride: userData.name || userCredential.user.displayName || "",
        uidOverride: userCredential.user.uid,
        details: `Signed in to Admin Portal as ${userData.role || "client"}${isAlias && enteredEmail !== resolvedEmail ? ` (via alias ${enteredEmail})` : ""}`,
      });

      return { success: true, role: userData.role, client: clientData };
    } catch (error) {
      console.error("Login failed:", error);
      let message = "Invalid email or password. Please check your credentials.";
      const code = error.code || "";
      if (code === "auth/user-not-found" || code === "auth/wrong-password" || code === "auth/invalid-credential" || code === "auth/invalid-email") {
        message = "Invalid email or password. Please check your credentials.";
      } else if (code === "auth/too-many-requests") {
        message = "Too many failed login attempts. Please try again later.";
      } else if (code === "auth/user-disabled") {
        message = "This account has been disabled. Please contact support.";
      } else if (code === "auth/network-request-failed") {
        message = "Network error. Please check your internet connection and try again.";
      } else if (error.isPortalAccessError) {
        message = error.message;
      } else if (error.message === "User record not found in b2b_managers collection.") {
        message = "Your account is not authorized for portal access. Please contact administrator.";
      }
      return { success: false, error: message };
    } finally {
      signingInRef.current = false;
    }
  }, []);

  const setAuthenticatedUser = useCallback((clientData) => {
    if (!clientData) {
      setClient(null);
      setIsAdmin(false);
      setActivityActorContext({});
      sessionStorage.removeItem("hostelClient");
      return;
    }
    const rawPartnernames = clientData.partnernames || clientData.properties || [];
    const partnernames = rawPartnernames.map(name => normalizePropertyName(name));
    const normalizedClient = {
      ...clientData,
      partnernames,
      properties: partnernames,
    };
    setClient(normalizedClient);
    setIsAdmin(ADMIN_PORTAL_ROLES.has(normalizedClient.role));
    setActivityActorContext({
      role: normalizedClient.role,
      name: normalizedClient.name || "",
      email: normalizedClient.email || "",
    });
    sessionStorage.setItem("hostelClient", JSON.stringify(normalizedClient));
  }, []);

  const logout = useCallback(async () => {
    const curUser = auth.currentUser;
    const saved = (() => {
      try { return JSON.parse(sessionStorage.getItem("hostelClient") || "null"); } catch { return null; }
    })();
    if (curUser || saved) {
      await logStaffActivity({
        action: "logout",
        portal: "b2b",
        role: saved?.role || "",
        emailOverride: saved?.email || curUser?.email || "",
        nameOverride: saved?.name || curUser?.displayName || "",
        uidOverride: saved?.uid || curUser?.uid || "",
        details: "Signed out of Admin Portal",
      });
    }
    clearAuthAck(saved?.uid || curUser?.uid);
    clearForcedLogoutNotice();
    setClient(null);
    setIsAdmin(false);
    setActivityActorContext({});
    clearPortalCaches();
    try {
      await firebaseSignOut(auth);
    } catch (_) {
      // ignore
    }
  }, []);

  const verifyAllOrders = useCallback(async (ordersToVerify) => {
    const unverified = ordersToVerify.filter(o => !o.verifiedByClient);
    if(unverified.length === 0) return;
    
    await Promise.all(unverified.map(o => verifyOrder(o.id, o.source)));
  }, [verifyOrder]);

  const permissions = useMemo(() => getEffectivePermissions(client), [client]);
  const allowedTabs = useMemo(() => getEffectiveAllowedTabs(client), [client]);
  const canAccessTab = useCallback((tabKey) => checkCanAccessTab(client, tabKey), [client]);
  const hasPermission = useCallback((permKey) => checkHasPermission(client, permKey), [client]);

  return (
    <HostelAuthContext.Provider
      value={{
        client,
        orders,
        isAdmin,
        isDeveloper: client?.role === "developer",
        isDeveloperAdmin: isDeveloperWithAdminAccess(client),
        isSuperAdmin: client?.role === "admin" || client?.role === "dashboardAdmin",
        hasAdminPermissions: client?.role === "admin" || client?.role === "dashboardAdmin" || (client?.role === "developer" && Boolean(client?.adminPermissions)),
        hasCachedAdminSession: Boolean(client && client.disabled !== true && ADMIN_PORTAL_ROLES.has(client.role)),
        authChecking: !authResolved,
        permissions,
        allowedTabs,
        canAccessTab,
        hasPermission,
        profileNeedsSetup,
        login,
        logout,
        setAuthenticatedUser,
        addIssue,
        verifyOrder,
        verifyAllOrders,
        isDataLoaded,
        isIssuesLoaded,
        authResolved,
        requestOrders,
        isViewer: client?.role === "admin_viewer",
        forcedLogoutNotice,
        clearForcedLogoutNotice,
        clearAuthAckForUid,
        forceSignOutWithNotice,
      }}
    >
      {children}
    </HostelAuthContext.Provider>
  );
}

/**
 * Like useHostelAuth(), for pages that show orders: starts the order
 * listeners (once per session) so `orders` and `isDataLoaded` fill in.
 */
export function useHostelOrders() {
  const ctx = useHostelAuth();
  const { requestOrders } = ctx;
  useEffect(() => { requestOrders?.(); }, [requestOrders]);
  return ctx;
}

export function useHostelAuth() {
  const ctx = useContext(HostelAuthContext);
  if (!ctx) {
    // During Vite HMR, the context can momentarily be null while the module
    // graph re-mounts. Throw only in production to avoid false-positive crashes.
    if (import.meta.env.PROD) {
      throw new Error("useHostelAuth must be inside HostelAuthProvider");
    }
    // In dev/HMR: return a safe empty context so the component can render
    // without crashing — the real context value will arrive on next render.
    return {
      client: null,
      orders: [],
      isAdmin: false,
      isDeveloperAdmin: false,
      isViewer: false,
      permissions: getEffectivePermissions(null),
      allowedTabs: [],
      canAccessTab: () => false,
      hasPermission: () => false,
      profileNeedsSetup: false,
      isDataLoaded: false,
      isIssuesLoaded: false,
      authResolved: false,
      requestOrders: () => {},
      login: async () => ({ success: false, error: "Context not ready" }),
      logout: async () => {},
      setAuthenticatedUser: () => {},
      addIssue: async () => {},
      verifyOrder: async () => {},
      verifyAllOrders: async () => {},
    };
  }
  return ctx;
}
