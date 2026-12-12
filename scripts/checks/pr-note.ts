// NFR-16.a: every pull request description carries a client note: one plain-language sentence under
// a "## Client note" heading, the shape /land writes. CI runs this on pull requests:
//
//   node --no-warnings scripts/checks/pr-note.ts "$GITHUB_EVENT_PATH"
//
// The event file is GitHub's JSON for the pull_request event; the description is .pull_request.body.
// Exit 0 and print the note when it passes; print one plain line and exit 1 when it does not.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface NoteResult {
  ok: boolean;
  /** The note itself when ok; otherwise one plain line saying what to fix. */
  message: string;
}

const HEADING = /^##\s+Client note\s*$/;
const ANY_HEADING = /^#{1,6}\s/;
// Case-insensitive: fr-3 is as much an ID to the client as FR-3.
const REQUIREMENT_ID = /\b(BR|FR|NFR|IR)-\d+/i;
const MIN_WORDS = 5;
const MAX_WORDS = 40;

/** Is this word a file path or a file name (a slash, or a name with an extension like .ts or .json)? */
function looksLikeFile(word: string): boolean {
  const bare = word.replace(/^[("'‘“]+/, "").replace(/[.,;:!?)"'’”]+$/, "");
  return bare.includes("/") || /[A-Za-z0-9_-]\.[A-Za-z][A-Za-z0-9]{0,5}$/.test(bare);
}

/** Checks the client note in a pull request description. Pure. */
export function checkNote(body: string): NoteResult {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const start = lines.findIndex((l) => HEADING.test(l));
  if (start === -1) return fail('The description has no "## Client note" section: add one with a single plain sentence for the client.');

  let end = lines.findIndex((l, i) => i > start && ANY_HEADING.test(l));
  if (end === -1) end = lines.length;
  const note = lines
    .slice(start + 1, end)
    .join("\n")
    .trim();

  if (note === "") return fail("The client note is empty: write one plain sentence saying what the client can now see or do.");
  if (note.includes("\n")) return fail("The client note runs over more than one line: write it as one sentence on one line.");
  if (/[<>]/.test(note)) return fail("The client note holds an unfilled <placeholder> or angle bracket: replace it with plain words.");
  if (note.includes("`")) return fail("The client note holds a backtick: write it in plain words, without code.");
  if (REQUIREMENT_ID.test(note)) return fail("The client note holds a requirement ID: say what changed for the client in plain words instead.");
  if (note.split(/\s+/).some(looksLikeFile)) return fail("The client note holds a file path or file name: say what changed for the client in plain words instead.");
  if (!/[.!?]$/.test(note) || /[.!?]\s/.test(note)) {
    return fail("The client note must be exactly one sentence, ending in a full stop, exclamation mark or question mark.");
  }
  const words = note.split(/\s+/).length;
  if (words < MIN_WORDS || words > MAX_WORDS) {
    return fail(`The client note has ${words} words: write one sentence of ${MIN_WORDS} to ${MAX_WORDS} words.`);
  }
  return { ok: true, message: note };
}

function fail(message: string): NoteResult {
  return { ok: false, message };
}

/** The CI entry: reads the pull request body from a GitHub event file. Returns the exit code. */
export function main(args: string[], out: (line: string) => void = console.log): number {
  const path = args[0];
  if (!path) {
    out("Usage: pr-note.ts <github-event.json>: no event file was given.");
    return 1;
  }
  let body: unknown;
  try {
    const event = JSON.parse(readFileSync(path, "utf8")) as { pull_request?: { body?: unknown } };
    body = event.pull_request?.body;
  } catch (e) {
    out(`Could not read the pull request from ${path}: ${(e as Error).message.split("\n")[0]}`);
    return 1;
  }
  const result = checkNote(typeof body === "string" ? body : "");
  out(result.ok ? `Client note: ${result.message}` : result.message);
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
