// NFR-12.a: no API key or other secret is present in any tracked file.
//
// Every secret-looking string below is built at runtime by joining parts, so this file itself
// passes the scan. Never write one out whole.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { scan, scanFile } from "../secrets.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "..", "secrets.ts");
const ROOT = join(HERE, "..", "..", "..");

const j = (...parts: string[]): string => parts.join("");
// Random-looking bodies, assembled so no literal here looks like a key.
const ALNUM = j("q7Rk2", "Vx9Lm", "4Tz8N", "p3Wb6", "Hc1Yd", "5Gf0J", "s8Ku2", "Ea7Pw");
const UPPER16 = j("Q7RK2VX9", "LM4TZ8NP");

/** One fixture per kind of secret the check must catch. */
const SECRETS: { kind: string; line: string }[] = [
  { kind: "Anthropic API key", line: `const k = "${j("sk-", "ant-", "api03-", ALNUM)}";` },
  { kind: "GitHub token", line: `GH=${j("gh", "p_", ALNUM.slice(0, 36))}` },
  { kind: "GitHub token", line: `GH=${j("gh", "o_", ALNUM.slice(0, 36))}` },
  { kind: "GitHub token", line: `GH=${j("gh", "s_", ALNUM.slice(0, 36))}` },
  { kind: "GitHub token", line: `GH=${j("gh", "u_", ALNUM.slice(0, 36))}` },
  { kind: "GitHub token", line: `GH=${j("gh", "r_", ALNUM.slice(0, 36))}` },
  { kind: "GitHub token", line: `GH=${j("github", "_pat_", "11ABC", ALNUM)}` },
  { kind: "AWS access key ID", line: `aws = ${j("AK", "IA", UPPER16)}` },
  { kind: "Lichess token", line: `lichess: ${j("li", "p_", ALNUM.slice(0, 20))}` },
  { kind: "Slack token", line: `slack ${j("xo", "xb-", "1234-5678-", ALNUM.slice(0, 12))}` },
  { kind: "Slack token", line: `slack ${j("xo", "xp-", ALNUM.slice(0, 12))}` },
  { kind: "private key", line: j("-----BEGIN ", "RSA ", "PRIVATE KEY", "-----") },
  { kind: "private key", line: j("-----BEGIN ", "PRIVATE KEY", "-----") },
  { kind: "secret assigned to a name", line: j("api", "_key = ", '"', ALNUM.slice(0, 24), '"') },
  { kind: "secret assigned to a name", line: j("const API", "-KEY: ", "'", ALNUM.slice(0, 24), "'") },
  { kind: "secret assigned to a name", line: j('"client_', 'secret": ', '"', ALNUM.slice(0, 30), '/+="') },
  { kind: "secret assigned to a name", line: j("  Token", " = ", '"', ALNUM.slice(0, 20), '"') },
  { kind: "secret assigned to a name", line: j("PASS", "WORD=", '"', ALNUM.slice(0, 22), '"') },
];

function run(cwd: string): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, ["--no-warnings", SCRIPT], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

/** A throwaway git repository with these files staged (git ls-files lists staged files). */
function gitRepo(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), "secrets-"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  execFileSync("git", ["add", "-A"], { cwd: root });
  return root;
}

