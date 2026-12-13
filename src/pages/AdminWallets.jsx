import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { httpsCallable } from "firebase/functions";
import {
  FiAlertCircle,
  FiArrowDown,
  FiArrowUp,
  FiCheck,
  FiCheckCircle,
  FiCopy,
  FiDownload,
  FiFilter,
  FiMenu,
  FiMinus,
  FiPlus,
  FiRefreshCw,
  FiRotateCcw,
  FiSearch,
  FiSliders,
  FiTrash2,
  FiX,
} from "react-icons/fi";
import { MdOutlineAccountBalanceWallet } from "react-icons/md";
import { functions } from "../firebase";
import AdminSidebar from "../components/Layout/AdminSidebar";
import { useHostelAuth } from "../context/HostelAuthContext";

// Customer wallets: look up, filter, sort, add or take money, clear (one, some or all),
// inspect every customer detail and transaction, and export custom CSV reports.
// Wallets can change only in Cloud Functions, so everything goes through the
// admin* callables in the customer functions project.

const call = (name, data) => httpsCallable(functions, name, { timeout: 300000 })(data).then((r) => r.data);

const inr = (n) => `₹${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("en-IN")}`;
const fmtDate = (ms) => (ms
  ? new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  })
  : "—");
const fmtShortDate = (ms) => (ms
  ? new Date(ms).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
  : "—");
const isoDate = (ms) => (ms ? new Date(ms + 330 * 60000).toISOString().replace("T", " ").slice(0, 19) : "");

const isZohoTx = (t) => (
  String(t.merchantTransactionId || "").toUpperCase().startsWith("ZOHO")
  || String(t.description || "").toLowerCase().includes("zoho")
);

/** How a ledger entry got into (or out of) the wallet, in plain words. */
function howLabel(t) {
  switch (t.source) {
    case "topup": return isZohoTx(t) ? "Zoho top-up" : "PhonePe top-up";
    case "spend": return "Paid for an order";
    case "refund": return "Refund";
    case "cashback": return "Cashback";
    case "referral": return "Referral bonus";
    case "campaign": return "Society offer";
    case "bonus": return "Promotional credit (taken back)";
    case "adjustment": return "Adjustment";
    case "admin_credit": return "Added by admin";
    case "admin_debit": return "Removed by admin";
    case "admin_clear": return "Cleared by admin";
    default: return t.source || t.description || "—";
  }
}

const sourceGroupOf = (t) => {
  switch (t.source) {
    case "topup": return "topup";
    case "spend": return "spend";
    case "refund": return "refund";
    case "cashback":
    case "referral":
    case "campaign":
    case "bonus": return "reward";
    case "admin_credit":
    case "admin_debit":
    case "admin_clear":
    case "adjustment": return "admin";
    default: return "other";
  }
};

const detailOf = (t) => [
  t.description,
  t.orderId && `Order ${t.orderId}`,
  t.merchantTransactionId && `${isZohoTx(t) ? "Zoho" : "PhonePe"} ${t.merchantTransactionId}`,
  t.byAdmin && `By ${t.byAdmin}`,
  t.reversed && "Taken back",
].filter(Boolean).join(" · ");

/* ---------------- Filtering & Sorting helpers (0 DB calls) ---------------- */

function parseAmountQuery(raw) {
  const a = String(raw || "").trim().toLowerCase().replace(/[₹,\s]/g, "");
  if (!a) return null;
  let m;
  if ((m = a.match(/^(>=|<=|>|<)(\d+(?:\.\d+)?)$/))) {
    const n = Number(m[2]);
    return { ">": (b) => b > n, "<": (b) => b < n, ">=": (b) => b >= n, "<=": (b) => b <= n }[m[1]];
  }
  if ((m = a.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/))) {
    const lo = Math.min(Number(m[1]), Number(m[2]));
    const hi = Math.max(Number(m[1]), Number(m[2]));
    return (b) => b >= lo && b <= hi;
  }
  if (/^\d+(?:\.\d+)?$/.test(a)) {
    const n = Number(a);
    return (b) => b === n;
  }
  return null;
}

function applyWalletFilters(list, {
  search = "",
  balanceFilter = "all",
  minBalance = "",
  maxBalance = "",
  sortBy = "balance_desc",
}) {
  if (!list || !list.length) return [];
  const q = search.trim().toLowerCase();
  const amountTest = parseAmountQuery(q);
  const minVal = minBalance !== "" && !Number.isNaN(Number(minBalance)) ? Number(minBalance) : null;
  const maxVal = maxBalance !== "" && !Number.isNaN(Number(maxBalance)) ? Number(maxBalance) : null;
  const lo = minVal !== null && maxVal !== null ? Math.min(minVal, maxVal) : minVal;
  const hi = minVal !== null && maxVal !== null ? Math.max(minVal, maxVal) : maxVal;

  const matched = list.filter((w) => {
    const bal = Number(w.balance) || 0;
    const held = Number(w.held) || 0;

    if (balanceFilter === "money" && !(bal > 0)) return false;
    if (balanceFilter === "zero" && bal > 0) return false;
    if (balanceFilter === "held" && !(held > 0)) return false;
    if (balanceFilter === "plan" && !w.subscriptionActive) return false;
    if (balanceFilter === "named" && !String(w.name || "").trim()) return false;
    if (balanceFilter === "unnamed" && String(w.name || "").trim()) return false;

    if (lo !== null && bal < lo) return false;
    if (hi !== null && bal > hi) return false;

    if (!q) return true;
    if (amountTest && amountTest(bal)) return true;
    return [
      w.name,
      w.mobile,
      w.email,
      w.studentEmail,
      w.uid,
      w.subscriptionLabel,
    ].some((v) => String(v || "").toLowerCase().includes(q));
  });

  const sorted = [...matched];
  sorted.sort((a, b) => {
    const balA = Number(a.balance) || 0;
    const balB = Number(b.balance) || 0;
    const nameA = (a.name || "").trim().toLowerCase();
    const nameB = (b.name || "").trim().toLowerCase();
    switch (sortBy) {
      case "balance_desc":
        return (balB - balA) || (nameA || "~").localeCompare(nameB || "~") || a.uid.localeCompare(b.uid);
      case "balance_asc":
        return (balA - balB) || (nameA || "~").localeCompare(nameB || "~") || a.uid.localeCompare(b.uid);
      case "name_asc":
        return (nameA || "~").localeCompare(nameB || "~") || (balB - balA) || a.uid.localeCompare(b.uid);
      case "name_desc":
        return (nameB || "").localeCompare(nameA || "") || (balB - balA) || a.uid.localeCompare(b.uid);
      case "updated_desc":
        return ((b.updatedAtMs || 0) - (a.updatedAtMs || 0)) || (balB - balA) || a.uid.localeCompare(b.uid);
      case "created_desc":
        return ((b.createdAtMs || 0) - (a.createdAtMs || 0)) || (balB - balA) || a.uid.localeCompare(b.uid);
      default:
        return balB - balA;
    }
  });
  return sorted;
}

