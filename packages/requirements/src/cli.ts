#!/usr/bin/env node
// `req`: the command-line front end to the requirements library (docs/plan.md 5a).
//
// Read:            list, show, check, render
// Anyone writes:   propose, amend
// Dave decides:    accept, reject, retire, stamp, signoff (D13). At a terminal they show the exact
//                  text and ask. Without a terminal they need --yes, which the coordinator passes
//                  only on Dave's instruction, behind the harness's approval prompt (an ask rule in
//                  .claude/settings.json); a hook denies them to subagents. Each decision is
//                  recorded in `decisions` with who and how. The MCP server does not offer them.
// Later:           status, trace (phase 4, once tagged tests and CI results exist).
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { check } from "./check.ts";
import { commit } from "./commit.ts";
import { findRoot, pathsFor, readIfExists, readJson, writeAtomic, type Paths } from "./load.ts";
import { list, show, type ListRow, type ShowResult } from "./query.ts";
import { renderMarkdown } from "./render.ts";
import { exitCode, respond, UsageError, type Response } from "./response.ts";
import type { Decision, Requirement, RequirementsFile } from "./types.ts";
import { schemaErrors } from "./validate.ts";
import { accept, amend, pending, propose, reject, retire, signoff, stamp, type Changed, type Pending, type Wording } from "./write.ts";

const LATER = ["status", "trace"];

const HELP = `req: the project's requirements (requirements/requirements.json)

Usage: pnpm req <command> [options]

Read
  list [--kind FR] [--lifecycle accepted] [--group "Playing games"]
  show <ID>              a requirement (FR-3) or a criterion (FR-3.b)
  check                  what CI runs; exits 1 on any problem
  render                 regenerate docs/requirements.md

Propose (anyone, agents included)
  propose --kind FR --text "…" --source BR-1 --criterion "…" [--criterion "…"]
          [--title "…"] [--section fr-…] (--group "…" --label "…" | --excluded "…")
  amend <ID> [--text "…"] [--add-criterion "…"] [--retire-criterion FR-3.c]
             [--ref A13] [--issue 12]

Decide (Dave: at a terminal, or --yes behind the approval prompt)
  accept <ID>            make what is pending on FR-3 (or one criterion, FR-3.b) a promise
  reject <ID> --reason "…"
  retire <ID> --reason "…"
  stamp <ID> [--group "…" --label "…" | --excluded "…"]
                         confirm the client wording fits the current text
  signoff <criterion> --note "…"
                         record a criterion verified by hand (D7)
  --yes                  confirm without a terminal (recorded as via approval-prompt)
  --wording-ok           with accept --yes: the client wording fits the new text

Options
  --json                 answer with the response object as JSON
  --file <path>          use this requirements.json instead of finding it

Writes re-render docs/requirements.md. Exit codes: 0 ok, 1 problems, 2 bad usage.
Later: status and trace (phase 4).`;

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
}

/** What the CLI needs from the outside world; tests replace it. */
export interface Deps {
  /** A person is at a terminal (stdin is a TTY). Decision commands need --yes otherwise. */
  interactive: boolean;
  /** Shows the text, asks the question, resolves true on yes. */
  confirm: (preview: string, question: string) => Promise<boolean>;
  today: string;
  /** Who is signing off (git user.name). */
  who: () => string;
}

export function localDate(d: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function processDeps(): Deps {
  return {
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    today: localDate(),
    who: () => {
      try {
        return execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim();
      } catch {
        return "";
      }
    },
    confirm: async (preview, question) => {
      process.stdout.write(`${preview}\n\n`);
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const answer = await rl.question(`${question} [y/N] `);
        return /^y(es)?$/i.test(answer.trim());
      } finally {
        rl.close();
      }
    },
  };
}

