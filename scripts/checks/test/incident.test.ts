// NFR-16.b: every production incident gets an issue labelled incident with four plain sections:
// what happened, who was affected, what was done, what prevents a repeat.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkIncident, SECTIONS } from "../incident.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "..", "incident.ts");
const ROOT = join(HERE, "..", "..", "..");
const TEMPLATE = join(ROOT, ".github", "ISSUE_TEMPLATE", "incident.md");
const WORKFLOW = join(ROOT, ".github", "workflows", "incident.yml");

const HEADINGS = ["## What happened", "## Who was affected", "## What was done", "## What prevents a repeat"];

const FILLED: Record<string, string> = {
  "## What happened": "The tutor stopped answering moves for twenty minutes on Tuesday evening.",
  "## Who was affected": "Everyone playing a game between 19:10 and 19:30.",
  "## What was done": "We restarted the service and replayed the stuck games.",
  "## What prevents a repeat": "The service now restarts itself when it stops answering.",
};

/** A write-up built from the four sections; `override` replaces a section's text, `null` drops the section. */
function writeUp(override: Record<string, string | null> = {}): string {
  return HEADINGS.filter((h) => override[h] !== null)
    .map((h) => `${h}\n<!-- prompt -->\n${override[h] ?? FILLED[h]}\n`)
    .join("\n");
}

