// The write operations (docs/plan.md 5a). Each one takes a file and returns a changed copy plus
// what it did; none touches the disk. The caller (commit.ts) checks the whole result and writes it
// only if every rule still holds.
//
// Anyone, agents included: propose, amend.
// A person only ("you only"): accept, reject, retire, stamp, signoff. The CLI asks for confirmation
// at a terminal or with --yes behind the harness approval prompt (D13); the MCP server does not offer them; a hook denies them to subagents.
import { parseKind } from "./model.ts";
import { UsageError } from "./response.ts";
import { textSha } from "./sha.ts";
import { PREFIX, type Client, type Criterion, type HistoryEntry, type Requirement, type RequirementsFile } from "./types.ts";

export interface Wording {
  group?: string;
  label?: string;
  excluded?: string;
}

export interface Changed<T> {
  file: RequirementsFile;
  data: T;
}

// --- Helpers -------------------------------------------------------------------------------------

function find(file: RequirementsFile, id: string): Requirement {
  const r = file.requirements.find((x) => x.id === id.trim().toUpperCase());
  if (!r) throw new UsageError(`no requirement ${id}`);
  return r;
}

/** "FR-3" → the requirement; "FR-3.b" → the requirement and that criterion. */
function target(file: RequirementsFile, id: string): { r: Requirement; c: Criterion | null } {
  const [reqId = "", letter] = id.trim().split(".");
  const r = find(file, reqId);
  if (letter === undefined) return { r, c: null };
  const c = r.criteria?.find((x) => x.id === `${r.id}.${letter.toLowerCase()}`);
  if (!c) throw new UsageError(`${r.id} has no criterion ${r.id}.${letter.toLowerCase()}`);
  return { r, c };
}

/** The pending amendment of a requirement, if it has one: always its last history entry. */
export function pendingAmendment(r: Requirement): HistoryEntry | null {
  const last = r.history.at(-1);
  return last?.state === "proposed" && r.lifecycle !== "proposed" ? last : null;
}

function nextId(file: RequirementsFile, prefix: string): string {
  const max = file.requirements
    .filter((r) => r.id.startsWith(`${prefix}-`))
    .reduce((m, r) => Math.max(m, Number.parseInt(r.id.slice(prefix.length + 1), 10)), 0);
  return `${prefix}-${max + 1}`;
}

function addCriteria(r: Requirement, texts: string[]): string[] {
  const criteria = (r.criteria ??= []);
  const used = criteria.map((c) => c.id.charCodeAt(c.id.length - 1) - 97);
  let next = used.length ? Math.max(...used) + 1 : 0;
  const added: string[] = [];
  for (const text of texts) {
    if (!text.trim()) throw new UsageError("a criterion needs text");
    if (next > 25) throw new UsageError(`${r.id} already has 26 criteria`);
    const id = `${r.id}.${String.fromCharCode(97 + next++)}`;
    criteria.push({ id, text: text.trim(), lifecycle: "proposed" });
    added.push(id);
  }
  return added;
}

function wordingToClient(w: Wording): Client {
  if (w.excluded !== undefined) {
    if (w.group !== undefined || w.label !== undefined) throw new UsageError("give client wording (--group and --label) or --excluded, not both");
    if (!w.excluded.trim()) throw new UsageError("--excluded needs a reason");
    return { excluded: w.excluded.trim() };
  }
  if (!w.group?.trim() || !w.label?.trim()) throw new UsageError("client wording needs both --group and --label (or --excluded with a reason)");
  return { group: w.group.trim(), label: w.label.trim() };
}

function hasWording(w: Wording): boolean {
  return w.group !== undefined || w.label !== undefined || w.excluded !== undefined;
}

function nextVersion(r: Requirement): number {
  return r.history.length + 1;
}

function required(value: string | undefined, what: string): string {
  if (!value?.trim()) throw new UsageError(`${what} is required`);
  return value.trim();
}

// --- Anyone --------------------------------------------------------------------------------------

export interface ProposeInput extends Wording {
  kind: string;
  title?: string;
  text: string;
  sources?: string[];
  criteria?: string[];
  section?: string;
}

/** A new requirement, `proposed`, with the next free ID of its kind. Its criteria are proposed too. */
export function propose(file: RequirementsFile, input: ProposeInput, today: string): Changed<{ id: string; criteria: string[] }> {
  const kind = parseKind(input.kind ?? "");
  if (!kind) throw new UsageError(`unknown kind "${input.kind}": use BR, FR, NFR or IR`);
  const out = structuredClone(file);
  const id = nextId(out, PREFIX[kind]);
  const r: Requirement = {
    id,
    kind,
    text: required(input.text, "--text"),
    lifecycle: "proposed",
    history: [{ version: 1, date: today, change: "added", state: "proposed" }],
  };
  if (input.title?.trim()) r.title = input.title.trim();
  if (input.section) r.section = input.section;
  if (input.sources?.length) r.sources = input.sources.map((s) => s.trim().toUpperCase());
  if (hasWording(input)) r.client = wordingToClient(input);
  const criteria = addCriteria(r, input.criteria ?? []);
  if (!criteria.length) delete r.criteria;
  out.requirements.push(r);
  return { file: out, data: { id, criteria } };
}

