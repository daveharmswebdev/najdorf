// The read operations behind `req list` and `req show`. Plain functions over a loaded file.
import { citedBy, criteriaCounts, displayName, parseKind } from "./model.ts";
import { UsageError } from "./response.ts";
import type { Lifecycle, Requirement, RequirementsFile } from "./types.ts";

export interface ListFilter {
  kind?: string;
  lifecycle?: string;
  group?: string;
}

export interface ListRow {
  id: string;
  kind: Requirement["kind"];
  name: string;
  lifecycle: Lifecycle;
  group: string | null;
  criteria: { total: number; proposed: number; accepted: number };
}

const LIFECYCLES: readonly Lifecycle[] = ["proposed", "accepted", "rejected", "retired"];

export function list(file: RequirementsFile, filter: ListFilter = {}): ListRow[] {
  const kind = filter.kind === undefined ? undefined : parseKind(filter.kind);
  if (kind === null) throw new UsageError(`unknown kind "${filter.kind}": use BR, FR, NFR or IR`);
  if (filter.lifecycle !== undefined && !LIFECYCLES.includes(filter.lifecycle as Lifecycle)) {
    throw new UsageError(`unknown lifecycle "${filter.lifecycle}": use ${LIFECYCLES.join(", ")}`);
  }
  const group = filter.group?.trim().toLowerCase();
  return file.requirements
    .filter((r) => kind === undefined || r.kind === kind)
    .filter((r) => filter.lifecycle === undefined || r.lifecycle === filter.lifecycle)
    .filter((r) => group === undefined || r.client?.group?.toLowerCase() === group)
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      name: displayName(r),
      lifecycle: r.lifecycle,
      group: r.client?.group ?? null,
      criteria: criteriaCounts(r),
    }));
}

export interface ShowResult {
  requirement: Requirement;
  /** Set when the ID asked for was a criterion: which one. */
  criterion: string | null;
  cited_by: string[];
}

/** One requirement by ID. A criterion ID (FR-3.b) shows its requirement and names the criterion. */
export function show(file: RequirementsFile, id: string): ShowResult {
  const wanted = id.trim().toUpperCase();
  const [reqId = "", letter] = wanted.split(".");
  const r = file.requirements.find((x) => x.id === reqId);
  if (!r) throw new UsageError(`no requirement ${reqId}`);
  let criterion: string | null = null;
  if (letter !== undefined) {
    const c = r.criteria?.find((x) => x.id === `${reqId}.${letter.toLowerCase()}`);
    if (!c) throw new UsageError(`${r.id} has no criterion ${reqId}.${letter.toLowerCase()}`);
    criterion = c.id;
  }
  return { requirement: r, criterion, cited_by: citedBy(r.id, file) };
}
