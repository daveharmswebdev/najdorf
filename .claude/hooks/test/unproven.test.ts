import { describe, expect, it } from "vitest";
import { sample } from "../../../packages/requirements/test/helpers.ts";
import { unproven } from "../../scripts/unproven.ts";

describe("unproven criteria", () => {
  it("counts only accepted criteria of accepted requirements, proven by a tag or a sign-off", () => {
    const file = sample();
    const nfr = file.requirements.find((r) => r.id === "NFR-1")!;
    nfr.criteria![0]!.signoff = { date: "2026-12-10", by: "Dave", note: "Timed by hand." };
    const result = unproven(file, `it("[FR-1.a] a game starts as White", () => {});`);
    // FR-1.b is proposed, so it isn't counted at all.
    expect(result).toEqual({ total: 2, proven: 1, signedOff: 1, unproven: {} });
    expect(unproven(sample(), "").unproven).toEqual({ "FR-1": ["FR-1.a"], "NFR-1": ["NFR-1.a"] });
  });
});
