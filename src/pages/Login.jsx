import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useHostelAuth } from "../context/HostelAuthContext";
import { getFirstAllowedRouteForUser } from "../config/adminTabs";
import {
  FiAlertTriangle,
  FiBarChart2,
  FiEye,
  FiEyeOff,
  FiLoader,
  FiLock,
  FiMail,
  FiPackage,
  FiShield,
  FiUsers,
} from "react-icons/fi";
import AndesLogo from "../components/Shared/AndesLogo";

const FEATURES = [
  { icon: FiPackage, label: "Order Tracking", desc: "Real-time pickup & drop status" },
  { icon: FiBarChart2, label: "Analytics", desc: "Reconciled unit economics" },
  { icon: FiUsers, label: "Multi-Tenant", desc: "Store & hostel scoped views" },
  { icon: FiShield, label: "Role-Secured", desc: "Encrypted partner access" },
];

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { login, client, authResolved, forcedLogoutNotice, clearForcedLogoutNotice } = useHostelAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const getPostLoginTarget = (userObj, roleOverride) => {
    const from = location.state?.from;
    const fromPath = from?.pathname
      ? `${from.pathname}${from.search || ""}${from.hash || ""}`
      : "";
    if (fromPath && fromPath !== "/" && !fromPath.startsWith("/login")) {
      return { path: fromPath, state: undefined };
    }
    const role = roleOverride || userObj?.role;
    if (role && role !== "client") {
      const first = getFirstAllowedRouteForUser(userObj || { role });
      return { path: first.path || "/admin", state: first.tabKey ? { initialTab: first.tabKey } : undefined };
    }
    return { path: "/client/dashboard", state: undefined };
  };

  useEffect(() => {
    if (!authResolved || !client) return;
    const dest = getPostLoginTarget(client);
    navigate(dest.path, { replace: true, state: dest.state });
  }, [authResolved, client]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    clearForcedLogoutNotice?.();
    setSubmitting(true);

    const result = await login(email.trim(), password);

    if (result.success) {
      const dest = getPostLoginTarget(result.client || { role: result.role }, result.role);
      navigate(dest.path, { replace: true, state: dest.state });
    } else {
      setError(result.error || "Invalid email or password.");
    }
    setSubmitting(false);
  };

  return (
    <div className="console-font flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Left Split Hero — Pure Pitch-Black Revolut Carbon */}
      <aside
        className="relative hidden w-1/2 flex-col justify-between overflow-hidden border-r p-12 lg:flex xl:p-14"
        style={{
          backgroundColor: "#050506",
          borderColor: "rgba(255, 255, 255, 0.08)",
          backgroundImage: [
            "radial-gradient(64% 62% at 24% 8%, rgba(255, 255, 255, 0.06), transparent 62%)",
            "radial-gradient(48% 52% at 88% 92%, rgba(255, 255, 255, 0.03), transparent 70%)",
          ].join(", "),
        }}
      >
        {/* Subtle hairline grid overlay */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.6) 1px, transparent 1px)",
            backgroundSize: "56px 56px",
          }}
        />

        {/* Brand mark */}
        <div className="relative z-10 flex items-center gap-3">
          <div
            className="flex h-11 w-11 items-center justify-center rounded-xl border"
            style={{
              backgroundColor: "rgba(255, 255, 255, 0.04)",
              borderColor: "rgba(148, 163, 184, 0.18)",
              boxShadow: "0 0 28px rgba(19, 144, 241, 0.22)",
            }}
          >
            <AndesLogo size={36} stopPropagation />
          </div>
          <div className="flex flex-col leading-tight">
            <span className="font-display text-[20px] font-bold tracking-[-0.02em] text-white">
              Andes
            </span>
            <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-slate-400">
              Operations Console
            </span>
          </div>
        </div>

        {/* Hero Copy + Feature Tiles */}
        <div className="relative z-10 my-auto max-w-lg py-10">
          <div
            className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-medium text-sky-200"
            style={{
              borderColor: "rgba(56, 189, 248, 0.28)",
              backgroundColor: "rgba(19, 144, 241, 0.12)",
            }}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#38bdf8]" aria-hidden="true" />
            Unified B2B &amp; Operations Portal
          </div>

          <h1 className="font-display mt-6 text-[clamp(32px,3.4vw,44px)] font-bold leading-[1.08] tracking-[-0.03em] text-white">
            Precision laundry operations, in one workspace.
          </h1>
          <p className="mt-4 max-w-md text-[14.5px] leading-relaxed text-slate-300">
            Track pickups, monitor dark store SLA, reconcile partner billing, and manage every facility in real time.
          </p>

          <div className="mt-10 grid grid-cols-2 gap-3">
            {FEATURES.map(({ icon: Icon, label, desc }) => (
              <div
                key={label}
                className="rounded-xl border p-4 transition-colors duration-200 hover:bg-white/[0.055]"
                style={{
                  backgroundColor: "rgba(255, 255, 255, 0.03)",
                  borderColor: "rgba(148, 163, 184, 0.14)",
                }}
              >
                <div
                  className="mb-3 inline-flex h-8 w-8 items-center justify-center rounded-lg border"
                  style={{
                    backgroundColor: "rgba(19, 144, 241, 0.14)",
                    borderColor: "rgba(56, 189, 248, 0.24)",
                    color: "#38bdf8",
                  }}
                >
                  <Icon size={15} />
                </div>
                <p className="text-[13px] font-semibold tracking-[-0.01em] text-white">{label}</p>
                <p className="mt-0.5 text-[11.5px] leading-snug text-slate-400">{desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Footer trust line */}
        <div
          className="relative z-10 flex items-center justify-between border-t pt-5 text-[11.5px] text-slate-500"
          style={{ borderColor: "rgba(148, 163, 184, 0.12)" }}
        >
          <span>Andes Laundry · Pune</span>
          <span className="tabular">IST (+05:30)</span>
        </div>
      </aside>

      {/* Right Panel — Adaptive Alabaster / Obsidian Form */}
      <main className="flex flex-1 flex-col items-center justify-center bg-[var(--bg-canvas)] p-6 sm:p-10">
        <div className="w-full max-w-[400px]">
          {/* Mobile Brand Header */}
          <div className="mb-8 flex items-center justify-center gap-3 lg:hidden">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen">
              <AndesLogo size={36} stopPropagation />
            </div>
            <div className="flex flex-col leading-tight">
              <span className="font-display text-[20px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                Andes
              </span>
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
                B2B Partner Portal
              </span>
            </div>
          </div>

          <div
            className="rounded-2xl border p-7 sm:p-8 console-surface-sheen"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
            }}
          >
            <div className="mb-7">
              <h2 className="font-display text-[22px] font-bold tracking-[-0.025em] text-[var(--text-primary)]">
                Sign in
              </h2>
              <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                Enter your credentials to access the dashboard.
              </p>
            </div>

            {forcedLogoutNotice && (
              <div
                className="mb-5 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[12px]"
                style={{
                  borderColor: "var(--sem-amber-bd)",
                  backgroundColor: "var(--sem-amber-bg)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                <FiAlertTriangle size={15} className="mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold">Session signed out</p>
                  <p className="mt-0.5 leading-relaxed opacity-90">{forcedLogoutNotice}</p>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="email"
                  className="mb-1.5 block text-[12px] font-semibold text-[var(--text-secondary)]"
                >
                  Email address
                </label>
                <div className="relative">
                  <FiMail
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                  />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="partner@example.com"
                    className="console-input !py-2.5 !pl-9 !pr-3.5"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="mb-1.5 block text-[12px] font-semibold text-[var(--text-secondary)]"
                >
                  Password
                </label>
                <div className="relative">
                  <FiLock
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                  />
                  <input
                    id="password"
                    name="password"
                    type={showPass ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="console-input !py-2.5 !pl-9 !pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    {showPass ? <FiEyeOff size={15} /> : <FiEye size={15} />}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  className="rounded-xl border px-3.5 py-2.5 text-[12.5px] font-medium"
                  style={{
                    borderColor: "var(--sem-rose-bd)",
                    backgroundColor: "var(--sem-rose-bg)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="console-btn-primary mt-2 w-full !py-2.5 !text-[13px]"
              >
                {submitting ? (
                  <>
                    <FiLoader size={15} className="animate-spin" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  "Sign in"
                )}
              </button>
            </form>

            <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-[var(--border-hairline)] pt-5 text-[11.5px] font-medium text-[var(--text-muted)]">
              <FiLock size={11.5} />
              <span>Secured by Andes Laundry · Partner Access Only</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
