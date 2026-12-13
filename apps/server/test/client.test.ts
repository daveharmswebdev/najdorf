// The page's own logic (public/board.js), the part app.js draws from: tested with a stub fetch.
import { describe, expect, it } from "vitest";
import {
  classify,
  gameIdFromLocation,
  isPromotion,
  loadGame,
  materialView,
  openGame,
  piecesFrom,
  RECONNECTING,
  SERVER_TROUBLE,
  startNewGame,
  submit,
  view,
  type GameView,
} from "../public/board.js";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const AFTER_E4_E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2";

const state = (over: Partial<GameView> = {}): GameView => ({
  id: "g1",
  color: "white",
  strength: 1400,
  fen: START_FEN,
  moves: [],
  turn: "white",
  status: "playing",
  result: null,
  lastMove: null,
  material: { captured: { white: [], black: [] }, balance: { leader: null, pawns: 0 } },
  ...over,
});

/** A stub fetch answering from a table of "METHOD path" -> [status, body], and recording each call. */
function stubFetch(table: Record<string, [number, unknown]>) {
  const calls: string[] = [];
  const fn = async (path: string, init?: { method?: string; body?: string }) => {
    const key = `${init?.method ?? "GET"} ${path}`;
    calls.push(key);
    const hit = table[key];
    if (!hit) return new Response(JSON.stringify({ error: "Not found." }), { status: 404 });
    return new Response(JSON.stringify(hit[1]), { status: hit[0], headers: { "content-type": "application/json" } });
  };
  return { fn, calls };
}

describe("drawing the server state", () => {
  it("draws all 64 squares from the FEN, oriented to the player's colour", () => {
    const white = view(state({ fen: AFTER_E4_E5, moves: ["e4", "e5"], lastMove: { from: "e7", to: "e5" } }));
    expect(white.squares).toHaveLength(64);
    expect(white.squares[0]).toMatchObject({ square: "a8", piece: "r", light: true });
    expect(white.squares[63]).toMatchObject({ square: "h1", piece: "R" });
    expect(white.squares.find((s) => s.square === "e4")?.piece).toBe("P");
    expect(white.squares.filter((s) => s.last).map((s) => s.square).sort()).toEqual(["e5", "e7"]);
    const black = view(state({ color: "black" }));
    expect(black.squares[0]).toMatchObject({ square: "h1", piece: "R" });
    expect(black.squares[63]).toMatchObject({ square: "a8", piece: "r" });
  });

  it("[FR-4.b] the drawn move list shows every SAN in order, numbered by move", () => {
    const moves = ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O"];
    expect(view(state({ moves })).moveRows).toEqual(["1. e4 e5", "2. Nf3 Nc6", "3. Bb5 a6", "4. Ba4 Nf6", "5. O-O"]);
    expect(view(state({ moves: [] })).moveRows).toEqual([]);
    expect(view(state({ moves: ["d4"] })).moveRows).toEqual(["1. d4"]);
  });

  it("says when the game is over, and who won", () => {
    expect(view(state({ status: "checkmate", result: "0-1" })).message).toBe("Checkmate. Black wins (0-1).");
    expect(view(state({ status: "stalemate", result: "1/2-1/2" })).message).toBe("Stalemate. Drawn (1/2-1/2).");
    expect(view(state()).message).toBe("Your move.");
  });
});

