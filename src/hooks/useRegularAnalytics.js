import { useMemo } from 'react';
import { detectAcquisitionSource } from '../api/customerAcquisitionApi';
import { isPlaceholderPhone } from '../utils/phoneUtils';

// Module-level constant — avoids array recreation inside every useMemo invocation
const ANALYTICS_CHANNELS = ["App", "Auto", "Website", "WhatsApp", "Outlet", "Call", "Student", "Referral"];

export function useRegularAnalytics(orders, dateFrom, dateTo) {
  return useMemo(() => {
    // 1. Filter to only regular orders
    // All cartdetails orders are regular customer orders (app, website, whatsapp etc.)
    // + orders manually logged by admin from this portal (b2b_admin_edits, type: "regular")
    const allRegularOrders = orders.filter(
      (o) =>
        !o.isB2bRoomSync &&
        o.type !== 'rider_tracking' &&
        o.type !== 'issue' &&
        (o.source === 'cartdetails' ||
        o.source === 'website' ||
        (o.source === 'admin' && o.type === 'regular'))
    );

    // Explicitly exclude Cancelled, Abandoned, and Test orders from all metric calculations.
    const isTestFlag = (o) => Boolean(o && (o.isTestOrder === true || o.isTest === true || o.testOrder === true || o.isDemo === true));
    const EXCLUDED_STATUSES = new Set(['Cancelled', 'Abandoned', 'cancelled', 'canceled']);
    const regularOrders = allRegularOrders.filter(
      (o) => !EXCLUDED_STATUSES.has(o.status) && o.type !== 'abandoned' && !isTestFlag(o)
    );

    // 2. Parse dates for periods
    const from = new Date(dateFrom);
    from.setHours(0, 0, 0, 0);
    const to = new Date(dateTo);
    to.setHours(23, 59, 59, 999);
    
    const periodDurationMs = to.getTime() - from.getTime();
    
    // Previous period (same length, immediately before current)
    const prevFrom = new Date(from.getTime() - periodDurationMs);
    const prevTo   = new Date(from.getTime() - 1); // up to 1ms before current period starts

    // ── Lookback window for Lost Users ──────────────────────────────────────
    // A user is only "lost" if they were RECENTLY active (within the lookback
    // window) but did NOT order during the current period.
    //
    // Using all-time history inflates the lost count — e.g. on "Daily", anyone
    // who has ever ordered but didn't order today shows as "lost" (280 users!).
    //
    // Lookback = 3× the period length, bounded between 7 days and 365 days:
    //   Daily    (1d period)  → 7-day  lookback (floor)
    //   Weekly   (7d period)  → 21-day lookback
    //   Monthly  (30d period) → 90-day lookback
    //   Quarterly(90d period) → 180-day lookback (half-year)
    //   Yearly  (365d period) → 365-day lookback (cap)
    const MIN_LOOKBACK_MS = 7  * 24 * 60 * 60 * 1000;  // 7-day floor
    const MAX_LOOKBACK_MS = 365 * 24 * 60 * 60 * 1000; // 365-day cap
    const lookbackMs = Math.min(
      Math.max(periodDurationMs * 3, MIN_LOOKBACK_MS),
      MAX_LOOKBACK_MS
    );
    // lookbackFrom = start of the recent-activity window, before current period
    const lookbackFrom = new Date(from.getTime() - lookbackMs);
    // lookbackTo   = the moment just before the current period starts
    const lookbackTo   = new Date(from.getTime() - 1);

    const getOrderDate = (o) => {
      if (!o) return new Date(0);
      if (o.date) {
        const trimmed = String(o.date).trim();
        const dmyMatch = trimmed.match(/^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})/);
        if (dmyMatch) {
          const [, day, month, year] = dmyMatch;
          const d = new Date(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`);
          if (!isNaN(d.getTime())) return d;
        }
        const d = new Date(trimmed);
        if (!isNaN(d.getTime())) return d;
      }
      if (o.pickupDate) {
        const trimmed = String(o.pickupDate).trim();
        const dmyMatch = trimmed.match(/^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})/);
        if (dmyMatch) {
          const [, day, month, year] = dmyMatch;
          const d = new Date(`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`);
          if (!isNaN(d.getTime())) return d;
        }
        const d = new Date(trimmed);
        if (!isNaN(d.getTime())) return d;
      }
      if (o.createdAtRaw) {
        const d = typeof o.createdAtRaw.toDate === "function" ? o.createdAtRaw.toDate() : new Date(o.createdAtRaw);
        if (!isNaN(d.getTime())) return d;
      }
      return new Date(0); // Treat missing/invalid date as epoch so it doesn't pollute current stats
    };

    // 3. Segment orders by timeframe
    const allCurrentOrders = []; // Full list including cancelled (for the UI log)
    const currentOrders  = [];   // Filtered list (for revenue/user metrics)
    const previousOrders = [];
    const historicalOrders = []; // Orders within the lookback window (recent, before current period)

    // Segment the FULL list for the UI log
    allRegularOrders.forEach((order) => {
      const orderDate = getOrderDate(order);
      if (orderDate >= from && orderDate <= to) {
        allCurrentOrders.push(order);
      }
    });

    // Segment the FILTERED list for metrics calculations
    regularOrders.forEach((order) => {
      const orderDate = getOrderDate(order);
      if (orderDate >= from && orderDate <= to) {
        currentOrders.push(order);
      }
      // Previous period: same duration, immediately before current period
      if (orderDate >= prevFrom && orderDate <= prevTo) {
        previousOrders.push(order);
      }
      // Historical (for Lost Users): ONLY within the lookback window before current period.
      // This keeps Lost Users contextually relevant to the selected period.
      if (orderDate >= lookbackFrom && orderDate <= lookbackTo) {
        historicalOrders.push(order);
      }
    });


    // Unique customer: valid phone first, then app user id, then name+address / order id — so
    // placeholder numbers like 0000000000 never lump distinct customers together.
    const getUserId = (order) => {
      const rawPhone = order.customerNumber || '';
      if (rawPhone && !isPlaceholderPhone(rawPhone)) return rawPhone;
      if (order.userId) return order.userId;
      const nm = String(order.customerName || '').trim().toLowerCase();
      const addr = String(order.address || '').trim().toLowerCase();
      if (nm && nm !== 'customer' && nm !== 'unknown' && nm !== 'regular customer') {
        return addr ? `name_${nm}_${addr}` : `name_${nm}`;
      }
      return `order_${order.id || addr || 'unknown'}`;
    };

    // 4. Calculate User Metrics
    const allTimeUserMap = new Map();
    regularOrders.forEach(o => {
        const uid = getUserId(o);
        if (!allTimeUserMap.has(uid)) {
            allTimeUserMap.set(uid, { firstOrderDate: getOrderDate(o), orders: [], totalRevenue: 0 });
        }
        const user = allTimeUserMap.get(uid);
        const oDate = getOrderDate(o);
        if (oDate < user.firstOrderDate) user.firstOrderDate = oDate;
        user.orders.push(o);
        user.totalRevenue += (o.amount || 0);
    });

    const totalUsersCount = allTimeUserMap.size;

    const currentUsersMap = new Map();
    currentOrders.forEach(o => currentUsersMap.set(getUserId(o), o));
    const activeUsersCount = currentUsersMap.size;
    const uniqueUsersCount = activeUsersCount;

    const previousUsersMap = new Map();
    previousOrders.forEach(o => previousUsersMap.set(getUserId(o), o));

    const historicalUsersMap = new Map();
    historicalOrders.forEach(o => historicalUsersMap.set(getUserId(o), o));

    // New Users: First order was during current period (never ordered before in lookback)
    const newUsers = [];
    // Returning Users: Ordered in current period AND also ordered before (in lookback)
    const returningUsers = [];
    // Retention Users: Ordered in BOTH previous period AND current period
    const retentionUsers = [];
    // Lost Users: Ordered within the lookback window before this period, but NOT in current period.
    //             The lookback window is period-aware (e.g. 7 days for Daily, 90 days for Monthly).
    const lostUsers = [];
    // Dormant Users: No orders in the last 30 days from `to` date (absolute measure)
    const dormantUsers = [];

    const thirtyDaysBeforeTo = new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);

    for (const [uid, userMeta] of allTimeUserMap.entries()) {
        const inCurrent = currentUsersMap.has(uid);
        const inHistorical = historicalUsersMap.has(uid);
        const inPrevious = previousUsersMap.has(uid);

        // Safe reduce instead of Math.max(...spread) — spread on large arrays risks a stack overflow
        const lastOrderDate = new Date(
          userMeta.orders.reduce((max, o) => {
            const t = getOrderDate(o).getTime();
            return t > max ? t : max;
          }, 0)
        );

        const earliestOrder = userMeta.orders.reduce((earliest, o) => {
          if (!earliest) return o;
          const tO = getOrderDate(o).getTime();
          const tE = getOrderDate(earliest).getTime();
          return tO < tE ? o : earliest;
        }, null);

        let customerType = 'Existing';
        if (inCurrent && userMeta.firstOrderDate >= from && userMeta.firstOrderDate <= to) {
          customerType = 'New';
        } else if (inCurrent && userMeta.orders.length > 1) {
          const sortedTimestamps = userMeta.orders
            .map((o) => getOrderDate(o).getTime())
            .filter((t) => !isNaN(t))
            .sort((a, b) => a - b);
          let hasLargeGap = false;
          for (let i = 1; i < sortedTimestamps.length; i++) {
            if (sortedTimestamps[i] - sortedTimestamps[i - 1] > 60 * 24 * 60 * 60 * 1000) {
              hasLargeGap = true;
              break;
            }
          }
          if (hasLargeGap) customerType = 'Reactivated';
        }

        const acquisitionSource = earliestOrder?.acquisitionSource || detectAcquisitionSource(earliestOrder);

        const userObj = {
            id: uid,
            name: userMeta.orders[0]?.customerName || 'Unknown',
            phone: userMeta.orders[0]?.customerNumber || 'No Contact',
            address: userMeta.orders[0]?.address || '',
            firstOrderDate: (!isNaN(userMeta.firstOrderDate) ? userMeta.firstOrderDate : new Date(0)).toISOString().split('T')[0],
            lastOrderDate: (!isNaN(lastOrderDate) ? lastOrderDate : new Date(0)).toISOString().split('T')[0],
            totalOrders: userMeta.orders.length,
            totalRevenue: userMeta.totalRevenue,
            daysSinceLastOrder: !isNaN(lastOrderDate) ? Math.floor((to.getTime() - lastOrderDate.getTime()) / (1000 * 3600 * 24)) : 0,
            customerType,
            acquisitionSource,
            orders: userMeta.orders, // Raw orders for the Customer History Modal
        };

        if (inCurrent && userMeta.firstOrderDate >= from && userMeta.firstOrderDate <= to) {
            newUsers.push(userObj);
        }
        if (inCurrent && userMeta.firstOrderDate < from) {
            returningUsers.push(userObj);
        }
        if (inCurrent && inPrevious) {
            retentionUsers.push(userObj);
        }
        if (inHistorical && !inCurrent) {
            lostUsers.push(userObj);
        }
        if (lastOrderDate < thirtyDaysBeforeTo) {
            dormantUsers.push(userObj);
        }
    }

    // Build "All Database" list — every unique user regardless of date filter
    // This reuses the allTimeUserMap that was ALREADY computed above, so zero extra cost.
    const allTimeUsersList = Array.from(allTimeUserMap.entries()).map(([uid, userMeta]) => {
      const lastOrderDate = new Date(
        userMeta.orders.reduce((max, o) => {
          const t = getOrderDate(o).getTime();
          return t > max ? t : max;
        }, 0)
      );
      const earliestOrder = userMeta.orders.reduce((earliest, o) => {
        if (!earliest) return o;
        const tO = getOrderDate(o).getTime();
        const tE = getOrderDate(earliest).getTime();
        return tO < tE ? o : earliest;
      }, null);
      const acquisitionSource = earliestOrder?.acquisitionSource || detectAcquisitionSource(earliestOrder);
      const customerType = userMeta.orders.length <= 1 ? 'New' : 'Existing';

      return {
        id: uid,
        name: userMeta.orders[0]?.customerName || 'Unknown',
        phone: userMeta.orders[0]?.customerNumber || 'No Contact',
        address: userMeta.orders[0]?.address || '',
        firstOrderDate: (!isNaN(userMeta.firstOrderDate) ? userMeta.firstOrderDate : new Date(0)).toISOString().split('T')[0],
        lastOrderDate: (!isNaN(lastOrderDate) ? lastOrderDate : new Date(0)).toISOString().split('T')[0],
        totalOrders: userMeta.orders.length,
        totalRevenue: userMeta.totalRevenue,
        daysSinceLastOrder: !isNaN(lastOrderDate) ? Math.floor((to.getTime() - lastOrderDate.getTime()) / (1000 * 3600 * 24)) : 0,
        customerType,
        acquisitionSource,
        orders: userMeta.orders,
      };
    });

    // 5. Calculate Revenue & Order Metrics
    // Align B2C retail revenue to Manager formula: Ready + Out for Delivery + Delivered,
    // excluding cancelled, rewash, test, and subscription orders.
    const isRevEligible = (o) => {
      const rawSt = String(o.rawStatus || o.status || o.zoneStatus || "").toLowerCase();
      if (o.isRewash || o.rewash || o.isTest || o.isTestOrder || o.testOrder || o.isDemo || o.isSubscription || o.subscriptionOrder || o.usesSubscription) return false;
      if (/cancel|reject|refund|abandon/.test(rawSt)) return false;
      return /ready for delivery|ready_for_delivery|out for delivery|out_for_delivery|delivery partner on the way|delivered|completed/.test(rawSt);
    };
    const currentRevenue = currentOrders.filter(isRevEligible).reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
    const previousRevenue = previousOrders.filter(isRevEligible).reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
    const currentKg = currentOrders.reduce((sum, o) => sum + (o.weight || 0), 0);
    
    const aov = currentOrders.length > 0 ? currentRevenue / currentOrders.length : 0;
    const arpu = activeUsersCount > 0 ? currentRevenue / activeUsersCount : 0;
    const revenueGrowth = previousRevenue > 0 ? ((currentRevenue - previousRevenue) / previousRevenue) * 100 : (currentRevenue > 0 ? 100 : 0);
    const revenuePerKg = currentKg > 0 ? currentRevenue / currentKg : 0;

    // CLV: Historical revenue / Total Users
    const clv = totalUsersCount > 0 ? Array.from(allTimeUserMap.values()).reduce((s, u) => s + u.totalRevenue, 0) / totalUsersCount : 0;

    // Churn Rate: Lost Users / Historical Users
    const churnRate = historicalUsersMap.size > 0 ? (lostUsers.length / historicalUsersMap.size) * 100 : 0;
    const retentionRate = previousUsersMap.size > 0 ? (retentionUsers.length / previousUsersMap.size) * 100 : 0;
    const repeatPurchaseRate = activeUsersCount > 0 ? (returningUsers.length / activeUsersCount) * 100 : 0;
    const avgOrdersPerUser = activeUsersCount > 0 ? currentOrders.length / activeUsersCount : 0;

    // Order Stats
    const totalOrdersCount = currentOrders.length;
    const completedOrdersCount = currentOrders.filter(o => o.status === 'Delivered' || o.status === 'Pickup Done').length;

    // Overview order counts — all orders placed in the period, cancelled included,
    // so Total = Active + Delivered + Cancelled.
    const placedOrders = allCurrentOrders.filter((o) => o.status !== 'Abandoned' && o.type !== 'abandoned' && !isTestFlag(o));
    const isCancelledOrder = (o) => EXCLUDED_STATUSES.has(o.status);
    const overviewCancelledCount = placedOrders.filter(isCancelledOrder).length;
    const cancelledOrdersCount = overviewCancelledCount;
    const failedOrdersCount = allCurrentOrders.filter((o) => {
      const st = String(o.rawStatus || o.status || o.paymentStatus || "").toLowerCase();
      return st === "failed" || st === "payment_failed";
    }).length;
    const overviewActiveCount = placedOrders.filter((o) => !isCancelledOrder(o) && o.status !== 'Delivered').length;
    const overviewRescheduledCount = placedOrders.filter(
      (o) => o.isRescheduled || Number(o.rescheduleCount) > 0 || o.originalPickupSlot || o.originalDropSlot
    ).length;
    // App user ids that ordered in the period — used to split registered users into active / dormant.
    const activeAppUserIds = new Set(currentOrders.map((o) => o.userId).filter(Boolean));

    // Average processing time (TAT) -> approximate
    const ordersWithTat = currentOrders.filter(o => o.createdAtRaw && o.updatedAtRaw);
    let totalTatMs = 0;
    ordersWithTat.forEach(o => {
        const start = typeof o.createdAtRaw.toDate === 'function' ? o.createdAtRaw.toDate() : new Date(o.createdAtRaw);
        const end = typeof o.updatedAtRaw.toDate === 'function' ? o.updatedAtRaw.toDate() : new Date(o.updatedAtRaw);
        totalTatMs += (end - start);
    });
    const avgTatMs = ordersWithTat.length > 0 ? totalTatMs / ordersWithTat.length : 0;
    const avgTatHours = avgTatMs / (1000 * 60 * 60);

    // 6. Channel Analytics
    const channelStats = Object.fromEntries(
      ANALYTICS_CHANNELS.map(c => [c, { orders: 0, revenue: 0, uniqueUsers: new Set(), newUsers: 0, returningUsers: 0 }])
    );

    // Build a Set of new user IDs for O(1) lookup instead of Array.some() per order
    const newUserIdSet = new Set(newUsers.map(u => u.id));

    currentOrders.forEach(o => {
        const channel = o.channel || 'App';
        if (channelStats[channel]) {
            channelStats[channel].orders += 1;
            channelStats[channel].revenue += (o.amount || 0);
            const uid = getUserId(o);
            channelStats[channel].uniqueUsers.add(uid);
            // O(1) Set lookup instead of O(n) Array.some()
            if (newUserIdSet.has(uid)) {
                channelStats[channel].newUsers += 1;
            } else {
                channelStats[channel].returningUsers += 1;
            }
        }
    });

    const channelData = ANALYTICS_CHANNELS.map(c => ({
        channel: c,
        orders: channelStats[c].orders,
        revenue: channelStats[c].revenue,
        uniqueUsers: channelStats[c].uniqueUsers.size,
        newUsers: channelStats[c].newUsers,
        returningUsers: channelStats[c].returningUsers,
        aov: channelStats[c].orders > 0 ? channelStats[c].revenue / channelStats[c].orders : 0
    }));

    // 7. Graph Trends
    const dailyRevenueMap = new Map();
    const dailyOrdersMap = new Map();
    currentOrders.forEach(o => {
        const dateStr = o.date;
        dailyRevenueMap.set(dateStr, (dailyRevenueMap.get(dateStr) || 0) + (o.amount || 0));
        dailyOrdersMap.set(dateStr, (dailyOrdersMap.get(dateStr) || 0) + 1);
    });
    
    // Sort dates for graphs
    const graphDates = Array.from(new Set([...dailyRevenueMap.keys(), ...dailyOrdersMap.keys()])).sort();
    
    const dailyTrends = graphDates.map(d => ({
        date: d,
        revenue: dailyRevenueMap.get(d) || 0,
        orders: dailyOrdersMap.get(d) || 0,
    }));

    return {
        // Users
        totalUsersCount,
        activeUsersCount,
        uniqueUsersCount,
        newUsersCount: newUsers.length,
        returningUsersCount: returningUsers.length,
        retentionUsersCount: retentionUsers.length,
        dormantUsersCount: dormantUsers.length,
        lostUsersCount: lostUsers.length,
        
        // Lists
        newUsers,
        returningUsers,
        retentionUsers,
        dormantUsers,
        lostUsers,
        activeUsersList: Array.from(currentUsersMap.values()).map(o => ({
            id: getUserId(o),
            name: o.customerName,
            phone: o.customerNumber,
            totalOrders: allTimeUserMap.get(getUserId(o))?.orders.length || 1,
            totalRevenue: allTimeUserMap.get(getUserId(o))?.totalRevenue || (o.amount || 0),
            lastOrderDate: getOrderDate(o).toISOString().split('T')[0],
            orders: allTimeUserMap.get(getUserId(o))?.orders || [], // Raw orders for history modal
        })).filter((v, i, a) => a.findIndex(t => t.id === v.id) === i), // Distinct
        allTimeUsersList, // "All Database" tab — every unique user, unfiltered by date

        // Metrics
        currentRevenue,
        previousRevenue,
        currentKg,
        aov,
        arpu,
        revenueGrowth,
        revenuePerKg,
        clv,
        churnRate,
        retentionRate,
        repeatPurchaseRate,
        avgOrdersPerUser,

        // Order Stats
        totalOrdersCount,
        completedOrdersCount,
        cancelledOrdersCount,
        failedOrdersCount,
        avgTatHours,

        // Overview
        placedOrdersCount: placedOrders.length,
        overviewActiveCount,
        overviewRescheduledCount,
        overviewCancelledCount,
        activeAppUserIds,

        // Channel
        channelData,
        
        // Trends
        dailyTrends,
        
        // Raw Data mapping
        currentOrders: allCurrentOrders, // Pass FULL list (including cancelled) to the Transactions Log
        previousOrders
    };
  }, [orders, dateFrom, dateTo]);
}
