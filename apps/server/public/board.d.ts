// Types for board.js, so the Vitest tests and tsc can use it. The browser loads board.js as is.
export interface GameView {
  id: string;
  color: "white" | "black";
  strength: number;
  fen: string;
  moves: string[];
  turn: "white" | "black";
  status: "playing" | "checkmate" | "stalemate" | "draw" | "abandoned";
  result: "1-0" | "0-1" | "1/2-1/2" | null;
  lastMove: { from: string; to: string } | null;
  material: {
    captured: { white: PieceLetter[]; black: PieceLetter[] };
    balance: { leader: "white" | "black" | null; pawns: number };
  };
  messages?: { ply: number; kind: "tutor" | "chat"; text: string }[];
  comments?: { ply: number; text: string }[];
}
export type PieceLetter = "p" | "n" | "b" | "r" | "q";
/** One side's material strip: the captured pieces as FEN letters (in the captured pieces' colour), and "+N" or "". */
export interface MaterialStrip {
  side: "white" | "black";
  pieces: string[];
  balance: string;
}
export interface MaterialView {
  top: MaterialStrip;
  bottom: MaterialStrip;
}
export interface SquareView {
  square: string;
  piece: string | null;
  light: boolean;
  last: boolean;
  /** The rank number shown on this square (the left-hand file as the player sees the board), or null. */
  rankLabel: string | null;
  /** The file letter shown on this square (the bottom rank as the player sees the board), or null. */
  fileLabel: string | null;
}
export interface MoveRow {
  number: string;
  white: string;
  black: string | null;
}
export type FetchLike = (path: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;
export function piecesFrom(fen: string): Record<string, string>;
export function moveRows(moves: string[]): string[];
export function moveTable(moves: string[]): MoveRow[];
export function previewState(color: "white" | "black"): GameView;
export function headline(state: GameView | null, strengthLabel: string): { label: string; title: string; summary: string };
export function materialView(material: GameView["material"], color: "white" | "black"): MaterialView;
export function view(state: GameView): {
  squares: SquareView[];
  moveRows: string[];
  moveTable: MoveRow[];
  message: string;
  material: MaterialView;
  commentRows: string[];
};
export function commentRows(moves: string[], comments: { ply: number; text: string }[]): string[];
export const RECONNECTING: string;
export function gameIdFromLocation(pathname: string, search: string): string | null;
export type Outcome = "ok" | "unreachable" | "failing" | "missing" | "refused";
export const SERVER_TROUBLE: string;
export function classify(outcome: Response | Error | unknown): Outcome;
export type LoadResult = { outcome: "ok"; state: GameView } | { outcome: "missing" } | { outcome: "refused"; error: string };
export interface Retry {
  sleep?: (ms: number) => Promise<void>;
  /** Called with RECONNECTING (or SERVER_TROUBLE) before each retry. */
  onReconnecting?: (message: string) => void;
  firstDelay?: number;
  maxDelay?: number;
}
export function loadGame(options: { fetchFn: FetchLike; id: string } & Retry): Promise<LoadResult>;
export interface PageEffects extends Retry {
  fetchFn: FetchLike;
  showGame: (state: GameView) => void;
  showStart: () => void;
  showError: (message: string) => void;
}
export function openGameById(id: string, effects: PageEffects): Promise<"ok" | "missing" | "refused">;
export function openGame(
  options: PageEffects & { location: { pathname: string; search: string }; replaceUrl?: (url: string) => void },
): Promise<"start" | "ok" | "missing" | "refused">;
export function startNewGame(
  options: Retry & {
    fetchFn: FetchLike;
    pendingAbandon: string | null;
    color: "white" | "black";
    strength: number;
    showGame: (state: GameView) => void;
    /** Called when the old game was abandoned but the new one failed to start. */
    showStart?: () => void;
    showError: (message: string) => void;
    replaceUrl?: (url: string) => void;
  },
): Promise<{ pendingAbandon: string | null; state: GameView | null }>;
export function isPromotion(pieces: Record<string, string>, from: string, to: string): boolean;
export function api(fetchFn: FetchLike, method: string, path: string, body?: unknown): Promise<GameView>;
export function submit(
  fetchFn: FetchLike,
  method: string,
  path: string,
  body: unknown,
  gameId: string,
): Promise<{ state: GameView | null; error: string | null; unreachable: boolean }>;
