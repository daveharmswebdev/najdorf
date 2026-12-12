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

  const sub = (command: string, extra: Record<string, string>) => guardBash({ tool_input: { command }, ...extra }, ownership);

  it("denies every decision command to every subagent, in any form, --yes included (D13)", () => {
    for (const command of [
      "pnpm req accept FR-3 --yes",
      "pnpm req accept FR-3",
      "pnpm -s req reject FR-3 --reason x",
      "node --no-warnings packages/requirements/src/cli.ts signoff FR-1.a --note x --yes",
    ]) {
      expect(denied(sub(command, { agent_type: "core-agent", agent_id: "a1" })), command).toBe(true);
      expect(denied(sub(command, { agent_id: "a2" })), `${command} (built-in subagent)`).toBe(true);
      expect(reason(sub(command, { agent_id: "a2" }))).toMatch(/Subagents never run it/);
    }
  });

  it("lets the main session run a decision only in the one form the ask rules match (D13)", () => {
    for (const command of [
      "pnpm req accept NFR-18 --yes",
      "pnpm req accept NFR-18 --yes --wording-ok",
      'pnpm req reject FR-3 --reason "not needed" --yes',
      "pnpm req retire IR-1 --reason x --yes",
      "pnpm req stamp FR-1 --group G --label L --yes",
      "pnpm req signoff FR-1.a --note x --yes",
    ]) {
      expect(bash(command), command).toBeNull();
    }
  });

  it("denies the main session any other spelling, so the approval prompt can't be skipped", () => {
    for (const command of [
      "pnpm req accept FR-3", // no --yes
      "pnpm -s req accept FR-3 --yes", // the ask rule wouldn't match
      "node --no-warnings packages/requirements/src/cli.ts accept FR-3 --yes",
      "cd /x && pnpm req accept FR-3 --yes", // chained
      "pnpm req accept FR-3 --yes; echo done",
      "pnpm req accept FR-3 --yes | cat",
      "pnpm req accept $(cat ids) --yes", // substitution
      "pnpm req accept `cat ids` --yes",
      "pnpm req accept FR-3 --yesterday",
    ]) {
      expect(denied(bash(command)), command).toBe(true);
      expect(reason(bash(command))).toMatch(/exact form/);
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