const OPTIONS = {
  json: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
  file: { type: "string" },
  kind: { type: "string" },
  lifecycle: { type: "string" },
  group: { type: "string" },
  label: { type: "string" },
  excluded: { type: "string" },
  title: { type: "string" },
  text: { type: "string" },
  section: { type: "string" },
  source: { type: "string", multiple: true },
  criterion: { type: "string", multiple: true },
  "add-criterion": { type: "string", multiple: true },
  "retire-criterion": { type: "string", multiple: true },
  ref: { type: "string" },
  issue: { type: "string" },
  reason: { type: "string" },
  note: { type: "string" },
  yes: { type: "boolean", default: false },
  "wording-ok": { type: "boolean", default: false },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

export async function run(argv: string[], cwd: string = process.cwd(), deps: Deps = processDeps()): Promise<RunResult> {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS });
  } catch (e) {
    return usage("req", (e as Error).message, argv.includes("--json"));
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const json = values.json;

  if (values.help || command === undefined || command === "help") {
    return { stdout: `${HELP}\n`, stderr: "", code: command === undefined && !values.help ? 2 : 0 };
  }
  if (LATER.includes(command)) return usage(command, `"${command}" is not built yet (phase 4, see docs/plan.md section 7)`, json);

  let paths: Paths;
  if (values.file) {
    const file = values.file.startsWith("/") ? values.file : `${cwd}/${values.file}`;
    const root = findRoot(file.replace(/\/requirements\/requirements\.json$/, "")) ?? cwd;
    paths = { ...pathsFor(root), requirements: file };
  } else {
    const root = findRoot(cwd);
    if (!root) return usage(command, "no requirements/requirements.json here or in any parent folder", json);
    paths = pathsFor(root);
  }

  let data: unknown;
  try {
    data = readJson(paths.requirements);
  } catch (e) {
    return finish(respond(command, null, { errors: [(e as Error).message] }), json, () => "");
  }

  try {
    if (command === "check") {
      const result = check({ data, rendered: readIfExists(paths.rendered) });
      const response = respond(command, result.summary, result);
      return finish(response, json, () =>
        response.ok
          ? `requirements.json is valid: ${result.summary.requirements} requirements, ${result.summary.criteria} acceptance criteria. docs/requirements.md is up to date.`
          : `${response.errors.length} problem${response.errors.length === 1 ? "" : "s"} found.`,
      );
    }

    const invalid = schemaErrors(data);
    if (invalid.length) {
      return finish(respond(command, null, { errors: invalid }), json, () => "requirements.json does not match the schema; nothing done. Run req check.");
    }
    const file = data as RequirementsFile;

    switch (command) {
      case "render": {
        const markdown = renderMarkdown(file);
        const changed = readIfExists(paths.rendered) !== markdown;
        if (changed) writeAtomic(paths.rendered, markdown);
        return finish(respond(command, { path: "docs/requirements.md", changed }), json, () =>
          changed ? "Wrote docs/requirements.md." : "docs/requirements.md was already up to date.",
        );
      }
      case "list": {
        none(rest, "list");
        const filter: { kind?: string; lifecycle?: string; group?: string } = {};
        if (values.kind !== undefined) filter.kind = values.kind;
        if (values.lifecycle !== undefined) filter.lifecycle = values.lifecycle;
        if (values.group !== undefined) filter.group = values.group;
        const rows = list(file, filter);
        return finish(respond(command, rows), json, () => formatList(rows));
      }
      case "show": {
        const result = show(file, one(rest, "show"));
        return finish(respond(command, result), json, () => formatShow(result));
      }
      case "propose": {
        none(rest, "propose");
        const input: Parameters<typeof propose>[1] = { kind: values.kind ?? "", text: values.text ?? "", ...wording(values) };
        if (values.title !== undefined) input.title = values.title;
        if (values.section !== undefined) input.section = values.section;
        if (values.source) input.sources = values.source;
        if (values.criterion) input.criteria = values.criterion;
        const changed = propose(file, input, deps.today);
        return written(command, paths, changed, json, (d) => `Proposed ${d.id}${d.criteria.length ? ` with ${d.criteria.join(", ")}` : ""}. It is a draft until a person accepts it.`);
      }
      case "amend": {
        const id = one(rest, "amend");
        const input: Parameters<typeof amend>[2] = {};
        if (values.text !== undefined) input.text = values.text;
        if (values["add-criterion"]) input.addCriteria = values["add-criterion"];
        if (values["retire-criterion"]) input.retireCriteria = values["retire-criterion"];
        if (values.ref !== undefined) input.ref = values.ref;
        if (values.issue !== undefined) input.issue = issueNumber(values.issue);
        const changed = amend(file, id, input, deps.today);
        return written(command, paths, changed, json, (d) =>
          [
            d.version !== null ? `Proposed amendment v${d.version} of ${d.id}. Its accepted text still binds until a person accepts the change.` : `Revised the draft of ${d.id}.`,
            d.added.length ? `Added proposed criteria: ${d.added.join(", ")}.` : "",
          ]
            .filter(Boolean)
            .join(" "),
        );
      }
      case "accept":
      case "reject":
      case "retire":
      case "stamp":
      case "signoff":
        return await decide(command, one(rest, command), file, paths, values, deps, json);
      default:
        throw new UsageError(`unknown command "${command}"; run req --help`);
    }
  } catch (e) {
    if (e instanceof UsageError) return usage(command, e.message, json);
    throw e;
  }
}

