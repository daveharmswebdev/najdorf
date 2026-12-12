// NFR-16.a: every merged PR carries a one-sentence client note in plain language, and CI checks it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkNote } from "../pr-note.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "..", "pr-note.ts");
const ROOT = join(HERE, "..", "..", "..");

const GOOD = "You can now see which promises are proven by a passing test.";

/** A PR description in the shape /land writes. */
const body = (note: string, rest = "## Promises this proves\n\n- NFR-16.a: `scripts/checks/pr-note.ts`\n"): string =>
  `## Client note\n${note}\n\n${rest}`;

/** Runs the CLI entry the way CI does, on a GitHub event file holding `prBody`. */
function runCli(prBody: string | null): { code: number; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "pr-note-"));
  const event = join(dir, "event.json");
  writeFileSync(event, JSON.stringify({ action: "opened", pull_request: { number: 1, body: prBody } }));
  try {
    const out = execFileSync(process.execPath, ["--no-warnings", SCRIPT, event], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

describe("pr-note: the client note in a pull request description", () => {
  it("[NFR-16.a] accepts the shape /land writes: one plain sentence under ## Client note, then the promises", () => {
    expect(checkNote(body(GOOD))).toEqual({ ok: true, message: GOOD });
    expect(checkNote(body("The tutor now explains why a move was a mistake!"))).toMatchObject({ ok: true });
    expect(checkNote(body("Can you now replay any game you have played?"))).toMatchObject({ ok: true });
    // A note that is the last section, with Windows line endings and blank lines around it.
    expect(checkNote(`Intro.\r\n\r\n## Client note\r\n\r\n${GOOD}\r\n\r\n`)).toEqual({ ok: true, message: GOOD });
  });

  it("[NFR-16.a] fails a description with no ## Client note heading", () => {
    for (const b of ["", `${GOOD}\n`, `## Summary\n${GOOD}\n`, `### Client note\n${GOOD}\n`, `## Client notes\n${GOOD}\n`]) {
      const r = checkNote(b);
      expect(r.ok, b).toBe(false);
      expect(r.message).toMatch(/no "## Client note" section/);
    }
  });

  it("[NFR-16.a] fails an empty client note, whether the heading is last or followed by another heading", () => {
    for (const b of ["## Client note\n", "## Client note\n\n   \n## Promises this proves\n- x\n"]) {
      const r = checkNote(b);
      expect(r.ok).toBe(false);
      expect(r.message).toMatch(/empty/);
    }
  });

  it("[NFR-16.a] fails a client note broken across lines", () => {
    const r = checkNote(body("You can now see which promises\nare proven by a passing test."));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/one line/);
  });

  it("[NFR-16.a] fails a client note that is not exactly one sentence", () => {
    for (const note of [
      "You can now see which promises are proven by a passing test",
      "You can now see the promises. Each one shows its tests.",
      "You can now see the promises! Each one shows its tests.",
      "Is this better? You can now see which promises are proven.",
    ]) {
      const r = checkNote(body(note));
      expect(r.ok, note).toBe(false);
      expect(r.message).toMatch(/one sentence/);
    }
  });

  it("[NFR-16.a] fails a client note under 5 or over 40 words", () => {
    const short = checkNote(body("Promises are visible now."));
    expect(short.ok).toBe(false);
    expect(short.message).toMatch(/4 words.*5 to 40/);
    expect(checkNote(body("You can now see the promises."))).toMatchObject({ ok: true });
    const forty = `${Array.from({ length: 39 }, () => "word").join(" ")} end.`;
    expect(checkNote(body(forty))).toMatchObject({ ok: true });
    const long = checkNote(body(`${Array.from({ length: 40 }, () => "word").join(" ")} end.`));
    expect(long.ok).toBe(false);
    expect(long.message).toMatch(/41 words.*5 to 40/);
  });

  it("[NFR-16.a] fails a client note holding a requirement ID", () => {
    for (const id of ["FR-3", "NFR-16", "BR-1", "IR-2", "FR-3.b", "fr-3", "nfr-16.a", "Br-1", "ir-2"]) {
      const r = checkNote(body(`You can now see the promise ${id} on the dashboard.`));
      expect(r.ok, id).toBe(false);
      expect(r.message).toMatch(/requirement ID/);
    }
  });

  it("[NFR-16.a] fails a client note holding a backtick or an unfilled <placeholder>", () => {
    const tick = checkNote(body("You can now run `req check` from the dashboard."));
    expect(tick.ok).toBe(false);
    expect(tick.message).toMatch(/backtick/);
    for (const note of [
      "<one plain sentence for a non-technical client: what they can now see or do; no IDs, no jargon>",
      "You can now see the <thing> on the dashboard.",
    ]) {
      const r = checkNote(body(note));
      expect(r.ok, note).toBe(false);
      expect(r.message).toMatch(/placeholder/);
    }
  });

  it("[NFR-16.a] fails a client note holding a file path or a file name", () => {
    for (const note of [
      "You can now read the plan in docs/plan.md today.",
      "The checks in scripts/checks now run on every change.",
      "The new check lives in pr-note.ts for everyone.",
      "Your promises are stored in requirements.json from now on.",
    ]) {
      const r = checkNote(body(note));
      expect(r.ok, note).toBe(false);
      expect(r.message).toMatch(/file path/);
    }
  });

  it("[NFR-16.a] the CI entry reads the pull request body from the GitHub event file: exit 0 and the note on success", () => {
    const r = runCli(body(GOOD));
    expect(r).toEqual({ code: 0, out: `Client note: ${GOOD}\n` });
  });

  it("[NFR-16.a] the CI entry exits 1 with one plain line when the note is missing, bad, or the description is empty", () => {
    for (const prBody of [null, "", "## Summary\nStuff.\n", body("Promises are visible now.")]) {
      const r = runCli(prBody);
      expect(r.code, String(prBody)).toBe(1);
      expect(r.out.trim().split("\n")).toHaveLength(1);
    }
  });

  it("[NFR-16.a] CI runs the check on pull requests, re-runs it when the description is edited, and not on pushes to main", () => {
    const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    expect(ci).toMatch(/pull_request:\n(?:\s*#.*\n)*\s+types: \[opened, edited, synchronize, reopened\]/);
    const job = ci.slice(ci.indexOf("  pr-note:"));
    expect(ci.indexOf("  pr-note:")).toBeGreaterThan(0);
    expect(job).toMatch(/if: github\.event_name == 'pull_request'/);
    expect(job).toContain('node --no-warnings scripts/checks/pr-note.ts "$GITHUB_EVENT_PATH"');
  });
});
