// NFR-16.b: the incident workflow keeps exactly one bot comment per issue, found by a hidden marker
// line, edited on every run instead of piling up, and updated to say "complete" once the check passes.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BOT_LOGIN, MARKER, planComment, type IssueComment } from "../incident-comment.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "..", "incident-comment.ts");
const WORKFLOW = join(HERE, "..", "..", "..", ".github", "workflows", "incident.yml");

const FAIL_LINE = 'The incident write-up is missing "## Who was affected": add each heading and write what happened, who was affected, what was done and what prevents a repeat in plain words.';
const PASS_LINE = "The incident write-up has all four sections filled in.";

const human = (id: number, body: string): IssueComment => ({ id, body, user: "someone" });
const bot = (id: number, body: string): IssueComment => ({ id, body, user: BOT_LOGIN });

describe("incident-comment: one marker comment per incident issue", () => {
  it("[NFR-16.b] a failing check with no marker comment creates one, marker first, then the check's line", () => {
    const plan = planComment([human(1, "Looking into it."), bot(2, "An unrelated bot note.")], false, `${FAIL_LINE}\n`);
    expect(plan.action).toBe("create");
    expect(plan.id).toBeUndefined();
    expect(plan.body.split("\n")[0]).toBe(MARKER);
    expect(MARKER).toMatch(/^<!-- [\w-]+ -->$/);
    expect(plan.body).toContain(FAIL_LINE);
  });

  it("[NFR-16.b] a failing check with a marker comment edits that comment instead of adding another", () => {
    const plan = planComment([human(1, "x"), bot(5, `${MARKER}\nold failure`), human(6, "y")], false, FAIL_LINE);
    expect(plan).toMatchObject({ action: "update", id: 5 });
    expect(plan.body).toContain(FAIL_LINE);
    expect(plan.body).not.toContain("old failure");
  });

  it("[NFR-16.b] the marker counts only on the bot's own comments, and only as the first line", () => {
    // A person quoting the marker does not capture the bot's comment.
    expect(planComment([human(3, `${MARKER}\nfake`)], false, FAIL_LINE).action).toBe("create");
    expect(planComment([bot(4, `Some text\n${MARKER}`)], false, FAIL_LINE).action).toBe("create");
    // Windows line endings and surrounding whitespace on the marker line still match; the first marker comment wins.
    expect(planComment([bot(7, `  ${MARKER} \r\nold`), bot(8, `${MARKER}\nolder`)], false, FAIL_LINE)).toMatchObject({ action: "update", id: 7 });
  });

  it("[NFR-16.b] a passing check edits an existing marker comment to say the write-up is complete, and adds none otherwise", () => {
    const plan = planComment([bot(9, `${MARKER}\n${FAIL_LINE}`)], true, PASS_LINE);
    expect(plan).toMatchObject({ action: "update", id: 9 });
    expect(plan.body.split("\n")[0]).toBe(MARKER);
    expect(plan.body).toMatch(/now complete/);
    expect(plan.body).not.toContain("missing");
    expect(planComment([human(1, "x")], true, PASS_LINE).action).toBe("none");
    expect(planComment([], true, PASS_LINE).action).toBe("none");
  });

  it("[NFR-16.b] a comment that already says the same thing is left alone", () => {
    const first = planComment([], false, FAIL_LINE);
    expect(planComment([bot(11, first.body)], false, FAIL_LINE).action).toBe("none");
    const done = planComment([bot(12, `${MARKER}\nold`)], true, PASS_LINE);
    expect(planComment([bot(12, done.body)], true, PASS_LINE).action).toBe("none");
  });

  it("[NFR-16.b] a failed check with no output posts a plain fallback line, never a blank comment", () => {
    for (const blank of ["", "   \n\t\n"]) {
      const created = planComment([], false, blank);
      expect(created.action).toBe("create");
      const text = created.body.split("\n").slice(1).join("\n").trim();
      expect(text, JSON.stringify(blank)).toBe("The incident check could not run; see the workflow log.");
      expect(planComment([bot(3, `${MARKER}\nold`)], false, blank)).toMatchObject({ action: "update", id: 3, body: created.body });
    }
  });

  it("[NFR-16.b] the CI entry reads gh's JSON lines and the check output, writes the body and prints the action", () => {
    const dir = mkdtempSync(join(tmpdir(), "incident-comment-"));
    const comments = join(dir, "comments.jsonl");
    const message = join(dir, "incident.txt");
    const body = join(dir, "comment.md");
    writeFileSync(message, `${FAIL_LINE}\n`);
    const run = (outcome: string): string =>
      execFileSync(process.execPath, ["--no-warnings", SCRIPT, comments, outcome, message, body], { encoding: "utf8" }).trim();

    writeFileSync(comments, "");
    expect(run("failure")).toBe("create");
    expect(readFileSync(body, "utf8")).toContain(FAIL_LINE);

    writeFileSync(comments, `${JSON.stringify(human(1, "x"))}\n${JSON.stringify(bot(42, `${MARKER}\nold`))}\n`);
    expect(run("failure")).toBe("update 42");
    expect(run("success")).toBe("update 42");
    expect(readFileSync(body, "utf8")).toMatch(/now complete/);
  });

  it("[NFR-16.b] the CI entry exits 1 with one plain line on bad arguments or unreadable input", () => {
    const dir = mkdtempSync(join(tmpdir(), "incident-comment-"));
    const bad = join(dir, "bad.jsonl");
    writeFileSync(bad, "{not json\n");
    const msg = join(dir, "m.txt");
    writeFileSync(msg, FAIL_LINE);
    for (const args of [[], [bad, "failure", msg, join(dir, "b.md")], [bad, "maybe", msg, join(dir, "b.md")]]) {
      try {
        execFileSync(process.execPath, ["--no-warnings", SCRIPT, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
        expect.unreachable(JSON.stringify(args));
      } catch (e) {
        const err = e as { status: number; stdout: string };
        expect(err.status).toBe(1);
        expect(err.stdout.trim().split("\n")).toHaveLength(1);
      }
    }
  });

  it("[NFR-16.b] the workflow comments through this entry on pass or fail, editing the marker comment with gh api", () => {
    const wf = readFileSync(WORKFLOW, "utf8");
    expect(wf).toMatch(/if: always\(\) && \(steps\.check\.outcome == 'failure' \|\| steps\.check\.outcome == 'success'\)/);
    expect(wf).toContain("OUTCOME: ${{ steps.check.outcome }}");
    expect(wf).toContain('gh api --paginate "repos/$GITHUB_REPOSITORY/issues/$ISSUE/comments"');
    expect(wf).toContain("node --no-warnings scripts/checks/incident-comment.ts");
    // When the entry fails, its one diagnostic line reaches the log before the step fails.
    expect(wf).toMatch(/if ! plan=\$\(node --no-warnings scripts\/checks\/incident-comment\.ts[\s\S]*?\); then\n\s+echo "\$plan"\n\s+exit 1\n\s+fi/);
    expect(wf).toContain('gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$id"');
    expect(wf).toContain('gh api -X POST "repos/$GITHUB_REPOSITORY/issues/$ISSUE/comments"');
    expect(wf).not.toMatch(/gh issue comment/);
    expect(wf).toMatch(/group: incident-\$\{\{ github\.event\.issue\.number \}\}/);
  });
});
