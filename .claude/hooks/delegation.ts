/**
 * The delegation contract, enforced by code. Adapted from chess-tutor; briefs and returns now
 * name acceptance criteria, and returns carry the requirements response object.
 *
 *   node .claude/hooks/delegation.ts render-brief <brief.json> [--out <prompt.md>]
 *   node .claude/hooks/delegation.ts validate-brief <brief.json>
 *   node .claude/hooks/delegation.ts validate-return --agent <name> <file>
 *
 * Hook modes (JSON on stdin, wired in .claude/settings.json):
 *   pre-agent      PreToolUse  Agent             a spoke dispatch must carry a rendered, valid, unchanged brief
 *   post-agent     PostToolUse Agent             log the result; tell the coordinator the contract status
 *   pre-handback   PreToolUse  SubagentHandback  validate a spoke's handed-back report; deny an invalid one
 *   subagent-stop  SubagentStop                  validate a report written as closing text; block an invalid one
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { RequirementsFile } from "../../packages/requirements/src/index.ts";
import { EVIDENCE_PATHS } from "../scripts/unproven.ts";
import {
  briefsDir,
  bumpRetries,
  CLAUDE_DIR,
  emit,
  expandCriteria,
  extractJsonBlock,
  git,
  loadOwnership,
  loadRequirements,
  log,
  MAX_RETURN_RETRIES,
  ownsPath,
  readLog,
  readStdinJson,
  schemaErrors,
  scopeWithin,
  type Ownership,
} from "./lib.ts";

export interface Brief {
  brief_id: string;
  agent: string;
  issue: number | null;
  base_sha: string;
  scratch_dir: string;
  objective: string;
  criteria: string[];
  contract: string;
  scope: string[];
  negative: string[];
  rubric: string[];
  concurrency: string | null;
  round?: number;
  /** Repo paths inlined verbatim from git at base_sha when the brief is rendered. */
  contract_files?: string[];
}

interface CriterionEffect {
  criterion: string;
  effect: "implements" | "fixes" | "amends-needed" | "none";
  evidence: string[];
  note?: string;
}

/** Placeholder text left by .claude/scripts/new-brief.ts; a brief carrying it is not finished. */
const PLACEHOLDER = /\bTODO\b/;
const MARKER = /<!-- brief_id: (\S+) sha256: ([0-9a-f]{64}) -->/;

// ---------- briefs ----------

export function validateBrief(data: unknown, fileName: string | null, ownership: Ownership, requirements: RequirementsFile = loadRequirements()): string[] {
  const errors = schemaErrors("brief.schema.json", data);
  if (errors.length) return errors;
  const b = data as Brief;
  if (fileName && basename(fileName, ".json") !== b.brief_id) {
    errors.push(`/brief_id: '${b.brief_id}' does not match the file name '${basename(fileName)}'`);
  }
  const def = ownership.agents[b.agent];
  if (!def) return [...errors, `/agent: '${b.agent}' is not an agent in .claude/ownership.json`];
  if (def.kind === "read-only" && b.scope.length) errors.push(`/scope: ${b.agent} is read-only; scope must be []`);
  b.scope.forEach((s, i) => {
    if (!scopeWithin(def.owns, s)) errors.push(`/scope/${i}: '${s}' is outside ${b.agent}'s ownership (${def.owns.join(", ")})`);
  });

  // D2: no code before the promise. Every criterion an implementation round works on is accepted.
  b.criteria.forEach((id, i) => {
    try {
      const criteria = expandCriteria(requirements, id);
      if (!criteria.length) errors.push(`/criteria/${i}: ${id} has no live acceptance criteria`);
      if (def.kind === "implementation") {
        const r = criteria[0]?.requirement ?? requirements.requirements.find((x) => x.id === id.split(".")[0]);
        if (r && r.lifecycle !== "accepted") errors.push(`/criteria/${i}: ${r.id} is ${r.lifecycle}, not accepted; no code before the promise`);
        for (const c of criteria) {
          if (c.lifecycle !== "accepted") errors.push(`/criteria/${i}: ${c.id} is ${c.lifecycle}; Dave must accept it before an implementation round works on it`);
        }
      }
    } catch (e) {
      errors.push(`/criteria/${i}: ${(e as Error).message}`);
    }
  });

  let baseOk = true;
  try {
    git(["cat-file", "-e", `${b.base_sha}^{commit}`]);
  } catch {
    baseOk = false;
    errors.push(`/base_sha: '${b.base_sha}' is not a commit in this repository`);
  }
  if (baseOk) {
    (b.contract_files ?? []).forEach((f, i) => {
      try {
        git(["cat-file", "-e", `${b.base_sha}:${f}`]);
      } catch {
        errors.push(`/contract_files/${i}: '${f}' does not exist at ${b.base_sha}`);
      }
    });
  }
  const texts: [string, string][] = [
    ["objective", b.objective],
    ["contract", b.contract],
    ...b.rubric.map((r, i): [string, string] => [`rubric/${i}`, r]),
    ...b.negative.map((n, i): [string, string] => [`negative/${i}`, n]),
  ];
  for (const [where, text] of texts) if (PLACEHOLDER.test(text)) errors.push(`/${where}: still contains a TODO placeholder`);
  return errors;
}