/** Runs the CLI entry the way CI does, on a GitHub issues event file. */
function runCli(issue: { body: string | null; labels: { name: string }[] }): { code: number; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "incident-"));
  const event = join(dir, "event.json");
  writeFileSync(event, JSON.stringify({ action: "opened", issue: { number: 7, ...issue } }));
  try {
    const out = execFileSync(process.execPath, ["--no-warnings", SCRIPT, event], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

describe("incident: production incident write-ups", () => {
  it("[NFR-16.b] a filled-in write-up with all four sections passes", () => {
    expect(SECTIONS).toEqual(["What happened", "Who was affected", "What was done", "What prevents a repeat"]);
    expect(checkIncident(writeUp())).toMatchObject({ ok: true });
    // Case, trailing whitespace, Windows line endings, ### subsections inside and extra sections after are all fine.
    const loose = `${writeUp()
      .replace("## What happened", "## what happened  ")
      .replace("## Who was affected", "## WHO WAS AFFECTED\t")
      .replace(FILLED["## What was done"]!, "### Timeline\n- 19:30 restarted")}\n## Notes\nNone.\n`.replace(/\n/g, "\r\n");
    expect(checkIncident(loose)).toMatchObject({ ok: true });
  });

  it("[NFR-16.b] each missing section fails with one plain line naming it", () => {
    for (const h of HEADINGS) {
      const r = checkIncident(writeUp({ [h]: null }));
      expect(r.ok, h).toBe(false);
      expect(r.message).toContain(`missing "${h}"`);
      expect(r.message.split("\n")).toHaveLength(1);
      for (const other of HEADINGS.filter((o) => o !== h)) expect(r.message).not.toContain(`"${other}"`);
    }
  });

  it("[NFR-16.b] a heading that is not level 2 or not exactly the section name counts as missing", () => {
    for (const bad of ["# What happened", "### What happened", "##What happened", "## What happened today", "What happened"]) {
      const r = checkIncident(writeUp().replace("## What happened", bad));
      expect(r.ok, bad).toBe(false);
      expect(r.message).toContain('missing "## What happened"');
    }
  });

  it("[NFR-16.b] each empty section fails, and HTML comments and whitespace do not count as content", () => {
    for (const h of HEADINGS) {
      for (const empty of ["", "   \n\t", "<!-- write here -->", "<!--\nmulti\nline\n-->\n  "]) {
        const body = writeUp({ [h]: empty });
        const r = checkIncident(body);
        expect(r.ok, `${h}: ${JSON.stringify(empty)}`).toBe(false);
        expect(r.message).toContain(`empty "${h}"`);
        expect(r.message.split("\n")).toHaveLength(1);
      }
    }
    // The last section, empty or holding only an unclosed comment, with nothing after it.
    for (const empty of ["", "<!-- unclosed comment\nstill inside it"]) {
      const r = checkIncident(writeUp({ "## What prevents a repeat": empty }));
      expect(r.ok).toBe(false);
      expect(r.message).toContain('empty "## What prevents a repeat"');
    }
    // A heading inside a comment is hidden on GitHub, so it is not a section.
    const hidden = writeUp({ "## What was done": null }).replace("## What prevents a repeat", "<!--\n## What was done\nRestarted.\n-->\n## What prevents a repeat");
    expect(checkIncident(hidden).message).toContain('missing "## What was done"');
  });

  it("[NFR-16.b] headings inside a fenced code block are code, not sections", () => {
    // Every section exists only inside a fence: all four are missing, for both fence kinds and longer fences.
    for (const [open, close] of [["```", "```"], ["~~~", "~~~"], ["````markdown", "`````"], ["~~~~", "~~~~~~"]]) {
      const r = checkIncident(`${open}\n${writeUp()}\n${close}\n`);
      expect(r.ok, open).toBe(false);
      for (const h of HEADINGS) expect(r.message, `${open} ${h}`).toContain(`"${h}"`);
      expect(r.message).toContain("is missing");
    }
    // An unclosed fence runs to the end of the write-up, as GitHub renders it.
    expect(checkIncident(`\`\`\`\n${writeUp()}`)).toMatchObject({ ok: false });
    // A shorter or different fence does not close it: the sections inside stay code.
    const mismatched = checkIncident(`\`\`\`\`\n~~~\n\`\`\`\n${writeUp()}\n\`\`\`\`\n`);
    expect(mismatched.ok).toBe(false);
    expect(mismatched.message).toContain('missing "## What happened"');
    // A fence of the other character does not close it either, whatever its length.
    for (const [open, other] of [["~~~", "```"], ["```", "~~~~"]]) {
      const r = checkIncident(`${open}\n${other}\n${writeUp()}\n${open}\n`);
      expect(r.ok, `${open} closed by ${other}`).toBe(false);
      for (const h of HEADINGS) expect(r.message).toContain(`"${h}"`);
    }
    // One section only inside a fence is missing; the rest still count.
    const one = writeUp({ "## What was done": null }).replace("## What prevents a repeat", "```\n## What was done\nRestarted.\n```\n## What prevents a repeat");
    const r = checkIncident(one);
    expect(r.message).toContain('missing "## What was done"');
    expect(r.message).not.toContain('"## What happened"');
    // A "##" line inside a fence does not end the section it sits in, and a fence with text is content.
    const fenced = writeUp({ "## What happened": "```\n## not a heading\nERROR timeout\n```" });
    expect(checkIncident(fenced)).toMatchObject({ ok: true });
    // A fenced block with nothing in it is not content.
    expect(checkIncident(writeUp({ "## What happened": "```\n\n```" })).message).toContain('empty "## What happened"');
    // A comment marker inside a fence is shown as code, so it hides nothing after it.
    expect(checkIncident(writeUp({ "## What happened": "```\n<!-- shown as code\n```" }))).toMatchObject({ ok: true });
  });

  it("[NFR-16.b] a section holding only subheadings is empty; a subheading followed by text is filled in", () => {
    for (const h of HEADINGS) {
      for (const only of ["### TBD", "### TBD\n#### Later\n", "###", "### TBD\n<!-- fill in -->"]) {
        const r = checkIncident(writeUp({ [h]: only }));
        expect(r.ok, `${h}: ${JSON.stringify(only)}`).toBe(false);
        expect(r.message).toContain(`empty "${h}"`);
        expect(r.message.split("\n")).toHaveLength(1);
      }
      expect(checkIncident(writeUp({ [h]: "### Timeline\n- 19:30 restarted" })), h).toMatchObject({ ok: true });
    }
  });

  it("[NFR-16.b] a section holding only setext headings or thematic breaks is empty; text around a break is filled in", () => {
    for (const h of HEADINGS) {
      for (const only of ["TBD\n---", "TBD\n===", "To be written\nlater\n-----", "---", "***", "___", " - - -", "*  *  *", "TBD\n===\n\n---"]) {
        const r = checkIncident(writeUp({ [h]: only }));
        expect(r.ok, `${h}: ${JSON.stringify(only)}`).toBe(false);
        expect(r.message).toContain(`empty "${h}"`);
        expect(r.message.split("\n")).toHaveLength(1);
      }
      for (const filled of ["Restarted the service.\n\n---", "---\nRestarted the service.", "Summary\n===\nRestarted the service.", "- restarted\n---", "===", "> restarted\n---"]) {
        expect(checkIncident(writeUp({ [h]: filled })), `${h}: ${JSON.stringify(filled)}`).toMatchObject({ ok: true });
      }
    }
  });

  it("[NFR-16.b] an empty or null-bodied write-up fails, naming every missing section on one line", () => {
    const r = checkIncident("");
    expect(r.ok).toBe(false);
    expect(r.message.split("\n")).toHaveLength(1);
    for (const h of HEADINGS) expect(r.message).toContain(`"${h}"`);
  });

  it("[NFR-16.b] the issue template carries the incident label, an Incident: title, and the four headings in order, each with a comment prompt", () => {
    const text = readFileSync(TEMPLATE, "utf8");
    const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
    expect(m, "front matter").not.toBeNull();
    const [, front, body] = m!;
    expect(front).toMatch(/^name: \S.*$/m);
    expect(front).toMatch(/^about: \S.*$/m);
    expect(front).toMatch(/^title: "Incident: "$/m);
    expect(front).toMatch(/^labels: (incident|\[incident\]|"incident")$/m);

    const headings = body!.split("\n").filter((l) => /^#{1,6}\s/.test(l));
    expect(headings).toEqual(HEADINGS);
    const lines = body!.split("\n");
    for (const h of HEADINGS) {
      const next = lines[lines.indexOf(h) + 1]!;
      expect(next, h).toMatch(/^<!-- \S.* -->$/);
    }
    // Left as is, the template fails (every section is empty); filled in under each prompt, it passes.
    expect(checkIncident(body!)).toMatchObject({ ok: false });
    let filled = body!;
    for (const h of HEADINGS) filled = filled.replace(new RegExp(`(${h}\\n<!--.*-->)`), `$1\n${FILLED[h]}`);
    expect(checkIncident(filled)).toMatchObject({ ok: true });
  });

  it("[NFR-16.b] the CI entry skips an issue without the incident label, exiting 0 with a line saying so", () => {
    for (const labels of [[], [{ name: "bug" }]]) {
      const r = runCli({ body: null, labels });
      expect(r.code).toBe(0);
      expect(r.out.trim().split("\n")).toHaveLength(1);
      expect(r.out).toMatch(/not an incident/);
    }
  });

  it("[NFR-16.b] the CI entry fails an incident issue missing a section, and passes a complete one", () => {
    const labels = [{ name: "bug" }, { name: "incident" }];
    const missing = runCli({ body: writeUp({ "## Who was affected": null }), labels });
    expect(missing.code).toBe(1);
    expect(missing.out.trim().split("\n")).toHaveLength(1);
    expect(missing.out).toContain('missing "## Who was affected"');

    const nullBody = runCli({ body: null, labels });
    expect(nullBody.code).toBe(1);

    const ok = runCli({ body: writeUp(), labels });
    expect(ok.code).toBe(0);
  });

  it("[NFR-16.b] the CI entry exits 1 with one plain line when the event file is missing or unreadable", () => {
    const r = (() => {
      try {
        execFileSync(process.execPath, ["--no-warnings", SCRIPT], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
        return { code: 0 };
      } catch (e) {
        return { code: (e as { status: number }).status };
      }
    })();
    expect(r.code).toBe(1);
    const dir = mkdtempSync(join(tmpdir(), "incident-"));
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{not json");
    try {
      execFileSync(process.execPath, ["--no-warnings", SCRIPT, bad], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      expect.unreachable();
    } catch (e) {
      const err = e as { status: number; stdout: string };
      expect(err.status).toBe(1);
      expect(err.stdout.trim().split("\n")).toHaveLength(1);
    }
  });

  it("[NFR-16.b] the workflow triggers on issues, runs only for incident-labelled issues, runs the same entry point, and comments on the issue", () => {
    const wf = readFileSync(WORKFLOW, "utf8");
    expect(wf).toMatch(/^on:\n\s+issues:\n\s+types: \[opened, edited, labeled\]$/m);
    expect(wf).toMatch(/^permissions:\n\s+contents: read\n\s+issues: write$/m);
    expect(wf).toContain("name: Incident write-up has its four sections");
    expect(wf).toContain("if: contains(github.event.issue.labels.*.name, 'incident')");
    expect(wf).toContain("node-version-file: .nvmrc");
    expect(wf).toContain('node --no-warnings scripts/checks/incident.ts "$GITHUB_EVENT_PATH"');
    expect(wf).toMatch(/if: always\(\) && \(steps\.check\.outcome == 'failure'/);
    expect(wf).toContain("GH_TOKEN: ${{ github.token }}");
    expect(wf).toContain('-F body=@"$RUNNER_TEMP/comment.md"');
    // No issue text is spliced into a shell command: the comment reads the check output from a file.
    expect(wf).not.toMatch(/\$\{\{\s*github\.event\.issue\.(body|title)/);
  });
});
