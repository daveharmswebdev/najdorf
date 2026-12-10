// The one way a write reaches the disk. Plan 5a: load, apply the change, validate the whole file
// against the schema and the cross-reference rules, then write; if anything fails, nothing is
// written. Wording stamps are not part of this gate: accepting an amendment can leave wording stale
// on purpose, and `req check` (CI) keeps reporting it until a person stamps it.
import { crossReferenceErrors } from "./check.ts";
import { serialize, writeAtomic, type Paths } from "./load.ts";
import { renderMarkdown } from "./render.ts";
import type { RequirementsFile } from "./types.ts";
import { schemaErrors } from "./validate.ts";

export function writeErrors(file: RequirementsFile): string[] {
  const errors = schemaErrors(file);
  return errors.length ? errors : crossReferenceErrors(file);
}

/** Writes requirements.json and re-renders docs/requirements.md, or writes nothing and returns why. */
export function commit(paths: Paths, file: RequirementsFile): string[] {
  const errors = writeErrors(file);
  if (errors.length) return errors;
  writeAtomic(paths.requirements, serialize(file));
  writeAtomic(paths.rendered, renderMarkdown(file));
  return [];
}