/** The contract files, verbatim at base_sha (fixed content, so the brief hash still pins them). */
function renderContractFiles(b: Brief): string {
  const files = b.contract_files ?? [];
  if (!files.length) return "";
  const blocks = files.map((f) => {
    const ext = f.split(".").pop() ?? "";
    return `### \`${f}\` at \`${b.base_sha}\`\n\n\`\`\`\`${ext}\n${git(["show", `${b.base_sha}:${f}`]).replace(/\n$/, "")}\n\`\`\`\``;
  });
  return `\n\n### Contract files (verbatim)\n\n${blocks.join("\n\n")}`;
}

/** Each named criterion with its exact text and the requirement it belongs to. */
function renderCriteria(b: Brief, requirements: RequirementsFile): string {
  if (!b.criteria.length) return "None: this round serves no acceptance criterion (a chore, research or review).";
  const seen = new Set<string>();
  const byRequirement = new Map<string, { text: string; lines: string[] }>();
  for (const id of b.criteria) {
    for (const c of expandCriteria(requirements, id)) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const r = c.requirement;
      const group = byRequirement.get(r.id) ?? { text: r.text.replace(/\s*\*(?:Added|Amended)[^*]*\*\s*/g, " ").trim(), lines: [] };
      group.lines.push(`- **${c.id}** ${c.text}`);
      byRequirement.set(r.id, group);
    }
  }
  const lines = [...byRequirement].map(([id, g]) => `**${id}**: ${g.text}\n\n${g.lines.join("\n")}`);
  return `${lines.join("\n\n")}\n\nTests prove criteria by name: every test that proves one has \`[<criterion ID>]\` in its name, e.g. \`it("[${[...seen][0]}] …")\`. Report each criterion above in your return's \`requirements\` block.`;
}

type JsonSchema = { properties: Record<string, { enum?: string[] } & Record<string, unknown>>; $defs: Record<string, { properties: Record<string, { enum?: string[] }> }> };

/**
 * A filled-in return for this agent, with every allowed value taken from the schema and
 * ownership.json, so the spoke does not have to guess enum spellings or owner names.
 */
