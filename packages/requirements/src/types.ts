// Types for requirements/requirements.json. The JSON Schema (../requirements.schema.json) is the
// authority; these mirror it for the code.

export type Kind = "business" | "functional" | "non-functional" | "infrastructure";
/** A decision. An amendment does not change it: it is a history entry (docs/plan.md section 4). */
export type Lifecycle = "proposed" | "accepted" | "rejected" | "retired";

export const KINDS: readonly Kind[] = ["business", "functional", "non-functional", "infrastructure"];

/** ID prefix for each kind: FR-3 is functional. */
export const PREFIX: Record<Kind, string> = {
  business: "BR",
  functional: "FR",
  "non-functional": "NFR",
  infrastructure: "IR",
};

export interface Client {
  group?: string;
  label?: string;
  excluded?: string;
  /** Fingerprint of the text a person last reviewed the wording against. None on a proposal. */
  text_sha?: string;
}

export interface Criterion {
  id: string;
  text: string;
  lifecycle: Lifecycle;
  /** yyyy-mm-dd: when a person accepted it. */
  accepted?: string;
  /** Why it was rejected or retired. */
  reason?: string;
  /** D7: verified by hand, with date and who. */
  signoff?: { date: string; by: string; note: string };
}

export interface HistoryEntry {
  version: number;
  date: string;
  change: "accepted" | "added" | "amended" | "retired";
  ref?: string;
  issue?: number;
  legacy?: boolean;
  /** Absent once decided. "proposed": waiting for a person. */
  state?: "proposed" | "rejected";
  accepted?: string;
  /** An amendment's new text. */
  text?: string;
  retire_criteria?: string[];
  reason?: string;
}

export interface Requirement {
  id: string;
  kind: Kind;
  title?: string;
  section?: string;
  text: string;
  sources?: string[];
  lifecycle: Lifecycle;
  client?: Client;
  criteria?: Criterion[];
  history: HistoryEntry[];
}

export interface Note {
  id: string;
  title: string;
  position: "before" | "after";
  body: string;
  legacy?: boolean;
}

export interface Section {
  id: string;
  kind: Kind;
  title: string;
  intro?: string;
  legacy?: boolean;
}

export interface EventLabel {
  code: string;
  label: string;
}

/**
 * One decision by Dave (D13): who made it and how it was confirmed. Appended by the decision
 * commands; never edited. "terminal": he answered the CLI's own question. "approval-prompt": the
 * coordinator ran it with --yes on his instruction, after the harness showed him the exact command.
 */
export interface Decision {
  date: string;
  command: "accept" | "reject" | "retire" | "stamp" | "signoff";
  id: string;
  by: string;
  via: "terminal" | "approval-prompt";
  note?: string;
}

export interface RequirementsFile {
  $schema?: string;
  title: string;
  legacy?: { repo: string; migrated?: string; note?: string };
  notes?: Note[];
  intros?: Partial<Record<Kind, string>>;
  sections?: Section[];
  requirements: Requirement[];
  events?: EventLabel[];
  decisions?: Decision[];
}
