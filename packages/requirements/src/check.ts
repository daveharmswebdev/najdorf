// `req check`: what CI runs. Schema, cross-references, wording stamps, and the readable view being
// current. Pure: the caller reads the files and passes their contents in.
import { criteriaCounts } from "./model.ts";
import { pendingAmendment } from "./write.ts";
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
  for (const r of file.requirements) {
    const c = criteriaCounts(r);
    criteria += c.total;
    proposedCriteria += c.proposed;
  }
  const waiting = awaitingDecision(file);
  if (waiting) warnings.push(waiting);
  warnings.push(...retiredSourceWarnings(file));
  return { errors, warnings, summary: { requirements: file.requirements.length, criteria, proposedCriteria } };
}

/** One line naming everything that waits for a person: drafts are not promises until accepted. */
export function awaitingDecision(file: RequirementsFile): string | null {
  const proposals = file.requirements.filter((r) => r.lifecycle === "proposed").map((r) => r.id);
  const amendments = file.requirements.filter((r) => pendingAmendment(r)).map((r) => r.id);
  const criteria = file.requirements.flatMap((r) => (r.criteria ?? []).filter((c) => c.lifecycle === "proposed").map((c) => c.id));
  const parts: string[] = [];
  const list = (ids: string[]): string => (ids.length > 8 ? `${ids.slice(0, 8).join(", ")} and ${ids.length - 8} more` : ids.join(", "));
  if (proposals.length) parts.push(`${proposals.length} proposed requirement${proposals.length === 1 ? "" : "s"} (${list(proposals)})`);
  if (amendments.length) parts.push(`${amendments.length} proposed amendment${amendments.length === 1 ? "" : "s"} (${list(amendments)})`);
  if (criteria.length) parts.push(`${criteria.length} proposed criteri${criteria.length === 1 ? "on" : "a"} (${list(criteria)})`);
  return parts.length ? `Waiting for a decision: ${parts.join("; ")}. Drafts are not promises until a person accepts them.` : null;
}

/** An accepted requirement that still cites a retired or rejected one. */
function retiredSourceWarnings(file: RequirementsFile): string[] {
  const gone = new Map(file.requirements.filter((r) => r.lifecycle === "retired" || r.lifecycle === "rejected").map((r) => [r.id, r.lifecycle]));
  const out: string[] = [];
  for (const r of file.requirements) {
    if (r.lifecycle !== "accepted") continue;
    for (const s of r.sources ?? []) {
      const state = gone.get(s);
      if (state) out.push(`${r.id} cites ${s}, which is ${state}`);
    }
  }
  return out;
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
    if (r.lifecycle === "proposed" && r.history[0]?.state !== "proposed") {
      errors.push(`${r.id}: a proposed requirement's first history entry must be the proposal (state "proposed")`);
    }
    r.history.forEach((h, i) => {
      if (h.state === "proposed" && i !== r.history.length - 1) {
        errors.push(`${r.id}: history version ${h.version} is still proposed but is not the latest entry; only one change can wait at a time`);
      }
      for (const cid of h.retire_criteria ?? []) {
        if (!r.criteria?.some((c) => c.id === cid)) errors.push(`${r.id}: history version ${h.version} retires ${cid}, which does not exist`);
      }
    });
    for (const c of r.criteria ?? []) {
      if (c.signoff && c.lifecycle !== "accepted") errors.push(`${c.id}: signed off, but it is ${c.lifecycle}`);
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
// Only accepted requirements: a proposal's wording is reviewed when it is accepted, and the wording
// of a retired or rejected requirement no longer reaches the client.
export function stampErrors(file: RequirementsFile): string[] {
  const errors: string[] = [];
  for (const r of file.requirements) {
    if (!r.client || r.lifecycle !== "accepted") continue;
    if (r.client.text_sha === undefined) {
      errors.push(`${r.id}: its client wording has never been reviewed against its text. Read both, then run req stamp ${r.id}`);
    } else if (r.client.text_sha !== textSha(r.text)) {
      errors.push(
        `${r.id}: its text changed since its client wording was last reviewed. Re-read the wording against the new text, then run req stamp ${r.id}`,
      );
    }
  }
  return errors;
}
