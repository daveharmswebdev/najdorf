// The test files in a checkout, read from the filesystem (Render's checkout may have no .git).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { TestFile } from "./promises.ts";

/**
 * Folders never searched for evidence: dependencies, git's own folder, and .claude/, whose
 * harness tests use made-up requirement IDs (fixtures, not evidence), as in .claude/scripts/unproven.ts.
 */
export const SKIPPED_DIRS = new Set(["node_modules", ".git", ".claude"]);

/** Where proof can live: the same file patterns unproven.ts searches. */
export const isTestFile = (name: string): boolean => /\.(test\.tsx?|spec\.ts)$/.test(name);

/** Every test file under `root`, with its path relative to root ('/'-separated) and content, sorted by path. */
export function scanTestFiles(root: string): TestFile[] {
  const out: TestFile[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && isTestFile(entry.name)) {
        out.push({ path: relative(root, full).split(sep).join("/"), content: readFileSync(full, "utf8") });
      }
    }
  };
  walk(root);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
