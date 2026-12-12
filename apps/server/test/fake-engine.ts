// A fake Engine for the game and API tests: fast, deterministic, no Stockfish process.
// It answers from a script of UCI moves, else the first legal move chess.js lists.
import { Chess } from "chess.js";
import type { Engine } from "@najdorf/engine";

export class FakeEngines {
  created = 0;
  closed = 0;
  calls: { fen: string; strength: number }[] = [];
  /** UCI replies, used in order; when empty the bot plays the first legal move. */
  script: string[] = [];
  /** When true, bestMove rejects as a crashed engine would. */
  fail = false;
  /** When set, bestMove waits for it before answering: a slow search. */
  gate: Promise<void> | null = null;

  get live(): number {
    return this.created - this.closed;
  }

  readonly factory = async (): Promise<Engine> => {
    this.created++;
    let closed = false;
    return {
      bestMove: async (fen, strength) => {
        if (closed) throw new Error("Engine is closed");
        this.calls.push({ fen, strength });
        if (this.gate) await this.gate;
        if (this.fail) throw new Error("Stockfish exited (code 1)");
        const legal = new Chess(fen).moves({ verbose: true });
        if (legal.length === 0) throw new Error(`no legal moves in ${fen}`);
        const uci = this.script.shift() ?? legal[0]!.lan;
        const move = legal.find((m) => m.lan === uci);
        if (!move) throw new Error(`fake engine script move ${uci} is not legal in ${fen}`);
        return { uci: move.lan, san: move.san };
      },
      close: async () => {
        if (closed) return;
        closed = true;
        this.closed++;
      },
    };
  };
}
