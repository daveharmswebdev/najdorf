/**
 * Which promises aren't proven yet? For every accepted criterion of every accepted requirement,
 * counts the tests at HEAD whose name carries its tag ([FR-3.b]), and lists those with none.
 * A sign-off by hand (D7) counts as proof too. Read-only. The full gap report, with CI results and
 * issues, is `req trace` (phase 4); this is the part that needs only the code.
 *
 *   node --no-warnings .claude/scripts/unproven.ts          readable summary
 *   node --no-warnings .claude/scripts/unproven.ts --json   machine-readable
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { RequirementsFile } from "../../packages/requirements/src/index.ts";

const ROOT = resolve(import.meta.dirname, "..", "..");

/**
 * Where proof can live: test files of the app. The harness and the requirements tool test
 * themselves against made-up requirements, so their tags are fixtures, not evidence.
 */
export const EVIDENCE_PATHS = ["*.test.ts", "*.test.tsx", "*.spec.ts", ":(exclude).claude/**", ":(exclude)packages/requirements/**", ":(exclude)scripts/**"];

export interface Unproven {
  proven: number;
  signedOff: number;
  unproven: Record<string, string[]>;
  total: number;
}

/** Test names at HEAD, as raw lines that carry at least one criterion tag. */
function taggedLines(): string {
  try {
    return execFileSync("git", ["grep", "-h", "-E", "\\[(BR|FR|NFR|IR)-[0-9]+\\.[a-z]\\]", "HEAD", "--", ...EVIDENCE_PATHS], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return ""; // git grep exits 1 when nothing matches
  }
}

export function unproven(file: RequirementsFile, lines: string): Unproven {
  const out: Unproven = { proven: 0, signedOff: 0, unproven: {}, total: 0 };
  for (const r of file.requirements) {
    if (r.lifecycle !== "accepted") continue;
    for (const c of r.criteria ?? []) {
      if (c.lifecycle !== "accepted") continue;
      out.total++;
      if (lines.includes(`[${c.id}]`)) out.proven++;
      else if (c.signoff) out.signedOff++;
      else (out.unproven[r.id] ??= []).push(c.id);
    }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = JSON.parse(readFileSync(join(ROOT, "requirements", "requirements.json"), "utf8")) as RequirementsFile;
  const result = unproven(file, taggedLines());
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const open = Object.values(result.unproven).flat().length;
    console.log(`Accepted criteria: ${result.total}. Proven by a tagged test: ${result.proven}. Signed off by hand: ${result.signedOff}. Not yet proven: ${open}.`);
    for (const [id, cs] of Object.entries(result.unproven)) console.log(`  ${id}: ${cs.join(", ")}`);
  }
}