/**
 * The decision commands (D13): show the exact text; at a terminal ask, with --yes take the answer
 * as given (the harness asked Dave before the command ran). Record who and how, then write.
 */
async function decide(
  command: "accept" | "reject" | "retire" | "stamp" | "signoff",
  id: string,
  file: RequirementsFile,
  paths: Paths,
  values: Values,
  deps: Deps,
  json: boolean,
): Promise<RunResult> {
  if (!deps.interactive && !values.yes) {
    throw new UsageError(
      `"${command}" is Dave's decision: run it at a terminal, or, only on Dave's instruction, as pnpm req ${command} ${id} --yes so the harness shows him the exact command to approve`,
    );
  }
  const declined = (): RunResult => finish(respond(command, { id, changed: false }), json, () => "Nothing changed.");
  const shown: string[] = [];
  const confirm = async (preview: string, question: string): Promise<boolean> => {
    if (!values.yes) return deps.confirm(preview, question);
    shown.push(preview);
    return true;
  };
  const record = (note?: string): Decision => ({
    date: deps.today,
    command,
    id,
    by: deps.who() || "unknown",
    via: values.yes ? "approval-prompt" : "terminal",
    ...(note ? { note } : {}),
  });
  const decided = <T,>(changed: Changed<T>, text: (d: T) => string, note?: string): RunResult => {
    const result = writeDecision(command, paths, changed, record(note), json, text);
    return shown.length && !json ? { ...result, stdout: `${shown.join("\n\n")}\n\n${result.stdout}` } : result;
  };

  switch (command) {
    case "accept": {
      const p = pending(file, id);
      const r = requirementOf(file, id);
      if (!(await confirm(previewPending(r, p), "Make this a promise?"))) return declined();
      let stampWording = false;
      const asksWording = Boolean(r.client && (p.proposal || p.amendment));
      if (asksWording && r.client) {
        const text = p.amendment?.text ?? r.text;
        if (values.yes) {
          shown.push(previewWording(r, text, r.client));
          stampWording = values["wording-ok"];
        } else {
          stampWording = await deps.confirm(previewWording(r, text, r.client), "Is this client wording right for that text?");
        }
      }
      const changed = accept(file, id, deps.today, { stamp: stampWording });
      const note = asksWording ? (stampWording ? "client wording confirmed" : "client wording not confirmed") : undefined;
      return decided(changed, (d) =>
        [
          `Accepted ${d.accepted.join(", ")}.`,
          d.retired.length ? `Retired ${d.retired.join(", ")}.` : "",
          r.client && (p.proposal || p.amendment) && !d.stamped ? `The client wording is not stamped: update it, then run req stamp ${r.id}. CI fails until then.` : "",
        ]
          .filter(Boolean)
          .join(" "),
        note,
      );
    }
    case "reject": {
      const reason = values.reason ?? "";
      const p = pending(file, id);
      const changed = reject(file, id, reason); // validates the reason before asking
      if (!(await confirm(`${previewPending(requirementOf(file, id), p)}\n\nReason: ${reason}`, "Reject this?"))) return declined();
      return decided(changed, (d) => `Rejected ${d.rejected.join(", ")}. It stays in the file, marked rejected.`, reason);
    }
    case "retire": {
      const changed = retire(file, id, values.reason ?? "", deps.today);
      const r = requirementOf(file, id);
      if (!(await confirm(`${r.id}${r.title ? ` · ${r.title}` : ""}\n\n${r.text}\n\nReason: ${values.reason}`, `Withdraw the promise ${r.id}?`))) return declined();
      return decided(changed, (d) => `Retired ${d.id}. It stays in the file with the reason.`, values.reason);
    }
    case "stamp": {
      const w = wording(values);
      const changed = stamp(file, id, w);
      const r = requirementOf(changed.file, id);
      if (!(await confirm(previewWording(r, r.text, r.client ?? {}), "Is this client wording right for this text?"))) return declined();
      return decided(changed, (d) => `Stamped ${d.id}'s client wording against its current text (${d.text_sha}).`);
    }
    case "signoff": {
      const changed = signoff(file, id, values.note ?? "", deps.who(), deps.today);
      const c = changed.data.signoff;
      const r = requirementOf(file, id);
      const criterion = r.criteria?.find((x) => x.id === changed.data.id);
      const preview = `${changed.data.id}  ${criterion?.text ?? ""}\n\nVerified by hand: ${c.note}\nBy ${c.by}, ${c.date}`;
      if (!(await confirm(preview, `Sign off ${changed.data.id} as verified by hand?`))) return declined();
      return decided(changed, (d) => `Signed off ${d.id}.`, c.note);
    }
  }
}

