// NFR-16.b: the incident workflow keeps exactly one bot comment per issue instead of adding one per
// failing event. The comment starts with a hidden marker line; each run finds it and edits it, or
// creates it when the check fails and none exists. Once the check passes, an existing comment is
// edited to say the write-up is now complete. CI runs:
//
//   node --no-warnings scripts/checks/incident-comment.ts <comments.jsonl> <success|failure> <check-output> <body-out>
//
// comments.jsonl holds one {id, body, user} object per line (gh api --paginate … --jq). The body to
// post is written to <body-out>; one line is printed: "create", "update <id>" or "none".
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The hidden first line that identifies the check's own comment. */
export const MARKER = "<!-- incident-check -->";

/** The login GitHub's job token comments as. Only its comments are ever edited. */
export const BOT_LOGIN = "github-actions[bot]";

export interface IssueComment {
  id: number;
  body: string;
  user: string;
}

export interface CommentPlan {
  action: "create" | "update" | "none";
  /** The comment to edit, for "update". */
  id?: number;
  /** The comment body the check wants on the issue. */
  body: string;
}

const COMPLETE = "The incident write-up is now complete: all four sections are filled in.";
/** Said instead of a blank comment when the check failed without printing its line. */
const COULD_NOT_RUN = "The incident check could not run; see the workflow log.";

function normalise(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

function isMarkerComment(c: IssueComment): boolean {
  return c.user === BOT_LOGIN && normalise(c.body).split("\n")[0]!.trim() === MARKER;
}

/** Decides what to do with the issue's comments after the check ran. Pure. */
export function planComment(comments: IssueComment[], ok: boolean, message: string): CommentPlan {
  const body = `${MARKER}\n${ok ? COMPLETE : normalise(message) || COULD_NOT_RUN}\n`;
  const existing = comments.find(isMarkerComment);
  if (!existing) return ok ? { action: "none", body } : { action: "create", body };
  if (normalise(existing.body) === normalise(body)) return { action: "none", id: existing.id, body };
  return { action: "update", id: existing.id, body };
}

function parseComments(text: string): IssueComment[] {
  return text
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l, i) => {
      const c = JSON.parse(l) as Partial<IssueComment>;
      if (typeof c.id !== "number" || typeof c.body !== "string" || typeof c.user !== "string") {
        throw new Error(`line ${i + 1} is not an {id, body, user} comment`);
      }
      return c as IssueComment;
    });
}

/** The CI entry. Returns the exit code. */
export function main(args: string[], out: (line: string) => void = console.log): number {
  const [commentsPath, outcome, messagePath, bodyPath] = args;
  if (!commentsPath || !messagePath || !bodyPath || (outcome !== "success" && outcome !== "failure")) {
    out("Usage: incident-comment.ts <comments.jsonl> <success|failure> <check-output> <body-out>: the arguments were incomplete.");
    return 1;
  }
  let plan: CommentPlan;
  try {
    plan = planComment(parseComments(readFileSync(commentsPath, "utf8")), outcome === "success", readFileSync(messagePath, "utf8"));
    writeFileSync(bodyPath, plan.body);
  } catch (e) {
    out(`Could not plan the incident comment: ${(e as Error).message.split("\n")[0]}`);
    return 1;
  }
  out(plan.action === "update" ? `update ${plan.id}` : plan.action);
  return 0;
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
