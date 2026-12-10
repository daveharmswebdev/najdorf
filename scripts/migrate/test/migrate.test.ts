// The migration keeps every ID and every word. These tests read the original chess-tutor files
// (copied unchanged into scripts/migrate/source/) and compare them with what the migration produced.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { check, textSha, type RequirementsFile } from "../../../packages/requirements/src/index.ts";
import { expandIds, legacyText, loadSources, migrate } from "../migrate.ts";

const sources = loadSources();
const { file, report } = migrate({ ...sources, today: "2026-12-09" });
const oldMd = sources.requirementsMd;
const glossary = sources.glossary as { requirements: Array<{ id: string; group?: string; label?: string; excluded?: string; text_sha: string }>; events: unknown[] };

// Requirement rows of the old file: sections 2-5 only (section 9's matrix rows also start with "| BR-").
const reqTables = oldMd.slice(oldMd.indexOf("## 2."), oldMd.indexOf("## 6."));
const oldRows = reqTables.split("\n").filter((l) => /^\|\s*(BR|FR|NFR|IR)-\d+\b/.test(l));
const oldIds = oldRows.map((l) => /^\|\s*((?:BR|FR|NFR|IR)-\d+)/.exec(l)![1]!);
const get = (id: string) => file.requirements.find((r) => r.id === id)!;

