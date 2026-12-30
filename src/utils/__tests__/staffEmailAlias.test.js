import { describe, expect, test } from "vitest";
import {
  MAX_STAFF_EMAIL_ALIASES,
  normalizeAliasEmail,
  normalizeEmailAliasList,
} from "../staffEmailAlias";

describe("staffEmailAlias helpers", () => {
  test("normalizes valid emails and rejects invalid or synthetic ones", () => {
    expect(normalizeAliasEmail("  Aryan@Andes.CO.IN ")).toBe("aryan@andes.co.in");
    expect(normalizeAliasEmail("")).toBe("");
    expect(() => normalizeAliasEmail("bad-email")).toThrow(/Invalid email/i);
    expect(() => normalizeAliasEmail("foo@laundry.app")).toThrow(/laundry\.app/i);
  });

  test("deduplicates, removes primary email, and splits comma/newline strings", () => {
    expect(
      normalizeEmailAliasList(
        ["Aryan@andes.co.in", "ceo@andes.co.in", "aryan@andes.co.in"],
        "ceo@andes.co.in",
      ),
    ).toEqual(["aryan@andes.co.in"]);

    expect(
      normalizeEmailAliasList("aryan@andes.co.in, founder@andes.co.in\nceo@andes.co.in", "ceo@andes.co.in"),
    ).toEqual(["aryan@andes.co.in", "founder@andes.co.in"]);
  });

  test("enforces max alias count", () => {
    const tooMany = Array.from({ length: MAX_STAFF_EMAIL_ALIASES + 1 }, (_, i) => `a${i}@andes.co.in`);
    expect(() => normalizeEmailAliasList(tooMany, "ceo@andes.co.in")).toThrow(/at most 10/i);
  });
});