describe("drawing the material", () => {
  // White has taken a pawn and a knight (Black's pieces, drawn lowercase); Black has taken a pawn.
  const material: GameView["material"] = { captured: { white: ["p", "n"], black: ["p"] }, balance: { leader: "white", pawns: 3 } };

  it("[FR-20.a] each side's captures are drawn on that side's strip: White's at the bottom for a White player, at the top for a Black player", () => {
    const asWhite = materialView(material, "white");
    expect(asWhite.bottom).toEqual({ side: "white", pieces: ["p", "n"], balance: "+3" });
    expect(asWhite.top).toEqual({ side: "black", pieces: ["P"], balance: "" });
    const asBlack = materialView(material, "black");
    expect(asBlack.top).toEqual({ side: "white", pieces: ["p", "n"], balance: "+3" });
    expect(asBlack.bottom).toEqual({ side: "black", pieces: ["P"], balance: "" });
  });

  it("[FR-20.b] only the side that is ahead shows +N; equal material shows no number at all", () => {
    const blackAhead = materialView({ captured: { white: [], black: ["r"] }, balance: { leader: "black", pawns: 5 } }, "white");
    expect(blackAhead.top.balance).toBe("+5");
    expect(blackAhead.bottom.balance).toBe("");
    const even = materialView({ captured: { white: ["q"], black: ["q"] }, balance: { leader: null, pawns: 0 } }, "black");
    expect([even.top.balance, even.bottom.balance]).toEqual(["", ""]);
    expect(even.top.pieces).toEqual(["q"]);
    expect(even.bottom.pieces).toEqual(["Q"]);
  });

  it("[FR-20.c] the strips are drawn from each server state: a takeback's state draws the earlier strips", () => {
    const before = state({ material: { captured: { white: [], black: [] }, balance: { leader: null, pawns: 0 } } });
    const after = state({ material });
    expect(view(after).material).toEqual(materialView(material, "white"));
    expect(view(before).material).toEqual({ top: { side: "black", pieces: [], balance: "" }, bottom: { side: "white", pieces: [], balance: "" } });
  });
});

describe("sending a move", () => {
  it("[FR-4.a] a refused move re-fetches the game and the drawn board equals the server state before the move", async () => {
    const before = state({ fen: AFTER_E4_E5, moves: ["e4", "e5"], lastMove: { from: "e7", to: "e5" } });
    const { fn, calls } = stubFetch({
      "POST /api/games/g1/moves": [400, { error: "Illegal move: e4e6." }],
      "GET /api/games/g1": [200, before],
    });
    const out = await submit(fn, "POST", "/api/games/g1/moves", { from: "e4", to: "e6" }, "g1");
    expect(out.error).toBe("Illegal move: e4e6.");
    expect(calls).toEqual(["POST /api/games/g1/moves", "GET /api/games/g1"]);
    expect(out.state).toEqual(before);
    expect(view(out.state!)).toEqual(view(before));
  });

  it("an accepted move draws the state the server returned", async () => {
    const after = state({ fen: AFTER_E4_E5, moves: ["e4", "e5"] });
    const { fn, calls } = stubFetch({ "POST /api/games/g1/moves": [200, after] });
    const out = await submit(fn, "POST", "/api/games/g1/moves", { from: "e2", to: "e4" }, "g1");
    expect(out).toEqual({ state: after, error: null, unreachable: false });
    expect(calls).toEqual(["POST /api/games/g1/moves"]);
  });
});

describe("promotion", () => {
  it("asks for a piece only for a pawn move to the last rank it could make: straight ahead to an empty square, or a capture on an adjacent file", () => {
    const pieces = piecesFrom("1n5k/P1P5/8/8/8/8/1p6/K1N5 w - - 0 1");
    expect(isPromotion(pieces, "a7", "a8")).toBe(true);
    expect(isPromotion(pieces, "a7", "b8")).toBe(true); // captures the knight
    expect(isPromotion(pieces, "c7", "b8")).toBe(true);
    expect(isPromotion(pieces, "c7", "c8")).toBe(true);
    expect(isPromotion(pieces, "c7", "d8")).toBe(false); // nothing to capture
    expect(isPromotion(pieces, "a7", "c8")).toBe(false); // two files away
    expect(isPromotion(pieces, "a7", "h8")).toBe(false);
    expect(isPromotion(pieces, "c1", "c8")).toBe(false); // not a pawn
    expect(isPromotion(pieces, "b2", "c1")).toBe(true); // Black's pawn captures on c1
    expect(isPromotion(pieces, "b2", "b1")).toBe(true);
    expect(isPromotion(pieces, "b2", "a1")).toBe(false); // a king is never captured
  });
});

describe("the game's address (NFR-14.d)", () => {
  it("[NFR-14.d] the page's loader opens the game named by /games/<id>, and by an old ?game=<id> link", () => {
    expect(gameIdFromLocation("/games/AbC_12-x", "")).toBe("AbC_12-x");
    expect(gameIdFromLocation("/games/AbC_12-x/", "")).toBe("AbC_12-x");
    expect(gameIdFromLocation("/", "?game=old-id")).toBe("old-id");
    expect(gameIdFromLocation("/", "")).toBeNull();
    expect(gameIdFromLocation("/games", "")).toBeNull();
    expect(gameIdFromLocation("/games/bad%20id", "")).toBeNull();
  });
});

