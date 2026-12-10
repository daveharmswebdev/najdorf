import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { guardBash, guardEdit, guardMcp } from "../guard.ts";
import { REPO_ROOT, type Ownership } from "../lib.ts";

const ownership: Ownership = {
  edit_scope_mode: "block",
  agents: {
    "core-agent": { kind: "implementation", owns: ["packages/core/**"] },
    reviewer: { kind: "read-only", owns: [] },
    "requirements-agent": { kind: "read-only", owns: [] },
  },
};

beforeEach(() => {
  process.env.HOOK_LOG_PATH = join(mkdtempSync(join(tmpdir(), "hooklog-")), "log.jsonl");
});

const denied = (out: object | null) =>
  (out as { hookSpecificOutput?: { permissionDecision?: string } } | null)?.hookSpecificOutput?.permissionDecision === "deny";
const reason = (out: object | null) => (out as { hookSpecificOutput: { permissionDecisionReason: string } }).hookSpecificOutput.permissionDecisionReason;

describe("guard: edits", () => {
  it("denies everyone, the coordinator too, a direct edit of the requirements files", () => {
    for (const path of ["requirements/requirements.json", "docs/requirements.md"]) {
      const out = guardEdit({ tool_input: { file_path: join(REPO_ROOT, path) } }, ownership);
      expect(denied(out), path).toBe(true);
      expect(reason(out)).toMatch(/written only by req/);
      expect(denied(guardEdit({ agent_type: "core-agent", tool_input: { file_path: join(REPO_ROOT, path) } }, ownership))).toBe(true);
    }
  });

  it("lets the coordinator edit anything else", () => {
    expect(guardEdit({ tool_input: { file_path: join(REPO_ROOT, "docs/plan.md") } }, ownership)).toBeNull();
  });

  it("keeps a spoke inside its ownership, plus scratch files", () => {
    expect(guardEdit({ agent_type: "core-agent", tool_input: { file_path: join(REPO_ROOT, "packages/core/src/a.ts") } }, ownership)).toBeNull();
    expect(denied(guardEdit({ agent_type: "core-agent", tool_input: { file_path: join(REPO_ROOT, "CLAUDE.md") } }, ownership))).toBe(true);
    expect(guardEdit({ agent_type: "core-agent", tool_input: { file_path: "/tmp/scratch/x.txt" } }, ownership)).toBeNull();
    expect(denied(guardEdit({ agent_type: "reviewer", tool_input: { file_path: "/tmp/scratch/x.txt" } }, ownership))).toBe(true);
  });
});

describe("guard: shell", () => {
  const bash = (command: string, agent_type?: string) => guardBash({ tool_input: { command }, ...(agent_type ? { agent_type } : {}) }, ownership);

  it("denies every person-only req command, however it is spelled, to everyone", () => {
    for (const command of [
      "pnpm req accept FR-3",
      "pnpm -s req reject FR-3 --reason x",
      "pnpm req retire FR-3 --reason x",
      "pnpm req stamp FR-3",
      "pnpm req signoff FR-12.b --note x",
      "node --no-warnings packages/requirements/src/cli.ts accept FR-3",
      "cd /x && pnpm req --json accept FR-3",
    ]) {
      expect(denied(bash(command)), command).toBe(true);
      expect(reason(bash(command))).toMatch(/only Dave runs it/);
      expect(denied(bash(command, "core-agent")), command).toBe(true);
    }
  });

  it("allows reading and drafting for the coordinator", () => {
    for (const command of [
      "pnpm req list --kind FR",
      "pnpm req show FR-3",
      "pnpm req check",
      "pnpm req render",
      "pnpm req propose --kind FR --text x",
      "pnpm req amend FR-3 --text y",
      "cat requirements/requirements.json",
      "git diff docs/requirements.md",
      "grep accepted docs/requirements.md",
    ]) {
      expect(bash(command), command).toBeNull();
    }
  });

  it("denies spokes even the drafting commands: they return proposals instead", () => {
    expect(denied(bash("pnpm req propose --kind FR --text x", "requirements-agent"))).toBe(true);
    expect(denied(bash("pnpm req amend FR-3 --text x", "core-agent"))).toBe(true);
    expect(bash("pnpm req show FR-3", "core-agent")).toBeNull();
  });

  it("denies shell writes to the requirements files", () => {
    for (const command of [
      "echo '{}' > requirements/requirements.json",
      "cat x >> docs/requirements.md",
      "sed -i '' 's/a/b/' requirements/requirements.json",
      "perl -pi -e 's/a/b/' docs/requirements.md",
      "jq . x.json | tee requirements/requirements.json",
      "cp /tmp/x.json requirements/requirements.json",
      `node -e 'const fs=require("fs");fs.writeFileSync("requirements/requirements.json","{}")'`,
      `python3 -c "open('docs/requirements.md','w').write('x')"`,
    ]) {
      expect(denied(bash(command)), command).toBe(true);
    }
  });
});

describe("guard: MCP write tools", () => {
  it("are for the coordinator only", () => {
    expect(guardMcp({ tool_name: "mcp__requirements__req_propose" }, ownership)).toBeNull();
    expect(denied(guardMcp({ tool_name: "mcp__requirements__req_propose", agent_type: "requirements-agent" }, ownership))).toBe(true);
  });
});
