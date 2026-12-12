// Types for board.js, so the Vitest tests and tsc can use it. The browser loads board.js as is.
export interface GameView {
  id: string;
  color: "white" | "black";
  strength: number;
  fen: string;
  moves: string[];
  turn: "white" | "black";
  status: "playing" | "checkmate" | "stalemate" | "draw";
  result: "1-0" | "0-1" | "1/2-1/2" | null;
  lastMove: { from: string; to: string } | null;
}
export interface SquareView {
  square: string;
  piece: string | null;
  light: boolean;
  last: boolean;
}
export type FetchLike = (path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;
export function piecesFrom(fen: string): Record<string, string>;
export function moveRows(moves: string[]): string[];
export function view(state: GameView): { squares: SquareView[]; moveRows: string[]; message: string };
export function isPromotion(pieces: Record<string, string>, from: string, to: string): boolean;
export function api(fetchFn: FetchLike, method: string, path: string, body?: unknown): Promise<GameView>;
export function submit(
  fetchFn: FetchLike,
  method: string,
  path: string,
  body: unknown,
  gameId: string,
): Promise<{ state: GameView | null; error: string | null }>;