export function renderReturnTemplate(b: Brief, ownership: Ownership, requirements: RequirementsFile): string {
  const schema = JSON.parse(readFileSync(join(CLAUDE_DIR, "schemas", "return.schema.json"), "utf8")) as JsonSchema;
  const readOnly = ownership.agents[b.agent]?.kind === "read-only";
  const testsRun = schema.properties.tests_run as { items: { properties: Record<string, { enum?: string[] }> } };
  const enumOf = (xs: string[] | undefined) => (xs ?? []).map((x) => `"${x}"`).join(" | ");
  const owners = [...Object.keys(ownership.agents), "coordinator"];
  const first = b.criteria.length ? (expandCriteria(requirements, b.criteria[0]!)[0]?.id ?? "FR-1.a") : "FR-1.a";
  const example: Record<string, unknown> = {
    status: "success",
    agent: b.agent,
    brief_id: b.brief_id,
    base_sha: "<git rev-parse HEAD before you changed anything>",
    head_sha: readOnly ? null : "<the commit holding your work>",
    summary: "<one paragraph: what was actually produced>",
    files_changed: readOnly ? [] : ["<every file you changed>"],
    tests_run: [
      ...(readOnly ? [] : [{ command: "<test command>", phase: "red", result: "fail", summary: "<the failing assertion>" }]),
      { command: "pnpm test && pnpm typecheck", phase: "gate", result: "pass", summary: "<N passed; exit 0>" },
    ],
    requirements: readOnly
      ? []
      : [{ criterion: first, effect: "implements", evidence: [`[${first}] <the full test name>`] }],
    contract_gaps: [],
    brief_defects: [],
    findings: [{ severity: "minor", owner: owners[0], file: "<path>", line: 1, summary: "<the defect>", evidence: "<command output or code quote>" }],
  };
  if (b.agent === "requirements-agent") {
    example.requirement_proposals = [
      { tool: "req_propose", arguments: { kind: "FR", text: "<the promise>", sources: ["BR-1"], criteria: ["<one testable criterion>"], group: "<dashboard group>", label: "<client wording>" }, why: "<where this comes from; duplicates and conflicts checked>" },
    ];
  }
  const effects = schema.$defs.criterion_effect?.properties.effect?.enum;
  return `Exactly one fenced \`\`\`json block matching \`.claude/schemas/return.schema.json\`, with \`"brief_id": "${b.brief_id}"\` and \`"base_sha"\` set to the commit you started from. Nothing outside the block. A hook validates it and will send back errors to fix.

Shape of a success (replace every <...>; use [] for empty lists, never omit a field):

\`\`\`json
${JSON.stringify(example, null, 2)}
\`\`\`

Allowed values (exact spelling):
- tests_run[].phase: ${enumOf(testsRun.items.properties.phase?.enum)}; tests_run[].result: ${enumOf(testsRun.items.properties.result?.enum)}. Each entry has exactly command, phase, result, summary.
- requirements[]: one entry per criterion in this brief and any other you touched. effect: ${enumOf(effects)}. "implements" and "fixes" need evidence: full test names, each containing [<criterion>], that exist in your commit. "amends-needed" and "none" need a note and no evidence.
- findings[].severity: ${enumOf(schema.$defs.finding?.properties.severity?.enum)}; findings[].owner: ${enumOf(owners)}. Each finding needs severity, owner, summary, evidence; file and line are optional.
- On failure instead: status "failure", failure_type ${enumOf(schema.properties.failure_type?.enum)}, plus retryable, attempted, alternatives, findings (and no head_sha/files_changed/tests_run requirement).${
    b.agent === "requirements-agent" ? "\n- requirement_proposals[]: tool \"req_propose\" or \"req_amend\", arguments exactly as that MCP tool takes them, and why. You never write requirements yourself." : ""
  }`;
}

