import type { Transport } from "../src/transport.ts";

/** What the fake engine prints in answer to one `go`: info lines, then `bestmove <bestmove>`. */
export interface FakeSearch {
  info?: string[];
  bestmove: string;
}

/**
 * A recording fake UCI engine. It answers `uci` with `uciok`, `isready` with `readyok`,
 * and each `go` with the next scripted search (the last one repeats). `quit` makes it exit.
 */
export class FakeTransport implements Transport {
  readonly sent: string[] = [];
  killed = false;
  /** Set when a `go` arrives while an earlier search has not yet answered `bestmove`. */
  overlapped = false;
  /** When true, the fake ignores `quit` and only exits when killed. */
  ignoreQuit = false;
  /** When true, `go` gets no answer: the search stalls. */
  stallSearch = false;
  /** With stallSearch, answer `stop` with the scripted bestmove. */
  answerStop = false;
  private stalled: FakeSearch | null = null;
  private searching = false;
  private readonly searches: FakeSearch[];
  private readonly lineListeners: ((line: string) => void)[] = [];
  private readonly exitListeners: ((code: number | null) => void)[] = [];
  private exited = false;

  constructor(searches: FakeSearch[]) {
    this.searches = [...searches];
  }

  send(line: string): void {
    this.sent.push(line);
    if (line === "uci") this.emit(["id name Fake", "uciok"]);
    else if (line === "isready") this.emit(["readyok"]);
    else if (line.startsWith("go")) {
      if (this.searching) this.overlapped = true;
      this.searching = true;
      const search = this.searches.length > 1 ? this.searches.shift()! : this.searches[0]!;
      if (this.stallSearch) {
        this.stalled = search;
        return;
      }
      this.emit([...(search.info ?? []), `bestmove ${search.bestmove}`], () => {
        this.searching = false;
      });
    } else if (line === "stop") {
      if (this.stalled && this.answerStop) {
        const search = this.stalled;
        this.stalled = null;
        this.emit([`bestmove ${search.bestmove}`], () => {
          this.searching = false;
        });
      }
    } else if (line === "quit" && !this.ignoreQuit) this.exit(0);
  }

  onLine(listener: (line: string) => void): void {
    this.lineListeners.push(listener);
  }

  onExit(listener: (code: number | null) => void): void {
    this.exitListeners.push(listener);
  }

  kill(): void {
    this.killed = true;
    this.exit(null);
  }

  /** The lines sent for the n-th search (0-based): everything after the previous `go`, up to and including this `go`. */
  linesForSearch(n: number): string[] {
    const goIdx = this.sent.flatMap((l, i) => (l.startsWith("go") ? [i] : []));
    const end = goIdx[n];
    if (end === undefined) throw new Error(`no search ${n}`);
    const start = n === 0 ? 0 : goIdx[n - 1]! + 1;
    return this.sent.slice(start, end + 1);
  }

  private emit(lines: string[], before?: () => void): void {
    // Each line on its own macrotask, like output arriving in chunks from a real process.
    let delay = Promise.resolve();
    for (const [i, line] of lines.entries()) {
      delay = delay.then(
        () =>
          new Promise<void>((resolve) =>
            setImmediate(() => {
              if (i === lines.length - 1) before?.();
              for (const l of this.lineListeners) l(line);
              resolve();
            }),
          ),
      );
    }
  }

  private exit(code: number | null): void {
    if (this.exited) return;
    this.exited = true;
    setImmediate(() => this.exitListeners.forEach((l) => l(code)));
  }
}
