import { describe, expect, it } from "vitest";
import { INITIAL_WORKERS, mergeWithInitialWorkers } from "../hooks/useSalaryData";

describe("worker deletion persistence", () => {
  it("never resurrects deleted legacy INITIAL_WORKERS from empty or filtered Firestore lists", () => {
    const activeOnly = [
      { id: "aryan_gupta", name: "Aryan Gupta", status: "active" },
      { id: "neeraj", name: "Neeraj", status: "active" },
    ];
    const result = mergeWithInitialWorkers(activeOnly);
    const ids = result.map((w) => w.id);

    expect(ids).toEqual(["aryan_gupta", "neeraj"]);
    for (const legacyId of ["ajay", "omkar", "sandeep", "shakti", "sunny"]) {
      expect(INITIAL_WORKERS.some((w) => w.id === legacyId)).toBe(true);
      expect(ids).not.toContain(legacyId);
    }
    expect(mergeWithInitialWorkers([])).toEqual([]);
  });
});
