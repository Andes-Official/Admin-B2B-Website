import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

describe("Dark-mode contrast, Bento Overview layout & skeleton parity", () => {
  it("covers legacy forest-green, navy, muted, and semantic shades in consoleTokens.css dark-mode rules while preserving [data-preserve-theme]", () => {
    const css = read("src/styles/consoleTokens.css");
    const requiredTokens = [
      ".text-\\[\\#172c28\\]",
      ".text-\\[\\#172C28\\]",
      ".text-\\[\\#081B33\\]",
      ".text-\\[\\#58706a\\]",
      ".text-\\[\\#526071\\]",
      ".text-emerald-600",
      ".text-amber-600",
      ".text-rose-600",
      ".bg-\\[\\#f3f6f2\\]",
      ".bg-\\[\\#eef5f0\\]",
      ".bg-\\[\\#eaf4ff\\]",
      ".bg-slate-300",
      "--text-muted: #8c95a6",
      "--text-subtle: #7c8596",
      ".dark .console-shell.bg-\\[\\#f3f6f2\\]",
      ":not([data-preserve-theme=\"true\"]):not([data-preserve-theme=\"true\"] *)",
    ];
    for (const token of requiredTokens) {
      expect(css, `Expected consoleTokens.css to include ${token}`).toContain(token);
    }
  });

  it("replaces hardcoded #172c28 text and bg-white cards in shared & B2C card components with console theme tokens", () => {
    const files = [
      "src/components/RegularOrders/UserOrderCards.jsx",
      "src/components/RegularOrders/DashboardCards.jsx",
      "src/components/RegularOrders/GraphsTrends.jsx",
      "src/components/RegularOrders/GrowthComparison.jsx",
      "src/components/Shared/KpiCard.jsx",
      "src/components/Shared/EmptyState.jsx",
      "src/components/Shared/TabSectionCard.jsx",
      "src/components/Overview/AdminDashboardKpis.jsx",
      "src/components/Overview/OpsRevenueDashboard.jsx",
    ];
    for (const rel of files) {
      const content = read(rel);
      expect(content, `${rel} should not hardcode #172c28`).not.toMatch(/#172c28/i);
    }
    expect(read("src/components/RegularOrders/UserOrderCards.jsx")).toContain("console-card");
    expect(read("src/components/RegularOrders/UserOrderCards.jsx")).toContain("text-[var(--text-primary)]");
    expect(read("src/components/RegularOrders/GraphsTrends.jsx")).toContain("var(--border-hairline)");
    expect(read("src/components/RegularOrders/GraphsTrends.jsx")).toContain("var(--bg-surface)");
  });

  it("uses themed console-shell roots on legacy Admin report/export/expenses/leads pages", () => {
    const pages = [
      "src/pages/AdminDailyReport.jsx",
      "src/pages/AdminDataExport.jsx",
      "src/pages/AdminExpenses.jsx",
      "src/pages/AdminMetaAdsLeads.jsx",
    ];
    for (const rel of pages) {
      const content = read(rel);
      expect(content, `${rel} should use --bg-canvas`).toContain("bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell");
      expect(content, `${rel} should not use bg-[#f3f6f2] console-shell`).not.toContain("bg-[#f3f6f2] console-shell");
    }
  });

  it("balances Overview Row 2 with Facility pulse beside Priority triage above 2-col Channel yield and keeps KPI labels untruncated", () => {
    const src = read("src/components/Overview/AdminOverviewTab.jsx");
    expect(src).toContain('grid-cols-1 items-start gap-4 xl:grid-cols-12');
    expect(src).toContain('min-w-0 space-y-4 xl:col-span-9');
    expect(src).toContain('grid grid-cols-1 gap-4 lg:grid-cols-2');
    expect(src).toContain('grid grid-cols-1 md:grid-cols-2');
    expect(src).toContain('console-bento flex h-full flex-col overflow-hidden');
    expect(src).not.toContain("truncate text-[12px] font-semibold text-[var(--text-secondary)]");
  });

  it("provides a Bento overview skeleton variant and wires it to Overview loading shells without white DashboardSkeleton flashes", () => {
    const skel = read("src/components/ui/ConsoleSkeleton.jsx");
    expect(skel).toContain('if (variant === "overview")');
    expect(skel).toContain('data-skeleton-variant="overview"');
    expect(skel).toContain("lg:col-span-7");
    expect(skel).toContain("lg:col-span-5");
    expect(skel).toContain("xl:col-span-9");
    expect(skel).toContain("xl:col-span-3");

    expect(read("src/components/Auth/AdminRoute.jsx")).toContain('variant={tabKey === "overview" ? "overview" : "page"}');
    expect(read("src/pages/AdminDashboard.jsx")).toContain('<ConsoleSkeleton variant="overview" />');
    expect(read("src/App.jsx")).toContain('variant={isOverview ? "overview" : "page"}');

    const dashSkel = read("src/components/Shared/DashboardSkeleton.jsx");
    expect(dashSkel).toContain("console-skeleton");
    expect(dashSkel).toContain("console-card");
    expect(dashSkel).not.toContain("bg-white");
    expect(dashSkel).not.toContain("rgba(255,255,255,0.6)");
  });
});
