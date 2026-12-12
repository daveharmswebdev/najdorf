// NFR-13.a: one command from the repo root runs the app.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

it("[NFR-13.a] `pnpm start` from the repo root serves the app: /api/health answers ok, and SIGTERM stops it", async () => {
  const port = await freePort();
  const dataDir = mkdtempSync(join(tmpdir(), "najdorf-start-"));
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), HOST: "127.0.0.1", DATA_DIR: dataDir };
  delete env.RENDER_GIT_COMMIT; // so the version is "dev", as locally
  const child = spawn("pnpm", ["start"], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true, // its own process group, so the whole tree can be stopped together
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  try {
    let health: unknown = null;
    for (let i = 0; i < 150 && health === null; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (res.ok) health = await res.json();
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    expect(health, output).toEqual({ ok: true, version: "dev" });
  } finally {
    process.kill(-child.pid!, "SIGTERM");
  }
  await exited;
  await expect(fetch(`http://127.0.0.1:${port}/api/health`)).rejects.toThrow();
  rmSync(dataDir, { recursive: true, force: true });
}, 30_000);
