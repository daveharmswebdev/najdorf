// Games survive and are saved (#24, slice 4): one SQLite file (IR-7). A "server restart" and a
// "redeploy" are both a new process on the same database file: here, closing the games (and the
// server) and opening new ones on the same file.
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Chess } from "chess.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGames, type Games } from "../src/games.ts";
import { start } from "../src/runtime.ts";
import { createServer } from "../src/server.ts";
import { DB_FILE, openStore, type Store } from "../src/store.ts";
import { openGame, RECONNECTING, startNewGame, view, type FetchLike, type GameView } from "../public/board.js";
import { FakeEngines } from "./fake-engine.ts";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

interface App {
  games: Games;
  store: Store;
  engines: FakeEngines;
  server?: Server;
  base?: string;
}

const dirs: string[] = [];
let apps: App[] = [];

function newDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "najdorf-test-"));
  dirs.push(dir);
  return dir;
}
const newFile = (): string => join(newDir(), DB_FILE);

/** Games on the database file: one "process". */
function boot(file: string, store: Store = openStore(file)): App {
  const engines = new FakeEngines();
  const app: App = { games: createGames({ createEngine: engines.factory, store }), store, engines };
  apps.push(app);
  return app;
}

/** The same, behind the HTTP server. */
async function serve(file: string): Promise<App & { base: string }> {
  const app = boot(file);
  app.server = createServer({ version: "test", games: app.games, promises: null });
  await new Promise<void>((resolve) => app.server!.listen(0, "127.0.0.1", resolve));
  app.base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  return app as App & { base: string };
}

/** Stop the "process": the server, every engine, the database. */
async function stop(app: App): Promise<void> {
  apps = apps.filter((a) => a !== app);
  if (app.server) await new Promise<void>((resolve) => app.server!.close(() => resolve()));
  await app.games.closeAll();
  app.store.close();
}

afterEach(async () => {
  for (const app of [...apps]) await stop(app);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function call(base: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: any; text: string; headers: Headers }> {
  const init: RequestInit = { method, redirect: "manual" };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: res.status, json, text, headers: res.headers };
}

/** What a separate connection reads in the file: the game's row, its moves, its messages. */
function inFile(file: string, id: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const game = db.prepare("SELECT status, result, ended_reason, pgn FROM games WHERE id = ?").get(id) as
      | { status: string; result: string | null; ended_reason: string | null; pgn: string | null }
      | undefined;
    const moves = (db.prepare("SELECT uci FROM moves WHERE game_id = ? ORDER BY ply").all(id) as { uci: string }[]).map((m) => m.uci);
    const messages = db.prepare("SELECT ply, kind, text FROM messages WHERE game_id = ? ORDER BY seq").all(id) as unknown as {
      ply: number;
      kind: string;
      text: string;
    }[];
    return { game, moves, messages: messages.map((m) => ({ ...m })) };
  } finally {
    db.close();
  }
}

/** A FetchLike for the page's functions, sending its requests to the test server. */
const through =
  (base: string): FetchLike =>
  (path, init) =>
    fetch(`${base}${path}`, init as RequestInit);

/** A store whose writes throw while `fail.on` is true, as a full or broken disk would. */
function failingStore(file: string): { store: Store; fail: { on: boolean } } {
  const inner = openStore(file);
  const fail = { on: false };
  const guard =
    <A extends unknown[]>(fn: (...args: A) => void) =>
    (...args: A): void => {
      if (fail.on) throw new Error("disk I/O error");
      fn(...args);
    };
  return {
    fail,
    store: {
      ...inner,
      insertGame: guard(inner.insertGame),
      saveMoves: guard(inner.saveMoves),
      updateGame: guard(inner.updateGame),
      appendMessage: guard(inner.appendMessage),
    },
  };
}

