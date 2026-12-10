import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXIT, exitCode, renderMarkdown, respond, runCli, serialize } from "../src/index.ts";
import { clone, req, sample } from "./helpers.ts";

/** A throwaway repo folder holding requirements/requirements.json (and the rendered view, if asked). */
function repo(file = sample(), withRendered = true): string {
  const root = mkdtempSync(join(tmpdir(), "req-"));
  mkdirSync(join(root, "requirements"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "requirements", "requirements.json"), serialize(file));
  if (withRendered) writeFileSync(join(root, "docs", "requirements.md"), renderMarkdown(file));
  return root;
}

const json = (root: string, ...args: string[]) => {
  const result = runCli([...args, "--json"], root);
  return { code: result.code, body: JSON.parse(result.stdout) as Record<string, unknown> };
};

describe("the response object", () => {
  it("is ok exactly when there are no errors", () => {
    expect(respond("x", 1)).toEqual({ ok: true, command: "x", data: 1, warnings: [], errors: [] });
    expect(respond("x", null, { warnings: ["w"] }).ok).toBe(true);
    expect(respond("x", null, { errors: ["e"] }).ok).toBe(false);
  });

  it("maps to exit codes 0, 1 and 2", () => {
    expect(exitCode(respond("x", null))).toBe(EXIT.ok);
    expect(exitCode(respond("x", null, { errors: ["e"] }))).toBe(EXIT.failed);
    expect(exitCode(respond("x", null, { errors: ["e"] }), true)).toBe(EXIT.usage);
  });

  it("has the same shape for every read command", () => {
    const root = repo();
    for (const args of [["list"], ["show", "FR-1"], ["check"], ["render"]]) {
      const { body } = json(root, ...args);
      expect(Object.keys(body).sort()).toEqual(["command", "data", "errors", "ok", "warnings"]);
      expect(body.command).toBe(args[0]);
    }
  });
});

describe("req CLI", () => {
  it("list: one row per requirement, filtered by kind, lifecycle and group", () => {
    const root = repo();
    expect((json(root, "list").body.data as unknown[]).length).toBe(4);
    const frs = json(root, "list", "--kind", "FR").body.data as Array<{ id: string; name: string; criteria: unknown }>;
    expect(frs).toEqual([
      { id: "FR-1", kind: "functional", name: "Start a game", lifecycle: "accepted", group: "Playing games", criteria: { total: 2, proposed: 1, accepted: 1 } },
    ]);
    expect((json(root, "list", "--group", "playing GAMES").body.data as unknown[]).length).toBe(1);
    expect((json(root, "list", "--lifecycle", "retired").body.data as unknown[]).length).toBe(0);
  });

  it("list: an unknown kind is bad usage (exit 2)", () => {
    const { code, body } = json(repo(), "list", "--kind", "XR");
    expect(code).toBe(2);
    expect(body.errors).toEqual(['unknown kind "XR": use BR, FR, NFR or IR']);
  });

  it("show: the whole requirement, who cites it, and a criterion when asked", () => {
    const root = repo();
    const { body } = json(root, "show", "nfr-1");
    expect(body.data).toMatchObject({ requirement: { id: "NFR-1" }, criterion: null, cited_by: ["IR-1"] });
    expect(json(root, "show", "FR-1.b").body.data).toMatchObject({ requirement: { id: "FR-1" }, criterion: "FR-1.b" });
    const text = runCli(["show", "FR-1.b"], root).stdout;
    expect(text).toContain("→ FR-1.b  [proposed]  A game starts as Black.");
  });

  it("show: an unknown ID is bad usage (exit 2)", () => {
    expect(json(repo(), "show", "FR-99").code).toBe(2);
  });

  it("check: exit 0 when clean, 1 with the problems listed when not", () => {
    expect(json(repo(), "check").code).toBe(0);
    const broken = clone(sample());
    req(broken, "FR-1").sources = ["BR-7"];
    const { code, body } = json(repo(broken), "check");
    expect(code).toBe(1);
    expect(body.ok).toBe(false);
    expect(body.errors).toContain("FR-1: source BR-7 does not exist");
  });

  it("check: prints errors and warnings readably without --json", () => {
    const result = runCli(["check"], repo(sample(), false));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("error: docs/requirements.md is missing: run `pnpm req render`");
    expect(result.stderr).toContain("warning: 1 acceptance criteria");
  });

  it("render: writes docs/requirements.md, then reports it unchanged", () => {
    const root = repo(sample(), false);
    expect(json(root, "render").body.data).toEqual({ path: "docs/requirements.md", changed: true });
    expect(readFileSync(join(root, "docs", "requirements.md"), "utf8")).toBe(renderMarkdown(sample()));
    expect(json(root, "render").body.data).toEqual({ path: "docs/requirements.md", changed: false });
    expect(json(root, "check").code).toBe(0);
  });

  it("render: writes nothing when the file breaks the schema", () => {
    const f = clone(sample()) as unknown as { requirements: unknown[] };
    f.requirements.push({ id: "nope" });
    const root = repo(f as never, false);
    expect(json(root, "render").code).toBe(1);
    expect(existsSync(join(root, "docs", "requirements.md"))).toBe(false);
  });

  it("finds the requirements file from a subfolder", () => {
    const root = repo();
    expect(json(join(root, "docs"), "check").code).toBe(0);
  });

  it("is bad usage (exit 2) for an unknown command, a write command not built yet, or no requirements file", () => {
    expect(json(repo(), "frobnicate").code).toBe(2);
    const { code, body } = json(repo(), "accept", "FR-1");
    expect(code).toBe(2);
    expect(body.errors).toEqual(['"accept" is not built yet (see docs/plan.md section 7)']);
    expect(json(mkdtempSync(join(tmpdir(), "empty-")), "list").code).toBe(2);
  });
});