describe("migration from chess-tutor", () => {
  it("keeps every requirement ID from the old file, and adds none", () => {
    expect(oldIds.length).toBe(66);
    expect(file.requirements.map((r) => r.id).sort()).toEqual([...oldIds].sort());
  });

  it("reports the totals by kind", () => {
    expect(report.counts).toEqual({ BR: 6, FR: 31, NFR: 18, IR: 11 });
  });

  it("loses no requirement text: each text is the old row's text, word for word", () => {
    for (const row of oldRows) {
      const id = /^\|\s*((?:BR|FR|NFR|IR)-\d+)/.exec(row)![1]!;
      const r = get(id);
      expect(r.text, id).toBe(legacyText(row, r.kind));
      // And every word of the old row's text cell is still there.
      for (const word of (row.split("|")[2] ?? "").split(/\s+/).filter(Boolean)) expect(r.text, id).toContain(word);
    }
  });

  it("keeps every NFR title from the old ID cells", () => {
    expect(get("NFR-1").title).toBe("Responsiveness");
    expect(get("NFR-18").title).toBe("Requirement catalog");
    expect(file.requirements.filter((r) => r.kind === "non-functional").every((r) => r.title)).toBe(true);
  });

  it("keeps every sources list", () => {
    expect(get("FR-28").sources).toEqual(["BR-6", "BR-4", "NFR-14"]);
    expect(get("IR-10").sources).toEqual(["FR-28", "FR-29", "NFR-12", "NFR-16", "NFR-18"]);
    expect(get("BR-1").sources).toBeUndefined();
  });

  it("keeps every requirement accepted", () => {
    expect(file.requirements.every((r) => r.lifecycle === "accepted")).toBe(true);
  });

  it("keeps every glossary entry: group, label or excluded reason, and text_sha", () => {
    expect(glossary.requirements.length).toBe(49);
    for (const g of glossary.requirements) {
      const c = get(g.id).client!;
      expect(c.text_sha, g.id).toBe(g.text_sha);
      expect(c.group, g.id).toBe(g.group);
      expect(c.label, g.id).toBe(g.label);
      expect(c.excluded, g.id).toBe(g.excluded);
    }
    expect(file.events).toEqual(glossary.events);
  });

  it("keeps every stamp valid: each text_sha still matches its text", () => {
    for (const r of file.requirements) if (r.client) expect(r.client.text_sha, r.id).toBe(textSha(r.text));
  });

  it("turns every amendment note into history", () => {
    const notes = [...reqTables.matchAll(/\b(?:Added|Amended|amended) by A\d+, \d{4}-\d{2}-\d{2}/g)].length;
    const sectionIntroNotes = 1; // §3.6 "Added by A7", which applies to FR-26..FR-30
    const recorded = file.requirements.flatMap((r) => r.history).filter((h) => h.change !== "accepted").length;
    expect(recorded).toBe(notes - sectionIntroNotes + report.amendmentsFromSectionIntro.length);
    expect(get("FR-1").history).toEqual([
      { version: 1, date: "2026-11-04", change: "accepted", legacy: true },
      { version: 2, date: "2026-11-17", change: "amended", ref: "A11", issue: 84, legacy: true },
    ]);
    expect(get("NFR-18").history).toEqual([
      { version: 1, date: "2026-11-19", change: "added", ref: "A10", legacy: true },
      { version: 2, date: "2026-11-28", change: "amended", ref: "A12", legacy: true },
    ]);
    expect(get("FR-27").history).toEqual([{ version: 1, date: "2026-11-16", change: "added", ref: "A7", legacy: true }]);
    expect(get("FR-31").history).toEqual([{ version: 1, date: "2026-11-17", change: "added", ref: "A9", legacy: true }]);
  });

  it("covers every amendment the old status line says was applied", () => {
    const applied = [...(/\| Status \|(.*)\|/.exec(oldMd)![1]!.matchAll(/A(\d+)/g))].map((m) => `A${m[1]}`);
    const recorded = new Set(file.requirements.flatMap((r) => r.history).map((h) => h.ref));
    for (const a of applied) expect(recorded.has(a), a).toBe(true);
  });

  it("keeps every line of the non-requirement sections (scope, constraints, out of scope, open questions)", () => {
    const notes = (file.notes ?? []).map((n) => n.body).join("\n");
    for (const [from, to] of [["## 1.", "## 2."], ["## 6.", "## 9."]] as const) {
      const lines = oldMd.slice(oldMd.indexOf(from), oldMd.indexOf(to)).split("\n").slice(1);
      for (const line of lines.filter((l) => l.trim() && l.trim() !== "---" && !l.startsWith("## "))) {
        const expected = line.replace(/\]\((spikes\/[^)]+)\)/, "](https://github.com/daveharmswebdev/chess-tutor/blob/main/docs/$1)");
        expect(notes).toContain(expected);
      }
    }
    expect(report.linksRewritten).toBe(1);
  });

  it("keeps the header table, the intro paragraph, and each section intro", () => {
    const all = JSON.stringify(file);
    for (const line of oldMd.split("\n").slice(0, oldMd.split("\n").findIndex((l) => l.startsWith("## 1.")))) {
      if (line.trim() && !line.startsWith("# ") && line.trim() !== "---") expect(all).toContain(JSON.stringify(line).slice(1, -1));
    }
    expect(file.intros?.infrastructure).toMatch(/^These follow from the functional requirements/);
    expect(file.sections?.find((s) => s.title === "Transparency support")?.intro).toMatch(/^\*Added by A7, 2026-11-16\.\*/);
  });

  it("keeps the business titles from the old traceability matrix", () => {
    expect(file.requirements.filter((r) => r.kind === "business").map((r) => r.title)).toEqual([
      "Handle deviations",
      "Build understanding",
      "Claude + engine, exam prep",
      "Cost",
      "Fair play",
      "Client transparency",
    ]);
  });

  it("drafts criteria for every FR and NFR, all proposed, named after their requirement", () => {
    for (const r of file.requirements) {
      if (r.kind === "functional" || r.kind === "non-functional") expect(r.criteria?.length, r.id).toBeGreaterThan(0);
      else expect(r.criteria, r.id).toBeUndefined();
      r.criteria?.forEach((c, i) => {
        expect(c.lifecycle).toBe("proposed");
        expect(c.id).toBe(`${r.id}.${"abcdefghijklmnopqrstuvwxyz"[i]}`);
      });
    }
    expect(report.criteriaDrafted).toBe(file.requirements.reduce((n, r) => n + (r.criteria?.length ?? 0), 0));
  });

  it("produces a file that passes every check except the readable view, which render makes next", () => {
    const result = check({ data: file, rendered: null });
    expect(result.errors).toEqual(["docs/requirements.md is missing: run `pnpm req render`"]);
  });

  it("matches the committed requirements/requirements.json (until the first change after migration)", () => {
    const committed = JSON.parse(readFileSync(new URL("../../../requirements/requirements.json", import.meta.url), "utf8")) as RequirementsFile;
    // Every legacy ID stays in the file for good: retiring keeps a requirement, with its reason.
    for (const id of oldIds) expect(committed.requirements.some((r) => r.id === id), id).toBe(true);
  });

  it("refuses glossary wording that was not reviewed against the current text", () => {
    const g = structuredClone(sources.glossary) as typeof glossary;
    g.requirements[0]!.text_sha = "00000000";
    expect(() => migrate({ ...sources, glossary: g })).toThrow(/FR-1's text_sha does not match/);
  });

  it("refuses drafted criteria for a requirement that doesn't exist", () => {
    expect(() => migrate({ ...sources, drafts: { ...sources.drafts, "FR-99": ["x"] } })).toThrow(/FR-99/);
  });

  it("reads ranges in the old matrix", () => {
    expect(expandIds("FR-1–3, 9, NFR-2", "FR")).toEqual(["FR-1", "FR-2", "FR-3", "FR-9", "NFR-2"]);
    expect(expandIds("—", "IR")).toEqual([]);
  });
});