describe("a game survives a refresh, a restart and a redeploy (NFR-14.a)", () => {
  it("[NFR-14.a] a game in progress with a tutor message and a chat message is the same after the games are closed and reopened on the same database file", async () => {
    const file = newFile();
    const first = boot(file);
    first.engines.script = ["e7e5", "b8c6"];
    const g = await first.games.create({ color: "white", strength: 1400 });
    await first.games.move(g.id, { uci: "e2e4" });
    await first.games.addMessage(g.id, { kind: "tutor", text: "A classical start: the centre." });
    await first.games.move(g.id, { uci: "g1f3" });
    await first.games.addMessage(g.id, { kind: "chat", text: "Why not d4?" });
    const before = await first.games.get(g.id);
    expect(before.moves).toEqual(["e4", "e5", "Nf3", "Nc6"]);
    await stop(first);

    const second = boot(file);
    const after = await second.games.get(g.id);
    expect(after).toEqual(before);
    expect(after.fen).toBe(before.fen);
    expect(after.turn).toBe("white");
    expect(after.messages).toEqual([
      { ply: 2, kind: "tutor", text: "A classical start: the centre." },
      { ply: 4, kind: "chat", text: "Why not d4?" },
    ]);
    // and it carries on from there
    expect((await second.games.move(g.id, { uci: "f1b5" })).moves).toHaveLength(6);
  });

  it("[NFR-14.a] through the HTTP server: a refresh (a second GET) and a restart on the same file both answer the same game, messages included", async () => {
    const file = newFile();
    const first = await serve(file);
    first.engines.script = ["c7c5"];
    const created = await call(first.base, "POST", "/api/games", { color: "white", strength: 1600 });
    expect(created.status).toBe(201);
    const id = created.json.id as string;
    expect((await call(first.base, "POST", `/api/games/${id}/moves`, { uci: "e2e4" })).status).toBe(200);
    await first.games.addMessage(id, { kind: "tutor", text: "The Sicilian." });
    await first.games.addMessage(id, { kind: "chat", text: "Is that the Najdorf?" });
    const shown = await call(first.base, "GET", `/api/games/${id}`);
    const refreshed = await call(first.base, "GET", `/api/games/${id}`);
    expect(refreshed.json).toEqual(shown.json);
    await stop(first);

    const second = await serve(file);
    const reopened = await call(second.base, "GET", `/api/games/${id}`);
    expect(reopened.status).toBe(200);
    expect(reopened.json).toEqual(shown.json);
    expect(reopened.json).toMatchObject({ moves: ["e4", "c5"], turn: "white", strength: 1600, status: "playing" });
    expect(reopened.json.messages.map((m: { text: string }) => m.text)).toEqual(["The Sicilian.", "Is that the Najdorf?"]);
    expect((await call(second.base, "GET", `/games/${id}`)).status).toBe(200);
  });

  it("[NFR-14.a] a game dropped from memory by the cap is read back from the file, never lost", async () => {
    const file = newFile();
    const engines = new FakeEngines();
    const store = openStore(file);
    const games = createGames({ createEngine: engines.factory, store, maxGames: 2 });
    apps.push({ games, store, engines });
    const a = await games.create({ color: "white", strength: 1400 });
    const afterMove = await games.move(a.id, { uci: "d2d4" });
    await games.create({ color: "white", strength: 1400 });
    await games.create({ color: "white", strength: 1400 });
    expect(games.stats().games).toBe(2);
    expect(await games.get(a.id)).toEqual(afterMove);
  });
});

