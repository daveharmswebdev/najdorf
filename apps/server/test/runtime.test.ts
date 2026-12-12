// What main.ts runs: configuration from the environment, and a clean shutdown on SIGTERM.
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readConfig, start } from "../src/runtime.ts";
import { FakeEngines } from "./fake-engine.ts";

// Each started server saves its games in a fresh temporary DATA_DIR, never in the checkout.
const dirs: string[] = [];
const dataDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "najdorf-runtime-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fakeProcess() {
  return Object.assign(new EventEmitter(), { exit: vi.fn((_code: number) => undefined) });
}

const post = (base: string, body: unknown) =>
  fetch(`${base}/api/games`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("configuration", () => {
  it("reads the engine cap and idle time from MAX_ENGINES and ENGINE_IDLE_MS, falling back to 3 and 2 minutes", () => {
    expect(readConfig({})).toMatchObject({ port: 3000, host: "0.0.0.0", version: "dev", commit: null, maxEngines: 3, engineIdleMs: 120_000 });
    expect(readConfig({ MAX_ENGINES: "5", ENGINE_IDLE_MS: "60000", PORT: "8080", HOST: "127.0.0.1", RENDER_GIT_COMMIT: "0123456789abc", DATA_DIR: "/var/data" }))
      .toEqual({ port: 8080, host: "127.0.0.1", version: "0123456", commit: "0123456789abc", maxEngines: 5, engineIdleMs: 60_000, dataDir: "/var/data" });
    expect(readConfig({}).dataDir).toBe(resolve("data")); // ./data, relative to the working directory
    for (const bad of ["", "0", "-2", "2.5", "three", "1e3x"]) {
      expect(readConfig({ MAX_ENGINES: bad, ENGINE_IDLE_MS: bad }), bad).toMatchObject({ maxEngines: 3, engineIdleMs: 120_000 });
    }
  });

  it("the running server applies MAX_ENGINES: with 1, a second game needing the bot is refused with 503", async () => {
    const engines = new FakeEngines();
    const proc = fakeProcess();
    const { server, games, store } = await start({ PORT: "0", HOST: "127.0.0.1", MAX_ENGINES: "1", DATA_DIR: dataDir() }, { createEngine: engines.factory, proc });
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      expect((await post(base, { color: "black", strength: 1400 })).status).toBe(201);
      const refused = await post(base, { color: "black", strength: 1400 });
      expect(refused.status).toBe(503);
      expect(engines.created).toBe(1);
    } finally {
      await games.closeAll();
      await new Promise((r) => server.close(r));
      store.close();
    }
  });
});

describe("shutdown", () => {
  it("on SIGTERM, stops the server, closes every live engine and the database, then exits 0", async () => {
    const engines = new FakeEngines();
    const proc = fakeProcess();
    const { server, store } = await start({ PORT: "0", HOST: "127.0.0.1", DATA_DIR: dataDir() }, { createEngine: engines.factory, proc });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await post(base, { color: "black", strength: 1400 })).status).toBe(201);
    expect(engines.live).toBe(1);
    proc.emit("SIGTERM");
    await vi.waitFor(() => expect(proc.exit).toHaveBeenCalledWith(0));
    expect(engines.live).toBe(0);
    expect(server.listening).toBe(false);
    expect(store.isOpen()).toBe(false); // the database is closed too
    expect(() => store.load("any")).toThrow();
  });
});
