import { describe, expect, test } from "vitest";
import { classifyOrderDelay } from "../delayClassification";

const TODAY = "2026-12-29";
const NOW_MS = Date.parse("2026-12-29T18:00:00+05:30");

describe("delayClassification Scheduled-Date Authority", () => {
  test("delivery scheduled today is NOT delayed even if slaDeadline passed earlier today", () => {
    const res = classifyOrderDelay(
      {
        status: "ready for delivery",
        dropDate: TODAY,
        slaDeadline: Date.parse("2026-12-29T10:00:00+05:30"),
      },
      { referenceDay: TODAY, nowMs: NOW_MS }
    );
    expect(res.isOperationalDelay).toBe(false);
    expect(res.category).toBe("on_time");
  });

  test("delivery scheduled yesterday IS delivery_delay", () => {
    const res = classifyOrderDelay(
      {
        status: "ready for delivery",
        dropDate: "2026-12-28",
      },
      { referenceDay: TODAY, nowMs: NOW_MS }
    );
    expect(res.isOperationalDelay).toBe(true);
    expect(res.category).toBe("delivery_delay");
    expect(res.delayDays).toBe(1);
  });

  test("processing order due today or tomorrow is NOT delayed", () => {
    const dueToday = classifyOrderDelay(
      {
        status: "processing",
        dropDate: TODAY,
        createdAt: Date.parse("2026-12-26T09:00:00+05:30"),
      },
      { referenceDay: TODAY, nowMs: NOW_MS }
    );
    const dueTomorrow = classifyOrderDelay(
      {
        status: "processing",
        dropDate: "2026-12-30",
        slaDeadline: Date.parse("2026-12-28T09:00:00+05:30"),
      },
      { referenceDay: TODAY, nowMs: NOW_MS }
    );
    expect(dueToday.isOperationalDelay).toBe(false);
    expect(dueTomorrow.isOperationalDelay).toBe(false);
    expect(dueTomorrow.isFutureStop).toBe(true);
  });

  test("pickup scheduled today is NOT delayed even with an elapsed slaDeadline", () => {
    const res = classifyOrderDelay(
      {
        status: "pending",
        pickupDate: TODAY,
        slaDeadline: Date.parse("2026-12-29T09:00:00+05:30"),
      },
      { referenceDay: TODAY, nowMs: NOW_MS }
    );
    expect(res.isOperationalDelay).toBe(false);
    expect(res.category).toBe("on_time");
  });

  test("orders without dropDay fall back to slaDeadline / bookedDueMs", () => {
    const noDrop = classifyOrderDelay(
      {
        status: "processing",
        createdAt: Date.parse("2026-12-26T09:00:00+05:30"),
      },
      { referenceDay: TODAY, nowMs: NOW_MS }
    );
    expect(noDrop.isOperationalDelay).toBe(true);
    expect(noDrop.category).toBe("processing_delay");
  });

  test("non-today referenceDay uses midpoint of referenceDay instead of wall-clock nowMs", () => {
    const futureView = classifyOrderDelay(
      {
        status: "processing",
        slaDeadline: Date.parse("2026-12-29T10:00:00+05:30"),
      },
      { referenceDay: "2026-12-28", nowMs: NOW_MS }
    );
    expect(futureView.isOperationalDelay).toBe(false);
  });
});