export interface AmendInput {
  text?: string;
  addCriteria?: string[];
  retireCriteria?: string[];
  ref?: string;
  issue?: number;
}

/**
 * Proposes a change. On an accepted requirement, a new text or retired criteria become one pending
 * amendment (a history entry), while the accepted text keeps binding; new criteria are added as
 * proposed. On a requirement that is itself still a proposal, the draft is simply revised.
 */
export function amend(
  file: RequirementsFile,
  id: string,
  input: AmendInput,
  today: string,
): Changed<{ id: string; version: number | null; added: string[] }> {
  const out = structuredClone(file);
  const r = find(out, id);
  const text = input.text?.trim();
  const retire = (input.retireCriteria ?? []).map((c) => c.trim());
  if (!text && !retire.length && !input.addCriteria?.length) {
    throw new UsageError("amend needs --text, --add-criterion or --retire-criterion");
  }
  if (r.lifecycle === "retired" || r.lifecycle === "rejected") throw new UsageError(`${r.id} is ${r.lifecycle}; it can't be amended`);

  if (r.lifecycle === "proposed") {
    if (retire.length) throw new UsageError(`${r.id} is still a proposal; drop a draft criterion by rejecting it instead`);
    if (text) r.text = text;
    return { file: out, data: { id: r.id, version: null, added: addCriteria(r, input.addCriteria ?? []) } };
  }

  let version: number | null = null;
  if (text || retire.length) {
    if (pendingAmendment(r)) throw new UsageError(`${r.id} already has a pending amendment; it must be accepted or rejected first`);
    if (text === r.text) throw new UsageError(`--text is the same as ${r.id}'s current text`);
    for (const cid of retire) {
      const c = r.criteria?.find((x) => x.id === cid);
      if (!c) throw new UsageError(`${r.id} has no criterion ${cid}`);
      if (c.lifecycle !== "accepted") throw new UsageError(`${cid} is ${c.lifecycle}; only an accepted criterion is retired by amendment`);
    }
    version = nextVersion(r);
    const entry: HistoryEntry = { version, date: today, change: "amended", state: "proposed" };
    if (input.ref) entry.ref = input.ref;
    if (input.issue !== undefined) entry.issue = input.issue;
    if (text) entry.text = text;
    if (retire.length) entry.retire_criteria = retire;
    r.history.push(entry);
  }
  return { file: out, data: { id: r.id, version, added: addCriteria(r, input.addCriteria ?? []) } };
}

// --- Pending decisions (what accept or reject would act on) --------------------------------------

export interface Pending {
  id: string;
  /** The requirement itself is a proposal. */
  proposal: boolean;
  amendment: HistoryEntry | null;
  criteria: Criterion[];
}

/** What is waiting for a decision on a requirement (FR-3) or a single criterion (FR-3.b). */
export function pending(file: RequirementsFile, id: string): Pending {
  const { r, c } = target(file, id);
  if (c) {
    if (c.lifecycle !== "proposed") throw new UsageError(`${c.id} is ${c.lifecycle}, not proposed`);
    return { id: c.id, proposal: false, amendment: null, criteria: [c] };
  }
  const p: Pending = {
    id: r.id,
    proposal: r.lifecycle === "proposed",
    amendment: pendingAmendment(r),
    criteria: (r.criteria ?? []).filter((x) => x.lifecycle === "proposed"),
  };
  if (!p.proposal && !p.amendment && !p.criteria.length) throw new UsageError(`${r.id} has nothing waiting for a decision`);
  return p;
}

// --- A person only -------------------------------------------------------------------------------

/**
 * Turns what is pending into a promise. For a requirement: the proposal or the amendment, and its
 * proposed criteria. `stamp` records that the person re-read the client wording against the text
 * now in force; without it, an amended requirement's wording is stale until `req stamp`.
 */
