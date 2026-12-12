// What main.ts runs, as functions a test can drive: configuration from the environment (NFR-13),
// and a clean shutdown on SIGTERM that closes every engine.
import type { Server } from "node:http";
import type { Engine } from "@najdorf/engine";
import { createGames, DEFAULT_IDLE_MS, DEFAULT_MAX_ENGINES, type Games } from "./games.ts";
import { type Board, loadBoard } from "./promises.ts";
import { createServer } from "./server.ts";

export interface Config {
  port: number;
  host: string;
  /** The deployed commit (Render sets RENDER_GIT_COMMIT), or "dev" locally. */
  version: string;
  /** The full deployed commit SHA (RENDER_GIT_COMMIT), or null locally: the promise board links to it. */
  commit: string | null;
  /** Live Stockfish processes at most (MAX_ENGINES). */
  maxEngines: number;
  /** An engine is released after this long without a bot move (ENGINE_IDLE_MS). */
  engineIdleMs: number;
}

type Env = Record<string, string | undefined>;

/** A positive integer from the environment, or the fallback when missing or invalid. */
function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || !/^\d+$/.test(value.trim())) return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export function readConfig(env: Env): Config {
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? "0.0.0.0",
    version: env.RENDER_GIT_COMMIT?.slice(0, 7) ?? "dev",
    commit: env.RENDER_GIT_COMMIT || null,
    maxEngines: positiveInt(env.MAX_ENGINES, DEFAULT_MAX_ENGINES),
    engineIdleMs: positiveInt(env.ENGINE_IDLE_MS, DEFAULT_IDLE_MS),
  };
}

export interface StartDeps {
  createEngine: () => Promise<Engine>;
  /** The process to take SIGTERM from and exit: `process`, or a stand-in in tests. */
  proc: { on(event: "SIGTERM", listener: () => void): unknown; exit(code: number): unknown };
  log?: (line: string) => void;
  /** Builds the promise board (#18). Defaults to loadBoard; a test can inject one that fails. */
  loadBoard?: (options: { sha: string | null }) => Board;
}

/** Stop taking requests, close every engine, then exit 0. */
export async function shutdown(server: Server, games: Games): Promise<void> {
  const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  await Promise.all([stopped, games.closeAll()]);
}

/** Start the server from the environment, and stop it cleanly on SIGTERM (Render sends it before replacing an instance). */
export async function start(env: Env, deps: StartDeps): Promise<{ server: Server; games: Games; config: Config }> {
  const config = readConfig(env);
  const games = createGames({ createEngine: deps.createEngine, maxEngines: config.maxEngines, idleMs: config.engineIdleMs });
  // The board fails on its own: if it can't be built, the game still runs and /promises answers 503.
  let promises: Board | null;
  try {
    promises = (deps.loadBoard ?? loadBoard)({ sha: config.commit });
  } catch (err) {
    promises = null;
    (deps.log ?? console.error)(`The promise board could not be built: ${err instanceof Error ? err.message : String(err)}`);
  }
  const server = createServer({ version: config.version, games, promises });
  await new Promise<void>((resolve) => server.listen(config.port, config.host, resolve));
  deps.log?.(`najdorf ${config.version} listening on http://${config.host}:${config.port} (at most ${config.maxEngines} engines)`);
  deps.proc.on("SIGTERM", () => {
    void shutdown(server, games).finally(() => deps.proc.exit(0));
  });
  return { server, games, config };
}
