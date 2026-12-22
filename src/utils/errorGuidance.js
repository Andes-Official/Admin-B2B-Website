/**
 * Plain-English error guidance helper for Andes Admin Portal.
 */

export function classifyError(err, contextLabel = "") {
  const raw =
    typeof err === "string"
      ? err
      : String(err?.message || err?.code || err || "Unknown error");
  const code = String(err?.code || "").toLowerCase();
  const s = `${code} ${raw}`.toLowerCase();
  const prefix = contextLabel ? `${contextLabel}: ` : "";

  if (
    s.includes("unavailable") ||
    s.includes("network-request-failed") ||
    s.includes("failed to fetch") ||
    s.includes("networkerror") ||
    s.includes("offline") ||
    s.includes("timeout")
  ) {
    return {
      kind: "network",
      title: "Connection dropped",
      explanation: `${prefix}Could not reach the server. Check your internet and try again.`,
      suggestions: [
        "Verify Wi-Fi or broadband connection.",
        "Wait 5 seconds and click Retry.",
        "Keep this tab open until the save confirms.",
      ],
      raw,
    };
  }

  if (
    s.includes("permission-denied") ||
    s.includes("permission denied") ||
    s.includes("403") ||
    s.includes("forbidden")
  ) {
    return {
      kind: "permission",
      title: "Permission blocked",
      explanation: `${prefix}Your account role does not allow this action.`,
      suggestions: [
        "Confirm you are logged in with an admin or authorized role.",
        "Check role permissions under Staff Accounts.",
        "Sign out and back in if your role was just updated.",
      ],
      raw,
    };
  }

  if (
    s.includes("unauthenticated") ||
    s.includes("401") ||
    s.includes("requires-recent-login") ||
    s.includes("session expired")
  ) {
    return {
      kind: "auth",
      title: "Session expired",
      explanation: `${prefix}Sign back in before retrying this change.`,
      suggestions: [
        "Sign out and log in again.",
        "Retry the action once authenticated.",
      ],
      raw,
    };
  }

  if (s.includes("not-found") || s.includes("not found") || s.includes("404")) {
    return {
      kind: "not_found",
      title: "Record not found",
      explanation: `${prefix}This order or bag may have been deleted, reassigned, or merged.`,
      suggestions: [
        "Refresh the page to load the latest state.",
        "Check Deletion Reports if the record is missing.",
      ],
      raw,
    };
  }

  if (s.includes("slot full") || s.includes("3/3") || s.includes("capacity")) {
    return {
      kind: "capacity",
      title: "Rack slot is full (3/3)",
      explanation: `${prefix}This rack slot already holds 3 bags.`,
      suggestions: [
        "Pick an open slot in the same rack zone.",
        "Clear any delivered bag still attached to that slot.",
      ],
      raw,
    };
  }

  return {
    kind: "generic",
    title: contextLabel ? `${contextLabel} failed` : "Something went wrong",
    explanation: "The action could not be completed due to an unexpected error.",
    suggestions: [
      "Check your internet connection and click Retry.",
      "Refresh the page and try again.",
      "Share technical details with engineering if this repeats.",
    ],
    raw,
  };
}

export function formatActionableError(err, contextLabel = "") {
  const info = classifyError(err, contextLabel);
  const tip = info.suggestions?.[0] ? ` Try: ${info.suggestions[0]}` : "";
  return `${info.title}. ${info.explanation}${tip}`;
}