export function accept(
  file: RequirementsFile,
  id: string,
  today: string,
  opts: { stamp: boolean },
): Changed<{ id: string; accepted: string[]; retired: string[]; stamped: boolean }> {
  const out = structuredClone(file);
  const p = pending(out, id);
  const { r } = target(out, id);
  const accepted: string[] = [];
  const retired: string[] = [];

  if (p.proposal) {
    r.lifecycle = "accepted";
    const first = r.history[0];
    if (first) {
      delete first.state;
      first.accepted = today;
    }
    accepted.push(r.id);
  }
  if (p.amendment) {
    const entry = r.history.at(-1);
    if (entry) {
      if (entry.text) r.text = entry.text;
      for (const cid of entry.retire_criteria ?? []) {
        const c = r.criteria?.find((x) => x.id === cid);
        if (c) {
          c.lifecycle = "retired";
          c.reason = `retired by amendment v${entry.version}`;
          retired.push(cid);
        }
      }
      delete entry.state;
      entry.accepted = today;
      accepted.push(`${r.id} v${entry.version}`);
    }
  }
  for (const pc of p.criteria) {
    const c = r.criteria?.find((x) => x.id === pc.id);
    if (c) {
      c.lifecycle = "accepted";
      c.accepted = today;
      accepted.push(c.id);
    }
  }
  const stamped = opts.stamp && r.client !== undefined && (p.proposal || p.amendment !== null);
  if (stamped && r.client) r.client.text_sha = textSha(r.text);
  return { file: out, data: { id: p.id, accepted, retired, stamped } };
}

/** Turns down what is pending. It stays in the file, marked rejected with the reason. */
export function reject(
  file: RequirementsFile,
  id: string,
  reason: string,
): Changed<{ id: string; rejected: string[] }> {
  const why = required(reason, "--reason");
  const out = structuredClone(file);
  const p = pending(out, id);
  const { r } = target(out, id);
  const rejected: string[] = [];
  if (p.proposal) {
    r.lifecycle = "rejected";
    const first = r.history[0];
    if (first) {
      first.state = "rejected";
      first.reason = why;
    }
    rejected.push(r.id);
  }
  if (p.amendment) {
    const entry = r.history.at(-1);
    if (entry) {
      entry.state = "rejected";
      entry.reason = why;
      rejected.push(`${r.id} v${entry.version}`);
    }
  }
  for (const pc of p.criteria) {
    const c = r.criteria?.find((x) => x.id === pc.id);
    if (c) {
      c.lifecycle = "rejected";
      c.reason = why;
      rejected.push(c.id);
    }
  }
  return { file: out, data: { id: p.id, rejected } };
}

/** Withdraws a promise. The requirement stays in the file with the reason, so history isn't lost. */
export function retire(file: RequirementsFile, id: string, reason: string, today: string): Changed<{ id: string; version: number }> {
  const why = required(reason, "--reason");
  const out = structuredClone(file);
  const r = find(out, id);
  if (r.lifecycle !== "accepted") throw new UsageError(`${r.id} is ${r.lifecycle}; only an accepted requirement can be retired (reject a proposal instead)`);
  if (pendingAmendment(r)) throw new UsageError(`${r.id} has a pending amendment; accept or reject it first`);
  r.lifecycle = "retired";
  const version = nextVersion(r);
  r.history.push({ version, date: today, change: "retired", reason: why });
  return { file: out, data: { id: r.id, version } };
}

/** Records that a person re-read the client wording against the current text (optionally new wording). */
export function stamp(file: RequirementsFile, id: string, wording: Wording = {}): Changed<{ id: string; text_sha: string }> {
  const out = structuredClone(file);
  const r = find(out, id);
  if (r.lifecycle !== "accepted") throw new UsageError(`${r.id} is ${r.lifecycle}; wording is stamped on accepted requirements (accept stamps a proposal)`);
  if (hasWording(wording)) r.client = wordingToClient(wording);
  if (!r.client) throw new UsageError(`${r.id} has no client wording; give --group and --label, or --excluded`);
  r.client.text_sha = textSha(r.text);
  return { file: out, data: { id: r.id, text_sha: r.client.text_sha } };
}

/** D7: a criterion verified by hand, recorded with date and who. */
export function signoff(
  file: RequirementsFile,
  id: string,
  note: string,
  by: string,
  today: string,
): Changed<{ id: string; signoff: { date: string; by: string; note: string } }> {
  const out = structuredClone(file);
  const { c } = target(out, id);
  if (!c) throw new UsageError("signoff takes a criterion ID, e.g. FR-12.b");
  if (c.lifecycle !== "accepted") throw new UsageError(`${c.id} is ${c.lifecycle}; only an accepted criterion can be signed off`);
  c.signoff = { date: today, by: required(by, "who is signing off"), note: required(note, "--note") };
  return { file: out, data: { id: c.id, signoff: c.signoff } };
}

/** Dave's decisions (D13). Never offered through MCP; denied to subagents by a hook. */
export const PERSON_ONLY = ["accept", "reject", "retire", "stamp", "signoff"] as const;
