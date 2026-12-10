// The one response object every command returns (docs/plan.md section 5a). The CLI prints it as
// text by default and as JSON with --json; the MCP server (phase 4) will always return JSON.

export interface Response<T = unknown> {
  ok: boolean;
  command: string;
  data: T | null;
  warnings: string[];
  errors: string[];
}

/** Exit codes CI can use: 0 ok, 1 the command found gaps or errors, 2 bad usage. */
export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;

export function respond<T>(
  command: string,
  data: T | null,
  problems: { warnings?: string[]; errors?: string[] } = {},
): Response<T> {
  const errors = problems.errors ?? [];
  return { ok: errors.length === 0, command, data, warnings: problems.warnings ?? [], errors };
}

/** Bad usage: an unknown command, a missing argument, an unknown ID. Exits 2. */
export class UsageError extends Error {}

export function exitCode(response: Response, usage = false): number {
  if (usage) return EXIT.usage;
  return response.ok ? EXIT.ok : EXIT.failed;
}