export function renderBrief(b: Brief, sha256: string, ownership: Ownership = loadOwnership(), requirements: RequirementsFile = loadRequirements()): string {
  const list = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");
  return `<!-- brief_id: ${b.brief_id} sha256: ${sha256} -->
# Brief ${b.brief_id}${b.round ? ` (round ${b.round})` : ""} for ${b.agent}

Follow your preloaded spoke-protocol skill. You have no memory of earlier work: everything you need is below or in the repository.

**Issue:** ${b.issue ? `#${b.issue}` : "none"}  ·  **Base commit:** \`${b.base_sha}\`  ·  **Scratch dir:** \`${b.scratch_dir}\`

## Objective
${b.objective}

## Acceptance criteria (the promises this round serves, verbatim)
${renderCriteria(b, requirements)}

## Contract (interfaces and facts you can rely on)
${b.contract}${renderContractFiles(b)}

## Scope (the only paths you may change)
${b.scope.length ? list(b.scope) : "- none: you are read-only"}

## Out of scope
${list(b.negative)}

## Rubric (how your work is judged)
${list(b.rubric)}

## Concurrency
${b.concurrency ?? "Nothing else is running."}

## Your final message
${renderReturnTemplate(b, ownership, requirements)}
`;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// ---------- returns ----------

function loadBrief(briefId: string): Brief | null {
  const file = join(briefsDir(), `${briefId}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Brief) : null;
}

/** Schema plus the rules a schema can't express. */
export function validateReturn(data: unknown, agentType: string | null, ownership: Ownership, requirements: RequirementsFile = loadRequirements()): string[] {
  const errors = schemaErrors("return.schema.json", data);
  if (errors.length || typeof data !== "object" || data === null) return errors;
  const r = data as Record<string, unknown> & {
    status: string;
    agent: string;
    brief_id: string;
    base_sha: string;
    files_changed?: string[];
    head_sha?: string | null;
    tests_run?: { phase: string; result: string }[];
    requirements?: CriterionEffect[];
    requirement_proposals?: unknown[];
    findings: { owner: string }[];
  };

  if (agentType && r.agent !== agentType) errors.push(`/agent: the return says '${r.agent}' but it came from '${agentType}'`);
  const known = new Set([...Object.keys(ownership.agents), "coordinator"]);
  r.findings.forEach((f, i) => {
    if (!known.has(f.owner)) errors.push(`/findings/${i}/owner: '${f.owner}' is not an agent in ownership.json or 'coordinator'`);
  });
  if (r.requirement_proposals?.length && r.agent !== "requirements-agent") {
    errors.push("/requirement_proposals: only requirements-agent drafts requirements; report amends-needed in requirements instead");
  }

  const def = ownership.agents[r.agent];
  if (!def || r.status !== "success") return errors;
  const brief = loadBrief(r.brief_id);
  if (brief && brief.base_sha && !r.base_sha.startsWith(brief.base_sha) && !brief.base_sha.startsWith(r.base_sha)) {
    errors.push(`/base_sha: '${r.base_sha}' is not the brief's base commit '${brief.base_sha}'`);
  }

  if (def.kind === "read-only") {
    if (r.files_changed?.length) errors.push("/files_changed: a read-only agent must not change files");
    if (r.head_sha) errors.push("/head_sha: a read-only agent has no commit; use null");
    if (r.agent === "requirements-agent" && !r.requirement_proposals?.length) {
      errors.push("/requirement_proposals: a requirements-agent success returns at least one proposal");
    }
  } else {
    if (!r.head_sha) errors.push("/head_sha: an implementation success must commit its work and give the commit sha");
    if (!r.files_changed?.length) errors.push("/files_changed: an implementation success with no changed files is not a deliverable");
    (r.files_changed ?? []).forEach((f, i) => {
      if (!ownsPath(def.owns, f)) errors.push(`/files_changed/${i}: '${f}' is outside ${r.agent}'s ownership`);
    });
    const gate = (r.tests_run ?? []).filter((t) => t.phase === "gate");
    if (!gate.length) errors.push("/tests_run: an implementation success needs at least one phase 'gate' check");
    if (gate.some((t) => t.result === "fail")) errors.push("/tests_run: a 'gate' check failed, so this is not a success");
    if (r.head_sha) errors.push(...diffErrors(r.base_sha, r.head_sha, r.files_changed ?? []));
  }
  errors.push(...requirementsBlockErrors(r.requirements ?? [], def.kind, r.head_sha ?? null, brief, requirements));
  return errors;
}