/** Append the decision record to the changed file, then write it (only if it keeps the rules). */
function writeDecision<T>(command: string, paths: Paths, changed: Changed<T>, decision: Decision, json: boolean, text: (d: T) => string): RunResult {
  changed.file.decisions = [...(changed.file.decisions ?? []), decision];
  return written(command, paths, changed, json, text);
}

function written<T>(command: string, paths: Paths, changed: Changed<T>, json: boolean, text: (d: T) => string): RunResult {
  const errors = commit(paths, changed.file);
  if (errors.length) {
    return finish(respond(command, null, { errors }), json, () => "Nothing written: the change would break the file's rules.");
  }
  return finish(respond(command, changed.data), json, () => `${text(changed.data)}\nWrote requirements/requirements.json and docs/requirements.md.`);
}

function requirementOf(file: RequirementsFile, id: string): Requirement {
  const r = file.requirements.find((x) => x.id === id.split(".")[0]?.trim().toUpperCase());
  if (!r) throw new UsageError(`no requirement ${id}`);
  return r;
}

function previewPending(r: Requirement, p: Pending): string {
  const lines = [`${r.id}${r.title ? ` · ${r.title}` : ""}  (${r.kind})`];
  if (p.proposal) lines.push("", "New requirement:", indent(r.text));
  if (p.amendment) {
    if (p.amendment.text) lines.push("", "Text now:", indent(r.text), "", `Text after amendment v${p.amendment.version}:`, indent(p.amendment.text));
    if (p.amendment.retire_criteria?.length) {
      lines.push("", "Criteria it retires:");
      for (const cid of p.amendment.retire_criteria) lines.push(indent(`${cid}  ${r.criteria?.find((c) => c.id === cid)?.text ?? ""}`));
    }
  }
  if (p.criteria.length) {
    lines.push("", "Acceptance criteria:");
    for (const c of p.criteria) lines.push(indent(`${c.id}  ${c.text}`));
  }
  if (r.sources?.length && p.proposal) lines.push("", `Sources: ${r.sources.join(", ")}`);
  return lines.join("\n");
}

function previewWording(r: Requirement, text: string, w: Wording): string {
  const shown = w.excluded ? `Not shown to the client: ${w.excluded}` : `Shown to the client as "${w.label}" (${w.group})`;
  return `${r.id} text:\n${indent(text)}\n\n${shown}`;
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((l) => `    ${l}`)
    .join("\n");
}

function wording(values: Values): Wording {
  const w: Wording = {};
  if (values.group !== undefined) w.group = values.group;
  if (values.label !== undefined) w.label = values.label;
  if (values.excluded !== undefined) w.excluded = values.excluded;
  return w;
}

