// Issue #3 (a chore): `secrets.ts --staged` scans what is about to be committed, so a pre-commit
// hook can refuse a commit that adds a secret. It reads each staged path's content from the index,
// never the working copy.
//
// Every secret-looking string below is built at runtime by joining parts, so this file itself
// passes the scan. Never write one out whole.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { main, stagedFiles } from "../secrets.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "..", "secrets.ts");

const j = (...parts: string[]): string => parts.join("");
const BODY = j("q7Rk2", "Vx9Lm", "4Tz8N", "p3Wb6", "Hc1Yd", "5Gf0J");
const KEY = j("sk-", "ant-", "api03-", BODY);

/** The environment for git and the CLI, without any GIT_* variable a surrounding hook may have set. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("GIT_")) env[k] = v;
  return env;
}

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function git(root: string, ...args: string[]): void {
  execFileSync("git", args, { cwd: root, env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
}

function write(root: string, path: string, content: string | Buffer): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** A throwaway git repository with no commits. */
function emptyRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "secrets-staged-"));
  roots.push(root);
  git(root, "init", "-q");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
  return root;
}

/** A throwaway git repository with one commit holding `committed`. */
function repo(committed: Record<string, string> = { "README.md": "hello\n" }): string {
  const root = emptyRepo();
  for (const [path, content] of Object.entries(committed)) write(root, path, content);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "base");
  return root;
}

