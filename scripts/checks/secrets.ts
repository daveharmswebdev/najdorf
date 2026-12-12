// NFR-12.a: no API key or other secret in any tracked file. CI runs this on pushes and pull requests:
//
//   node --no-warnings scripts/checks/secrets.ts
//
// Scans every file `git ls-files` lists (binary files and files over 1 MiB are skipped). Each finding
// is reported as path:line and the kind of secret; the matched value is never printed.
// Exit 1 on any finding, else 0.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface Finding {
  path: string;
  /** 1-based line number. */
  line: number;
  /** What kind of secret it looks like. Never the value. */
  kind: string;
}

export interface TrackedFile {
  path: string;
  content: string;
}

export const MAX_BYTES = 1024 * 1024;

/** The patterns, each with the kind it reports. All global so every match is found. */
const RULES: { kind: string; pattern: RegExp }[] = [
  { kind: "Anthropic API key", pattern: /sk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "GitHub token", pattern: /\b(?:gh[poshur]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/g },
  { kind: "AWS access key ID", pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: "Lichess token", pattern: /\blip_[A-Za-z0-9]{16,}/g },
  { kind: "Slack token", pattern: /\bxox[abpr]-[A-Za-z0-9-]{10,}/g },
  { kind: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  {
    kind: "secret assigned to a name",
    pattern: /(?:api[_-]?key|secret|token|password)["']?\s*[:=]\s*["']([A-Za-z0-9_\-/+=]{20,})["']/gi,
  },
];

/** A value made of placeholder words is documentation, not a secret. */
const PLACEHOLDER = /your|example|placeholder|changeme|dummy|redacted|x{6,}|\*{6,}/i;

/** A tracked .env file is a finding by itself, whatever it holds; .env.example is the documented template. */
function isEnvFile(path: string): boolean {
  const name = basename(path);
  return (name === ".env" || name.startsWith(".env.")) && name !== ".env.example";
}

/** Scans one file's content. Pure. */
export function scanFile(path: string, content: string): Finding[] {
  const found: Finding[] = [];
  const seen = new Set<string>();
  const add = (line: number, kind: string): void => {
    const key = `${line}\0${kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ path, line, kind });
  };
  if (isEnvFile(path)) add(1, "tracked .env file");

  // Start offset of each line, to turn a match index into a line number.
  const starts = [0];
  for (let i = 0; i < content.length; i++) if (content[i] === "\n") starts.push(i + 1);
  const lineOf = (index: number): number => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const hits: { index: number; kind: string }[] = [];
  for (const { kind, pattern } of RULES) {
    for (const m of content.matchAll(pattern)) {
      const value = m[1] ?? m[0];
      if (PLACEHOLDER.test(value)) continue;
      hits.push({ index: m.index, kind });
    }
  }
  hits.sort((a, b) => a.index - b.index);
  for (const h of hits) add(lineOf(h.index), h.kind);
  return found;
}

/** Scans (path, content) pairs. Pure: no git, no file system. */
export function scan(files: TrackedFile[]): Finding[] {
  return files.flatMap((f) => scanFile(f.path, f.content));
}

/** Reads every tracked file under the git repository holding `cwd`. Skips binary and oversized files. */
export function trackedFiles(cwd: string): { files: TrackedFile[]; skipped: number } {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" }).trim();
  const paths = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter(Boolean);
  const files: TrackedFile[] = [];
  let skipped = 0;
  for (const path of paths) {
    const full = join(root, path);
    let size: number;
    try {
      const stat = lstatSync(full);
      if (!stat.isFile()) continue; // a symlink or a submodule; a deleted file is not there to leak
      size = stat.size;
    } catch {
      continue;
    }
    if (size > MAX_BYTES) {
      skipped++;
      continue;
    }
    const bytes = readFileSync(full);
    if (bytes.subarray(0, 8000).includes(0)) {
      skipped++;
      continue;
    }
    files.push({ path, content: bytes.toString("utf8") });
  }
  return { files, skipped };
}

/** The CI entry. Returns the exit code. */
export function main(cwd: string = process.cwd(), out: (line: string) => void = console.log): number {
  const { files, skipped } = trackedFiles(cwd);
  // .env files are findings even when skipped for size or content.
  const found = scan(files);
  if (found.length) {
    for (const f of found) out(`${f.path}:${f.line}: ${f.kind}`);
    out(`${found.length} possible secret${found.length === 1 ? "" : "s"} in tracked files. Remove ${found.length === 1 ? "it" : "them"}, take the value from an environment variable, and rotate any real key.`);
    return 1;
  }
  out(`No secrets found: scanned ${files.length} tracked file${files.length === 1 ? "" : "s"}, skipped ${skipped} (binary or over 1 MiB).`);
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

if (isEntry()) process.exitCode = main();
