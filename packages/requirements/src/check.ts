// `req check`: what CI runs. Schema, cross-references, wording stamps, and the readable view being
// current. Pure: the caller reads the files and passes their contents in.
import { criteriaCounts } from "./model.ts";
import { renderMarkdown } from "./render.ts";
import { textSha } from "./sha.ts";
import { PREFIX, type RequirementsFile } from "./types.ts";
import { schemaErrors } from "./validate.ts";

export interface CheckInput {
  /** Parsed requirements.json, not yet validated. */
  data: unknown;
  /** Contents of the committed docs/requirements.md, or null if it does not exist. */
  rendered: string | null;
}

export interface CheckResult {
  errors: string[];
  warnings: string[];
  summary: { requirements: number; criteria: number; proposedCriteria: number };
}

export function check(input: CheckInput): CheckResult {
  const errors = schemaErrors(input.data);
  const empty = { requirements: 0, criteria: 0, proposedCriteria: 0 };
  // The cross-reference rules assume the shape is right; report shape problems first.
  if (errors.length) return { errors, warnings: [], summary: empty };
  const file = input.data as RequirementsFile;
  const warnings: string[] = [];

  errors.push(...crossReferenceErrors(file));
  errors.push(...stampErrors(file));

  if (input.rendered === null) {
    errors.push("docs/requirements.md is missing: run `pnpm req render`");
  } else if (input.rendered !== renderMarkdown(file)) {
    errors.push("docs/requirements.md does not match requirements.json: run `pnpm req render` and commit the result");
  }

  let criteria = 0;
  let proposedCriteria = 0;
  let awaiting = 0;
  for (const r of file.requirements) {
    const c = criteriaCounts(r);
    criteria += c.total;
    proposedCriteria += c.proposed;
    if (c.proposed > 0) awaiting++;
  }
  if (proposedCriteria > 0) {
    warnings.push(
      `${proposedCriteria} acceptance criteria on ${awaiting} requirements are proposed, not yet accepted. They are drafts, not promises, until a person accepts them.`,
    );
  }
  return { errors, warnings, summary: { requirements: file.requirements.length, criteria, proposedCriteria } };
}

export function crossReferenceErrors(file: RequirementsFile): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const r of file.requirements) {
    if (ids.has(r.id)) errors.push(`${r.id}: the ID is used more than once`);
    ids.add(r.id);
  }

  const sectionKinds = new Map<string, string>();
  for (const s of file.sections ?? []) {
    if (sectionKinds.has(s.id)) errors.push(`section ${s.id}: the ID is used more than once`);
    sectionKinds.set(s.id, s.kind);
  }
  const noteIds = new Set<string>();
  for (const n of file.notes ?? []) {
    if (noteIds.has(n.id)) errors.push(`note ${n.id}: the ID is used more than once`);
    noteIds.add(n.id);
  }
  const codes = new Set<string>();
  for (const e of file.events ?? []) {
    if (codes.has(e.code)) errors.push(`event ${e.code}: listed more than once`);
    codes.add(e.code);
  }

  const criterionIds = new Set<string>();
  for (const r of file.requirements) {
    if (!r.id.startsWith(`${PREFIX[r.kind]}-`)) errors.push(`${r.id}: the ID does not match its kind (${r.kind})`);
    for (const s of r.sources ?? []) {
      if (s === r.id) errors.push(`${r.id}: lists itself as a source`);
      else if (!ids.has(s)) errors.push(`${r.id}: source ${s} does not exist`);
    }
    if (r.section !== undefined) {
      const kind = sectionKinds.get(r.section);
      if (kind === undefined) errors.push(`${r.id}: section "${r.section}" does not exist`);
      else if (kind !== r.kind) errors.push(`${r.id}: section "${r.section}" holds ${kind} requirements, not ${r.kind}`);
    }
    for (const c of r.criteria ?? []) {
      if (!c.id.startsWith(`${r.id}.`)) errors.push(`${c.id}: criterion of ${r.id} must be named ${r.id}.<letter>`);
      if (criterionIds.has(c.id)) errors.push(`${c.id}: the criterion ID is used more than once`);
      criterionIds.add(c.id);
    }
    r.history.forEach((h, i) => {
      if (h.version !== i + 1) errors.push(`${r.id}: history entry ${i + 1} has version ${h.version}; versions count up from 1`);
    });
    for (let i = 1; i < r.history.length; i++) {
      const prev = r.history[i - 1];
      const cur = r.history[i];
      if (prev && cur && cur.date < prev.date) errors.push(`${r.id}: history version ${cur.version} is dated before version ${prev.version}`);
    }
  }
  return errors;
}

/** Client wording must have been reviewed against the requirement's current text (NFR-18, #110). */
export function stampErrors(file: RequirementsFile): string[] {
  const errors: string[] = [];
  for (const r of file.requirements) {
    if (!r.client) continue;
    if (r.client.text_sha !== textSha(r.text)) {
      // `req stamp` is a write command and comes in phase 4.
      errors.push(
        `${r.id}: its text changed since its client wording was last reviewed. Re-read the wording against the new text, then stamp it (req stamp ${r.id})`,
      );
    }
  }
  return errors;
}
