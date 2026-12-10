#!/usr/bin/env node
// `req`: the command-line front end to the requirements library (docs/plan.md 5a).
//
// Read commands, built in phase 1: list, show, check, render.
//
// Write commands come in phase 4: propose, amend, accept, retire, stamp, signoff. They will be
// plain functions in this package (beside query.ts), each loading the file, applying one change,
// running check() on the whole result and writing atomically, then re-rendering docs/requirements.md.
// accept, retire, stamp and signoff are "you only": interactive confirmation here, never exposed
// through MCP, and denied to agents by a hook.
//
// The MCP server also comes in phase 4: a thin adapter (src/mcp.ts) over the same functions,
// always answering with the same response object as JSON.
import { parseArgs } from "node:util";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { check } from "./check.ts";
import { findRoot, pathsFor, readIfExists, readJson, writeAtomic, type Paths } from "./load.ts";
import { list, show, type ListRow, type ShowResult } from "./query.ts";
import { renderMarkdown } from "./render.ts";
import { exitCode, respond, UsageError, type Response } from "./response.ts";
import type { RequirementsFile } from "./types.ts";
import { schemaErrors } from "./validate.ts";

const WRITE_COMMANDS = ["propose", "amend", "accept", "retire", "stamp", "signoff", "status", "trace"];

const HELP = `req: the project's requirements (requirements/requirements.json)

Usage: pnpm req <command> [options]

Read commands
  list [--kind FR] [--lifecycle accepted] [--group "Playing games"]
                     one line per requirement
  show <ID>          one requirement in full (FR-3, or a criterion: FR-3.b)
  check              what CI runs: schema, cross-references, wording stamps,
                     docs/requirements.md up to date. Exits 1 on any problem
  render             regenerate docs/requirements.md from the JSON

Options
  --json             answer with the response object as JSON
  --file <path>      use this requirements.json instead of finding it

Exit codes: 0 ok, 1 problems found, 2 bad usage.
Coming later: status and trace (phase 3); propose, amend, accept, retire,
stamp and signoff (phase 4).`;

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number;
}

export function run(argv: string[], cwd: string = process.cwd()): RunResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        file: { type: "string" },
        kind: { type: "string" },
        lifecycle: { type: "string" },
        group: { type: "string" },
      },
    });
  } catch (e) {
    return usage("req", (e as Error).message, argv.includes("--json"));
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const json = values.json;

  if (values.help || command === undefined || command === "help") {
    return { stdout: `${HELP}\n`, stderr: "", code: command === undefined && !values.help ? 2 : 0 };
  }
  if (WRITE_COMMANDS.includes(command)) {
    return usage(command, `"${command}" is not built yet (see docs/plan.md section 7)`, json);
  }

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
    switch (command) {
      case "check": {
        const result = check({ data, rendered: readIfExists(paths.rendered) });
        const response = respond(command, result.summary, result);
        return finish(response, json, () =>
          response.ok
            ? `requirements.json is valid: ${result.summary.requirements} requirements, ${result.summary.criteria} acceptance criteria. docs/requirements.md is up to date.`
            : `${response.errors.length} problem${response.errors.length === 1 ? "" : "s"} found.`,
        );
      }
      case "render": {
        const errors = schemaErrors(data);
        if (errors.length) return finish(respond(command, null, { errors }), json, () => "Nothing written: the file does not match the schema.");
        const markdown = renderMarkdown(data as RequirementsFile);
        const changed = readIfExists(paths.rendered) !== markdown;
        if (changed) writeAtomic(paths.rendered, markdown);
        const response = respond(command, { path: "docs/requirements.md", changed });
        return finish(response, json, () =>
          changed ? "Wrote docs/requirements.md." : "docs/requirements.md was already up to date.",
        );
      }
      case "list":
      case "show": {
        const errors = schemaErrors(data);
        if (errors.length) return finish(respond(command, null, { errors }), json, () => "requirements.json does not match the schema; run req check.");
        const file = data as RequirementsFile;
        if (command === "list") {
          if (rest.length) throw new UsageError(`list takes no arguments, got "${rest.join(" ")}"`);
          const filter: { kind?: string; lifecycle?: string; group?: string } = {};
          if (values.kind !== undefined) filter.kind = values.kind;
          if (values.lifecycle !== undefined) filter.lifecycle = values.lifecycle;
          if (values.group !== undefined) filter.group = values.group;
          const rows = list(file, filter);
          return finish(respond(command, rows), json, () => formatList(rows));
        }
        if (rest.length !== 1 || !rest[0]) throw new UsageError("show takes one ID, e.g. req show FR-3");
        const result = show(file, rest[0]);
        return finish(respond(command, result), json, () => formatShow(result));
      }
      default:
        throw new UsageError(`unknown command "${command}"; run req --help`);
    }
  } catch (e) {
    if (e instanceof UsageError) return usage(command, e.message, json);
    throw e;
  }
}

function usage(command: string, message: string, json: boolean): RunResult {
  const response = respond(command, null, { errors: [message] });
  const out = finish(response, json, () => "");
  return { ...out, code: exitCode(response, true) };
}

function finish(response: Response, json: boolean, text: () => string): RunResult {
  const code = exitCode(response);
  if (json) return { stdout: `${JSON.stringify(response, null, 2)}\n`, stderr: "", code };
  const lines = [
    ...response.warnings.map((w) => `warning: ${w}`),
    ...response.errors.map((e) => `error: ${e}`),
  ];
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
  lines.push("", `${rows.length} requirement${rows.length === 1 ? "" : "s"}. Delivery status is not computed yet (req status, phase 3).`);
  return lines.join("\n");
}

function formatShow(result: ShowResult): string {
  const r = result.requirement;
  const lines = [`${r.id}${r.title ? ` · ${r.title}` : ""}  (${r.kind}, ${r.lifecycle})`, "", r.text, ""];
  if (r.client?.excluded) lines.push(`Not shown to the client: ${r.client.excluded}`);
  else if (r.client?.label) lines.push(`Client wording: "${r.client.label}" (${r.client.group})`);
  if (r.sources?.length) lines.push(`Sources: ${r.sources.join(", ")}`);
  if (result.cited_by.length) lines.push(`Cited by: ${result.cited_by.join(", ")}`);
  if (r.criteria?.length) {
    lines.push("", "Acceptance criteria:");
    for (const c of r.criteria) {
      const pointer = c.id === result.criterion ? "→ " : "  ";
      lines.push(`${pointer}${c.id}  [${c.lifecycle}]  ${c.text}`);
    }
  }
  lines.push("", "History:");
  for (const h of r.history) {
    const bits = [h.ref, h.issue !== undefined ? `#${h.issue}${h.legacy ? " (old repo)" : ""}` : undefined].filter(Boolean).join(", ");
    lines.push(`  v${h.version}  ${h.date}  ${h.change}${bits ? `  (${bits})` : ""}`);
  }
  lines.push("", "Issues, tests and delivery status: not computed yet (req status, phase 3).");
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
  const result = run(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
