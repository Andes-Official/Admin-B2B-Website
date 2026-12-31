import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FiArrowLeft, FiDelete, FiEye, FiEyeOff, FiLock, FiLogOut, FiShield } from "react-icons/fi";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { useScreenLock } from "../../context/ScreenLockContext";
import { readLockCooldown, shouldAnimateLockKey, writeLockCooldown } from "../../utils/screenLock";
import AndesLogo from "./AndesLogo";

function formatIstClock() {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
}

function resolveKeyId(e) {
  if (e.key >= "0" && e.key <= "9") return e.key;
  if (e.code && e.code.startsWith("Numpad") && e.code.length === 7) {
    const ch = e.code.slice(6);
    if (ch >= "0" && ch <= "9") return ch;
  }
  if (e.key === "Backspace") return "backspace";
  if (e.key === "Escape") return "clear";
  return null;
}

function AnimatedKeyButton({ keyId, pressedInfo, disabled, onClick, className, style, ariaLabel, isGhost = false, children }) {
  const isPressed = Boolean(pressedInfo?.active);
  const seq = pressedInfo?.seq || 0;
  const restBorder = isGhost ? "rgba(255, 255, 255, 0)" : "rgba(255, 255, 255, 0.08)";
  const restBg = isGhost ? "rgba(255, 255, 255, 0)" : "rgba(24, 24, 27, 1)";

  return (
    <motion.button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={ariaLabel}
      animate={{
        scale: isPressed ? 0.9 : 1,
        y: isPressed ? 1.5 : 0,
        borderColor: isPressed ? "#2ea0ff" : restBorder,
        backgroundColor: isPressed ? "rgba(46, 160, 255, 0.22)" : restBg,
        boxShadow: isPressed
          ? "0 0 18px rgba(46, 160, 255, 0.34), inset 0 1px 0 rgba(255,255,255,0.2)"
          : "0 0 0 rgba(46, 160, 255, 0)",
      }}
      whileTap={disabled ? undefined : { scale: 0.9, y: 1.5 }}
      transition={{ type: "spring", stiffness: 650, damping: 28, mass: 0.55 }}
      className={`relative overflow-hidden ${className}`}
      style={style}
    >
      <AnimatePresence>
        {seq > 0 && (
          <motion.span
            key={`${keyId}-${seq}`}
            aria-hidden="true"
            initial={{ opacity: 0.52, scale: 0.65 }}
            animate={{ opacity: 0, scale: 1.28 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.26, ease: "easeOut" }}
            className="pointer-events-none absolute inset-0 rounded-2xl border-2 border-[#38bdf8] bg-[#2ea0ff]/20"
          />
        )}
      </AnimatePresence>
      <span
        className={`relative z-10 flex items-center justify-center transition-colors duration-100 ${
          isPressed ? "text-[#7cc4ff]" : ""
        }`}
      >
        {children}
      </span>
    </motion.button>
  );
}