/** files_changed must be exactly what git says changed between base and head. */
function diffErrors(base: string, head: string, claimed: string[]): string[] {
  let actual: string[];
  try {
    actual = git(["diff", "--name-only", `${base}..${head}`]).split("\n").filter(Boolean);
  } catch {
    return [`/head_sha: '${head}' (or base '${base}') is not a commit in this repository; commit your work and report its sha`];
  }
  const missing = actual.filter((f) => !claimed.includes(f));
  const extra = claimed.filter((f) => !actual.includes(f));
  const errors: string[] = [];
  if (missing.length) errors.push(`/files_changed: git shows changes not listed: ${missing.join(", ")}`);
  if (extra.length) errors.push(`/files_changed: listed but not changed between base and head: ${extra.join(", ")}`);
  return errors;
}

/** The requirements response object: real criteria, real tagged tests at head, every brief criterion answered. */
function requirementsBlockErrors(
  block: CriterionEffect[],
  kind: "implementation" | "read-only",
  head: string | null,
  brief: Brief | null,
  requirements: RequirementsFile,
): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  block.forEach((e, i) => {
    const where = `/requirements/${i}`;
    if (seen.has(e.criterion)) errors.push(`${where}: ${e.criterion} is listed twice`);
    seen.add(e.criterion);
    try {
      expandCriteria(requirements, e.criterion);
    } catch (err) {
      errors.push(`${where}: ${(err as Error).message}`);
      return;
    }
    const proves = e.effect === "implements" || e.effect === "fixes";
    if (proves) {
      if (kind === "read-only") errors.push(`${where}: a read-only agent can't implement or fix; use "none" or "amends-needed"`);
      if (!e.evidence.length) errors.push(`${where}: "${e.effect}" needs evidence: the names of the tests that prove ${e.criterion}`);
      e.evidence.forEach((name, j) => {
        if (!name.includes(`[${e.criterion}]`)) errors.push(`${where}/evidence/${j}: a test that proves ${e.criterion} has [${e.criterion}] in its name`);
        else if (head && !testExists(head, name)) errors.push(`${where}/evidence/${j}: no test file at ${head} contains "${name}"`);
      });
    } else {
      if (e.evidence.length) errors.push(`${where}: "${e.effect}" carries no evidence; explain in note`);
      if (!e.note) errors.push(`${where}: "${e.effect}" needs a note (${e.effect === "amends-needed" ? "what the promise should say instead" : "why it was not touched"})`);
    }
  });
  if (brief) {
    for (const id of brief.criteria) {
      let ids: string[] = [];
      try {
        ids = expandCriteria(requirements, id).map((c) => c.id);
      } catch {
        continue; // reported when the brief was validated
      }
      for (const cid of ids) if (!seen.has(cid)) errors.push(`/requirements: the brief names ${cid}; report it (implements, fixes, amends-needed or none)`);
    }
  }
  return errors;
}

/** A test file at `head` contains this test name (the tag and the rest, verbatim). */
function testExists(head: string, name: string): boolean {
  const title = name.replace(/^.*?(\[[A-Z]+-\d+\.[a-z]\])/, "$1"); // allow a describe prefix in the reported name
  try {
    return git(["grep", "-l", "-F", "-e", title, head, "--", ...EVIDENCE_PATHS]).length > 0;
  } catch {
    return false;
  }
}

// ---------- hook handlers ----------

type HookInput = Record<string, unknown> & {
  agent_id?: string;
  agent_type?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: Record<string, unknown>;
  last_assistant_message?: string;
};

