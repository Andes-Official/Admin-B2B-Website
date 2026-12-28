import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FiArrowLeft, FiDelete, FiLock, FiLogOut, FiShield } from "react-icons/fi";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { useScreenLock } from "../../context/ScreenLockContext";
import AndesLogo from "./AndesLogo";

function formatIstClock() {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

export default function ScreenLockOverlay() {
  const { client, logout } = useHostelAuth();
  const {
    isLocked,
    lockReason,
    isDeveloper,
    verifyAndUnlock,
    developerQuickOverride,
    developerCredentialOverride,
  } = useScreenLock();

  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [shakeKey, setShakeKey] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [clock, setClock] = useState(formatIstClock);
  const [showOverride, setShowOverride] = useState(false);

  // Developer override form state
  const [devEmail, setDevEmail] = useState("");
  const [devPassword, setDevPassword] = useState("");
  const [clearPin, setClearPin] = useState(false);
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [overrideError, setOverrideError] = useState("");

  useEffect(() => {
    if (!isLocked) {
      setPin("");
      setError("");
      setShowOverride(false);
      setDevEmail("");
      setDevPassword("");
      setClearPin(false);
      setOverrideError("");
      return undefined;
    }
    setClock(formatIstClock());
    const t = window.setInterval(() => setClock(formatIstClock()), 15000);
    return () => window.clearInterval(t);
  }, [isLocked]);

  useEffect(() => {
    if (!cooldownUntil) {
      setCooldownLeft(0);
      return undefined;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setCooldownLeft(rem);
      if (rem === 0) setCooldownUntil(0);
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [cooldownUntil]);

  const submitPin = useCallback(
    async (candidate) => {
      if (cooldownLeft > 0) return;
      const res = await verifyAndUnlock(candidate);
      if (res.ok) {
        setPin("");
        setError("");
        setAttempts(0);
        return;
      }
      const nextAttempts = attempts + 1;
      setAttempts(nextAttempts);
      setShakeKey((k) => k + 1);
      setPin("");
      if (nextAttempts >= 5) {
        setCooldownUntil(Date.now() + 15000);
        setAttempts(0);
        setError("Too many wrong attempts. Wait 15 seconds.");
      } else {
        setError(res.error || "Incorrect PIN.");
      }
    },
    [attempts, cooldownLeft, verifyAndUnlock]
  );

  const appendDigit = useCallback(
    (d) => {
      if (showOverride || cooldownLeft > 0) return;
      setError("");
      setPin((prev) => {
        if (prev.length >= 4) return prev;
        const next = `${prev}${d}`;
        if (next.length === 4) {
          window.setTimeout(() => submitPin(next), 90);
        }
        return next;
      });
    },
    [showOverride, cooldownLeft, submitPin]
  );

  const backspace = useCallback(() => {
    setError("");
    setPin((prev) => prev.slice(0, -1));
  }, []);

  // Keyboard digit entry
  useEffect(() => {
    if (!isLocked || showOverride) return undefined;
    const onKeyDown = (e) => {
      if (e.key >= "0" && e.key <= "9") {
        e.preventDefault();
        appendDigit(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        backspace();
      } else if (e.key === "Escape") {
        setPin("");
        setError("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLocked, showOverride, appendDigit, backspace]);

  const handleDevOverrideSubmit = async (e) => {
    e.preventDefault();
    if (overrideBusy) return;
    setOverrideBusy(true);
    setOverrideError("");
    const res = await developerCredentialOverride(devEmail, devPassword, { clearPin });
    if (!res.ok) {
      setOverrideError(res.error || "Developer override rejected.");
    }
    setOverrideBusy(false);
  };

  return (
    <AnimatePresence>
      {isLocked && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 0.8, 0.2, 1] }}
          className="fixed inset-0 z-[200] flex flex-col items-center justify-center overflow-y-auto px-4 py-8 console-font"
          style={{
            backgroundColor: "rgba(0, 0, 0, 0.92)",
            backdropFilter: "blur(26px)",
            WebkitBackdropFilter: "blur(26px)",
            color: "#ffffff",
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Console screen locked"
        >
          {/* Subtle neutral carbon spotlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0"
            style={{
              background:
                "radial-gradient(50% 45% at 50% 18%, rgba(255,255,255,0.06), transparent 70%)",
            }}
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.24, ease: [0.22, 0.8, 0.2, 1] }}
            className="relative z-10 flex w-full max-w-[360px] flex-col items-center rounded-[28px] border p-7 text-center"
            style={{
              backgroundColor: "#121214",
              borderColor: "rgba(255, 255, 255, 0.1)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.08), 0 32px 80px rgba(0,0,0,0.85)",
            }}
          >
            {/* Brand & Clock */}
            <div className="flex items-center gap-2.5">
              <AndesLogo size={32} />
              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-300">
                <FiLock size={10} />
                Locked
              </span>
            </div>

            <p className="tabular font-display mt-4 text-[34px] font-bold leading-none tracking-[-0.04em] text-white">
              {clock}
            </p>
            <p className="mt-1.5 text-[12px] font-medium text-zinc-400">
              {lockReason === "inactivity"
                ? "Locked after inactivity"
                : "Screen locked"}
            </p>

            {/* Account chip */}
            <div className="mt-4 inline-flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-[#18181b] px-3 py-1.5">
              <span className="truncate text-[12px] font-medium text-zinc-200">
                {client?.email || "Signed-in account"}
              </span>
              {client?.role && (
                <span className="shrink-0 rounded-full bg-[#1390f1]/20 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.05em] text-[#60b8ff]">
                  {client.role}
                </span>
              )}
            </div>

            {!showOverride ? (
              <>
                {/* 4 PIN dots */}
                <motion.div
                  key={shakeKey}
                  animate={shakeKey > 0 ? { x: [0, -10, 10, -7, 7, 0] } : { x: 0 }}
                  transition={{ duration: 0.32 }}
                  className="mt-6 flex items-center justify-center gap-4"
                  aria-label="PIN digits entered"
                >
                  {[0, 1, 2, 3].map((idx) => {
                    const filled = idx < pin.length;
                    return (
                      <motion.span
                        key={idx}
                        animate={{ scale: filled ? 1.15 : 1 }}
                        transition={{ type: "spring", stiffness: 600, damping: 30 }}
                        className="h-3.5 w-3.5 rounded-full border transition-colors"
                        style={{
                          backgroundColor: filled ? "#1390f1" : "transparent",
                          borderColor: filled ? "#2ea0ff" : "rgba(255,255,255,0.28)",
                          boxShadow: filled ? "0 0 12px rgba(19,144,241,0.55)" : "none",
                        }}
                      />
                    );
                  })}
                </motion.div>

                <div className="mt-3 h-5 text-[12px] font-medium">
                  {cooldownLeft > 0 ? (
                    <span className="tabular text-amber-400">
                      Try again in {cooldownLeft}s
                    </span>
                  ) : error ? (
                    <span className="text-rose-400">{error}</span>
                  ) : (
                    <span className="text-zinc-500">Enter 4-digit PIN</span>
                  )}
                </div>

                {/* 3×4 Keypad */}
                <div className="mt-3 grid w-full grid-cols-3 gap-2.5">
                  {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                    <button
                      key={d}
                      type="button"
                      disabled={cooldownLeft > 0}
                      onClick={() => appendDigit(d)}
                      className="tabular h-14 rounded-2xl border border-white/[0.08] bg-[#18181b] text-[20px] font-semibold text-white transition-all hover:border-white/20 hover:bg-[#222226] active:scale-95 disabled:opacity-40"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={cooldownLeft > 0}
                    onClick={() => {
                      setPin("");
                      setError("");
                    }}
                    className="h-14 rounded-2xl border border-transparent bg-transparent text-[12px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={cooldownLeft > 0}
                    onClick={() => appendDigit("0")}
                    className="tabular h-14 rounded-2xl border border-white/[0.08] bg-[#18181b] text-[20px] font-semibold text-white transition-all hover:border-white/20 hover:bg-[#222226] active:scale-95 disabled:opacity-40"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    disabled={cooldownLeft > 0}
                    onClick={backspace}
                    aria-label="Delete digit"
                    className="flex h-14 items-center justify-center rounded-2xl border border-transparent bg-transparent text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
                  >
                    <FiDelete size={20} />
                  </button>
                </div>

                {/* Bottom actions */}
                <div className="mt-5 flex w-full items-center justify-between border-t border-white/[0.08] pt-4 text-[12px]">
                  <button
                    type="button"
                    onClick={() => {
                      setShowOverride(true);
                      setOverrideError("");
                    }}
                    className="inline-flex items-center gap-1.5 font-medium text-[#60b8ff] transition-colors hover:text-[#93d0ff]"
                  >
                    <FiShield size={13} />
                    <span>Developer Override</span>
                  </button>
                  <button
                    type="button"
                    onClick={logout}
                    className="inline-flex items-center gap-1.5 font-medium text-zinc-400 transition-colors hover:text-rose-400"
                  >
                    <FiLogOut size={13} />
                    <span>Sign out</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="mt-5 w-full text-left">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-white">
                    <FiShield size={14} className="text-[#2ea0ff]" />
                    Developer Override
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowOverride(false)}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-zinc-400 hover:text-white"
                  >
                    <FiArrowLeft size={12} /> Back
                  </button>
                </div>

                {isDeveloper ? (
                  <div className="mt-4 space-y-3">
                    <p className="text-[12px] leading-relaxed text-zinc-400">
                      Signed in as an active Developer. You can bypass this screen lock immediately. This action is logged.
                    </p>
                    <label className="flex cursor-pointer items-center gap-2 text-[12px] text-zinc-300">
                      <input
                        type="checkbox"
                        checked={clearPin}
                        onChange={(e) => setClearPin(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-[#1390f1]"
                      />
                      Also remove saved PIN from this browser
                    </label>
                    <button
                      type="button"
                      onClick={() => developerQuickOverride({ clearPin })}
                      className="console-btn-primary w-full py-2.5"
                    >
                      Unlock as Developer
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleDevOverrideSubmit} className="mt-4 space-y-3">
                    <p className="text-[11.5px] leading-relaxed text-zinc-400">
                      Only an active Developer account can override an Admin&apos;s screen lock. Your Admin session stays signed in.
                    </p>
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
                        Developer Email
                      </label>
                      <input
                        type="email"
                        required
                        autoComplete="off"
                        value={devEmail}
                        onChange={(e) => setDevEmail(e.target.value)}
                        placeholder="developer@andes.co.in"
                        className="w-full rounded-xl border border-white/15 bg-[#18181b] px-3 py-2 text-[13px] text-white outline-none focus:border-[#1390f1]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
                        Developer Password
                      </label>
                      <input
                        type="password"
                        required
                        autoComplete="off"
                        value={devPassword}
                        onChange={(e) => setDevPassword(e.target.value)}
                        placeholder="Enter password"
                        className="w-full rounded-xl border border-white/15 bg-[#18181b] px-3 py-2 text-[13px] text-white outline-none focus:border-[#1390f1]"
                      />
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-[12px] text-zinc-300">
                      <input
                        type="checkbox"
                        checked={clearPin}
                        onChange={(e) => setClearPin(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-[#1390f1]"
                      />
                      Also clear this admin&apos;s saved PIN
                    </label>
                    {overrideError && (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300">
                        {overrideError}
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={overrideBusy}
                      className="console-btn-primary w-full py-2.5"
                    >
                      {overrideBusy ? "Verifying…" : "Verify & Override Lock"}
                    </button>
                  </form>
                )}

                <div className="mt-4 border-t border-white/[0.08] pt-3 text-center">
                  <button
                    type="button"
                    onClick={logout}
                    className="inline-flex items-center gap-1.5 text-[12px] font-medium text-zinc-400 hover:text-rose-400"
                  >
                    <FiLogOut size={13} />
                    <span>Sign out instead</span>
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