function issueNumber(value: string): number {
  const n = Number(value.replace(/^#/, ""));
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--issue must be an issue number, got "${value}"`);
  return n;
}

function none(rest: string[], command: string): void {
  if (rest.length) throw new UsageError(`${command} takes no positional arguments, got "${rest.join(" ")}"`);
}

function one(rest: string[], command: string): string {
  if (rest.length !== 1 || !rest[0]) throw new UsageError(`${command} takes one ID, e.g. req ${command} FR-3`);
  return rest[0];
}

function usage(command: string, message: string, json: boolean): RunResult {
  const response = respond(command, null, { errors: [message] });
  return { ...finish(response, json, () => ""), code: exitCode(response, true) };
}

function finish(response: Response, json: boolean, text: () => string): RunResult {
  const code = exitCode(response);
  if (json) return { stdout: `${JSON.stringify(response, null, 2)}\n`, stderr: "", code };
  const lines = [...response.warnings.map((w) => `warning: ${w}`), ...response.errors.map((e) => `error: ${e}`)];
  const body = text();
  return { stdout: body ? `${body}\n` : "", stderr: lines.length ? `${lines.join("\n")}\n` : "", code };
}

function formatList(rows: ListRow[]): string {
  if (!rows.length) return "No requirements match.";
  const idWidth = Math.max(...rows.map((r) => r.id.length));
  const lines = rows.map((r) => {
    const c = r.criteria;
    const criteria = c.total === 0 ? "no criteria" : `${c.total} criteria${c.proposed ? `, ${c.proposed} proposed` : ""}`;
    return `${r.id.padEnd(idWidth)}  ${r.lifecycle.padEnd(8)}  ${criteria.padEnd(24)}  ${r.name}`;
  });
  lines.push("", `${rows.length} requirement${rows.length === 1 ? "" : "s"}. Delivery status is not computed yet (req status, phase 4).`);
  return lines.join("\n");
}

function formatShow(result: ShowResult): string {
  const r = result.requirement;
  const lines = [`${r.id}${r.title ? ` · ${r.title}` : ""}  (${r.kind}, ${r.lifecycle})`, "", r.text, ""];
  if (r.client?.excluded) lines.push(`Not shown to the client: ${r.client.excluded}`);
  else if (r.client?.label) lines.push(`Client wording: "${r.client.label}" (${r.client.group})`);
  if (r.sources?.length) lines.push(`Sources: ${r.sources.join(", ")}`);
  if (result.cited_by.length) lines.push(`Cited by: ${result.cited_by.join(", ")}`);
  const amendment = r.lifecycle !== "proposed" && r.history.at(-1)?.state === "proposed" ? r.history.at(-1) : undefined;
  if (amendment) {
    lines.push("", `Proposed amendment v${amendment.version} (${amendment.date}), not yet accepted:`);
    if (amendment.text) lines.push(`  New text: ${amendment.text}`);
    if (amendment.retire_criteria?.length) lines.push(`  Retires: ${amendment.retire_criteria.join(", ")}`);
  }
  if (r.criteria?.length) {
    lines.push("", "Acceptance criteria:");
    for (const c of r.criteria) {
      const pointer = c.id === result.criterion ? "→ " : "  ";
      const extra = c.signoff ? `  (signed off ${c.signoff.date} by ${c.signoff.by}: ${c.signoff.note})` : c.reason ? `  (${c.reason})` : "";
      lines.push(`${pointer}${c.id}  [${c.lifecycle}]  ${c.text}${extra}`);
    }
  }
  lines.push("", "History:");
  for (const h of r.history) {
    const bits = [h.ref, h.issue !== undefined ? `#${h.issue}${h.legacy ? " (old repo)" : ""}` : undefined].filter(Boolean).join(", ");
    const state = h.state ? `  [${h.state}${h.reason ? `: ${h.reason}` : ""}]` : h.accepted && h.accepted !== h.date ? `  accepted ${h.accepted}` : "";
    lines.push(`  v${h.version}  ${h.date}  ${h.change}${bits ? `  (${bits})` : ""}${state}`);
  }
  lines.push("", "Issues, tests and delivery status: not computed yet (req status, phase 4).");
  return lines.join("\n");
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const result = await run(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
