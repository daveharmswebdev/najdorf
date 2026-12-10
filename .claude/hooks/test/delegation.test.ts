// The delegation contract against a scratch git repo: briefs need accepted criteria, returns need a
// requirements block backed by real tagged tests, and files_changed must match git.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { serialize } from "../../../packages/requirements/src/index.ts";
import { sample } from "../../../packages/requirements/test/helpers.ts";
import { renderBrief, validateBrief, validateReturn, type Brief } from "../delegation.ts";
import type { Ownership } from "../lib.ts";

const ownership: Ownership = {
  edit_scope_mode: "block",
  agents: {
    "core-agent": { kind: "implementation", owns: ["packages/core/**"] },
    reviewer: { kind: "read-only", owns: [] },
    "requirements-agent": { kind: "read-only", owns: [] },
  },
};

let repo = "";
let base = "";
let head = "";
const g = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "hookrepo-"));
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "Test");
  writeFileSync(join(repo, "README.md"), "x\n");
  g("add", ".");
  g("commit", "-q", "-m", "base");
  base = g("rev-parse", "HEAD");
  mkdirSync(join(repo, "packages/core/src"), { recursive: true });
  mkdirSync(join(repo, "packages/core/test"), { recursive: true });
  writeFileSync(join(repo, "packages/core/src/game.ts"), "export const start = () => 'white';\n");
  writeFileSync(join(repo, "packages/core/test/game.test.ts"), `it("[FR-1.a] a game starts as White", () => {});\n`);
  g("add", ".");
  g("commit", "-q", "-m", "head");
  head = g("rev-parse", "HEAD");
  process.env.HOOK_GIT_ROOT = repo;
  const reqPath = join(repo, "requirements.json");
  writeFileSync(reqPath, serialize(sample()));
  process.env.HOOK_REQUIREMENTS_PATH = reqPath;
});

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "hookstate-"));
  process.env.HOOK_LOG_PATH = join(dir, "log.jsonl");
  process.env.HOOK_STATE_PATH = join(dir, "state.json");
  process.env.HOOK_BRIEFS_DIR = join(dir, "briefs");
  mkdirSync(process.env.HOOK_BRIEFS_DIR);
});

const brief = (over: Partial<Brief> = {}): Brief => ({
  brief_id: "001-start-game-r1",
  agent: "core-agent",
  issue: 1,
  base_sha: base,
  scratch_dir: "/tmp/s/001",
  objective: "Start a game as White.",
  criteria: ["FR-1.a"],
  contract: "Nothing yet.",
  scope: ["packages/core/**"],
  negative: ["No dependencies."],
  rubric: ["Tests first."],
  concurrency: null,
  ...over,
});

const success = (over: Record<string, unknown> = {}) => ({
  status: "success",
  agent: "core-agent",
  brief_id: "001-start-game-r1",
  base_sha: base,
  head_sha: head,
  summary: "Games start as White.",
  files_changed: ["packages/core/src/game.ts", "packages/core/test/game.test.ts"],
  tests_run: [{ command: "pnpm test", phase: "gate", result: "pass", summary: "1 passed" }],
  requirements: [{ criterion: "FR-1.a", effect: "implements", evidence: ["[FR-1.a] a game starts as White"] }],
  contract_gaps: [],
  brief_defects: [],
  findings: [],
  ...over,
});

const saveBrief = (b: Brief) => writeFileSync(join(process.env.HOOK_BRIEFS_DIR!, `${b.brief_id}.json`), JSON.stringify(b));

describe("briefs", () => {
  it("accepts a brief whose criteria are accepted", () => {
    expect(validateBrief(brief(), null, ownership)).toEqual([]);
  });

  it("refuses an implementation round on a criterion that is not yet accepted (D2)", () => {
    const msg = "/criteria/0: FR-1.b is proposed; Dave must accept it before an implementation round works on it";
    expect(validateBrief(brief({ criteria: ["FR-1.b"] }), null, ownership)).toEqual([msg]);
    expect(validateBrief(brief({ criteria: ["FR-1"] }), null, ownership)).toEqual([msg]);
  });

  it("lets a read-only round name a proposed criterion (review, research, drafting)", () => {
    expect(validateBrief(brief({ agent: "reviewer", scope: [], criteria: ["FR-1.b"] }), null, ownership)).toEqual([]);
  });

  it("refuses unknown criteria", () => {
    expect(validateBrief(brief({ criteria: ["FR-9.a", "FR-1.z"] }), null, ownership)).toEqual([
      "/criteria/0: FR-9.a is not a requirement in requirements/requirements.json",
      "/criteria/1: FR-1.z is not a criterion of FR-1",
    ]);
  });

  it("renders each criterion verbatim, and asks for the requirements block", () => {
    const text = renderBrief(brief({ criteria: ["FR-1"] }), "0".repeat(64), ownership);
    expect(text).toContain("- **FR-1.a** A game starts as White.");
    expect(text).toContain("- **FR-1.b** A game starts as Black.");
    expect(text).toContain('"criterion": "FR-1.a"');
  });
});

