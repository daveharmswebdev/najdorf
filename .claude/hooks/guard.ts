/**
 * PreToolUse guard for everyone, the coordinator included.
 *
 *   node .claude/hooks/guard.ts edit   (Edit|Write|NotebookEdit)
 *   node .claude/hooks/guard.ts bash   (Bash)
 *   node .claude/hooks/guard.ts mcp    (the requirements MCP server's write tools)
 *
 * 1. Only `req` writes requirements/requirements.json and docs/requirements.md: no direct edits,
 *    no shell writes (redirects, sed -i, tee, scripts that write files).
 * 2. accept, reject, retire, stamp and signoff are Dave's decisions (D13). Denied to every subagent.
 *    The main session may run one only on Dave's instruction and only in the one exact form the
 *    ask rules in .claude/settings.json match (`pnpm req <op> … --yes`, alone, no shell operators),
 *    so the harness, not the model, always shows Dave the command to approve.
 * 3. Spokes never write requirements, not even through req: they report amends-needed or return
 *    proposals, and the coordinator applies them (docs/plan.md section 8, merge conflicts).
 * 4. A spoke may only edit files its agent owns (.claude/ownership.json), plus scratch files.
 *
 * The shell check reads the command text, so it is a guard rail, not a sandbox: `req check` in CI
 * and review of every diff are the backstops.
 */
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";
import { deny, emit, loadOwnership, log, ownsPath, readStdinJson, repoRelative, REQUIREMENTS_FILES, type Ownership } from "./lib.ts";

const TEMP_ROOTS = [...new Set(["/tmp", "/private/tmp", tmpdir()].map((r) => resolve(r)))];
export const PERSON_ONLY = ["accept", "reject", "retire", "stamp", "signoff"];

export function isScratchPath(abs: string): boolean {
  const p = resolve(abs);
  return TEMP_ROOTS.some((root) => p.startsWith(root + sep));
}

type HookInput = Record<string, unknown> & { agent_type?: string; tool_name?: string; tool_input?: Record<string, unknown> };

const REQ_ONLY = `Requirements change only through req, never by hand or by script: \`pnpm req propose\` or \`pnpm req amend\` (or the requirements MCP tools). Decisions (accept, reject, retire, stamp, signoff) are Dave's (D13).`;

export function guardEdit(input: HookInput, ownership: Ownership): object | null {
  const ti = input.tool_input ?? {};
  const abs = String(ti.file_path ?? ti.notebook_path ?? "");
  const rel = abs ? repoRelative(abs) : null;
  if (rel !== null && REQUIREMENTS_FILES.includes(rel)) {
    log("edit_denied", { agent_type: input.agent_type ?? "coordinator", path: rel, rule: "requirements-files" });
    return deny(`${rel} is written only by req. ${REQ_ONLY}`);
  }

  const agentType = typeof input.agent_type === "string" ? input.agent_type : "";
  if (!agentType) return null; // the coordinator
  const def = ownership.agents[agentType];
  if (!def) return null; // a built-in agent (Explore etc.), not one of our spokes
  if (rel !== null && ownsPath(def.owns, rel)) return null;
  if (rel === null && abs && def.owns.length > 0 && isScratchPath(abs)) return null;

  const reason = `${agentType} may only edit ${def.owns.length ? def.owns.join(", ") : "nothing (read-only)"}; '${rel ?? abs}' is outside that. Report it as a finding with owner set to the right agent or 'coordinator' instead.`;
  log(ownership.edit_scope_mode === "block" ? "edit_denied" : "edit_scope_warning", { agent_type: agentType, agent_id: input.agent_id, path: rel ?? abs });
  if (ownership.edit_scope_mode === "warn") {
    return { hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: `Scope warning: ${reason}` } };
  }
  return deny(reason);
}