describe("reconnecting (NFR-14.e)", () => {
  /** A fetch that answers from a list, one entry per call: a status (with a JSON body) or "reject". */
  function sequence(answers: (number | "reject")[], body: unknown = state()) {
    const calls: string[] = [];
    const fn = async (path: string, init?: { method?: string }) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      const next = answers.length > 1 ? answers.shift()! : answers[0]!;
      if (next === "reject") throw new TypeError("fetch failed");
      const payload = next === 200 ? body : { error: next === 404 ? "There is no game with that id." : "Bad gateway" };
      return new Response(JSON.stringify(payload), { status: next, headers: { "content-type": "application/json" } });
    };
    return { fn, calls };
  }

  it("[NFR-14.e] a rejected fetch and a 502, 503 or 504 mean the server can't be reached; 404 means the game doesn't exist", () => {
    expect(classify(new TypeError("fetch failed"))).toBe("unreachable");
    for (const status of [502, 503, 504]) expect(classify(new Response(null, { status }))).toBe("unreachable");
    expect(classify(new Response(null, { status: 404 }))).toBe("missing");
    expect(classify(new Response("{}", { status: 200 }))).toBe("ok");
    expect(classify(new Response(null, { status: 400 }))).toBe("refused");
    expect(classify(new Response(null, { status: 500 }))).toBe("failing");
  });

  it("[NFR-14.e] while the server can't be reached the page says it is reconnecting and retries with backoff until the game comes back", async () => {
    const { fn, calls } = sequence(["reject", 503, 502, "reject", 504, "reject", "reject", 200]);
    const sleeps: number[] = [];
    const messages: string[] = [];
    const out = await loadGame({ fetchFn: fn, id: "g1", sleep: async (ms) => void sleeps.push(ms), onReconnecting: (m) => messages.push(m) });
    expect(out).toEqual({ outcome: "ok", state: state() });
    expect(calls).toHaveLength(8);
    expect(new Set(calls)).toEqual(new Set(["GET /api/games/g1"]));
    expect(sleeps).toEqual([1000, 2000, 4000, 8000, 10000, 10000, 10000]);
    expect(RECONNECTING).toBe("Reconnecting…");
    expect(messages).toHaveLength(7);
    expect(new Set(messages)).toEqual(new Set([RECONNECTING]));
  });

  it("[NFR-14.e] being unreachable never offers a new game: the loader keeps retrying without limit", async () => {
    const { fn } = sequence(["reject"]);
    let slept = 0;
    const stop = new Error("stopped by the test");
    const sleep = async () => {
      if (++slept >= 200) throw stop;
    };
    await expect(loadGame({ fetchFn: fn, id: "g1", sleep, onReconnecting: () => undefined })).rejects.toBe(stop);
    expect(slept).toBe(200);
  });

  it("[NFR-14.e] only a 404 for the game offers a new game, even after a spell of being unreachable; other refusals are shown, not a new game", async () => {
    const missing = sequence([503, "reject", 404]);
    expect(await loadGame({ fetchFn: missing.fn, id: "g1", sleep: async () => undefined, onReconnecting: () => undefined })).toEqual({ outcome: "missing" });
    const refused = sequence([400]);
    expect(await loadGame({ fetchFn: refused.fn, id: "g1", sleep: async () => undefined, onReconnecting: () => undefined })).toEqual({
      outcome: "refused",
      error: "Bad gateway",
    });
  });

  it("[NFR-14.e] a move sent while the server is down reports it unreachable instead of an error, so the page reconnects", async () => {
    const down = sequence(["reject"]);
    const out = await submit(down.fn, "POST", "/api/games/g1/moves", { uci: "e2e4" }, "g1");
    expect(out).toMatchObject({ state: null, unreachable: true });
    // a refusal from a running server is not "unreachable"
    const { fn } = stubFetch({ "POST /api/games/g1/moves": [400, { error: "Illegal move: e2e5." }], "GET /api/games/g1": [200, state()] });
    expect(await submit(fn, "POST", "/api/games/g1/moves", { uci: "e2e5" }, "g1")).toEqual({ state: state(), error: "Illegal move: e2e5.", unreachable: false });
  });
});

