import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GENERATED_LINE, legacyIssueLinks, renderMarkdown } from "../src/index.ts";
import { clone, req, sample } from "./helpers.ts";

describe("req render", () => {
  it("says on its first line that the file is generated", () => {
    const md = renderMarkdown(sample());
    expect(md.split("\n")[0]).toBe(GENERATED_LINE);
    expect(GENERATED_LINE).toMatch(/Generated file\. Do not edit\./);
  });

  it("is deterministic", () => {
    expect(renderMarkdown(sample())).toBe(renderMarkdown(clone(sample())));
  });

  it("orders kinds BR, FR, NFR, IR and nests sections under their kind", () => {
    const md = renderMarkdown(sample());
    const at = (s: string) => md.indexOf(s);
    expect(at("## Business requirements")).toBeLessThan(at("## Functional requirements"));
    expect(at("## Functional requirements")).toBeLessThan(at("### Games"));
    expect(at("### Games")).toBeLessThan(at("#### FR-1"));
    expect(at("#### FR-1")).toBeLessThan(at("## Non-functional requirements"));
    expect(at("## Non-functional requirements")).toBeLessThan(at("## Infrastructure requirements"));
  });

  it("shows text, client wording, criteria with their lifecycle, sources and history", () => {
    const md = renderMarkdown(sample());
    expect(md).toContain("The player can start a game.");
    expect(md).toContain("- **Client wording:** “Start a game” (Playing games)");
    expect(md).toContain("- **Not shown to the client:** Internal.");
    expect(md).toContain("  - **FR-1.a** A game starts as White.\n");
    expect(md).toContain("  - **FR-1.b** A game starts as Black. *(proposed)*");
    expect(md).toContain("- **Sources:** [BR-1](#BR-1)");
    expect(md).toContain("- **History:** v1 2026-11-04 accepted");
  });

  it("contains decisions only, never delivery status", () => {
    const md = renderMarkdown(sample()).toLowerCase();
    for (const word of ["in progress", "verified", "not started", "delivery"]) expect(md).not.toContain(word);
  });

  it("generates the traceability table from sources, following them up to business requirements", () => {
    const md = renderMarkdown(sample());
    // IR-1 serves BR-1 through NFR-1.
    expect(md).toContain("| [BR-1](#BR-1) Play | [FR-1](#FR-1) | [NFR-1](#NFR-1) | [IR-1](#IR-1) |");
  });

  it("points issue numbers in legacy text at the old repo, and leaves new text alone", () => {
    const f = clone(sample());
    f.legacy = { repo: "someone/old-repo" };
    req(f, "FR-1").text = "Reports the commit (#58).";
    req(f, "FR-1").history[0]!.legacy = true;
    req(f, "NFR-1").text = "Fixed in (#12).";
    const md = renderMarkdown(f);
    expect(md).toContain("Reports the commit (someone/old-repo#58).");
    expect(md).toContain("Fixed in (#12).");
  });

  it("rewrites only bare issue references", () => {
    expect(legacyIssueLinks("see #84, x#1, a/b#2 and (#3)", "o/r")).toBe("see o/r#84, x#1, a/b#2 and (o/r#3)");
  });

  it("matches the committed docs/requirements.md", () => {
    const root = new URL("../../../", import.meta.url);
    const json = JSON.parse(readFileSync(new URL("requirements/requirements.json", root), "utf8"));
    expect(readFileSync(new URL("docs/requirements.md", root), "utf8")).toBe(renderMarkdown(json));
  });
});
