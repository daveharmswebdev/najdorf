import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { RequirementsFile } from "./types.ts";

export const REQUIREMENTS_PATH = join("requirements", "requirements.json");
export const RENDERED_PATH = join("docs", "requirements.md");

/** The repo root: the nearest folder at or above `from` that holds requirements/requirements.json. */
export function findRoot(from: string): string | null {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, REQUIREMENTS_PATH))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export interface Paths {
  root: string;
  requirements: string;
  rendered: string;
}

export function pathsFor(root: string): Paths {
  return { root, requirements: join(root, REQUIREMENTS_PATH), rendered: join(root, RENDERED_PATH) };
}

/** Parsed JSON, not yet validated. Throws with a readable message when the file is not JSON. */
export function readJson(path: string): unknown {
  const text = readFileSync(path, "utf8");
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${path} is not valid JSON: ${(e as Error).message}`);
  }
}

export function readIfExists(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** Writes through a temporary file and a rename, so a reader never sees half a file. */
export function writeAtomic(path: string, content: string): void {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

export function serialize(file: RequirementsFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}