export function preAgent(input: HookInput, ownership: Ownership): object | null {
  const ti = input.tool_input ?? {};
  const type = String(ti.subagent_type ?? "");
  const def = ownership.agents[type];
  const deny = (reason: string) => {
    log("dispatch_denied", { subagent_type: type, reason });
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
  };
  if (!def) {
    log("dispatch", { subagent_type: type || "general-purpose", description: ti.description, spoke: false });
    return null; // not one of our spokes: no contract applies
  }
  const prompt = String(ti.prompt ?? "");
  const m = MARKER.exec(prompt);
  if (!m) return deny(`Dispatch to ${type} needs a rendered brief. Write .claude/orchestration/briefs/<id>.json and run: node --no-warnings .claude/hooks/delegation.ts render-brief <file>`);
  const [, briefId, hash] = m;
  const file = join(briefsDir(), `${briefId}.json`);
  if (!existsSync(file)) return deny(`Brief file ${file} does not exist.`);
  const text = readFileSync(file, "utf8");
  if (sha256(text) !== hash) return deny(`Brief ${briefId} changed after it was rendered. Re-render it.`);
  const brief = JSON.parse(text) as Brief;
  const errors = validateBrief(brief, file, ownership);
  if (errors.length) return deny(`Brief ${briefId} is invalid:\n- ${errors.join("\n- ")}`);
  if (brief.agent !== type) return deny(`Brief ${briefId} is for ${brief.agent}, but subagent_type is ${type}.`);
  if (def.kind === "implementation" && ti.isolation !== "worktree") return deny(`Implementation spoke ${type} must run with isolation: "worktree".`);
  log("dispatch", { subagent_type: type, brief_id: briefId, base_sha: brief.base_sha, criteria: brief.criteria, spoke: true });
  return null;
}

export function postAgent(input: HookInput, ownership: Ownership): object | null {
  const ti = input.tool_input ?? {};
  const tr = input.tool_response ?? {};
  const type = String(ti.subagent_type ?? "");
  const agentId = typeof tr.agentId === "string" ? tr.agentId : undefined;
  const briefId = MARKER.exec(String(ti.prompt ?? ""))?.[1];
  const entry = {
    subagent_type: type || "general-purpose",
    brief_id: briefId,
    agent_id: agentId,
    status: tr.status,
    total_tokens: tr.totalTokens,
    duration_ms: tr.totalDurationMs,
    tool_uses: tr.totalToolUseCount,
  };
  if (!ownership.agents[type]) {
    log("agent_complete", entry);
    return null;
  }
  if (tr.status === "async_launched") {
    log("agent_complete", { ...entry, contract: "pending" });
    const note = `Contract: ${type} (brief ${briefId}) was launched in the background, so there is no return to check yet. When it hands back, pre-handback or subagent-stop logs the verdict (return_valid / return_invalid / contract_failed) for agent ${agentId} in .claude/orchestration/log.jsonl; read it there before using the return.`;
    return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: note } };
  }
  const verdict = [...readLog()].reverse().find((e) => e.agent_id === agentId && ["return_valid", "return_invalid", "contract_failed"].includes(String(e.event)));
  const contract = verdict ? String(verdict.event) : "unchecked";
  log("agent_complete", { ...entry, contract });
  const note =
    contract === "return_valid"
      ? `Contract: the return of ${type} (brief ${briefId}) passed validation, including its requirements block and files_changed against git. Still verify: re-run the gate yourself and read the tests named as evidence.`
      : `Contract: the return of ${type} (brief ${briefId}) is ${contract.toUpperCase()}. Treat this round as failed (malformed-return); do not use any part of it.`;
  return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: note } };
}

function checkReturn(message: string, agentType: string, ownership: Ownership): string[] {
  const { data, errors } = extractJsonBlock(message);
  return errors.length ? errors : validateReturn(data, agentType, ownership);
}

function retryOrGiveUp(agentId: string, agentType: string, errors: string[]): { retry: boolean; text: string } {
  const n = bumpRetries(agentId);
  if (n > MAX_RETURN_RETRIES) {
    log("contract_failed", { agent_id: agentId, agent_type: agentType, attempts: n, errors });
    return { retry: false, text: "" };
  }
  log("return_invalid", { agent_id: agentId, agent_type: agentType, attempt: n, errors });
  return {
    retry: true,
    text: `Your return does not satisfy .claude/schemas/return.schema.json (attempt ${n} of ${MAX_RETURN_RETRIES}). Fix these and send it again, as exactly one fenced \`\`\`json block:\n- ${errors.join("\n- ")}`,
  };
}