export default function ScreenLockOverlay() {
  const { client, logout } = useHostelAuth();
  const {
    isLocked,
    lockReason,
    isDeveloper,
    verifyAndUnlock,
    developerCredentialOverride,
  } = useScreenLock();

  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [unlockSuccess, setUnlockSuccess] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [clock, setClock] = useState(formatIstClock);
  const [showOverride, setShowOverride] = useState(false);

  const [pressedMap, setPressedMap] = useState({});
  const [kbPulseSeq, setKbPulseSeq] = useState(0);
  const releaseTimersRef = useRef({});
  const isVerifyingRef = useRef(false);

  // Hydrate persisted per-uid cooldown on mount / lock / user change
  useEffect(() => {
    if (!client?.uid) return;
    const persisted = readLockCooldown(client.uid);
    if (persisted > Date.now()) {
      setCooldownUntil(persisted);
    }
  }, [client?.uid, isLocked]);

  // Developer override form state
  const [devEmail, setDevEmail] = useState("");
  const [devPassword, setDevPassword] = useState("");
  const [showDevPassword, setShowDevPassword] = useState(false);
  const [clearPin, setClearPin] = useState(false);
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [overrideError, setOverrideError] = useState("");
  const devEmailInputRef = useRef(null);
  const devPasswordInputRef = useRef(null);

  const clearAllKeyTimers = useCallback(() => {
    Object.values(releaseTimersRef.current).forEach((t) => window.clearTimeout(t));
    releaseTimersRef.current = {};
  }, []);

  const flashKey = useCallback((keyId) => {
    if (!keyId) return;
    if (releaseTimersRef.current[keyId]) {
      window.clearTimeout(releaseTimersRef.current[keyId]);
    }
    setPressedMap((prev) => ({
      ...prev,
      [keyId]: { active: true, seq: (prev[keyId]?.seq || 0) + 1 },
    }));
    releaseTimersRef.current[keyId] = window.setTimeout(() => {
      setPressedMap((prev) => {
        if (!prev[keyId]) return prev;
        return { ...prev, [keyId]: { ...prev[keyId], active: false } };
      });
      delete releaseTimersRef.current[keyId];
    }, 175);
  }, []);

  useEffect(() => () => clearAllKeyTimers(), [clearAllKeyTimers]);

  useEffect(() => {
    let active = true;
    if (!isLocked) {
      clearAllKeyTimers();
      Promise.resolve().then(() => {
        if (!active) return;
        setPressedMap({});
        setKbPulseSeq(0);
        setPin("");
        setError("");
        setUnlockSuccess(false);
        setShowOverride(false);
        setDevEmail("");
        setDevPassword("");
        setShowDevPassword(false);
        setClearPin(false);
        setOverrideError("");
      });
      return () => { active = false; };
    }
    Promise.resolve().then(() => {
      if (active) setClock(formatIstClock());
    });
    const t = window.setInterval(() => setClock(formatIstClock()), 15000);
    return () => {
      active = false;
      window.clearInterval(t);
    };
  }, [isLocked, clearAllKeyTimers]);

  useEffect(() => {
    let active = true;
    if (!cooldownUntil) {
      Promise.resolve().then(() => {
        if (active) setCooldownLeft(0);
      });
      return () => { active = false; };
    }
    const tick = () => {
      if (!active) return;
      const rem = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setCooldownLeft(rem);
      if (rem === 0) setCooldownUntil(0);
    };
    const init = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 250);
    return () => {
      active = false;
      window.clearTimeout(init);
      window.clearInterval(id);
    };
  }, [cooldownUntil]);

  const submitPin = useCallback(
    async (candidate) => {
      if (cooldownLeft > 0 || isVerifyingRef.current) return;
      isVerifyingRef.current = true;
      try {
        const res = await verifyAndUnlock(candidate);
        if (res.ok) {
          setUnlockSuccess(true);
          setError("");
          setAttempts(0);
          setPin("");
          if (client?.uid) writeLockCooldown(client.uid, 0);
          return;
        }
        const nextAttempts = attempts + 1;
        setAttempts(nextAttempts);
        setShakeKey((k) => k + 1);
        setPin("");
        if (nextAttempts >= 5) {
          const until = Date.now() + 15000;
          setCooldownUntil(until);
          if (client?.uid) writeLockCooldown(client.uid, until);
          setAttempts(0);
          setError("Too many wrong attempts. Wait 15 seconds.");
        } else {
          setError(res.error || "Incorrect PIN.");
        }
      } finally {
        isVerifyingRef.current = false;
      }
    },
    [attempts, cooldownLeft, verifyAndUnlock, client?.uid]
  );

  // StrictMode-safe auto-submit once 4 digits are entered
  useEffect(() => {
    if (!isLocked || showOverride || cooldownLeft > 0 || pin.length !== 4) return undefined;
    const t = window.setTimeout(() => {
      submitPin(pin);
    }, 95);
    return () => window.clearTimeout(t);
  }, [isLocked, showOverride, cooldownLeft, pin, submitPin]);

  const appendDigit = useCallback(
    (d, { animateKey = false } = {}) => {
      if (showOverride || cooldownLeft > 0 || isVerifyingRef.current) return;
      if (animateKey) flashKey(d);
      else setKbPulseSeq((s) => s + 1);
      setError("");
      setPin((prev) => (prev.length >= 4 ? prev : `${prev}${d}`));
    },
    [showOverride, cooldownLeft, flashKey]
  );

  const backspace = useCallback(({ animateKey = false } = {}) => {
    if (showOverride || cooldownLeft > 0) return;
    if (animateKey) flashKey("backspace");
    else setKbPulseSeq((s) => s + 1);
    setError("");
    setPin((prev) => prev.slice(0, -1));
  }, [showOverride, cooldownLeft, flashKey]);

  const clearDigits = useCallback(({ animateKey = false } = {}) => {
    if (showOverride || cooldownLeft > 0) return;
    if (animateKey) flashKey("clear");
    else setKbPulseSeq((s) => s + 1);
    setPin("");
    setError("");
  }, [showOverride, cooldownLeft, flashKey]);

  const handleKeyClick = useCallback((e, action) => {
    const animateKey = shouldAnimateLockKey({
      source: "click",
      detail: e?.detail,
      pointerType: e?.nativeEvent?.pointerType,
    });
    action({ animateKey });
    if (animateKey) e?.currentTarget?.blur?.();
  }, []);

  // Physical keyboard digit entry without highlighting keypad buttons (screen-share safe)
  useEffect(() => {
    if (!isLocked || showOverride) return undefined;
    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const keyId = resolveKeyId(e);
      if (!keyId) return;
      e.preventDefault();
      e.stopPropagation();
      if (cooldownLeft > 0) return;
      if (keyId === "backspace") {
        backspace({ animateKey: false });
      } else if (keyId === "clear") {
        clearDigits({ animateKey: false });
      } else {
        appendDigit(keyId, { animateKey: false });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isLocked, showOverride, cooldownLeft, appendDigit, backspace, clearDigits]);

  useEffect(() => {
    if (!isLocked || !showOverride) return undefined;
    const raf = window.requestAnimationFrame(() => {
      if (isDeveloper && client?.email) {
        devPasswordInputRef.current?.focus?.();
      } else {
        devEmailInputRef.current?.focus?.();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isLocked, showOverride, isDeveloper, client?.email]);

  const handleDevOverrideSubmit = async (e) => {
    e.preventDefault();
    if (overrideBusy) return;
    setOverrideBusy(true);
    setOverrideError("");
    const res = await developerCredentialOverride(devEmail, devPassword, { clearPin });
    if (!res.ok) {
      setOverrideError(res.error || "Developer override rejected.");
      setDevPassword("");
      devPasswordInputRef.current?.focus?.();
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
          className="fixed inset-0 z-[200] flex flex-col items-center justify-start overflow-y-auto px-4 py-6 console-font"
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
            className="relative z-10 my-auto flex w-full max-w-[360px] flex-col items-center rounded-[28px] border p-6 sm:p-7 text-center"
            style={{
              backgroundColor: "#121214",
              borderColor: "rgba(255, 255, 255, 0.1)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.08), 0 32px 80px rgba(0,0,0,0.85)",
            }}
          >
            {/* Brand & Clock */}
            <div className="flex items-center gap-2.5">
              <AndesLogo size={34} stopPropagation />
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
                  className="relative mt-6 flex items-center justify-center gap-4 px-3.5 py-1.5"
                  aria-label="PIN digits entered"
                >
                  <AnimatePresence>
                    {kbPulseSeq > 0 && (
                      <motion.span
                        key={`kb-pulse-${kbPulseSeq}`}
                        aria-hidden="true"
                        initial={{ opacity: 0.35, scale: 0.94 }}
                        animate={{ opacity: 0, scale: 1.08 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.24, ease: "easeOut" }}
                        className="pointer-events-none absolute -inset-0.5 rounded-full"
                        style={{
                          background:
                            "radial-gradient(60% 100% at 50% 50%, rgba(46, 160, 255, 0.32), transparent 72%)",
                        }}
                      />
                    )}
                  </AnimatePresence>
                  {[0, 1, 2, 3].map((idx) => {
                    const filled = unlockSuccess || idx < pin.length;
                    return (
                      <motion.span
                        key={idx}
                        animate={{ scale: filled ? 1.18 : 1 }}
                        transition={{ type: "spring", stiffness: 600, damping: 28 }}
                        className="h-3.5 w-3.5 rounded-full border transition-colors"
                        style={{
                          backgroundColor: unlockSuccess
                            ? "#10b981"
                            : filled
                              ? "#1390f1"
                              : "transparent",
                          borderColor: unlockSuccess
                            ? "#34d399"
                            : filled
                              ? "#2ea0ff"
                              : "rgba(255,255,255,0.28)",
                          boxShadow: unlockSuccess
                            ? "0 0 14px rgba(16,185,129,0.65)"
                            : filled
                              ? "0 0 12px rgba(19,144,241,0.55)"
                              : "none",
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

                {/* 3×4 Pointer-Only Animated Keypad */}
                <div className="mt-3 grid w-full grid-cols-3 gap-2.5">
                  {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                    <AnimatedKeyButton
                      key={d}
                      keyId={d}
                      pressedInfo={pressedMap[d]}
                      disabled={cooldownLeft > 0}
                      onClick={(e) => handleKeyClick(e, (opts) => appendDigit(d, opts))}
                      className="tabular flex h-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#18181b] text-[20px] font-semibold text-white transition-colors hover:border-white/20 hover:bg-[#222226] disabled:opacity-40"
                    >
                      {d}
                    </AnimatedKeyButton>
                  ))}
                  <AnimatedKeyButton
                    keyId="clear"
                    isGhost
                    pressedInfo={pressedMap.clear}
                    disabled={cooldownLeft > 0}
                    onClick={(e) => handleKeyClick(e, clearDigits)}
                    className="flex h-14 items-center justify-center rounded-2xl border border-transparent bg-transparent text-[12px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
                  >
                    Clear
                  </AnimatedKeyButton>
                  <AnimatedKeyButton
                    keyId="0"
                    pressedInfo={pressedMap["0"]}
                    disabled={cooldownLeft > 0}
                    onClick={(e) => handleKeyClick(e, (opts) => appendDigit("0", opts))}
                    className="tabular flex h-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#18181b] text-[20px] font-semibold text-white transition-colors hover:border-white/20 hover:bg-[#222226] disabled:opacity-40"
                  >
                    0
                  </AnimatedKeyButton>
                  <AnimatedKeyButton
                    keyId="backspace"
                    isGhost
                    pressedInfo={pressedMap.backspace}
                    disabled={cooldownLeft > 0}
                    onClick={(e) => handleKeyClick(e, backspace)}
                    ariaLabel="Delete digit"
                    className="flex h-14 items-center justify-center rounded-2xl border border-transparent bg-transparent text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
                  >
                    <FiDelete size={20} />
                  </AnimatedKeyButton>
                </div>

                {/* Bottom actions */}
                <div className="mt-5 flex w-full items-center justify-between border-t border-white/[0.08] pt-4 text-[12px]">
                  <button
                    type="button"
                    onClick={() => {
                      setShowOverride(true);
                      setOverrideError("");
                      setDevEmail(isDeveloper ? String(client?.email || "").trim() : "");
                      setDevPassword("");
                      setShowDevPassword(false);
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
                    onClick={() => {
                      setShowOverride(false);
                      setDevPassword("");
                      setShowDevPassword(false);
                      setOverrideError("");
                    }}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-zinc-400 hover:text-white"
                  >
                    <FiArrowLeft size={12} /> Back
                  </button>
                </div>

                <form onSubmit={handleDevOverrideSubmit} className="mt-4 space-y-3">
                  <p className="text-[11.5px] leading-relaxed text-zinc-400">
                    {isDeveloper
                      ? "Re-enter your Developer authentication password to override this screen lock. Your session stays signed in."
                      : "Only an active Developer account can override an Admin\u0027s screen lock. Your Admin session stays signed in."}
                  </p>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
                      Developer Email
                    </label>
                    <input
                      ref={devEmailInputRef}
                      type="email"
                      required
                      autoComplete="off"
                      value={devEmail}
                      onChange={(e) => setDevEmail(e.target.value)}
                      placeholder="developer@andes.co.in"
                      className="w-full rounded-xl border border-white/15 bg-[#18181b] px-3 py-2 text-[14px] text-white outline-none focus:border-[#1390f1]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
                      Developer Password
                    </label>
                    <div className="relative">
                      <input
                        ref={devPasswordInputRef}
                        type={showDevPassword ? "text" : "password"}
                        required
                        autoComplete="off"
                        value={devPassword}
                        onChange={(e) => setDevPassword(e.target.value)}
                        placeholder="Enter password"
                        className="w-full rounded-xl border border-white/15 bg-[#18181b] px-3 py-2 pr-10 text-[14px] text-white outline-none focus:border-[#1390f1]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowDevPassword((v) => !v)}
                        aria-label={showDevPassword ? "Hide password" : "Show password"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 transition-colors hover:text-white"
                      >
                        {showDevPassword ? <FiEyeOff size={15} /> : <FiEye size={15} />}
                      </button>
                    </div>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-[12px] text-zinc-300">
                    <input
                      type="checkbox"
                      checked={clearPin}
                      onChange={(e) => setClearPin(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#1390f1]"
                    />
                    {isDeveloper ? "Also remove saved PIN from this browser" : "Also clear this admin\u0027s saved PIN"}
                  </label>
                  {overrideError && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300">
                      {overrideError}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={overrideBusy || !devEmail.trim() || !devPassword}
                    className="console-btn-primary w-full py-2.5 disabled:opacity-50"
                  >
                    {overrideBusy ? "Verifying…" : "Verify & Override Lock"}
                  </button>
                </form>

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