/** `req <cmd>` however it is spelled: pnpm req, pnpm -s req, node …/cli.ts, the bin. */
const REQ_CALL = String.raw`(?:\breq\b|packages/requirements/src/cli\.ts)`;
const personOnly = new RegExp(`${REQ_CALL}(?:\\s+-\\S+)*\\s+(${PERSON_ONLY.join("|")})\\b`);
/** The one form the ask rules match: `pnpm req <op> …`, alone, with --yes, nothing a shell would expand or chain. */
const decisionForm = new RegExp(`^pnpm req (?:${PERSON_ONLY.join("|")}) [^;&|\`$()<>\\\n]*--yes\\b[^;&|\`$()<>\\\n]*$`);
const reqWrite = new RegExp(`${REQ_CALL}(?:\\s+-\\S+)*\\s+(propose|amend)\\b`);
const FILES = REQUIREMENTS_FILES.map((f) => f.replace(/[.]/g, "\\.")).join("|");
const shellWrites: RegExp[] = [
  new RegExp(`>>?\\s*['"]?(?:\\S*/)?(?:${FILES})`), // redirect into the file
  new RegExp(`\\btee\\b[^|;&]*(?:${FILES})`),
  new RegExp(`\\b(?:sed|perl|ruby)\\b[^|;&]*\\s-\\S*i[^|;&]*(?:${FILES})`), // in-place edit
  new RegExp(`\\b(?:cp|mv|install|ln)\\b[^|;&]*(?:${FILES})\\s*(?:$|[|;&])`), // file as destination
  new RegExp(`(?:${FILES})[\\s\\S]*\\b(?:writeFile|writeFileSync|appendFile|createWriteStream|open\\([^)]*['"]w)`),
  new RegExp(`\\b(?:writeFile|writeFileSync|appendFile|createWriteStream)\\b[\\s\\S]*(?:${FILES})`),
  new RegExp(`\\bopen\\(\\s*['"][^'"]*(?:${FILES})['"]\\s*,\\s*['"][wax+]`), // Python/Ruby open(path, "w")
];

export function guardBash(input: HookInput, ownership: Ownership): object | null {
  const command = String(input.tool_input?.command ?? "");
  const who = input.agent_type || "coordinator";
  const op = personOnly.exec(command)?.[1];
  if (op) {
    if (input.agent_id || input.agent_type) {
      log("bash_denied", { agent_type: who, rule: "decision-subagent", op });
      return deny(`\`req ${op}\` is Dave's decision. Subagents never run it: report it to the coordinator, who asks Dave.`);
    }
    if (!decisionForm.test(command.trim())) {
      log("bash_denied", { agent_type: who, rule: "decision-form", op });
      return deny(
        `\`req ${op}\` is Dave's decision (D13). Run it only when Dave has asked for it, and only as one command in this exact form, so the harness shows him the prompt: pnpm req ${op} <ID> [options] --yes`,
      );
    }
    log("decision_requested", { op }); // the ask rule now puts the exact command in front of Dave
    return null;
  }
  if (input.agent_type && ownership.agents[input.agent_type] && reqWrite.test(command)) {
    log("bash_denied", { agent_type: who, rule: "spoke-req-write" });
    return deny(`Spokes don't write requirements. Report it in your return instead: an "amends-needed" entry in requirements, or (requirements-agent) the exact proposal in requirement_proposals. The coordinator applies it.`);
  }
  if (shellWrites.some((re) => re.test(command))) {
    log("bash_denied", { agent_type: who, rule: "requirements-files" });
    return deny(`This command looks like it writes ${REQUIREMENTS_FILES.join(" or ")} directly. ${REQ_ONLY}`);
  }
  return null;
}

/** The requirements MCP server's write tools are for the coordinator only. */
export function guardMcp(input: HookInput, ownership: Ownership): object | null {
  if (input.agent_type && ownership.agents[input.agent_type]) {
    log("mcp_denied", { agent_type: input.agent_type, tool: input.tool_name });
    return deny(`Spokes don't write requirements. Put the proposal in your return; the coordinator applies it.`);
  }
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2];
  const handlers: Record<string, (i: HookInput, o: Ownership) => object | null> = { edit: guardEdit, bash: guardBash, mcp: guardMcp };
  const handler = mode ? handlers[mode] : undefined;
  if (!handler) {
    console.error("usage: guard.ts edit|bash|mcp");
    process.exit(2);
  }
  readStdinJson()
    .then((input) => {
      const out = handler(input as HookInput, loadOwnership());
      if (out) emit(out);
    })
    .catch((err: unknown) => {
      console.error(`guard.ts failed: ${(err as Error).stack ?? err}`);
      process.exit(2); // fail closed
    });
}
