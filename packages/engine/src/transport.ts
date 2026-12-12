import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

/**
 * A line-based connection to one UCI engine process. Native Stockfish and the npm WASM build
 * both speak UCI over stdin/stdout, so the Engine sees only this. Tests inject a fake.
 */
export interface Transport {
  /** Send one command line (without the newline). */
  send(line: string): void;
  /** Receive every line the engine prints. */
  onLine(listener: (line: string) => void): void;
  /** Called once when the process has exited (code null when it was killed or failed to start). */
  onExit(listener: (code: number | null) => void): void;
  /** Kill the process at once. */
  kill(): void;
}

/** Spawn `command args…` and talk to it line by line. */
export function spawnTransport(command: string, args: readonly string[] = []): Transport {
  const child = spawn(command, args, { stdio: ["pipe", "pipe", "ignore"] });
  const rl = createInterface({ input: child.stdout });
  const lineListeners: ((line: string) => void)[] = [];
  const exitListeners: ((code: number | null) => void)[] = [];
  let exited = false;
  const fireExit = (code: number | null): void => {
    if (exited) return;
    exited = true;
    rl.close();
    for (const l of exitListeners) l(code);
  };

  rl.on("line", (line) => {
    for (const l of lineListeners) l(line);
  });
  child.on("exit", (code) => fireExit(code));
  child.on("error", () => fireExit(null));
  // Writing to a process that has just exited raises EPIPE; the exit listener reports it instead.
  child.stdin.on("error", () => undefined);

  return {
    send: (line) => {
      if (!exited && child.stdin.writable) child.stdin.write(line + "\n");
    },
    onLine: (listener) => {
      lineListeners.push(listener);
    },
    onExit: (listener) => {
      exitListeners.push(listener);
    },
    kill: () => {
      if (!exited) child.kill("SIGKILL");
    },
  };
}
