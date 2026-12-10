import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { schemaErrors } from "../src/index.ts";
import { clone, req, sample } from "./helpers.ts";

describe("requirements schema", () => {
  it("accepts a valid file", () => {
    expect(schemaErrors(sample())).toEqual([]);
  });

  it("accepts the committed requirements/requirements.json", () => {
    const committed = JSON.parse(readFileSync(new URL("../../../requirements/requirements.json", import.meta.url), "utf8"));
    expect(schemaErrors(committed)).toEqual([]);
  });

  it("requires acceptance criteria on FR and NFR (D6)", () => {
    const f = clone(sample());
    delete req(f, "FR-1").criteria;
    expect(schemaErrors(f).join("\n")).toMatch(/FR-1 .*criteria/);
    const g = clone(sample());
    req(g, "NFR-1").criteria = [];
    expect(schemaErrors(g).join("\n")).toMatch(/NFR-1 .*fewer than 1/);
  });

  it("does not require criteria or client wording on BR and IR (D6)", () => {
    const f = sample();
    expect(req(f, "BR-1").criteria).toBeUndefined();
    expect(req(f, "IR-1").client).toBeUndefined();
    expect(schemaErrors(f)).toEqual([]);
  });

  it("requires client wording on FR and NFR", () => {
    const f = clone(sample());
    delete req(f, "FR-1").client;
    expect(schemaErrors(f).join("\n")).toMatch(/FR-1 .*client/);
  });

  it("rejects an ID that does not match its kind", () => {
    const f = clone(sample());
    req(f, "FR-1").kind = "non-functional";
    expect(schemaErrors(f).join("\n")).toMatch(/FR-1 .*pattern/);
  });

  it("rejects client wording that is both a label and an exclusion", () => {
    const f = clone(sample());
    req(f, "FR-1").client = { group: "g", label: "l", excluded: "x", text_sha: "0123abcd" };
    expect(schemaErrors(f).length).toBeGreaterThan(0);
  });

  it("rejects a malformed text_sha", () => {
    const f = clone(sample());
    req(f, "FR-1").client!.text_sha = "XYZ";
    expect(schemaErrors(f).join("\n")).toMatch(/text_sha/);
  });

  it("rejects a criterion without a lifecycle", () => {
    const f = clone(sample()) as unknown as { requirements: Array<{ criteria?: Array<Record<string, unknown>> }> };
    delete f.requirements[1]!.criteria![0]!.lifecycle;
    expect(schemaErrors(f).join("\n")).toMatch(/lifecycle/);
  });

  it("records when a criterion was accepted, as a date", () => {
    const f = clone(sample());
    req(f, "FR-1").criteria![0]!.accepted = "2026-12-10";
    expect(schemaErrors(f)).toEqual([]);
    req(f, "FR-1").criteria![0]!.accepted = "yesterday";
    expect(schemaErrors(f).join("\n")).toMatch(/accepted/);
  });

  it("rejects a stored delivery status: only decisions live in the file", () => {
    const f = clone(sample()) as unknown as { requirements: Array<Record<string, unknown>> };
    f.requirements[1]!.status = "done";
    expect(schemaErrors(f).join("\n")).toMatch(/additional properties \(status\)/);
  });

  it("rejects an unknown lifecycle", () => {
    const f = clone(sample()) as unknown as { requirements: Array<Record<string, unknown>> };
    f.requirements[0]!.lifecycle = "done";
    expect(schemaErrors(f).join("\n")).toMatch(/BR-1 .*lifecycle.*proposed, accepted, rejected, retired/);
  });
});