describe("returns", () => {
  it("accepts a success whose evidence is a real tagged test at head", () => {
    saveBrief(brief());
    expect(validateReturn(success(), "core-agent", ownership)).toEqual([]);
  });

  it("needs the requirements block on a success", () => {
    const { requirements: _, ...rest } = success();
    expect(validateReturn(rest, "core-agent", ownership).join("\n")).toMatch(/requirements/);
  });

  it("refuses evidence without the tag, or a test that isn't in the commit", () => {
    const errors = validateReturn(
      success({ requirements: [{ criterion: "FR-1.a", effect: "implements", evidence: ["starts as White", "[FR-1.a] a test nobody wrote"] }] }),
      "core-agent",
      ownership,
    );
    expect(errors).toEqual([
      "/requirements/0/evidence/0: a test that proves FR-1.a has [FR-1.a] in its name",
      `/requirements/0/evidence/1: no test file at ${head} contains "[FR-1.a] a test nobody wrote"`,
    ]);
  });

  it("refuses implements without evidence, and amends-needed or none without a note", () => {
    const errors = validateReturn(
      success({
        requirements: [
          { criterion: "FR-1.a", effect: "fixes", evidence: [] },
          { criterion: "FR-1.b", effect: "amends-needed", evidence: [] },
        ],
      }),
      "core-agent",
      ownership,
    );
    expect(errors).toContain('/requirements/0: "fixes" needs evidence: the names of the tests that prove FR-1.a');
    expect(errors).toContain('/requirements/1: "amends-needed" needs a note (what the promise should say instead)');
  });

  it("refuses a criterion that doesn't exist", () => {
    expect(validateReturn(success({ requirements: [{ criterion: "FR-7.a", effect: "none", evidence: [], note: "x" }] }), "core-agent", ownership)).toContain(
      "/requirements/0: FR-7.a is not a requirement in requirements/requirements.json",
    );
  });

  it("needs an answer for every criterion the brief named", () => {
    saveBrief(brief({ criteria: ["FR-1.a", "NFR-1.a"] }));
    expect(validateReturn(success(), "core-agent", ownership)).toEqual(["/requirements: the brief names NFR-1.a; report it (implements, fixes, amends-needed or none)"]);
  });

  it("checks files_changed against git, both ways", () => {
    const errors = validateReturn(success({ files_changed: ["packages/core/src/game.ts", "packages/core/src/other.ts"] }), "core-agent", ownership);
    expect(errors).toEqual([
      "/files_changed: git shows changes not listed: packages/core/test/game.test.ts",
      "/files_changed: listed but not changed between base and head: packages/core/src/other.ts",
    ]);
  });

  it("refuses a base_sha that differs from the brief's", () => {
    saveBrief(brief({ base_sha: head }));
    expect(validateReturn(success(), "core-agent", ownership)).toContain(`/base_sha: '${base}' is not the brief's base commit '${head}'`);
  });

  it("read-only agents can't claim to implement; requirements-agent must return proposals", () => {
    const ro = { head_sha: null, files_changed: [], agent: "reviewer" };
    expect(validateReturn(success({ ...ro }), "reviewer", ownership)).toContain(`/requirements/0: a read-only agent can't implement or fix; use "none" or "amends-needed"`);
    const ra = { ...ro, agent: "requirements-agent", requirements: [] };
    expect(validateReturn(success(ra), "requirements-agent", ownership)).toEqual(["/requirement_proposals: a requirements-agent success returns at least one proposal"]);
    const proposals = [{ tool: "req_propose", arguments: { kind: "FR" }, why: "From the interview." }];
    expect(validateReturn(success({ ...ra, requirement_proposals: proposals }), "requirements-agent", ownership)).toEqual([]);
    expect(validateReturn(success({ ...ro, requirements: [], requirement_proposals: proposals }), "reviewer", ownership)).toContain(
      "/requirement_proposals: only requirements-agent drafts requirements; report amends-needed in requirements instead",
    );
  });
});
