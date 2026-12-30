import { StatusPill } from "../ui";

/**
 * Formats an expiry timestamp so permanent Employee Benefit dates (year >= 2090,
 * e.g. 2099-12-31T23:59:59Z -> 01 Jan 2100 IST) read clearly as "Ongoing (Employee)".
 */
export function formatMembershipExpiry(expiryMs, { isEmployeeBenefit = false, fallback = "—" } = {}) {
  if (!expiryMs) return isEmployeeBenefit ? "Ongoing (Employee)" : fallback;
  const d = new Date(expiryMs);
  if (Number.isNaN(d.getTime())) return fallback;
  if (d.getUTCFullYear() >= 2090 || isEmployeeBenefit && d.getUTCFullYear() >= 2040) {
    return "Ongoing (Employee)";
  }
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

/**
 * Resolves a human-readable attribution pill for any Subscription or Andes Pass row
 * (including Employee Benefit rows turned on via Tier Testing).
 */
export function resolveClientActivationMeta(row, { kind = "subscription" } = {}) {
  const srv = row?.activation;
  const isEmpBenefit =
    Boolean(row?.isEmployeeBenefit) ||
    Boolean(srv?.isEmployeeBenefit) ||
    Boolean(row?.pass?.inheritedFromEmployeeBenefit) ||
    String(row?.generation || "").toLowerCase() === "employee" ||
    String(row?.planId || "").toLowerCase() === "soc_employee_benefit" ||
    String(row?.internalTag || "").toLowerCase() === "employee benefit";

  if (srv && typeof srv === "object" && srv.label) {
    const channel = String(srv.channel || "").toLowerCase();
    const by = String(srv.byName || srv.byEmail || "").trim();
    const tone =
      channel === "tier_test"
        ? "violet"
        : channel === "manual"
          ? "amber"
          : channel === "employee_benefit"
            ? "blue"
            : channel === "paid"
              ? "emerald"
              : "slate";
    let label = srv.label;
    if (channel === "tier_test") {
      label = by ? `Tier Test · by ${by}` : "Tier Test · by developer";
    } else if (channel === "manual") {
      label = by ? `Manual · by ${by}` : "Manual activation";
    } else if (channel === "employee_benefit") {
      label = "Employee Benefit";
    } else if (channel === "paid") {
      label = "Paid Online";
    }
    const title = [
      srv.note || "",
      srv.byEmail ? `Actor: ${srv.byEmail}` : "",
      srv.source ? `Source: ${srv.source}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return { channel, label, tone, title, isEmployeeBenefit: isEmpBenefit, by };
  }

  const note = String(row?.note || row?.pass?.note || "").trim();
  const isDevTest =
    Boolean(row?.devTierTest) ||
    Boolean(row?.pass?.devTierTest) ||
    /\[?dev\s*tier\s*test\]?|tier\s*test/i.test(note) ||
    String(row?.internalTag || "").toLowerCase().includes("tier test");
  const actor = String(
    (kind === "pass"
      ? row?.passActivatedByName || row?.passActivatedByEmail || row?.pass?.activatedByName || row?.pass?.activatedByEmail
      : row?.subscriptionActivatedByName || row?.subscriptionActivatedByEmail) ||
      row?.activatedByName ||
      row?.activatedByEmail ||
      row?.activatedBy ||
      ""
  ).trim();

  if (isDevTest) {
    return {
      channel: "tier_test",
      label: actor ? `Tier Test · by ${actor}` : "Tier Test · by developer",
      tone: "violet",
      title: note || "Turned on via developer Tier Testing",
      isEmployeeBenefit: isEmpBenefit,
      by: actor,
    };
  }

  if (actor || /manual/i.test(note) || row?.source === "manual" || row?.pass?.source === "manual") {
    return {
      channel: "manual",
      label: actor ? `Manual · by ${actor}` : "Manual activation",
      tone: "amber",
      title: note || "Manually activated by staff",
      isEmployeeBenefit: isEmpBenefit,
      by: actor,
    };
  }

  if (isEmpBenefit) {
    return {
      channel: "employee_benefit",
      label: "Employee Benefit",
      tone: "blue",
      title: "Staff Employee Benefit subscription",
      isEmployeeBenefit: true,
      by: "",
    };
  }

  if (Number(row?.amount ?? row?.pass?.amount ?? 0) > 0) {
    return {
      channel: "paid",
      label: "Paid Online",
      tone: "emerald",
      title: "Customer checkout payment",
      isEmployeeBenefit: false,
      by: "",
    };
  }

  return null;
}

export default function ActivationSourcePill({ row, kind = "subscription", size = "xs" }) {
  const meta = resolveClientActivationMeta(row, { kind });
  if (!meta) return null;

  return (
    <span className="inline-flex flex-wrap items-center gap-1" title={meta.title || undefined}>
      <StatusPill tone={meta.tone} label={meta.label} size={size} />
      {meta.isEmployeeBenefit && meta.channel !== "employee_benefit" && (
        <StatusPill tone="blue" label="Employee Benefit" size={size} />
      )}
    </span>
  );
}