function run(cwd: string, ...args: string[]): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, ["--no-warnings", SCRIPT, ...args], {
      cwd,
      env: cleanEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

describe("secrets --staged: scan what is about to be committed", () => {
  it("fails when a staged file adds a secret, naming path:line and kind", () => {
    const root = repo();
    write(root, "src/config.ts", `// config\nexport const KEY = "${KEY}";\n`);
    git(root, "add", "src/config.ts");
    const r = run(root, "--staged");
    expect(r.code).toBe(1);
    expect(r.out).toContain("src/config.ts:2: Anthropic API key");
    expect(r.out).toContain("1 possible secret in staged files.");
  });

  it("passes a clean staged change and says how many staged files it scanned", () => {
    const root = repo({ "README.md": "hello\n", "src/a.ts": "export const a = 1;\n" });
    write(root, "src/a.ts", "export const a = 2;\n");
    write(root, "src/b ts with spaces.ts", "export const b = 1;\n");
    write(root, "unstaged.ts", "not staged\n");
    git(root, "add", "src/a.ts", "src/b ts with spaces.ts");
    expect(run(root, "--staged")).toEqual({
      code: 0,
      out: "No secrets found: scanned 2 staged files, skipped 0 (binary or over 1 MiB).\n",
    });
  });

  it("does not report a secret that is only in an unstaged working-copy edit", () => {
    const root = repo({ "README.md": "hello\n", "src/a.ts": "export const a = 1;\n" });
    write(root, "src/a.ts", "export const a = 2;\n");
    git(root, "add", "src/a.ts");
    write(root, "src/a.ts", `export const a = 2;\nexport const KEY = "${KEY}";\n`);
    write(root, "README.md", `hello ${KEY}\n`);
    expect(run(root, "--staged")).toEqual({
      code: 0,
      out: "No secrets found: scanned 1 staged file, skipped 0 (binary or over 1 MiB).\n",
    });
  });

  it("still catches a staged secret after it is removed from the working copy", () => {
    const root = repo({ "README.md": "hello\n", "src/a.ts": "export const a = 1;\n" });
    write(root, "src/a.ts", `export const a = 1;\nexport const KEY = "${KEY}";\n`);
    write(root, "src/new.ts", `const k = "${KEY}";\n`);
    git(root, "add", "src/a.ts", "src/new.ts");
    write(root, "src/a.ts", "export const a = 1;\n");
    unlinkSync(join(root, "src/new.ts"));
    const r = run(root, "--staged");
    expect(r.code).toBe(1);
    expect(r.out).toContain("src/a.ts:2: Anthropic API key");
    expect(r.out).toContain("src/new.ts:1: Anthropic API key");
  });

  it("reports a staged .env path, but not .env.example", () => {
    const root = repo();
    write(root, ".env", "NOTHING=here\n");
    write(root, "apps/web/.env.production", "\0binary\n");
    write(root, ".env.example", "ANTHROPIC_API_KEY=\n");
    git(root, "add", "-A");
    const r = run(root, "--staged");
    expect(r.code).toBe(1);
    expect(r.out).toContain(".env:1: tracked .env file");
    expect(r.out).toContain("apps/web/.env.production:1: tracked .env file");
    expect(r.out).not.toContain(".env.example");
  });

  it("does not scan a deleted file, and does scan the new path of a renamed one", () => {
    const root = repo({ "README.md": "hello\n", "old.ts": "export const x = 1;\n" });
    // A committed secret elsewhere: the staged scan looks only at the staged paths.
    const withSecret = repo({ "README.md": "hello\n", "leak.ts": `const k = "${KEY}";\n`, "moved.ts": `export const m = 1;\n// ${"pad ".repeat(20)}\n` });
    git(root, "rm", "-q", "old.ts");
    expect(run(root, "--staged")).toEqual({
      code: 0,
      out: "No secrets found: scanned 0 staged files, skipped 0 (binary or over 1 MiB).\n",
    });

    git(withSecret, "rm", "-q", "leak.ts");
    git(withSecret, "mv", "moved.ts", "renamed.ts");
    const s = stagedFiles(withSecret);
    expect(s.paths).toEqual(["renamed.ts"]);
    expect(run(withSecret, "--staged").code).toBe(0);
  });

  it("skips staged binary blobs and blobs over 1 MiB, but counts them", () => {
    const root = repo();
    write(root, "image.png", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]), Buffer.from(KEY)]));
    write(root, "big.txt", `${"a".repeat(1024 * 1024)}\n${KEY}\n`);
    write(root, "ok.ts", "export const ok = 1;\n");
    git(root, "add", "-A");
    expect(run(root, "--staged")).toEqual({
      code: 0,
      out: "No secrets found: scanned 1 staged file, skipped 2 (binary or over 1 MiB).\n",
    });
  });

  it("never prints the secret value", () => {
    const root = repo();
    write(root, "src/config.ts", `export const KEY = "${KEY}";\n`);
    write(root, ".env.local", `X=${KEY}\n`);
    git(root, "add", "-A");
    const r = run(root, "--staged");
    expect(r.code).toBe(1);
    expect(r.out).toContain(".env.local:1: Anthropic API key");
    expect(r.out).not.toContain(BODY);
    expect(r.out).not.toContain(BODY.slice(0, 8));
  });

  it("main(cwd, out, args) runs the staged scan in-process; main(cwd, out) still runs the full scan", () => {
    const root = repo({ "README.md": "hello\n", "a.ts": "export const a = 1;\n" });
    write(root, "b.ts", "export const b = 1;\n");
    git(root, "add", "b.ts");
    const staged: string[] = [];
    expect(main(root, (l) => staged.push(l), ["--staged"])).toBe(0);
    expect(staged).toEqual(["No secrets found: scanned 1 staged file, skipped 0 (binary or over 1 MiB)."]);
    const full: string[] = [];
    expect(main(root, (l) => full.push(l))).toBe(0);
    expect(full).toEqual(["No secrets found: scanned 3 tracked files, skipped 0 (binary or over 1 MiB)."]);
  });

  it("rejects an unknown argument with a usage message", () => {
    const root = repo();
    const r = run(root, "--stagd");
    expect(r.code).toBe(2);
    expect(r.out).toContain("usage: node --no-warnings scripts/checks/secrets.ts [--staged]");
  });

  it("scans a regular file holding a key that replaces a committed symlink (a typechange)", () => {
    const root = repo({ "README.md": "hello\n", "target.txt": "nothing\n" });
    symlinkSync("target.txt", join(root, "link"));
    git(root, "add", "link");
    git(root, "commit", "-q", "-m", "link");
    unlinkSync(join(root, "link"));
    write(root, "link", `const k = "${KEY}";\n`);
    git(root, "add", "link");
    const r = run(root, "--staged");
    expect(r.code).toBe(1);
    expect(r.out).toContain("link:1: Anthropic API key");
  });

  it("reports a committed .env turned into a symlink (a typechange)", () => {
    const root = repo({ "README.md": "hello\n", ".env": "A=1\n", "target.txt": "nothing\n" });
    unlinkSync(join(root, ".env"));
    symlinkSync("target.txt", join(root, ".env"));
    git(root, "add", ".env");
    const r = run(root, "--staged");
    expect(r.code).toBe(1);
    expect(r.out).toContain(".env:1: tracked .env file");
  });

  it("reports a newly staged .env symlink as a tracked .env file, without reading through it", () => {
    const root = repo({ "README.md": "hello\n", "target.txt": `const k = "${KEY}";\n` });
    mkdirSync(join(root, "d"));
    symlinkSync("../target.txt", join(root, "d", ".env"));
    git(root, "add", "d/.env");
    const r = run(root, "--staged");
    expect(r.code).toBe(1);
    expect(r.out).toBe(
      "d/.env:1: tracked .env file\n1 possible secret in staged files. Remove it, take the value from an environment variable, and rotate any real key.\n",
    );
  });

  it("does not report a staged deletion of a file that held a secret, nor of a .env file", () => {
    const root = repo({ "README.md": "hello\n", "leak.ts": `const k = "${KEY}";\n` });
    // Committing a .env needs a second commit: the fixture repo committed it on purpose.
    write(root, ".env", `X=${KEY}\n`);
    git(root, "add", ".env");
    git(root, "commit", "-q", "-m", "env");
    git(root, "rm", "-q", "leak.ts", ".env");
    expect(run(root, "--staged")).toEqual({
      code: 0,
      out: "No secrets found: scanned 0 staged files, skipped 0 (binary or over 1 MiB).\n",
    });
  });

  it("catches a staged secret in the initial commit, when there is no HEAD yet", () => {
    const root = emptyRepo();
    write(root, "ok.ts", "export const ok = 1;\n");
    write(root, "src/config.ts", `export const KEY = "${KEY}";\n`);
    git(root, "add", "-A");
    const r = run(root, "--staged");
    expect(r.code).toBe(1);
    expect(r.out).toContain("src/config.ts:1: Anthropic API key");
  });
});