describe("saved before acknowledged (NFR-14.b)", () => {
  it("[NFR-14.b] when the API answers, the new game, the player's move with the bot's reply, the takeback and the message are already in the database file", async () => {
    const file = newFile();
    const app = await serve(file);
    app.engines.script = ["e7e5", "g8f6"];
    const created = await call(app.base, "POST", "/api/games", { color: "white", strength: 1400 });
    const id = created.json.id as string;
    expect(inFile(file, id).game).toMatchObject({ status: "playing", result: null });

    expect((await call(app.base, "POST", `/api/games/${id}/moves`, { uci: "e2e4" })).status).toBe(200);
    expect(inFile(file, id).moves).toEqual(["e2e4", "e7e5"]);
    expect((await call(app.base, "POST", `/api/games/${id}/moves`, { uci: "g1f3" })).status).toBe(200);
    expect(inFile(file, id).moves).toEqual(["e2e4", "e7e5", "g1f3", "g8f6"]);

    expect((await call(app.base, "POST", `/api/games/${id}/takeback`)).status).toBe(200);
    expect(inFile(file, id).moves).toEqual(["e2e4", "e7e5"]);

    await app.games.addMessage(id, { kind: "tutor", text: "Both knights next." });
    expect(inFile(file, id).messages).toEqual([{ ply: 2, kind: "tutor", text: "Both knights next." }]);
  });

  it("[NFR-14.b] when the database cannot be written, the move, the takeback and the message each fail and the game is left as it was, in memory and in the file", async () => {
    const file = newFile();
    const { store, fail } = failingStore(file);
    const app = boot(file, store);
    app.engines.script = ["e7e5", "b8c6"];
    const g = await app.games.create({ color: "white", strength: 1400 });
    await app.games.move(g.id, { uci: "e2e4" });
    const before = await app.games.get(g.id);

    fail.on = true;
    await expect(app.games.move(g.id, { uci: "g1f3" })).rejects.toMatchObject({ status: 500 });
    expect(await app.games.get(g.id)).toEqual(before);
    await expect(app.games.takeback(g.id)).rejects.toMatchObject({ status: 500 });
    expect(await app.games.get(g.id)).toEqual(before);
    await expect(app.games.addMessage(g.id, { kind: "tutor", text: "lost" })).rejects.toMatchObject({ status: 500 });
    expect(await app.games.get(g.id)).toEqual(before);
    await expect(app.games.create({ color: "white", strength: 1400 })).rejects.toMatchObject({ status: 500 });
    expect(inFile(file, g.id).moves).toEqual(["e2e4", "e7e5"]);

    fail.on = false;
    const after = await app.games.move(g.id, { uci: "g1f3" });
    expect(after.moves).toEqual(["e4", "e5", "Nf3", "Nc6"]); // the bot's reply that could not be saved was not kept
    expect(inFile(file, g.id).moves).toEqual(["e2e4", "e7e5", "g1f3", "b8c6"]);
  });

  it("[NFR-14.b] over HTTP, a move the database refuses answers an error, not 200, and a reload shows the game without it", async () => {
    const file = newFile();
    const { store, fail } = failingStore(file);
    const app = boot(file, store);
    app.server = createServer({ version: "test", games: app.games, promises: null });
    await new Promise<void>((resolve) => app.server!.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const id = (await call(base, "POST", "/api/games", { color: "white", strength: 1400 })).json.id as string;
    fail.on = true;
    const refused = await call(base, "POST", `/api/games/${id}/moves`, { uci: "e2e4" });
    expect(refused.status).toBe(500);
    expect(refused.json.error).toMatch(/saved/);
    expect((await call(base, "GET", `/api/games/${id}`)).json).toMatchObject({ fen: START_FEN, moves: [] });
  });
});

describe("on startup the server resumes games in progress (NFR-14.c)", () => {
  it("[NFR-14.c] a game left on the bot's turn when the server stopped gets its bot move once the server starts, without any request", async () => {
    const dataDir = newDir();
    const file = join(dataDir, DB_FILE);
    const seed = openStore(file);
    // The bot was about to answer 1. e4 when the process stopped.
    seed.insertGame({ id: "waiting", color: "white", strength: 1400, startFen: START_FEN, status: "playing", result: null, endedReason: null, pgn: null }, ["e2e4"]);
    seed.close();

    const engines = new FakeEngines();
    engines.script = ["c7c5"];
    const proc = Object.assign(new EventEmitter(), { exit: vi.fn((_code: number) => undefined) });
    const app = await start({ PORT: "0", HOST: "127.0.0.1", DATA_DIR: dataDir }, { createEngine: engines.factory, proc, loadBoard: () => { throw new Error("no board in this test"); }, log: () => undefined });
    try {
      await vi.waitFor(() => expect(inFile(file, "waiting").moves).toEqual(["e2e4", "c7c5"]));
      expect(engines.live).toBe(0); // the engine is not kept for a player who may not be there
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      expect((await call(base, "GET", "/api/games/waiting")).json).toMatchObject({ moves: ["e4", "c5"], turn: "white", status: "playing" });
    } finally {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await app.games.closeAll();
      app.store.close();
    }
  });

  it("[NFR-14.c] after a restart, a game in progress is still playable and a finished game stays finished", async () => {
    const file = newFile();
    const first = boot(file);
    const playing = await first.games.create({ color: "white", strength: 1400 });
    await first.games.move(playing.id, { uci: "e2e4" });
    first.engines.script = ["f2f3", "g2g4"];
    const mated = await first.games.create({ color: "black", strength: 1400 });
    await first.games.move(mated.id, { uci: "e7e5" });
    const over = await first.games.move(mated.id, { uci: "d8h4" });
    expect(over.status).toBe("checkmate");
    await stop(first);

    const second = boot(file);
    expect(await second.games.resume()).toBe(0); // nothing was waiting on the bot
    expect((await second.games.move(playing.id, { uci: "d2d4" })).moves).toHaveLength(4);
    expect(await second.games.get(mated.id)).toMatchObject({ status: "checkmate", result: "0-1", moves: over.moves });
    await expect(second.games.move(mated.id, { uci: "a7a6" })).rejects.toMatchObject({ status: 409 });
    expect(second.engines.created).toBe(1); // only the game in progress asked the bot
  });
});

describe("resume loads only games waiting for the bot (NFR-14.c)", () => {
  it("[NFR-14.c] on startup a game on the player's turn is not read from the file, yet it opens and plays on its first request", async () => {
    const file = newFile();
    const first = boot(file);
    first.engines.script = ["e7e5"];
    const mine = await first.games.create({ color: "white", strength: 1400 });
    const before = await first.games.move(mine.id, { uci: "e2e4" });
    await stop(first);
    const seed = openStore(file);
    seed.insertGame({ id: "waiting", color: "black", strength: 1400, startFen: START_FEN, status: "playing", result: null, endedReason: null, pgn: null }, []);
    seed.close();

    const inner = openStore(file);
    const loaded: string[] = [];
    const store: Store = { ...inner, load: (id) => (loaded.push(id), inner.load(id)) };
    const second = boot(file, store);
    expect(await second.games.resume()).toBe(1);
    expect(loaded).toEqual(["waiting"]);
    expect(second.games.stats().games).toBe(0);
    expect(await second.games.get(mine.id)).toEqual(before);
    expect(loaded).toEqual(["waiting", mine.id]);
    expect((await second.games.move(mine.id, { uci: "d2d4" })).moves).toHaveLength(4);
  });
});

describe("saved as PGN (FR-5.a)", () => {
  it("[FR-5.a] a checkmate is saved as PGN with the Seven Tag Roster, its Result and Termination, and GET /api/games/:id/pgn serves it", async () => {
    const file = newFile();
    const app = await serve(file);
    app.engines.script = ["f2f3", "g2g4"];
    const id = (await call(app.base, "POST", "/api/games", { color: "black", strength: 1400 })).json.id as string;
    expect((await call(app.base, "GET", `/api/games/${id}/pgn`)).status).toBe(409); // not over yet
    await call(app.base, "POST", `/api/games/${id}/moves`, { uci: "e7e5" });
    const mate = await call(app.base, "POST", `/api/games/${id}/moves`, { uci: "d8h4" });
    expect(mate.json.status).toBe("checkmate");
    expect(inFile(file, id).game).toMatchObject({ status: "checkmate", result: "0-1", ended_reason: "checkmate" });

    const res = await call(app.base, "GET", `/api/games/${id}/pgn`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    const pgn = res.text;
    expect(pgn).toBe(inFile(file, id).game!.pgn);
    for (const tag of ["Event", "Site", "Date", "Round", "White", "Black"]) expect(pgn).toMatch(new RegExp(`^\\[${tag} "[^"]+"\\]$`, "m"));
    expect(pgn).toMatch(/^\[Result "0-1"\]$/m);
    expect(pgn).toMatch(/^\[Termination "normal"\]$/m);
    expect(pgn).toMatch(/^\[Black "Player"\]$/m);
    const replayed = new Chess();
    replayed.loadPgn(pgn);
    expect(replayed.history()).toEqual(["f3", "e5", "g4", "Qh4#"]);
    expect(replayed.isCheckmate()).toBe(true);
  });

  it("[FR-5.a] a stalemate from a set-up position is saved with Result 1/2-1/2, its Termination and the start position", async () => {
    const app = boot(newFile());
    const fen = "7k/8/5Q2/8/8/8/8/K7 w - - 0 1";
    const g = await app.games.create({ color: "white", strength: 1400, fen });
    const over = await app.games.move(g.id, { uci: "f6f7" });
    expect(over).toMatchObject({ status: "stalemate", result: "1/2-1/2" });
    const pgn = await app.games.pgn(g.id);
    expect(pgn).toMatch(/^\[Result "1\/2-1\/2"\]$/m);
    expect(pgn).toMatch(/^\[Termination "normal"\]$/m);
    expect(pgn).toContain(`[FEN "${fen}"]`);
  });

  it("[FR-5.a] a game abandoned when the player starts a new one is saved as PGN with Result * and Termination abandoned, and can no longer be played", async () => {
    const file = newFile();
    const app = await serve(file);
    app.engines.script = ["e7e5"];
    const id = (await call(app.base, "POST", "/api/games", { color: "white", strength: 1400 })).json.id as string;
    await call(app.base, "POST", `/api/games/${id}/moves`, { uci: "e2e4" });
    const abandoned = await call(app.base, "POST", `/api/games/${id}/abandon`);
    expect(abandoned.status).toBe(200);
    expect(abandoned.json).toMatchObject({ status: "abandoned", moves: ["e4", "e5"] });
    expect(inFile(file, id).game).toMatchObject({ status: "abandoned", result: "*", ended_reason: "abandoned" });

    const pgn = (await call(app.base, "GET", `/api/games/${id}/pgn`)).text;
    expect(pgn).toMatch(/^\[Result "\*"\]$/m);
    expect(pgn).toMatch(/^\[Termination "abandoned"\]$/m);
    expect(pgn).toMatch(/1\. e4 e5 \*\s*$/);
    expect((await call(app.base, "POST", `/api/games/${id}/moves`, { uci: "g1f3" })).status).toBe(409);
    expect((await call(app.base, "POST", `/api/games/${id}/takeback`)).status).toBe(409);
    expect((await call(app.base, "POST", `/api/games/${id}/abandon`)).status).toBe(409);
  });

  it("[FR-5.a] starting a new game while the server is unreachable keeps retrying the abandon; the old game is saved as abandoned with its PGN before the new one is created", async () => {
    const file = newFile();
    const app = await serve(file);
    const old = (await call(app.base, "POST", "/api/games", { color: "white", strength: 1400 })).json.id as string;
    const real = through(app.base);
    const log: string[] = [];
    let down = 2;
    const flaky: FetchLike = async (path, init) => {
      const key = `${init?.method ?? "GET"} ${path}`;
      if (down-- > 0) {
        log.push(`${key} -> no server`);
        throw new TypeError("fetch failed");
      }
      const res = await real(path, init);
      log.push(`${key} -> ${res.status}`);
      if (key === "POST /api/games") log.push(`old game in the file then: ${inFile(file, old).game?.status}`);
      return res;
    };
    const shown: GameView[] = [];
    const messages: string[] = [];
    const out = await startNewGame({
      fetchFn: flaky,
      sleep: async () => undefined,
      pendingAbandon: old,
      color: "black",
      strength: 1400,
      onReconnecting: (text) => void messages.push(text),
      showGame: (s) => void shown.push(s),
      showError: (e) => expect.unreachable(e),
    });
    expect(log).toEqual([
      `POST /api/games/${old}/abandon -> no server`,
      `POST /api/games/${old}/abandon -> no server`,
      `POST /api/games/${old}/abandon -> 200`,
      "POST /api/games -> 201",
      "old game in the file then: abandoned",
    ]);
    expect(messages).toEqual([RECONNECTING, RECONNECTING]);
    expect(out.pendingAbandon).toBeNull();
    expect(out.state?.color).toBe("black");
    expect(shown).toEqual([out.state]);
    const pgn = (await call(app.base, "GET", `/api/games/${old}/pgn`)).text;
    expect(pgn).toMatch(/^\[Termination "abandoned"\]$/m);
    expect(pgn).toMatch(/^\[Result "\*"\]$/m);
  });

  it("[FR-5.a] an abandon the server refuses for another reason keeps the old game pending and creates nothing; the next start abandons it first", async () => {
    const app = await serve(newFile());
    const old = (await call(app.base, "POST", "/api/games", { color: "white", strength: 1400 })).json.id as string;
    const real = through(app.base);
    const calls: string[] = [];
    let refuse = true;
    const fetchFn: FetchLike = async (path, init) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (refuse && path.endsWith("/abandon")) return new Response(JSON.stringify({ error: "The request body is too large." }), { status: 413 });
      return real(path, init);
    };
    const errors: string[] = [];
    const effects = {
      fetchFn,
      sleep: async () => undefined,
      color: "white" as const,
      strength: 1400,
      onReconnecting: () => undefined,
      showGame: () => undefined,
      showError: (e: string) => void errors.push(e),
    };
    const first = await startNewGame({ ...effects, pendingAbandon: old });
    expect(first).toEqual({ pendingAbandon: old, state: null });
    expect(calls).toEqual([`POST /api/games/${old}/abandon`]);
    expect(errors[0]).toMatch(/too large/);

    refuse = false;
    const second = await startNewGame({ ...effects, pendingAbandon: first.pendingAbandon });
    expect(second.pendingAbandon).toBeNull();
    expect(calls.slice(1)).toEqual([`POST /api/games/${old}/abandon`, "POST /api/games"]);
    expect((await call(app.base, "GET", `/api/games/${old}`)).json.status).toBe("abandoned");

    // 409 (already over) and 404 (gone) settle the pending abandon too: the new game starts.
    calls.length = 0;
    const third = await startNewGame({ ...effects, pendingAbandon: old });
    expect(third.pendingAbandon).toBeNull();
    expect(calls).toEqual([`POST /api/games/${old}/abandon`, "POST /api/games"]);
    const fourth = await startNewGame({ ...effects, pendingAbandon: "no-such-game" });
    expect(fourth.pendingAbandon).toBeNull();
    expect(fourth.state).not.toBeNull();
  });

  it("[FR-5.a] taking back a mating move puts the game back in play and drops its PGN until it ends again", async () => {
    const file = newFile();
    const app = boot(file);
    app.engines.script = ["f2f3", "g2g4"];
    const g = await app.games.create({ color: "black", strength: 1400 });
    await app.games.move(g.id, { uci: "e7e5" });
    await app.games.move(g.id, { uci: "d8h4" });
    expect(inFile(file, g.id).game?.pgn).toMatch(/Termination "normal"/);
    await app.games.takeback(g.id);
    expect(inFile(file, g.id).game).toMatchObject({ status: "playing", result: null, pgn: null });
    await expect(app.games.pgn(g.id)).rejects.toMatchObject({ status: 409 });
  });
});

describe("saved games can be opened later (FR-5.c)", () => {
  it("[FR-5.c] after a restart, /games lists finished and abandoned games newest first, with date, colour, strength and result, each linking to /games/<id>", async () => {
    const file = newFile();
    const first = await serve(file);
    first.engines.script = ["f2f3", "g2g4"];
    const mated = (await call(first.base, "POST", "/api/games", { color: "black", strength: 1000 })).json.id as string;
    await call(first.base, "POST", `/api/games/${mated}/moves`, { uci: "e7e5" });
    await call(first.base, "POST", `/api/games/${mated}/moves`, { uci: "d8h4" });
    await new Promise((r) => setTimeout(r, 5)); // a later timestamp
    const left = (await call(first.base, "POST", "/api/games", { color: "white", strength: 1800 })).json.id as string;
    await call(first.base, "POST", `/api/games/${left}/abandon`);
    const inPlay = (await call(first.base, "POST", "/api/games", { color: "white", strength: 1400 })).json.id as string;
    await stop(first);

    const second = await serve(file);
    const list = await call(second.base, "GET", "/games");
    expect(list.status).toBe(200);
    expect(list.headers.get("content-type")).toMatch(/^text\/html/);
    const rows = [...list.text.matchAll(/<tr class="saved">([\s\S]*?)<\/tr>/g)].map((m) => m[1]!);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain(`href="/games/${left}"`);
    expect(rows[0]).toMatch(/White[\s\S]*1800[\s\S]*Abandoned/);
    expect(rows[1]).toContain(`href="/games/${mated}"`);
    expect(rows[1]).toMatch(/Black[\s\S]*1000 \(approximate\)[\s\S]*0-1/);
    const today = new Date().toISOString().slice(0, 10);
    for (const row of rows) expect(row).toContain(today);
    expect(list.text).not.toContain(inPlay);
  });

  it("[FR-5.c] a saved game opened at /games/<id> after a restart shows its moves, read-only, and the comments its PGN holds", async () => {
    const file = newFile();
    const first = await serve(file);
    first.engines.script = ["f2f3", "g2g4"];
    const id = (await call(first.base, "POST", "/api/games", { color: "black", strength: 1400 })).json.id as string;
    await call(first.base, "POST", `/api/games/${id}/moves`, { uci: "e7e5" });
    await call(first.base, "POST", `/api/games/${id}/moves`, { uci: "d8h4" });
    await stop(first);
    // A PGN with a comment, as the tutor's comments will be (FR-5.b, slice 9).
    const db = new DatabaseSync(file);
    const pgn = (db.prepare("SELECT pgn FROM games WHERE id = ?").get(id) as { pgn: string }).pgn;
    db.prepare("UPDATE games SET pgn = ? WHERE id = ?").run(pgn.replace("g4 Qh4#", "g4 {White opens the king's diagonal.} Qh4#"), id);
    db.close();

    const second = await serve(file);
    const page = await call(second.base, "GET", `/games/${id}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('<script type="module" src="/app.js"></script>');
    expect(page.text).toContain('id="comments"');
    // Opened the way the page opens it: from its address, through the page's own controller.
    const shown: GameView[] = [];
    const outcome = await openGame({
      fetchFn: through(second.base),
      location: { pathname: `/games/${id}`, search: "" },
      showGame: (s) => void shown.push(s),
      showStart: () => expect.unreachable("a saved game must not bring back the start form"),
      showError: (e) => expect.unreachable(e),
    });
    expect(outcome).toBe("ok");
    const state = shown[0]!;
    expect(state).toMatchObject({ status: "checkmate", moves: ["f3", "e5", "g4", "Qh4#"] });
    expect(state.comments).toEqual([{ ply: 3, text: "White opens the king's diagonal." }]);
    const drawn = view(state);
    expect(drawn.moveRows).toEqual(["1. f3 e5", "2. g4 Qh4#"]);
    expect(drawn.commentRows).toEqual(["2. g4: White opens the king's diagonal."]);
    expect(drawn.message).toBe("Checkmate. Black wins (0-1).");
    expect((await call(second.base, "POST", `/api/games/${id}/moves`, { uci: "a7a6" })).status).toBe(409);
  });
});

describe("the game's address (NFR-14.d)", () => {
  it("[NFR-14.d] GET /games/<id> serves the game page, and /?game=<id> redirects there", async () => {
    const file = newFile();
    const app = await serve(file);
    const id = (await call(app.base, "POST", "/api/games", { color: "white", strength: 1400 })).json.id as string;
    const page = await call(app.base, "GET", `/games/${id}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
    expect(page.text).toBe((await call(app.base, "GET", "/")).text);
    const old = await call(app.base, "GET", `/?game=${id}`);
    expect(old.status).toBe(302);
    expect(old.headers.get("location")).toBe(`/games/${id}`);
    expect((await call(app.base, "GET", "/?game=bad%20id")).status).toBe(200); // not a game id: just the page
    expect((await call(app.base, "GET", "/games/bad%20id")).status).toBe(404);
  });

  it("[NFR-14.d] the page's controller, loaded at /games/<id>, fetches that game from the server and shows it; an old ?game=<id> address is rewritten first", async () => {
    const app = await serve(newFile());
    app.engines.script = ["e7e5"];
    const id = (await call(app.base, "POST", "/api/games", { color: "white", strength: 1400 })).json.id as string;
    await call(app.base, "POST", `/api/games/${id}/moves`, { uci: "e2e4" });
    for (const location of [{ pathname: `/games/${id}`, search: "" }, { pathname: "/", search: `?game=${id}` }]) {
      const shown: GameView[] = [];
      const urls: string[] = [];
      const outcome = await openGame({
        fetchFn: through(app.base),
        location,
        replaceUrl: (url) => void urls.push(url),
        showGame: (s) => void shown.push(s),
        showStart: () => expect.unreachable("the game exists"),
        showError: (e) => expect.unreachable(e),
      });
      expect(outcome).toBe("ok");
      expect(shown).toHaveLength(1);
      expect(shown[0]).toMatchObject({ id, moves: ["e4", "e5"], turn: "white" });
      expect(urls).toEqual(location.pathname === "/" ? [`/games/${id}`] : []);
    }
  });

  it("[NFR-14.e] the page's controller says it is reconnecting while the server is down and shows the game when it is back; only a 404 brings the start form", async () => {
    const app = await serve(newFile());
    const id = (await call(app.base, "POST", "/api/games", { color: "white", strength: 1400 })).json.id as string;
    let down = 3; // the first three requests find no server
    const real = through(app.base);
    const flaky: FetchLike = async (path, init) => {
      if (down-- > 0) throw new TypeError("fetch failed");
      return real(path, init);
    };
    const seen: string[] = [];
    const outcome = await openGame({
      fetchFn: flaky,
      sleep: async (ms) => void seen.push(`sleep ${ms}`),
      location: { pathname: `/games/${id}`, search: "" },
      onReconnecting: (text) => void seen.push(text),
      showGame: (s) => void seen.push(`game ${s.id}`),
      showStart: () => void seen.push("start form"),
      showError: (e) => void seen.push(`error ${e}`),
    });
    expect(outcome).toBe("ok");
    expect(seen).toEqual([RECONNECTING, "sleep 1000", RECONNECTING, "sleep 2000", RECONNECTING, "sleep 4000", `game ${id}`]);

    const gone: string[] = [];
    expect(
      await openGame({
        fetchFn: real,
        sleep: async () => undefined,
        location: { pathname: "/games/no-such-game", search: "" },
        onReconnecting: (text) => void gone.push(text),
        showGame: () => void gone.push("game"),
        showStart: () => void gone.push("start form"),
        showError: (e) => void gone.push(`error ${e}`),
      }),
    ).toBe("missing");
    expect(gone[0]).toBe("start form");
    expect(gone[1]).toMatch(/^error .*no game/i);
    expect(gone).toHaveLength(2);
  });
});
