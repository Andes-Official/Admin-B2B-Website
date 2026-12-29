import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import SectionErrorBoundary from "../../components/Shared/SectionErrorBoundary";
import AdminLogicGuideDrawer from "../../components/Shared/AdminLogicGuideDrawer";

describe("Admin UI stability & error recovery", () => {
  test("SectionErrorBoundary renders theme-safe recovery UI when child throws", () => {
    const err = new Error("Boom test crash");
    const html = SectionErrorBoundary.prototype.render.call({
      state: { hasError: true, error: err },
      props: { title: "Panel crashed" },
      handleReset: () => {},
      handleGoHome: () => {},
    });
    const markup = renderToStaticMarkup(html);
    expect(markup).toContain("Panel crashed");
    expect(markup).toContain("Boom test crash");
    expect(markup).toContain("Try Again");
    expect(markup).toContain("Go to Overview");
    expect(markup).toContain("var(--bg-surface)");
    expect(markup).not.toContain("bg-red-50/70");
  });

  test("AdminLogicGuideDrawer renders nothing when closed and full guide when open", () => {
    expect(renderToStaticMarkup(React.createElement(AdminLogicGuideDrawer, { open: false, onClose: () => {} }))).toBe("");
    const openMarkup = renderToStaticMarkup(
      React.createElement(AdminLogicGuideDrawer, { open: true, onClose: () => {} })
    );
    expect(openMarkup).toContain("Logic &amp; Algorithms Guide");
    expect(openMarkup).toContain("P0");
    expect(openMarkup).toContain("P1");
    expect(openMarkup).toContain("P2");
    expect(openMarkup).toContain("HOLD");
    expect(openMarkup).toContain("WALK-IN");
    expect(openMarkup).toContain("Andes Pass");
    expect(openMarkup).toContain("Employee Benefit");
  });
});
