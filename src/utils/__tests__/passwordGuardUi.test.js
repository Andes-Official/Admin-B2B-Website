import { describe, expect, it } from "vitest";
import { formatActivityAction, inferActivityCategory } from "../staffActivityLog";

describe("password guard UI helpers", () => {
  it("labels and categorizes blocked password change events under security", () => {
    expect(formatActivityAction("password_change_blocked")).toBe("Blocked password change");
    expect(inferActivityCategory("password_change_blocked", "staff_admin_audit")).toBe("security");
  });

  it("keeps standard password events categorized properly", () => {
    expect(formatActivityAction("password_reset")).toBe("Reset password");
    expect(inferActivityCategory("password_reset", "staff_admin_audit")).toBe("staff_auth");
    expect(inferActivityCategory("password_changed_self", "staff_admin_audit")).toBe("staff_auth");
  });
});
