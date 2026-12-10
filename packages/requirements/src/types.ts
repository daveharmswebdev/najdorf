// Types for requirements/requirements.json. The JSON Schema (../requirements.schema.json) is the
// authority; these mirror it for the code.

export type Kind = "business" | "functional" | "non-functional" | "infrastructure";
/** A decision. An amendment does not change it: it is a history entry (docs/plan.md section 4). */
export type Lifecycle = "proposed" | "accepted" | "retired";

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
  text_sha: string;
}

export interface Criterion {
  id: string;
  text: string;
  lifecycle: Lifecycle;
  /** yyyy-mm-dd: when a person accepted it. */
  accepted?: string;
}

export interface HistoryEntry {
  version: number;
  date: string;
  change: "accepted" | "added" | "amended" | "retired";
  ref?: string;
  issue?: number;
  legacy?: boolean;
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

export interface RequirementsFile {
  $schema?: string;
  title: string;
  legacy?: { repo: string; migrated?: string; note?: string };
  notes?: Note[];
  intros?: Partial<Record<Kind, string>>;
  sections?: Section[];
  requirements: Requirement[];
  events?: EventLabel[];
}