export function preHandback(input: HookInput, ownership: Ownership): object | null {
  const type = input.agent_type ?? "";
  if (!ownership.agents[type]) return null;
  const agentId = input.agent_id ?? "unknown";
  const errors = checkReturn(String(input.tool_input?.message ?? ""), type, ownership);
  if (!errors.length) {
    log("return_valid", { agent_id: agentId, agent_type: type, via: "handback" });
    return null;
  }
  const { retry, text } = retryOrGiveUp(agentId, type, errors);
  if (!retry) return null; // let it through; post-agent tells the coordinator it failed
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: text } };
}

export function subagentStop(input: HookInput, ownership: Ownership): object | null {
  const type = input.agent_type ?? "";
  if (!ownership.agents[type]) return null;
  const agentId = input.agent_id ?? "unknown";
  const handedBack = readLog().some((e) => e.agent_id === agentId && e.event === "return_valid" && e.via === "handback");
  if (handedBack) return null;
  const errors = checkReturn(String(input.last_assistant_message ?? ""), type, ownership);
  if (!errors.length) {
    log("return_valid", { agent_id: agentId, agent_type: type, via: "final_message" });
    return null;
  }
  const { retry, text } = retryOrGiveUp(agentId, type, errors);
  return retry ? { decision: "block", reason: text } : null;
}

// ---------- CLI ----------

async function main(argv: string[]): Promise<number> {
  const [mode, ...rest] = argv;
  const ownership = loadOwnership();
  const hooks: Record<string, (i: HookInput, o: Ownership) => object | null> = {
    "pre-agent": preAgent,
    "post-agent": postAgent,
    "pre-handback": preHandback,
    "subagent-stop": subagentStop,
  };
  const hook = mode ? hooks[mode] : undefined;
  if (hook) {
    const out = hook((await readStdinJson()) as HookInput, ownership);
    if (out) emit(out);
    return 0;
  }

  if (mode === "render-brief" || mode === "validate-brief") {
    const file = resolve(rest[0] ?? "");
    const text = readFileSync(file, "utf8");
    const errors = validateBrief(JSON.parse(text), file, ownership);
    if (errors.length) {
      console.error(`Invalid brief ${file}:\n- ${errors.join("\n- ")}`);
      return 1;
    }
    if (mode === "validate-brief") {
      console.log("brief OK");
      return 0;
    }
    const prompt = renderBrief(JSON.parse(text) as Brief, sha256(text), ownership);
    const outIdx = rest.indexOf("--out");
    if (outIdx >= 0 && rest[outIdx + 1]) {
      writeFileSync(rest[outIdx + 1]!, prompt);
      console.log(`rendered to ${rest[outIdx + 1]}`);
    } else {
      process.stdout.write(prompt);
    }
    return 0;
  }

  if (mode === "validate-return") {
    const agent = rest[rest.indexOf("--agent") + 1] ?? null;
    const file = rest.filter((a, i) => a !== "--agent" && rest[i - 1] !== "--agent")[0] ?? "";
    const text = readFileSync(file, "utf8");
    const errors = text.trim().startsWith("{") ? validateReturn(JSON.parse(text), agent, ownership) : checkReturn(text, agent ?? "", ownership);
    if (errors.length) {
      console.error(`Invalid return:\n- ${errors.join("\n- ")}`);
      return 1;
    }
    console.log("return OK");
    return 0;
  }

  console.error("usage: delegation.ts render-brief|validate-brief|validate-return|pre-agent|post-agent|pre-handback|subagent-stop");
  return 2;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      // Fail closed: a crashing gate must not wave a spoke through.
      console.error(`delegation.ts failed: ${(err as Error).stack ?? err}`);
      process.exit(process.argv[2] && !process.argv[2].includes("-brief") && !process.argv[2].includes("-return") ? 2 : 1);
    },
  );
}