describe("secrets --staged inside a real pre-commit hook", () => {
  /** A repository whose pre-commit hook runs the staged scan, exactly as .githooks/pre-commit does. */
  function hookedRepo(committed: Record<string, string>): string {
    const root = repo(committed);
    const hooks = mkdtempSync(join(tmpdir(), "secrets-hooks-"));
    roots.push(hooks);
    const hook = join(hooks, "pre-commit");
    // No env scrubbing here: git sets GIT_INDEX_FILE for the hook and the scan must honor it.
    writeFileSync(hook, `#!/bin/sh\nexec "${process.execPath}" --no-warnings "${SCRIPT}" --staged\n`);
    chmodSync(hook, 0o755);
    git(root, "config", "core.hooksPath", hooks);
    return root;
  }

  /** Runs `git commit` from the cleaned outer environment; returns the exit code and output. */
  function commit(root: string, ...args: string[]): { code: number; out: string } {
    try {
      const out = execFileSync("git", ["commit", "-q", "-m", "change", ...args], {
        cwd: root,
        env: cleanEnv(),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { code: 0, out };
    } catch (e) {
      const err = e as { status: number; stdout: string; stderr: string };
      return { code: err.status, out: `${err.stdout}${err.stderr}` };
    }
  }

  const head = (root: string): string =>
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, env: cleanEnv(), encoding: "utf8" }).trim();

  it("refuses `git commit -a` when an unstaged edit to a tracked file adds a secret", () => {
    const root = hookedRepo({ "README.md": "hello\n", "a.ts": "export const a = 1;\n" });
    const before = head(root);
    write(root, "a.ts", `export const a = 1;\nexport const KEY = "${KEY}";\n`);
    const r = commit(root, "-a");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("a.ts:2: Anthropic API key");
    expect(r.out).not.toContain(BODY);
    expect(head(root)).toBe(before);
  });

  it("`git commit <path>` refuses a secret in that path", () => {
    const root = hookedRepo({ "README.md": "hello\n", "a.ts": "export const a = 1;\n" });
    const before = head(root);
    write(root, "a.ts", `export const KEY = "${KEY}";\n`);
    const r = commit(root, "a.ts");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("a.ts:1: Anthropic API key");
    expect(head(root)).toBe(before);
  });

  it("`git commit <path>` ignores a secret staged only in a file the partial commit leaves out", () => {
    const root = hookedRepo({ "README.md": "hello\n", "a.ts": "export const a = 1;\n", "b.ts": "export const b = 1;\n" });
    const before = head(root);
    write(root, "b.ts", `export const KEY = "${KEY}";\n`);
    git(root, "add", "b.ts");
    write(root, "a.ts", "export const a = 2;\n");
    const r = commit(root, "a.ts");
    expect(r).toEqual({ code: 0, out: "" });
    expect(head(root)).not.toBe(before);
  });
});
