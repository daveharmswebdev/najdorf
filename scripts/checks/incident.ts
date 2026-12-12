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
// Any ATX heading, including an empty one such as "###". A section holding only these is empty.
const ANY_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
// A fenced code block opens with three or more backticks or tildes (backtick info strings hold no backtick)
// and closes with a line of the same character, at least as long, and nothing else.
const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

function headingPattern(section: string): RegExp {
  return new RegExp(`^##[ \\t]+${section}[ \\t]*$`, "i");
}

/** One line as GitHub renders it: `code` lines sit inside a fenced block, so they are never headings. */
interface Line {
  text: string;
  code: boolean;
}

/**
 * The write-up's lines with what GitHub hides removed and code marked. HTML comments are prompts, not
 * content; an unclosed comment hides everything after it. A fenced block is code: its headings are not
 * sections, a comment marker inside it hides nothing, and an unclosed fence runs to the end.
 */
function renderedLines(body: string): Line[] {
  const out: Line[] = [];
  let fence: { char: string; length: number } | undefined;
  let inComment = false;
  for (const raw of body.replace(/\r\n?/g, "\n").split("\n")) {
    if (fence) {
      const close = FENCE_CLOSE.exec(raw);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) {
        fence = undefined;
        out.push({ text: "", code: true });
      } else {
        out.push({ text: raw, code: true });
      }
      continue;
    }
    if (!inComment) {
      const open = FENCE_OPEN.exec(raw);
      if (open) {
        fence = { char: open[1]![0]!, length: open[1]!.length };
        out.push({ text: "", code: true });
        continue;
      }
    }
    let rest = raw;
    let kept = "";
    while (rest !== "") {
      if (inComment) {
        const end = rest.indexOf("-->");
        if (end === -1) rest = "";
        else {
          rest = rest.slice(end + 3);
          inComment = false;
        }
      } else {
        const start = rest.indexOf("<!--");
        if (start === -1) {
          kept += rest;
          rest = "";
        } else {
          kept += rest.slice(0, start);
          rest = rest.slice(start + 4);
          inComment = true;
        }
      }
    }
    out.push({ text: kept, code: false });
  }
  return out;
}

// A setext underline: a line of only = or only - under a paragraph turns that paragraph into a heading.
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;
// A thematic break: three or more of the same -, * or _, optionally spaced, and nothing else.
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
// Lines that are not paragraph text, so a following --- is a break rather than a setext underline.
const NOT_PARAGRAPH = /^ {0,3}(?:[-+*][ \t]|\d{1,9}[.)][ \t]|>)/;

/**
 * Whether a section's lines hold content: a non-blank line that is code, or text that is not a heading.
 * Subheadings (ATX or setext) and thematic breaks alone leave a section empty.
 */
function hasContent(lines: Line[]): boolean {
  const content = lines.map((l) => l.text.trim() !== "" && (l.code || !ANY_HEADING.test(l.text)));
  let paragraphStart = -1; // first line of the paragraph running up to the current line, if any
  lines.forEach((l, i) => {
    if (l.code || !content[i]) {
      paragraphStart = -1;
      return;
    }
    if (paragraphStart !== -1 && SETEXT_UNDERLINE.test(l.text)) {
      for (let j = paragraphStart; j <= i; j++) content[j] = false; // the paragraph was a setext heading
      paragraphStart = -1;
      return;
    }
    if (THEMATIC_BREAK.test(l.text)) {
      content[i] = false;
      paragraphStart = -1;
      return;
    }
    if (paragraphStart === -1 && !NOT_PARAGRAPH.test(l.text)) paragraphStart = i;
    else if (NOT_PARAGRAPH.test(l.text)) paragraphStart = -1;
  });
  return content.some(Boolean);
}

/** Checks an incident write-up for its four sections. Pure. */
export function checkIncident(body: string): IncidentResult {
  const lines = renderedLines(body);
  const missing: string[] = [];
  const empty: string[] = [];
  for (const section of SECTIONS) {
    const pattern = headingPattern(section);
    const start = lines.findIndex((l) => !l.code && pattern.test(l.text));
    if (start === -1) {
      missing.push(`"## ${section}"`);
      continue;
    }
    let end = lines.findIndex((l, i) => i > start && !l.code && SECTION_END.test(l.text));
    if (end === -1) end = lines.length;
    if (!hasContent(lines.slice(start + 1, end))) empty.push(`"## ${section}"`);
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
