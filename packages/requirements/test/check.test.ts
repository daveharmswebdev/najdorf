import { describe, expect, it } from "vitest";
import { check, renderMarkdown, textSha } from "../src/index.ts";
import { clone, req, sample } from "./helpers.ts";

const run = (file: ReturnType<typeof sample>, rendered: string | null = renderMarkdown(file)) =>
  check({ data: file, rendered });

describe("req check", () => {
  it("passes a valid file whose readable view is current", () => {
    const result = run(sample());
    expect(result.errors).toEqual([]);
    expect(result.summary).toEqual({ requirements: 4, criteria: 3, proposedCriteria: 1 });
  });

  it("warns, without failing, about what waits for a decision", () => {
    const result = run(sample());
    expect(result.warnings).toEqual(["Waiting for a decision: 1 proposed criterion (FR-1.b). Drafts are not promises until a person accepts them."]);
  });

  it("reports schema problems before anything else", () => {
    const f = clone(sample()) as unknown as { requirements: unknown[] };
    f.requirements.push({ id: "FR-9" });
    const result = check({ data: f, rendered: null });
    expect(result.errors.join("\n")).toMatch(/requirements\/4/);
    expect(result.errors.join("\n")).not.toMatch(/docs\/requirements.md/);
  });

  it("fails on a duplicate requirement ID", () => {
    const f = clone(sample());
    f.requirements.push(clone(req(f, "IR-1")));
    expect(run(f).errors).toContain("IR-1: the ID is used more than once");
  });

  it("fails when a source does not exist, or is the requirement itself", () => {
    const f = clone(sample());
    req(f, "FR-1").sources = ["BR-9", "FR-1"];
    expect(run(f).errors).toEqual(expect.arrayContaining(["FR-1: source BR-9 does not exist", "FR-1: lists itself as a source"]));
  });

  it("fails on a criterion named for another requirement, or used twice", () => {
    const f = clone(sample());
    req(f, "NFR-1").criteria = [
      { id: "FR-1.a", text: "x", lifecycle: "accepted" },
    ];
    const errors = run(f).errors;
    expect(errors).toContain("FR-1.a: criterion of NFR-1 must be named NFR-1.<letter>");
    expect(errors).toContain("FR-1.a: the criterion ID is used more than once");
  });

  it("fails on a section that is missing or of another kind", () => {
    const f = clone(sample());
    req(f, "NFR-1").section = "fr-games";
    req(f, "IR-1").section = "nowhere";
    const errors = run(f).errors;
    expect(errors).toContain('NFR-1: section "fr-games" holds functional requirements, not non-functional');
    expect(errors).toContain('IR-1: section "nowhere" does not exist');
  });

  it("fails when history versions don't count up from 1, or go back in time", () => {
    const f = clone(sample());
    req(f, "BR-1").history = [
      { version: 1, date: "2026-11-04", change: "accepted" },
      { version: 3, date: "2026-11-01", change: "amended" },
    ];
    const errors = run(f).errors;
    expect(errors).toContain("BR-1: history entry 2 has version 3; versions count up from 1");
    expect(errors).toContain("BR-1: history version 3 is dated before version 1");
  });

  it("fails when a requirement's text changed after its client wording was reviewed", () => {
    const f = clone(sample());
    req(f, "FR-1").text = "The player can start a game, and resume it.";
    const errors = run(f).errors;
    expect(errors).toEqual([expect.stringMatching(/^FR-1: its text changed since its client wording was last reviewed/)]);
  });

  it("passes again once the wording is re-stamped against the new text", () => {
    const f = clone(sample());
    req(f, "FR-1").text = "The player can start a game, and resume it.";
    req(f, "FR-1").client!.text_sha = textSha("The player can start a game, and resume it.");
    expect(run(f).errors).toEqual([]);
  });

  it("fails when docs/requirements.md is missing or out of date", () => {
    expect(run(sample(), null).errors).toEqual(["docs/requirements.md is missing: run `pnpm req render`"]);
    const stale = renderMarkdown(sample()).replace("Start a game", "Start a match");
    expect(run(sample(), stale).errors).toEqual([expect.stringMatching(/^docs\/requirements.md does not match/)]);
  });
});