/* ---------------- CSV ---------------- */

// Text that starts with = + - @ would run as a formula in Excel; a leading
// apostrophe keeps it as plain text (names and notes are customer-typed).
const cell = (v) => {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function downloadCsv(filename, rows) {
  // A byte-order mark so Excel reads the ₹ and any non-English names correctly.
  const text = String.fromCharCode(0xfeff) + rows.map((r) => r.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const stamp = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16).replace(/[-:T]/g, "");

const BALANCE_HEAD = [
  "Customer ID",
  "Name",
  "Mobile",
  "Email",
  "Student Email",
  "Active Plan",
  "Balance (INR)",
  "Held (INR)",
  "Spendable (INR)",
  "Wallet created (IST)",
  "Last updated (IST)",
];
const balanceRow = (w) => [
  w.uid,
  w.name || "",
  w.mobile || "",
  w.email || "",
  w.studentEmail || "",
  w.subscriptionActive ? (w.subscriptionLabel || "Active") : "",
  Number(w.balance) || 0,
  Number(w.held) || 0,
  w.spendable !== undefined ? Number(w.spendable) : Math.max(0, (Number(w.balance) || 0) - (Number(w.held) || 0)),
  isoDate(w.createdAtMs),
  isoDate(w.updatedAtMs),
];

const LEDGER_HEAD = [
  "Customer ID",
  "Name",
  "Mobile",
  "Email",
  "Current balance (INR)",
  "Held (INR)",
  "Date (IST)",
  "Credit/Debit",
  "Amount (INR)",
  "How it was added",
  "Source code",
  "Details",
  "Order ID",
  "Payment / Ref ID",
  "By admin",
  "Taken back",
];

function ledgerRows(w, transactions, includeEmpty = true) {
  const head = [w.uid, w.name || "", w.mobile || "", w.email || "", Number(w.balance) || 0, Number(w.held) || 0];
  if (!transactions.length) {
    return includeEmpty ? [[...head, "", "", "", "", "", "", "", "", "", ""]] : [];
  }
  return transactions.map((t) => [
    ...head,
    isoDate(t.timestampMs),
    t.type,
    t.type === "debit" ? -t.amount : t.amount,
    howLabel(t),
    t.source || "",
    t.description || "",
    t.orderId || "",
    t.merchantTransactionId || "",
    t.byAdmin || "",
    t.reversed ? "yes" : "",
  ]);
}

/* ---------------- small UI pieces ---------------- */

function Modal({ title, subtitle, onClose, children, wide, locked }) {
  useEffect(() => {
    if (locked) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [locked, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/50 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => { if (!locked && e.target === e.currentTarget) onClose(); }}
    >
      <div className={`my-6 w-full ${wide ? "max-w-4xl" : "max-w-lg"} space-y-4 rounded-2xl bg-white p-5 shadow-2xl`}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-extrabold text-slate-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          {!locked && (
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
              <FiX size={18} />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

const field = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
const btn = "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50";

function AdjustModal({ wallet, mode, onClose, onDone }) {
  const credit = mode === "credit";
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = Number(amount);

  const submit = async (e) => {
    e.preventDefault();
    if (!(value > 0)) return setError("Enter an amount above 0.");
    if (!credit && value > wallet.balance) return setError(`The wallet only has ${inr(wallet.balance)}.`);
    if (!window.confirm(`${credit ? "Add" : "Take"} ${inr(value)} ${credit ? "to" : "from"} ${wallet.name || wallet.uid}'s wallet?`)) return;
    setBusy(true);
    setError("");
    try {
      const r = await call("adminWalletAdjust", { uid: wallet.uid, type: mode, amount: value, note });
      onDone(`${credit ? "Added" : "Took"} ${inr(value)}. New balance ${inr(r.balance)}.`, wallet.uid, r.balance);
    } catch (err) {
      setError(err.message || "Could not save.");
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`${credit ? "Add money to" : "Take money from"} ${wallet.name || "wallet"}`}
      subtitle={`Current balance ${inr(wallet.balance)}${wallet.mobile ? ` · ${wallet.mobile}` : ""}`}
      onClose={onClose}
      locked={busy}
    >
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Amount (₹)</label>
          <input className={field} type="number" min="1" step="0.01" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Reason (shown in their history)</label>
          <input
            className={field}
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={credit ? "Goodwill credit" : "Correction"}
          />
        </div>
        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className={`${btn} w-full justify-center py-2.5 text-white ${credit ? "bg-emerald-600 hover:bg-emerald-700" : "bg-amber-600 hover:bg-amber-700"}`}
        >
          {busy ? "Saving…" : credit ? "Add money" : "Take money"}
        </button>
      </form>
    </Modal>
  );
}

/** Clears the given wallets (balance -> ₹0), 100 per call, with a typed confirmation. */
function ClearModal({ targets, label, onClose, onDone }) {
  const withMoney = targets.filter((w) => w.balance > 0);
  const total = withMoney.reduce((s, w) => s + w.balance, 0);
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const run = async () => {
    setBusy(true);
    setError("");
    const out = { cleared: [], skipped: [], failed: [] };
    try {
      for (let i = 0; i < withMoney.length; i += 100) {
        const chunk = withMoney.slice(i, i + 100).map((w) => w.uid);
        const r = await call("adminWalletClear", { uids: chunk, note });
        out.cleared.push(...r.cleared);
        out.skipped.push(...r.skipped);
        out.failed.push(...r.failed);
        setProgress(Math.min(i + 100, withMoney.length));
      }
    } catch (err) {
      setError(`${err.message || "Stopped."} Some wallets may already be cleared. Reload to verify.`);
    }
    setResult(out);
    setBusy(false);
    onDone(out);
  };

  if (result) {
    const sum = result.cleared.reduce((s, c) => s + c.amount, 0);
    return (
      <Modal title="Clear complete" onClose={onClose}>
        <p className="text-sm text-slate-700">
          Cleared <b>{result.cleared.length}</b> wallet{result.cleared.length === 1 ? "" : "s"}, {inr(sum)} in total.
        </p>
        {result.skipped.length > 0 && <p className="text-xs text-slate-500">{result.skipped.length} already had ₹0.</p>}
        {result.failed.length > 0 && (
          <p className="rounded-lg bg-red-50 p-3 text-xs text-red-700">
            {result.failed.length} could not be cleared: {result.failed.slice(0, 3).map((f) => f.error).join("; ")}
          </p>
        )}
        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button type="button" onClick={onClose} className={`${btn} w-full justify-center bg-slate-900 text-white`}>Close</button>
      </Modal>
    );
  }

  return (
    <Modal title={`Clear ${label}`} onClose={onClose} locked={busy}>
      <div className="space-y-3 text-sm">
        <p className="rounded-lg bg-red-50 p-3 text-xs text-red-800">
          This sets <b>{withMoney.length}</b> wallet{withMoney.length === 1 ? "" : "s"} to ₹0 and removes <b>{inr(total)}</b> from customers.
          Each one gets a "Cleared by admin" entry in its history. It cannot be undone automatically.
        </p>
        <div>
          <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Reason (shown in their history)</label>
          <input className={field} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Wallet cleared by Andes support" disabled={busy} />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Type CLEAR to confirm</label>
          <input className={field} value={typed} onChange={(e) => setTyped(e.target.value)} disabled={busy} />
        </div>
        {busy && <p className="text-xs text-slate-500">Clearing… {progress} of {withMoney.length}</p>}
        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button
          type="button"
          disabled={busy || typed !== "CLEAR" || withMoney.length === 0}
          onClick={run}
          className={`${btn} w-full justify-center bg-red-600 py-2.5 text-white hover:bg-red-700`}
        >
          <FiTrash2 /> {busy ? "Clearing…" : `Clear ${withMoney.length} wallet${withMoney.length === 1 ? "" : "s"}`}
        </button>
        {withMoney.length === 0 && <p className="text-xs text-slate-500">None of these wallets has money.</p>}
      </div>
    </Modal>
  );
}

function HistoryModal({ wallet, onClose, onAdjust, onClear, toast }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [txSearch, setTxSearch] = useState("");
  const [txType, setTxType] = useState("all");
  const [txSource, setTxSource] = useState("all");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    call("adminWalletHistory", { uid: wallet.uid })
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e.message || "Could not load."));
    return () => { live = false; };
  }, [wallet.uid, wallet.balance]);

  const current = data?.wallet ? { ...wallet, ...data.wallet } : wallet;
  const transactions = data?.transactions || [];

  const filteredTx = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (txType !== "all" && t.type !== txType) return false;
      if (txSource !== "all" && sourceGroupOf(t) !== txSource) return false;
      if (!q) return true;
      return [
        howLabel(t),
        t.source,
        t.description,
        t.orderId,
        t.merchantTransactionId,
        t.byAdmin,
        String(t.amount),
      ].some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [transactions, txSearch, txType, txSource]);

  const txTotals = useMemo(() => {
    let credited = 0;
    let debited = 0;
    for (const t of filteredTx) {
      if (t.type === "credit") credited += Number(t.amount) || 0;
      else debited += Number(t.amount) || 0;
    }
    return { credited, debited, count: filteredTx.length };
  }, [filteredTx]);

  const copyUid = () => {
    navigator.clipboard?.writeText(current.uid).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const exportOne = (onlyFiltered = false) => {
    const rowsToExport = onlyFiltered ? filteredTx : transactions;
    const slug = (current.name || current.uid).replace(/[^a-zA-Z0-9]+/g, "_");
    downloadCsv(`wallet_${slug}_${stamp()}.csv`, [LEDGER_HEAD, ...ledgerRows(current, rowsToExport)]);
    toast("success", `Downloaded ${rowsToExport.length} transaction${rowsToExport.length === 1 ? "" : "s"} for ${current.name || current.uid}.`);
  };

  const hasTxFilter = txSearch.trim() !== "" || txType !== "all" || txSource !== "all";
  const spendable = current.spendable !== undefined
    ? Number(current.spendable)
    : Math.max(0, (Number(current.balance) || 0) - (Number(current.held) || 0));

  return (
    <Modal
      title={current.name || "Customer wallet"}
      subtitle={current.subscriptionActive ? `Active plan: ${current.subscriptionLabel || "Subscription"}` : "Full customer wallet details & transaction ledger"}
      onClose={onClose}
      wide
    >
      {/* Customer details card */}
      <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs sm:grid-cols-4">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Name</div>
          <div className="mt-0.5 font-bold text-slate-900">{current.name || <span className="font-normal text-slate-400">(no name)</span>}</div>
        </div>
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Mobile</div>
          <div className="mt-0.5 font-bold text-slate-800">{current.mobile || "—"}</div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Email</div>
          <div className="mt-0.5 truncate font-semibold text-slate-800" title={current.email || ""}>{current.email || "—"}</div>
          {current.studentEmail && (
            <div className="mt-0.5 truncate text-[10px] font-semibold text-indigo-600" title={current.studentEmail}>
              Student: {current.studentEmail}
            </div>
          )}
        </div>
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Balance</div>
          <div className={`mt-0.5 text-lg font-black ${current.balance > 0 ? "text-emerald-600" : "text-slate-500"}`}>{inr(current.balance)}</div>
          {Number(current.held) > 0 && (
            <div className="text-[10px] font-semibold text-amber-700">
              Held {inr(current.held)} · Free {inr(spendable)}
            </div>
          )}
        </div>

        <div className="col-span-2 flex items-center gap-1.5 min-w-0">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Customer ID</div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-slate-700">{current.uid}</div>
          </div>
          <button
            type="button"
            onClick={copyUid}
            className="ml-1 shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-bold text-slate-600 hover:bg-slate-100"
            title="Copy Customer ID"
          >
            {copied ? <span className="inline-flex items-center gap-1 text-emerald-600"><FiCheck size={11} /> Copied</span> : <span className="inline-flex items-center gap-1"><FiCopy size={11} /> Copy</span>}
          </button>
        </div>
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Wallet Created</div>
          <div className="mt-0.5 font-medium text-slate-700">{fmtDate(current.createdAtMs)}</div>
        </div>
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Last Updated</div>
          <div className="mt-0.5 font-medium text-slate-700">{fmtDate(current.updatedAtMs)}</div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => onAdjust(current, "credit")} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}>
          <FiPlus /> Add money
        </button>
        <button type="button" disabled={!(current.balance > 0)} onClick={() => onAdjust(current, "debit")} className={`${btn} bg-amber-600 text-white hover:bg-amber-700`}>
          <FiMinus /> Take money
        </button>
        <button
          type="button"
          disabled={!(current.balance > 0)}
          onClick={() => onClear([current], `${current.name || "this"} wallet`)}
          className={`${btn} border border-red-200 text-red-600 hover:bg-red-50`}
        >
          <FiTrash2 /> Clear wallet
        </button>
        <div className="ml-auto flex flex-wrap gap-2">
          {hasTxFilter && data && (
            <button type="button" onClick={() => exportOne(true)} className={`${btn} border border-blue-200 text-blue-700 hover:bg-blue-50`}>
              <FiDownload /> Export filtered ({filteredTx.length})
            </button>
          )}
          <button type="button" disabled={!data} onClick={() => exportOne(false)} className={`${btn} border border-slate-200 text-slate-700 hover:bg-slate-50`}>
            <FiDownload /> Download CSV
          </button>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!data && !error && <p className="py-6 text-center text-sm text-slate-500">Loading transaction history…</p>}

      {data && (
        <div className="space-y-3">
          {/* Transaction summary & filter bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold text-slate-700">{txTotals.count} {txTotals.count === 1 ? "entry" : "entries"}</span>
              <span className="font-semibold text-emerald-600">Credited: +{inr(txTotals.credited)}</span>
              <span className="font-semibold text-red-600">Debited: −{inr(txTotals.debited)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <FiSearch className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
                <input
                  className="w-44 rounded-lg border border-slate-200 py-1.5 pl-8 pr-2 text-xs outline-none focus:border-blue-500"
                  placeholder="Search transactions…"
                  value={txSearch}
                  onChange={(e) => setTxSearch(e.target.value)}
                />
              </div>
              <select
                className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs outline-none focus:border-blue-500"
                value={txType}
                onChange={(e) => setTxType(e.target.value)}
              >
                <option value="all">All types</option>
                <option value="credit">Credits (+)</option>
                <option value="debit">Debits (−)</option>
              </select>
              <select
                className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs outline-none focus:border-blue-500"
                value={txSource}
                onChange={(e) => setTxSource(e.target.value)}
              >
                <option value="all">All sources</option>
                <option value="topup">Top-ups</option>
                <option value="spend">Order spend</option>
                <option value="refund">Refunds</option>
                <option value="reward">Cashback / Offers</option>
                <option value="admin">Admin actions</option>
              </select>
            </div>
          </div>

          <div className="max-h-[46vh] overflow-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">How</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTx.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-8 text-center text-slate-500">
                      {transactions.length === 0 ? "No transactions yet." : "No transactions match these filters."}
                    </td>
                  </tr>
                )}
                {filteredTx.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="whitespace-nowrap px-3 py-2 text-slate-500">{fmtDate(t.timestampMs)}</td>
                    <td className="px-3 py-2 font-semibold text-slate-800">{howLabel(t)}</td>
                    <td className={`whitespace-nowrap px-3 py-2 text-right font-mono font-bold ${t.type === "credit" ? "text-emerald-600" : "text-red-600"}`}>
                      {t.type === "credit" ? "+" : "−"}{inr(t.amount)}
                    </td>
                    <td className="px-3 py-2 text-slate-500">{detailOf(t) || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.truncated && <p className="border-t border-amber-100 bg-amber-50/60 p-2.5 text-center text-[11px] text-amber-800">Showing the latest 1,000 entries.</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Custom Export Report Popup: pick scope, filters, sort order, and report type (balances vs transactions). */
function ExportModal({
  allWallets,
  filteredWallets,
  selectedWallets,
  currentSort,
  onClose,
  toast,
}) {
  const [scope, setScope] = useState(selectedWallets.length > 0 ? "selected" : "filtered");
  const [customBalanceFilter, setCustomBalanceFilter] = useState("money");
  const [customMin, setCustomMin] = useState("");
  const [customMax, setCustomMax] = useState("");
  const [customSearch, setCustomSearch] = useState("");
  const [exportSort, setExportSort] = useState(currentSort || "balance_desc");
  const [reportType, setReportType] = useState("balances"); // "balances" | "transactions"
  const [txTypeFilter, setTxTypeFilter] = useState("all"); // "all" | "credit" | "debit"
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [includeEmptyInTx, setIncludeEmptyInTx] = useState(true);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState("");
  const cancelRef = useRef(false);

  const targetWallets = useMemo(() => {
    let base = [];
    if (scope === "selected") base = selectedWallets;
    else if (scope === "filtered") base = filteredWallets;
    else if (scope === "all") base = allWallets;
    else {
      return applyWalletFilters(allWallets, {
        search: customSearch,
        balanceFilter: customBalanceFilter,
        minBalance: customMin,
        maxBalance: customMax,
        sortBy: exportSort,
      });
    }
    // Re-sort the chosen scope according to the export sort order
    return applyWalletFilters(base, { sortBy: exportSort });
  }, [scope, selectedWallets, filteredWallets, allWallets, customSearch, customBalanceFilter, customMin, customMax, exportSort]);

  const totalBalance = useMemo(() => targetWallets.reduce((s, w) => s + (Number(w.balance) || 0), 0), [targetWallets]);
  const estimatedCalls = reportType === "balances" ? 0 : Math.ceil(targetWallets.length / 25);

  const runExport = async () => {
    if (!targetWallets.length) return;
    setError("");

    const scopeTag = scope === "custom" ? `custom_${customBalanceFilter}` : scope;
    if (reportType === "balances") {
      downloadCsv(`wallet_balances_${scopeTag}_${stamp()}.csv`, [BALANCE_HEAD, ...targetWallets.map(balanceRow)]);
      toast("success", `Exported ${targetWallets.length} wallet balance${targetWallets.length === 1 ? "" : "s"}.`);
      onClose();
      return;
    }

    setBusy(true);
    cancelRef.current = false;
    setProgress({ done: 0, total: targetWallets.length });

    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00+05:30`).getTime() : null;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999+05:30`).getTime() : null;

    const rows = [LEDGER_HEAD];
    const byUid = new Map(targetWallets.map((w) => [w.uid, w]));
    let txCount = 0;

    try {
      for (let i = 0; i < targetWallets.length; i += 25) {
        if (cancelRef.current) {
          setBusy(false);
          toast("error", "Export cancelled.");
          return;
        }
        const slice = targetWallets.slice(i, i + 25);
        const r = await call("adminWalletExport", { uids: slice.map((w) => w.uid) });
        r.wallets.forEach((x) => {
          const w = byUid.get(x.uid);
          if (!w) return;
          const txs = (x.transactions || []).filter((t) => {
            if (txTypeFilter !== "all" && t.type !== txTypeFilter) return false;
            if (fromMs !== null && (!t.timestampMs || t.timestampMs < fromMs)) return false;
            if (toMs !== null && (!t.timestampMs || t.timestampMs > toMs)) return false;
            return true;
          });
          txCount += txs.length;
          rows.push(...ledgerRows(w, txs, includeEmptyInTx));
        });
        setProgress({ done: Math.min(i + 25, targetWallets.length), total: targetWallets.length });
      }
      downloadCsv(`wallet_transactions_${scopeTag}_${stamp()}.csv`, rows);
      toast("success", `Exported ${targetWallets.length} wallets (${txCount} transactions).`);
      setBusy(false);
      onClose();
    } catch (e) {
      setError(e.message || "Export failed mid-way.");
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Export Wallet Report"
      subtitle="Choose exact wallets, filters, sort order, and report format."
      onClose={onClose}
      locked={busy}
      wide
    >
      <div className="space-y-4 text-xs">
        {/* 1. Scope */}
        <div>
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">1. Which wallets to include</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { id: "filtered", label: "Current view", sub: `${filteredWallets.length} wallets`, disabled: filteredWallets.length === 0 },
              { id: "selected", label: "Selected wallets", sub: `${selectedWallets.length} selected`, disabled: selectedWallets.length === 0 },
              { id: "all", label: "All loaded", sub: `${allWallets.length} wallets`, disabled: allWallets.length === 0 },
              { id: "custom", label: "Custom filter", sub: "Set criteria below", disabled: false },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={opt.disabled || busy}
                onClick={() => setScope(opt.id)}
                className={`rounded-xl border p-2.5 text-left transition ${
                  scope === opt.id
                    ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600"
                    : "border-slate-200 hover:bg-slate-50"
                } disabled:cursor-not-allowed disabled:opacity-45`}
              >
                <div className="font-bold text-slate-900">{opt.label}</div>
                <div className="mt-0.5 text-[11px] text-slate-500">{opt.sub}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Custom filter sub-panel */}
        {scope === "custom" && (
          <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/30 p-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">Zero-balance filter</label>
              <select className={`${field} !py-1.5 !text-xs`} value={customBalanceFilter} onChange={(e) => setCustomBalanceFilter(e.target.value)} disabled={busy}>
                <option value="money">Exclude ₹0 (With money)</option>
                <option value="all">Include all (with & without ₹0)</option>
                <option value="zero">Only ₹0 (Empty wallets)</option>
                <option value="held">Has held balance</option>
                <option value="plan">Has active plan</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">Min balance (₹)</label>
              <input className={`${field} !py-1.5 !text-xs`} type="number" min="0" placeholder="Any" value={customMin} onChange={(e) => setCustomMin(e.target.value)} disabled={busy} />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">Max balance (₹)</label>
              <input className={`${field} !py-1.5 !text-xs`} type="number" min="0" placeholder="Any" value={customMax} onChange={(e) => setCustomMax(e.target.value)} disabled={busy} />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500">Search keyword</label>
              <input className={`${field} !py-1.5 !text-xs`} placeholder="Name, phone, email…" value={customSearch} onChange={(e) => setCustomSearch(e.target.value)} disabled={busy} />
            </div>
          </div>
        )}

        {/* 2. Sort order + Report type */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">2. Sort order in CSV</label>
            <select className={`${field} !text-xs`} value={exportSort} onChange={(e) => setExportSort(e.target.value)} disabled={busy}>
              <option value="balance_desc">Balance: High → Low</option>
              <option value="balance_asc">Balance: Low → High</option>
              <option value="name_asc">Name: A → Z</option>
              <option value="name_desc">Name: Z → A</option>
              <option value="updated_desc">Recently updated</option>
              <option value="created_desc">Newest wallet</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">3. Report type</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setReportType("balances")}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  reportType === "balances" ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600" : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <div className="font-bold text-slate-900">Balances CSV</div>
                <div className="text-[10px] text-emerald-700">Instant · 0 extra DB calls</div>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setReportType("transactions")}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  reportType === "transactions" ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600" : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <div className="font-bold text-slate-900">With transactions</div>
                <div className="text-[10px] text-slate-500">Full ledger rows</div>
              </button>
            </div>
          </div>
        </div>

        {/* Transaction-only options */}
        {reportType === "transactions" && (
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Transaction filters (optional)</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-slate-500">Entry type</label>
                <select className={`${field} !py-1.5 !text-xs`} value={txTypeFilter} onChange={(e) => setTxTypeFilter(e.target.value)} disabled={busy}>
                  <option value="all">All (Credits & Debits)</option>
                  <option value="credit">Credits only (+)</option>
                  <option value="debit">Debits only (−)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-slate-500">From date (IST)</label>
                <input className={`${field} !py-1.5 !text-xs`} type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} disabled={busy} />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-slate-500">To date (IST)</label>
                <input className={`${field} !py-1.5 !text-xs`} type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} disabled={busy} />
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
              <input type="checkbox" checked={includeEmptyInTx} onChange={(e) => setIncludeEmptyInTx(e.target.checked)} disabled={busy} />
              Include wallets that have 0 matching transactions
            </label>
          </div>
        )}

        {/* Live preview summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-900 px-4 py-3 text-white">
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Matching wallets</div>
              <div className="text-base font-black">{targetWallets.length.toLocaleString("en-IN")}</div>
            </div>
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total balance</div>
              <div className="text-base font-black text-emerald-400">{inr(totalBalance)}</div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Server calls</div>
            <div className="text-xs font-bold text-slate-200">
              {estimatedCalls === 0 ? "0 calls (instant)" : `${estimatedCalls} batch call${estimatedCalls === 1 ? "" : "s"}`}
            </div>
          </div>
        </div>

        {reportType === "transactions" && targetWallets.length > 500 && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
            Heads up: exporting full transactions for {targetWallets.length.toLocaleString("en-IN")} wallets makes {estimatedCalls} server calls.
            If you only need active wallets, switch to "Custom filter → Exclude ₹0" to save reads and time.
          </p>
        )}

        {busy && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>Fetching transactions… {progress.done} of {progress.total} wallets</span>
              <span className="font-bold">{progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-blue-600 transition-all duration-200"
                style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
              />
            </div>
          </div>
        )}

        {error && <p className="rounded-lg bg-red-50 p-3 text-xs text-red-700">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-1">
          {busy ? (
            <button
              type="button"
              onClick={() => { cancelRef.current = true; }}
              className={`${btn} border border-red-200 text-red-600 hover:bg-red-50`}
            >
              Cancel export
            </button>
          ) : (
            <button type="button" onClick={onClose} className={`${btn} border border-slate-200 text-slate-600 hover:bg-slate-50`}>
              Close
            </button>
          )}
          <button
            type="button"
            disabled={busy || targetWallets.length === 0}
            onClick={runExport}
            className={`${btn} bg-blue-600 px-5 py-2.5 text-white hover:bg-blue-700`}
          >
            <FiDownload /> {busy ? "Exporting…" : `Download CSV (${targetWallets.length})`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------------- page ---------------- */

const PAGE = 100;

export default function AdminWallets() {
  const navigate = useNavigate();
  const { client, logout, isViewer } = useHostelAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [wallets, setWallets] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadedCount, setLoadedCount] = useState(0);
  const [error, setError] = useState("");

  // Filters & sorting (all client-side, 0 extra DB calls)
  const [search, setSearch] = useState("");
  const [balanceFilter, setBalanceFilter] = useState("money"); // default: hide ₹0 so active wallets show immediately
  const [sortBy, setSortBy] = useState("balance_desc"); // default: High -> Low
  const [minBalance, setMinBalance] = useState("");
  const [maxBalance, setMaxBalance] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState(() => new Set());

  const [viewing, setViewing] = useState(null);
  const [adjusting, setAdjusting] = useState(null); // { wallet, mode }
  const [clearing, setClearing] = useState(null); // { targets, label }
  const [exportOpen, setExportOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(() => {
    const onResize = () => {
      const mobile = window.innerWidth < 1024;
      setCollapsed(mobile);
      if (!mobile) setMobileOpen(false);
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const onSidebar = useCallback((tab) => {
    setMobileOpen(false);
    const routes = {
      services: "/admin/services",
      b2b: "/admin/b2b-orders",
      regular: "/admin/regular-orders",
      investors: "/admin/investors",
      expenses: "/admin/expenses",
      salaries: "/admin/salaries",
      calculator: "/admin/calculator",
      dailyReport: "/admin/daily-report",
      metaleads: "/admin/meta-leads",
      coupons: "/admin/coupons",
      dataExport: "/admin/data-export",
    };
    if (tab === "wallets") return;
    if (routes[tab]) { navigate(routes[tab]); return; }
    navigate("/admin", { state: { initialTab: tab } });
  }, [navigate]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    setLoadedCount(0);
    try {
      const all = [];
      let after = null;
      do {
        const r = await call("adminListWallets", { pageSize: 200, after });
        all.push(...r.wallets);
        setLoadedCount(all.length);
        after = r.next;
      } while (after);
      setWallets(all);
      setSelected(new Set());
      setShown(PAGE);
    } catch (e) {
      setError(e.message || "Could not load wallets.");
    }
    setLoading(false);
  }, []);

  const filtered = useMemo(
    () => applyWalletFilters(wallets, { search, balanceFilter, minBalance, maxBalance, sortBy }),
    [wallets, search, balanceFilter, minBalance, maxBalance, sortBy],
  );

  const stats = useMemo(() => {
    const list = wallets || [];
    let withMoney = 0;
    let total = 0;
    let totalHeld = 0;
    for (const w of list) {
      const b = Number(w.balance) || 0;
      const h = Number(w.held) || 0;
      if (b > 0) {
        withMoney += 1;
        total += b;
      }
      if (h > 0) totalHeld += h;
    }
    return { count: list.length, withMoney, total, totalHeld };
  }, [wallets]);

  const filteredTotal = useMemo(
    () => filtered.reduce((s, w) => s + (Number(w.balance) || 0), 0),
    [filtered],
  );

  const hasActiveFilters = search.trim() !== "" || balanceFilter !== "all" || minBalance !== "" || maxBalance !== "";

  const resetFilters = () => {
    setSearch("");
    setBalanceFilter("all");
    setMinBalance("");
    setMaxBalance("");
    setSortBy("balance_desc");
    setShown(PAGE);
  };

  // Keep the list in step after a change, without reloading everything.
  const patchBalance = (uid, balance) => {
    const now = Date.now();
    setWallets((cur) => cur && cur.map((w) => (
      w.uid === uid
        ? { ...w, balance, spendable: Math.max(0, balance - (Number(w.held) || 0)), updatedAtMs: now }
        : w
    )));
  };
  const onAdjusted = (message, uid, balance) => {
    patchBalance(uid, balance);
    setAdjusting(null);
    showToast("success", message);
  };
  const onCleared = (out) => {
    const done = new Set(out.cleared.map((c) => c.uid));
    const now = Date.now();
    setWallets((cur) => cur && cur.map((w) => (
      done.has(w.uid) ? { ...w, balance: 0, spendable: 0, updatedAtMs: now } : w
    )));
    setSelected(new Set());
    if (out.cleared.length) showToast("success", `Cleared ${out.cleared.length} wallet${out.cleared.length === 1 ? "" : "s"}.`);
  };

  const toggle = (uid) => setSelected((cur) => {
    const n = new Set(cur);
    if (n.has(uid)) n.delete(uid);
    else n.add(uid);
    return n;
  });

  const shownRows = filtered.slice(0, shown);
  const allShownSelected = shownRows.length > 0 && shownRows.every((w) => selected.has(w.uid));
  const allFilteredSelected = filtered.length > 0 && filtered.every((w) => selected.has(w.uid));
  const selectedWallets = useMemo(
    () => (wallets || []).filter((w) => selected.has(w.uid)),
    [wallets, selected],
  );

  const toggleSortBalance = () => {
    setSortBy((cur) => (cur === "balance_desc" ? "balance_asc" : "balance_desc"));
    setShown(PAGE);
  };

  const toggleSortName = () => {
    setSortBy((cur) => (cur === "name_asc" ? "name_desc" : "name_asc"));
    setShown(PAGE);
  };

  const noAccess = isViewer;

  return (
    <div className="flex min-h-screen bg-[#f3f6f2]" style={{ fontFamily: "DM Sans, sans-serif" }}>
      {toast && (
        <div className={`fixed bottom-6 right-6 z-[60] flex items-center gap-3 rounded-2xl px-5 py-3.5 text-sm font-semibold shadow-2xl ${toast.type === "error" ? "bg-red-600 text-white" : "bg-slate-900 text-white"}`}>
          {toast.type === "error" ? <FiAlertCircle size={18} /> : <FiCheckCircle size={18} className="text-emerald-400" />}
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} className="ml-2 text-white/70 hover:text-white"><FiX size={16} /></button>
        </div>
      )}

      <AdminSidebar
        activeTab="wallets"
        setActiveTab={onSidebar}
        issuesCount={0}
        user={client}
        onLogout={logout}
        isCollapsed={collapsed}
        setIsCollapsed={setCollapsed}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />

      <main className={`flex min-w-0 flex-1 flex-col transition-all duration-300 ${collapsed ? "lg:ml-[80px]" : "lg:ml-[218px]"}`}>
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200/80 bg-white/95 px-6 py-4 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setMobileOpen(true)} className="rounded-xl p-2 text-slate-600 hover:bg-slate-100 lg:hidden" aria-label="Open navigation menu">
              <FiMenu size={22} />
            </button>
            <span className="rounded-lg bg-emerald-50 p-1.5 text-emerald-700"><MdOutlineAccountBalanceWallet size={20} /></span>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Customer Wallets</h1>
              <p className="mt-0.5 text-xs text-slate-500">Filter, sort, inspect every customer transaction, adjust balances, and export custom reports.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {wallets && (
              <button
                type="button"
                onClick={() => setExportOpen(true)}
                className={`${btn} border border-slate-200 bg-white text-slate-800 hover:bg-slate-50`}
              >
                <FiDownload /> Export Report {selected.size > 0 ? `(${selected.size})` : ""}
              </button>
            )}
            <button type="button" disabled={loading || noAccess} onClick={loadAll} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}>
              <FiRefreshCw className={loading ? "animate-spin" : ""} /> {wallets ? "Reload" : "Load wallets"}
            </button>
          </div>
        </header>

        <div className="mx-auto w-full max-w-7xl space-y-5 p-6">
          {noAccess && <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">Wallet tools are for admin accounts only.</p>}
          {error && <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}

          {!wallets && !noAccess && (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
              <p className="text-sm font-bold text-slate-800">{loading ? `Loading wallets… ${loadedCount}` : "Wallets are not loaded yet"}</p>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
                Loading reads every customer wallet and owner profile once, so all filtering, sorting, and balance exports happen instantly with zero extra database calls.
              </p>
              {!loading && (
                <button type="button" onClick={loadAll} className={`${btn} mt-4 bg-emerald-700 text-white hover:bg-emerald-800`}>
                  Load wallets
                </button>
              )}
            </div>
          )}

          {wallets && (
            <>
              {/* Top KPI cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-2xl border border-slate-200/70 bg-white p-5">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Total Wallets</div>
                  <div className="mt-1 text-2xl font-black text-slate-900">{stats.count.toLocaleString("en-IN")}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{(stats.count - stats.withMoney).toLocaleString("en-IN")} empty (₹0)</div>
                </div>
                <div className="rounded-2xl border border-slate-200/70 bg-white p-5">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">With Money (&gt; ₹0)</div>
                  <div className="mt-1 text-2xl font-black text-emerald-700">{stats.withMoney.toLocaleString("en-IN")}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {stats.count ? `${Math.round((stats.withMoney / stats.count) * 100)}% of all wallets` : "—"}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/70 bg-white p-5">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Total In Wallets</div>
                  <div className="mt-1 text-2xl font-black text-slate-900">{inr(stats.total)}</div>
                  {stats.totalHeld > 0 && (
                    <div className="mt-0.5 text-[11px] font-semibold text-amber-700">Includes {inr(stats.totalHeld)} held</div>
                  )}
                </div>
              </div>

              {/* Filter, Sort & Action Toolbar */}
              <div className="space-y-3 rounded-2xl border border-slate-200/70 bg-white p-4">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Search */}
                  <div className="relative min-w-[230px] flex-1">
                    <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                    <input
                      className={`${field} pl-9`}
                      placeholder="Search name, mobile, email, ID or amount (250, >100, 100-500)"
                      value={search}
                      onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }}
                    />
                  </div>

                  {/* Quick Exclude ₹0 toggle */}
                  <button
                    type="button"
                    onClick={() => {
                      setBalanceFilter((cur) => (cur === "money" ? "all" : "money"));
                      setShown(PAGE);
                    }}
                    className={`${btn} border ${
                      balanceFilter === "money"
                        ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                    title="Quickly hide or show ₹0 wallets"
                  >
                    <FiFilter size={13} />
                    Hide ₹0: {balanceFilter === "money" ? "Yes" : "No"}
                  </button>

                  {/* Balance filter dropdown */}
                  <select
                    className={`${field} !w-auto`}
                    value={balanceFilter}
                    onChange={(e) => { setBalanceFilter(e.target.value); setShown(PAGE); }}
                    aria-label="Filter wallets"
                  >
                    <option value="all">All wallets</option>
                    <option value="money">With money (&gt; ₹0)</option>
                    <option value="zero">Only ₹0 (Empty)</option>
                    <option value="held">Has held balance</option>
                    <option value="plan">Has active plan</option>
                    <option value="named">Has name</option>
                    <option value="unnamed">Missing name</option>
                  </select>

                  {/* Sort dropdown */}
                  <select
                    className={`${field} !w-auto`}
                    value={sortBy}
                    onChange={(e) => { setSortBy(e.target.value); setShown(PAGE); }}
                    aria-label="Sort wallets"
                  >
                    <option value="balance_desc">Balance: High → Low</option>
                    <option value="balance_asc">Balance: Low → High</option>
                    <option value="name_asc">Name: A → Z</option>
                    <option value="name_desc">Name: Z → A</option>
                    <option value="updated_desc">Recently updated</option>
                    <option value="created_desc">Newest wallet</option>
                  </select>

                  {/* Min / Max toggle */}
                  <button
                    type="button"
                    onClick={() => setShowAdvanced((v) => !v)}
                    className={`${btn} border ${
                      showAdvanced || minBalance !== "" || maxBalance !== ""
                        ? "border-blue-300 bg-blue-50 text-blue-700"
                        : "border-slate-200 text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <FiSliders size={13} /> Range
                  </button>

                  {hasActiveFilters && (
                    <button type="button" onClick={resetFilters} className={`${btn} text-slate-500 hover:bg-slate-100 hover:text-slate-800`}>
                      <FiRotateCcw size={13} /> Reset
                    </button>
                  )}
                </div>

                {/* Optional Min / Max ₹ range row */}
                {showAdvanced && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 text-xs">
                    <span className="font-bold uppercase tracking-wider text-slate-400">Balance range</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="Min ₹"
                      value={minBalance}
                      onChange={(e) => { setMinBalance(e.target.value); setShown(PAGE); }}
                      className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
                    />
                    <span className="text-slate-400">to</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="Max ₹"
                      value={maxBalance}
                      onChange={(e) => { setMaxBalance(e.target.value); setShown(PAGE); }}
                      className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
                    />
                    {(minBalance !== "" || maxBalance !== "") && (
                      <button
                        type="button"
                        onClick={() => { setMinBalance(""); setMaxBalance(""); setShown(PAGE); }}
                        className="rounded-lg px-2 py-1 text-[11px] font-bold text-slate-500 hover:bg-slate-200/70"
                      >
                        Clear range
                      </button>
                    )}
                  </div>
                )}

                {/* Filtered summary + Export & Clear actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-slate-600">
                      Showing <b className="text-slate-900">{filtered.length.toLocaleString("en-IN")}</b> of {stats.count.toLocaleString("en-IN")} wallets
                      {" · "}
                      Filtered total <b className="text-emerald-700">{inr(filteredTotal)}</b>
                    </span>
                    {filtered.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (allFilteredSelected) {
                            setSelected(new Set());
                          } else {
                            setSelected(new Set(filtered.map((w) => w.uid)));
                          }
                        }}
                        className="font-bold text-blue-600 hover:underline"
                      >
                        {allFilteredSelected ? "Clear selection" : `Select all ${filtered.length.toLocaleString("en-IN")} filtered`}
                      </button>
                    )}
                    {selected.size > 0 && !allFilteredSelected && (
                      <button type="button" onClick={() => setSelected(new Set())} className="font-semibold text-slate-400 hover:text-slate-700">
                        Clear selection ({selected.size})
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setExportOpen(true)}
                      className={`${btn} border border-blue-200 bg-blue-50/60 text-blue-700 hover:bg-blue-100/70`}
                    >
                      <FiDownload /> Export Report
                    </button>
                    <button
                      type="button"
                      disabled={selected.size === 0}
                      onClick={() => setClearing({ targets: selectedWallets, label: `${selected.size} selected wallet${selected.size === 1 ? "" : "s"}` })}
                      className={`${btn} border border-red-200 text-red-600 hover:bg-red-50`}
                    >
                      <FiTrash2 /> Clear selected ({selected.size})
                    </button>
                    <button
                      type="button"
                      disabled={stats.withMoney === 0}
                      onClick={() => setClearing({ targets: wallets, label: "ALL wallets" })}
                      className={`${btn} bg-red-600 text-white hover:bg-red-700`}
                    >
                      <FiTrash2 /> Clear ALL ({stats.withMoney})
                    </button>
                  </div>
                </div>
              </div>

              {/* Wallets Table */}
              <div className="overflow-x-auto rounded-2xl border border-slate-200/70 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="w-10 px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label="Select all shown"
                          checked={allShownSelected}
                          onChange={(e) => setSelected((cur) => {
                            const n = new Set(cur);
                            shownRows.forEach((w) => (e.target.checked ? n.add(w.uid) : n.delete(w.uid)));
                            return n;
                          })}
                        />
                      </th>
                      <th className="px-4 py-3">
                        <button type="button" onClick={toggleSortName} className="inline-flex items-center gap-1 uppercase hover:text-slate-900">
                          Customer
                          {sortBy === "name_asc" && <FiArrowUp size={11} />}
                          {sortBy === "name_desc" && <FiArrowDown size={11} />}
                        </button>
                      </th>
                      <th className="px-4 py-3">Mobile</th>
                      <th className="px-4 py-3 text-right">
                        <button type="button" onClick={toggleSortBalance} className="ml-auto inline-flex items-center gap-1 uppercase hover:text-slate-900">
                          Balance
                          {sortBy === "balance_desc" && <FiArrowDown size={11} />}
                          {sortBy === "balance_asc" && <FiArrowUp size={11} />}
                        </button>
                      </th>
                      <th className="hidden px-4 py-3 md:table-cell">Updated</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                          No wallets match these filters.
                        </td>
                      </tr>
                    )}
                    {shownRows.map((w) => {
                      const hasHeld = Number(w.held) > 0;
                      return (
                        <tr
                          key={w.uid}
                          onClick={() => setViewing(w)}
                          className="cursor-pointer transition-colors hover:bg-emerald-50/40"
                        >
                          <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={selected.has(w.uid)}
                              onChange={() => toggle(w.uid)}
                              aria-label={`Select ${w.name || w.uid}`}
                            />
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-slate-900">
                                {w.name || <span className="font-normal text-slate-400">(no name)</span>}
                              </span>
                              {w.subscriptionActive && (
                                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                                  {w.subscriptionLabel || "Plan"}
                                </span>
                              )}
                              {w.studentEmail && (
                                <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                                  Student
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[10px] text-slate-400">
                              {[w.email, w.uid].filter(Boolean).join(" · ")}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-700">{w.mobile || "—"}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <div className={`font-mono font-bold ${w.balance > 0 ? "text-emerald-600" : "text-slate-400"}`}>
                              {inr(w.balance)}
                            </div>
                            {hasHeld && (
                              <div className="text-[10px] font-semibold text-amber-600">Held {inr(w.held)}</div>
                            )}
                          </td>
                          <td className="hidden whitespace-nowrap px-4 py-3 text-slate-500 md:table-cell">
                            {fmtShortDate(w.updatedAtMs)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                            <button type="button" onClick={() => setViewing(w)} className="rounded-lg px-2 py-1 font-bold text-slate-600 hover:bg-slate-100">
                              Details
                            </button>
                            <button type="button" onClick={() => setAdjusting({ wallet: w, mode: "credit" })} className="rounded-lg px-2 py-1 font-bold text-emerald-600 hover:bg-emerald-50">
                              Add
                            </button>
                            <button
                              type="button"
                              disabled={!(w.balance > 0)}
                              onClick={() => setAdjusting({ wallet: w, mode: "debit" })}
                              className="rounded-lg px-2 py-1 font-bold text-amber-600 hover:bg-amber-50 disabled:opacity-30"
                            >
                              Deduct
                            </button>
                            <button
                              type="button"
                              disabled={!(w.balance > 0)}
                              onClick={() => setClearing({ targets: [w], label: `${w.name || "this"} wallet` })}
                              className="rounded-lg px-2 py-1 font-bold text-red-600 hover:bg-red-50 disabled:opacity-30"
                            >
                              Clear
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {filtered.length > shown && (
                  <div className="flex items-center justify-center gap-3 border-t border-slate-100 p-3">
                    <button type="button" onClick={() => setShown((n) => n + PAGE)} className={`${btn} text-blue-600 hover:bg-blue-50`}>
                      Show more ({(filtered.length - shown).toLocaleString("en-IN")} left)
                    </button>
                    {filtered.length - shown > PAGE && (
                      <button type="button" onClick={() => setShown(filtered.length)} className={`${btn} text-slate-500 hover:bg-slate-100`}>
                        Show all ({filtered.length.toLocaleString("en-IN")})
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </main>

      {viewing && (
        <HistoryModal
          wallet={viewing}
          toast={showToast}
          onClose={() => setViewing(null)}
          onAdjust={(w, mode) => setAdjusting({ wallet: w, mode })}
          onClear={(targets, label) => setClearing({ targets, label })}
        />
      )}
      {adjusting && (
        <AdjustModal
          wallet={adjusting.wallet}
          mode={adjusting.mode}
          onClose={() => setAdjusting(null)}
          onDone={(message, uid, balance) => {
            onAdjusted(message, uid, balance);
            setViewing((v) => (v && v.uid === uid ? { ...v, balance, spendable: Math.max(0, balance - (Number(v.held) || 0)), updatedAtMs: Date.now() } : v));
          }}
        />
      )}
      {clearing && (
        <ClearModal
          targets={clearing.targets}
          label={clearing.label}
          onClose={() => setClearing(null)}
          onDone={(out) => {
            onCleared(out);
            setViewing((v) => (v && out.cleared.some((c) => c.uid === v.uid) ? { ...v, balance: 0, spendable: 0, updatedAtMs: Date.now() } : v));
          }}
        />
      )}
      {exportOpen && wallets && (
        <ExportModal
          allWallets={wallets}
          filteredWallets={filtered}
          selectedWallets={selectedWallets}
          currentSort={sortBy}
          onClose={() => setExportOpen(false)}
          toast={showToast}
        />
      )}
    </div>
  );
}