describe("secrets: no secret in any tracked file", () => {
  it("[NFR-12.a] the repository at HEAD holds no secret in any tracked file", () => {
    const r = run(ROOT);
    expect(r.out).toMatch(/^No secrets found: scanned \d+ tracked files, skipped \d+ \(binary or over 1 MiB\)\.\n$/);
    expect(r.code).toBe(0);
  });

  it("[NFR-12.a] catches each kind of secret: Anthropic, GitHub, AWS, Lichess and Slack keys, private keys, and long literals assigned to secret names", () => {
    for (const { kind, line } of SECRETS) {
      const content = `first line\n\n${line}\nlast line\n`;
      expect(scanFile("src/config.ts", content), kind).toEqual([{ path: "src/config.ts", line: 3, kind }]);
    }
  });

  it("[NFR-12.a] catches a tracked .env or .env.<anything> file, but not .env.example", () => {
    const found = scan([
      { path: ".env", content: "NOTHING=here\n" },
      { path: "apps/web/.env.production", content: "" },
      { path: ".env.local", content: "" },
      { path: ".env.example", content: "ANTHROPIC_API_KEY=\n" },
      { path: "docs/env.md", content: "" },
      { path: "src/.environment.ts", content: "" },
    ]);
    expect(found).toEqual([
      { path: ".env", line: 1, kind: "tracked .env file" },
      { path: "apps/web/.env.production", line: 1, kind: "tracked .env file" },
      { path: ".env.local", line: 1, kind: "tracked .env file" },
    ]);
  });

  it("[NFR-12.a] catches prefix-shaped keys even when their random body happens to spell a placeholder word", () => {
    const cases: { kind: string; line: string }[] = [
      { kind: "Anthropic API key", line: j("sk-", "ant-", "api03-", "aB3d", "Your", "9kLm2Qx7Rt5Vw1Zp") },
      { kind: "GitHub token", line: j("gh", "p_", "Ab12", "ExampLe", ALNUM.slice(0, 30)) },
      { kind: "GitHub token", line: j("github", "_pat_", "11ABC", "dummy", ALNUM.slice(0, 20)) },
      { kind: "AWS access key ID", line: j("AK", "IA", "Q7RK", "EXAMPLE", "2VX9L") },
      { kind: "Lichess token", line: j("li", "p_", "Redacted", ALNUM.slice(0, 12)) },
      { kind: "Slack token", line: j("xo", "xb-", "1234-", "placeholder", "-", ALNUM.slice(0, 8)) },
      { kind: "Slack token", line: j("xo", "xp-", "x".repeat(8), ALNUM.slice(0, 8)) },
    ];
    for (const { kind, line } of cases) {
      expect(scanFile("a.ts", `${line}\n`), kind).toEqual([{ path: "a.ts", line: 1, kind }]);
    }
    // The one exact exception: the AWS documentation's example key ID.
    expect(scanFile("a.ts", j("AK", "IA", "IOSFODNN7", "EXAMPLE"))).toEqual([]);
  });

  it("[NFR-12.a] the CLI reports a tracked .env file even when it is binary, over 1 MiB, or a symlink", () => {
    const root = gitRepo({
      ".env": "A=1\n\0\n",
      "big/.env.local": `${"a".repeat(1024 * 1024 + 10)}\n`,
      "real.txt": "nothing here\n",
      ".env.example": "A=\n",
    });
    mkdirSync(join(root, "cfg"));
    symlinkSync("../real.txt", join(root, "cfg", ".env.production"));
    execFileSync("git", ["add", "-A"], { cwd: root });
    const r = run(root);
    expect(r.code).toBe(1);
    expect(r.out).toContain(".env:1: tracked .env file");
    expect(r.out).toContain("big/.env.local:1: tracked .env file");
    expect(r.out).toContain("cfg/.env.production:1: tracked .env file");
    expect(r.out).not.toContain(".env.example");
  });

  it("[NFR-12.a] does not catch placeholders, environment lookups or short values", () => {
    const content = [
      'ANTHROPIC_API_KEY="your-key-here"',
      j("api", "_key = ", '"', "your-api-key-goes-here-please", '"'),
      j("token: ", '"', "xxxxxxxxxxxxxxxxxxxxxxxxxxxx", '"'),
      j("password = ", '"', "<placeholder-for-the-password>", '"'),
      "const key = process.env.ANTHROPIC_API_KEY;",
      j("token = ", '"', "short", '"'),
      j("sk-", "ant-", "your-key-here"),
      j("aws = ", "AK", "IA", "IOSFODNN7", "EXAMPLE"),
      "-----BEGIN PUBLIC KEY-----",
      "The secret is that there is no password.",
    ].join("\n");
    expect(scanFile("README.md", content)).toEqual([]);
  });

  it("[NFR-12.a] reports every finding in a file, each on its own line number", () => {
    const content = SECRETS.map((s) => s.line).join("\n");
    const found = scanFile("all.txt", content);
    expect(found.map((f) => f.line)).toEqual(SECRETS.map((_, i) => i + 1));
  });

  it("[NFR-12.a] the CLI fails on a git repository that tracks a secret, names path:line and kind, and never prints the value", () => {
    const key = j("sk-", "ant-", "api03-", ALNUM);
    const root = gitRepo({
      "src/ok.ts": "export const ok = 1;\n",
      "src/config.ts": `// config\nexport const KEY = "${key}";\n`,
      ".env.local": `X=${key}\n`,
    });
    const r = run(root);
    expect(r.code).toBe(1);
    expect(r.out).toContain("src/config.ts:2: Anthropic API key");
    expect(r.out).toContain(".env.local:1: tracked .env file");
    expect(r.out).toContain(".env.local:1: Anthropic API key");
    expect(r.out).not.toContain(ALNUM);
    expect(r.out).not.toContain(ALNUM.slice(0, 8));
  });

  it("[NFR-12.a] the CLI skips binary files and files over 1 MiB, and passes a clean repository", () => {
    const key = j("sk-", "ant-", "api03-", ALNUM);
    const root = gitRepo({
      "image.png": Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]), Buffer.from(key)]),
      "big.txt": `${"a".repeat(1024 * 1024)}\n${key}\n`,
      "src/ok.ts": "export const ok = 1;\n",
    });
    expect(run(root)).toEqual({ code: 0, out: "No secrets found: scanned 1 tracked file, skipped 2 (binary or over 1 MiB).\n" });
  });

  it("[NFR-12.a] CI runs the secrets check on pushes and pull requests, in the test job", () => {
    const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
    const testJob = ci.slice(ci.indexOf("  test:"), ci.indexOf("  pr-note:") === -1 ? undefined : ci.indexOf("  pr-note:"));
    expect(testJob).toContain("run: node --no-warnings scripts/checks/secrets.ts");
    expect(testJob).not.toMatch(/^\s{4}if:/m);
  });
});
