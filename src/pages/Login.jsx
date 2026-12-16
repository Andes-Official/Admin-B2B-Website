import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useHostelAuth } from "../context/HostelAuthContext";
import { getFirstAllowedRouteForUser } from "../config/adminTabs";
import { FiAlertTriangle, FiEye, FiEyeOff, FiMail, FiLock, FiLoader, FiPackage, FiBarChart2, FiUsers, FiShield } from "react-icons/fi";
import BrandLogo from "../components/Shared/BrandLogo";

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
        <div className="min-h-screen flex" style={{ fontFamily: 'Poppins, sans-serif' }}>
            {/* Left Panel */}
            <div className="hidden lg:flex w-1/2 bg-gradient-to-br from-[#16654e] via-[#0f4f3c] to-[#0b3d2f] flex-col items-center justify-center p-12 relative overflow-hidden">
                {/* Decorative circles */}
                <div className="absolute top-[-80px] left-[-80px] w-72 h-72 bg-white/10 rounded-full" />
                <div className="absolute bottom-[-60px] right-[-60px] w-64 h-64 bg-white/10 rounded-full" />
                <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-[500px] h-[500px] bg-white/5 rounded-full" />

                <div className="relative z-10 text-center">
                    {/* Logo */}
                    <div className="flex items-center justify-center gap-3 mb-8">
                        <div className="w-14 h-14 rounded-2xl bg-white flex items-center justify-center shadow-lg">
                            <BrandLogo className="w-10 h-10 text-[#16654e]" />
                        </div>
                        <span className="text-white font-bold text-3xl tracking-tight">Andes</span>
                    </div>

                    <h1 className="text-4xl font-bold text-white mb-4 leading-tight">
                        Welcome to<br />B2B Partner Portal
                    </h1>
                    <p className="text-white/80 text-lg max-w-xs mx-auto leading-relaxed">
                        Manage and track all your laundry orders in one place.
                    </p>

                    <div className="mt-12 grid grid-cols-2 gap-4 text-left">
                        {[
                            { icon: <FiPackage />, label: 'Order Tracking', desc: 'Real-time status' },
                            { icon: <FiBarChart2 />, label: 'Analytics', desc: 'Monthly insights' },
                            { icon: <FiUsers />, label: 'Multi-Tenant', desc: 'Tenant wise view' },
                            { icon: <FiShield />, label: 'Secure', desc: 'Private data only' },
                        ].map((f) => (
                            <div key={f.label} className="bg-white/10 rounded-xl p-4 hover:ring-1 hover:ring-white/50 hover:scale-[1.02] transition-all duration-200">
                                <span className="text-2xl mb-2 block">{f.icon}</span>
                                <p className="text-white font-semibold text-sm">{f.label}</p>
                                <p className="text-white/70 text-xs">{f.desc}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </div>

            {/* Right Panel - Login Form */}
            <div className="flex-1 flex items-center justify-center bg-[radial-gradient(circle_at_top_right,_#d9f1e3_0%,_#f3f6f2_60%)] p-6">
                <div className="w-full max-w-md">
                    {/* Mobile logo */}
                    <div className="lg:hidden flex items-center gap-2 mb-8 justify-center">
                        <BrandLogo className="w-10 h-10 text-[#16654e]" />
                        <span className="font-bold text-[#16654e] text-2xl">Andes B2B</span>
                    </div>

                    <div className="bg-white rounded-2xl border border-brand-100 shadow-sm p-8">
                        <div className="mb-8">
                            <h2 className="text-2xl font-bold text-gray-900">Sign In</h2>
                            <p className="text-gray-500 text-sm mt-1">Access your partner dashboard</p>
                        </div>

                        {forcedLogoutNotice && (
                            <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-950">
                                <FiAlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                                <div>
                                    <p className="font-bold text-amber-900">Session signed out</p>
                                    <p className="mt-0.5 leading-relaxed text-amber-800">{forcedLogoutNotice}</p>
                                </div>
                            </div>
                        )}

                        <form onSubmit={handleSubmit} className="space-y-5">
                            {/* Email */}
                            <div>
                                <label className="block text-sm font-semibold text-gray-700 mb-2">Email Address</label>
                                <div className="relative">
                                    <FiMail size={16} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
                                    <input
                                        id="email"
                                        name="email"
                                        type="email"
                                        autoComplete="username"
                                        required
                                        value={email}
                                        onChange={e => setEmail(e.target.value)}
                                        placeholder="partner@example.com"
                                        className="w-full pl-10 pr-4 py-3 rounded-xl border border-gray-200 text-sm text-gray-900
                      focus:border-2 focus:border-[#16654e] focus:outline-none transition-all placeholder-gray-400"
                                    />
                                </div>
                            </div>

                            {/* Password */}
                            <div>
                                <label htmlFor="password" className="block text-sm font-semibold text-gray-700 mb-2">Password</label>
                                <div className="relative">
                                    <FiLock size={16} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
                                    <input
                                        id="password"
                                        name="password"
                                        type={showPass ? "text" : "password"}
                                        autoComplete="current-password"
                                        required
                                        value={password}
                                        onChange={e => setPassword(e.target.value)}
                                        placeholder="Enter your password"
                                        className="w-full pl-10 pr-10 py-3 rounded-xl border border-gray-200 text-sm text-gray-900
                      focus:border-2 focus:border-[#16654e] focus:outline-none transition-all placeholder-gray-400"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPass(v => !v)}
                                        className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                    >
                                        {showPass ? <FiEyeOff size={16} /> : <FiEye size={16} />}
                                    </button>
                                </div>
                            </div>

                            {/* Error */}
                            {error && (
                                <div className="bg-red-50 border border-red-200 text-red-600 text-sm rounded-xl px-4 py-3">
                                    {error}
                                </div>
                            )}

                            {/* Submit */}
                            <button
                                type="submit"
                                disabled={submitting}
                                className="w-full py-3 bg-[#16654e] hover:bg-[#0f4f3c] disabled:bg-[#16654e] disabled:opacity-70
                  text-white font-semibold rounded-xl transition-all duration-200 flex items-center justify-center gap-2"
                            >
                                {submitting ? (
                                    <><FiLoader size={18} className="animate-spin" /> Signing in...</>
                                ) : (
                                    'Sign In'
                                )}
                            </button>
                        </form>

                        <div className="flex justify-center mt-6">
                            <div className="inline-flex items-center gap-2 border border-gray-200 rounded-full px-3 py-1 bg-white">
                                <FiLock size={12} className="text-gray-400" />
                                <span className="text-xs text-gray-400 font-medium tracking-wide">Secured by Andes Laundry · Partner Access Only</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