describe("opening a game the server fails on", () => {
  it("[NFR-14.e] a 500 while opening a game is retried with the same backoff and the page says so, then shows the game: never a blank page, never a new game", async () => {
    const calls: number[] = [];
    let n = 0;
    const fn = async () => {
      n++;
      calls.push(n);
      if (n <= 3) return new Response(JSON.stringify({ error: "The game could not be read just now; please try again." }), { status: 500 });
      return new Response(JSON.stringify(state()), { status: 200 });
    };
    const seen: string[] = [];
    const outcome = await openGame({
      fetchFn: fn,
      sleep: async (ms) => void seen.push(`sleep ${ms}`),
      location: { pathname: "/games/g1", search: "" },
      onReconnecting: (text) => void seen.push(text),
      showGame: (s) => void seen.push(`game ${s.id}`),
      showStart: () => void seen.push("start form"),
      showError: (e) => void seen.push(`error ${e}`),
    });
    expect(outcome).toBe("ok");
    expect(SERVER_TROUBLE).toMatch(/trying again/);
    expect(seen).toEqual([SERVER_TROUBLE, "sleep 1000", SERVER_TROUBLE, "sleep 2000", SERVER_TROUBLE, "sleep 4000", "game g1"]);
  });

  it("a 4xx other than 404 shows the error and the start form", async () => {
    const fn = async () => new Response(JSON.stringify({ error: "Bad request." }), { status: 400 });
    const seen: string[] = [];
    const outcome = await openGame({
      fetchFn: fn,
      sleep: async () => undefined,
      location: { pathname: "/games/g1", search: "" },
      onReconnecting: (text) => void seen.push(text),
      showGame: () => void seen.push("game"),
      showStart: () => void seen.push("start form"),
      showError: (e) => void seen.push(`error ${e}`),
    });
    expect(outcome).toBe("refused");
    expect(seen).toEqual(["start form", "error Could not open that game: Bad request."]);
  });

  it("a page with no game in its address shows the start form without asking the server", async () => {
    const seen: string[] = [];
    const outcome = await openGame({
      fetchFn: async () => expect.unreachable("no request"),
      location: { pathname: "/", search: "" },
      showGame: () => void seen.push("game"),
      showStart: () => void seen.push("start form"),
      showError: (e) => void seen.push(`error ${e}`),
    });
    expect(outcome).toBe("start");
    expect(seen).toEqual(["start form"]);
  });
});

describe("starting a new game while one is in progress", () => {
  for (const [what, create] of [
    ["the server refuses", async () => new Response(JSON.stringify({ error: "Something went wrong on the server." }), { status: 500 })],
    ["never reaches the server", async () => { throw new TypeError("fetch failed"); }],
  ] as const) {
    it(`once the old game is abandoned, a create that ${what} leaves the page on the start state, not on the abandoned game`, async () => {
      const seen: string[] = [];
      const fn = async (path: string, init?: { method?: string }) => {
        seen.push(`${init?.method ?? "GET"} ${path}`);
        if (path === "/api/games/A/abandon") return new Response(JSON.stringify(state({ id: "A", status: "abandoned" })), { status: 200 });
        return create();
      };
      const out = await startNewGame({
        fetchFn: fn,
        sleep: async () => undefined,
        pendingAbandon: "A",
        color: "white",
        strength: 1400,
        showGame: () => void seen.push("game shown"),
        showStart: () => void seen.push("start state"),
        showError: (e) => void seen.push(`error: ${e}`),
      });
      expect(out).toEqual({ pendingAbandon: null, state: null });
      // Game A is no longer shown as playable: the start state comes first, then the error.
      expect(seen.slice(0, 3)).toEqual(["POST /api/games/A/abandon", "POST /api/games", "start state"]);
      expect(seen[3]).toMatch(/^error: /);
      expect(seen).not.toContain("game shown");
    });
  }

  it("a create that fails with no game to leave shows the error and changes nothing else", async () => {
    const seen: string[] = [];
    await startNewGame({
      fetchFn: async () => new Response(JSON.stringify({ error: "No." }), { status: 400 }),
      pendingAbandon: null,
      color: "white",
      strength: 1400,
      showGame: () => void seen.push("game shown"),
      showStart: () => void seen.push("start state"),
      showError: (e) => void seen.push(`error: ${e}`),
    });
    expect(seen).toEqual(["error: No."]);
  });
});
