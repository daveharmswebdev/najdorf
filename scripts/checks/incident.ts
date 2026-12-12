// NFR-16.b: every production incident gets an issue labelled incident with four plain sections:
// what happened, who was affected, what was done, what prevents a repeat. The issue template
// (.github/ISSUE_TEMPLATE/incident.md) lays them out; CI runs this on issue events:
//
//   node --no-warnings scripts/checks/incident.ts "$GITHUB_EVENT_PATH"
//
// The event file is GitHub's JSON for the issues event; the write-up is .issue.body. An issue without
// the incident label is not checked (exit 0). Otherwise exit 0 when all four sections are filled in,
// and print one plain line naming what to fix and exit 1 when not.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface IncidentResult {
  ok: boolean;
  /** One plain line: a confirmation when ok, otherwise what to fix. */
  message: string;
}

/** The four sections, in the order the template lays them out. */
export const SECTIONS = ["What happened", "Who was affected", "What was done", "What prevents a repeat"] as const;

export const INCIDENT_LABEL = "incident";

// A section runs until the next level-1 or level-2 heading; ### subsections belong to it.
const SECTION_END = /^#{1,2}\s/;
// HTML comments are prompts, not content. An unclosed comment hides everything after it, as GitHub renders it.
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;

function headingPattern(section: string): RegExp {
  return new RegExp(`^##[ \\t]+${section}[ \\t]*$`, "i");
}

/** Checks an incident write-up for its four sections. Pure. */
export function checkIncident(body: string): IncidentResult {
  const lines = body.replace(/\r\n?/g, "\n").replace(COMMENT, "").split("\n");
  const missing: string[] = [];
  const empty: string[] = [];
  for (const section of SECTIONS) {
    const pattern = headingPattern(section);
    const start = lines.findIndex((l) => pattern.test(l));
    if (start === -1) {
      missing.push(`"## ${section}"`);
      continue;
    }
    let end = lines.findIndex((l, i) => i > start && SECTION_END.test(l));
    if (end === -1) end = lines.length;
    if (lines.slice(start + 1, end).join("").trim() === "") empty.push(`"## ${section}"`);
  }
  if (missing.length === 0 && empty.length === 0) {
    return { ok: true, message: "The incident write-up has all four sections filled in." };
  }
  const problems = [
    missing.length > 0 ? `is missing ${list(missing)}` : "",
    empty.length > 0 ? `has an empty ${list(empty)}` : "",
  ].filter(Boolean);
  return {
    ok: false,
    message: `The incident write-up ${problems.join(" and ")}: add each heading and write what happened, who was affected, what was done and what prevents a repeat in plain words.`,
  };
}

function list(items: string[]): string {
  return items.length === 1 ? items[0]! : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The CI entry: reads the issue from a GitHub issues event file. Returns the exit code. */
export function main(args: string[], out: (line: string) => void = console.log): number {
  const path = args[0];
  if (!path) {
    out("Usage: incident.ts <github-event.json>: no event file was given.");
    return 1;
  }
  let issue: { number?: unknown; body?: unknown; labels?: unknown } | undefined;
  try {
    const event = JSON.parse(readFileSync(path, "utf8")) as { issue?: typeof issue };
    issue = event.issue;
  } catch (e) {
    out(`Could not read the issue from ${path}: ${(e as Error).message.split("\n")[0]}`);
    return 1;
  }
  const labels = Array.isArray(issue?.labels) ? issue.labels : [];
  const isIncident = labels.some(
    (l) => typeof l === "object" && l !== null && String((l as { name?: unknown }).name).toLowerCase() === INCIDENT_LABEL,
  );
  const which = typeof issue?.number === "number" ? `Issue #${issue.number}` : "The issue";
  if (!isIncident) {
    out(`${which} is not an incident (no "${INCIDENT_LABEL}" label): nothing to check.`);
    return 0;
  }
  const result = checkIncident(typeof issue?.body === "string" ? issue.body : "");
  out(result.message);
  return result.ok ? 0 : 1;
}

function isEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) process.exitCode = main(process.argv.slice(2));
