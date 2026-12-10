import { KINDS, PREFIX, type Kind, type Requirement, type RequirementsFile } from "./types.ts";

/** "FR", "fr", "functional" all mean the functional kind. Returns null for anything else. */
export function parseKind(token: string): Kind | null {
  const t = token.trim().toLowerCase();
  for (const kind of KINDS) {
    if (t === kind || t === PREFIX[kind].toLowerCase()) return kind;
  }
  return null;
}

export const KIND_HEADING: Record<Kind, string> = {
  business: "Business requirements",
  functional: "Functional requirements",
  "non-functional": "Non-functional requirements",
  infrastructure: "Infrastructure requirements",
};

export function byId(file: RequirementsFile): Map<string, Requirement> {
  return new Map(file.requirements.map((r) => [r.id, r]));
}

/** A short name for one-line views: the title, else the client label, else the start of the text. */
export function displayName(r: Requirement): string {
  if (r.title) return r.title;
  if (r.client?.label) return r.client.label;
  const plain = r.text.replace(/[*`]/g, "");
  return plain.length > 70 ? `${plain.slice(0, 69).trimEnd()}…` : plain;
}

/** The business requirements a requirement serves, following its sources all the way up. */
export function servedBusiness(id: string, index: Map<string, Requirement>): string[] {
  const found = new Set<string>();
  const seen = new Set<string>();
  const walk = (current: string): void => {
    if (seen.has(current)) return;
    seen.add(current);
    const r = index.get(current);
    if (!r) return;
    if (r.kind === "business" && current !== id) found.add(current);
    for (const s of r.sources ?? []) walk(s);
  };
  walk(id);
  return sortIds([...found]);
}

/** Requirements that name `id` among their sources. */
export function citedBy(id: string, file: RequirementsFile): string[] {
  return file.requirements.filter((r) => r.sources?.includes(id)).map((r) => r.id);
}

/** True when the text was last written in the legacy repo, so its #123 references point there. */
export function textIsLegacy(r: Requirement): boolean {
  return r.history.at(-1)?.legacy === true;
}

/** Sorts IDs by kind order, then number: BR-2 before BR-10 before FR-1. */
export function sortIds(ids: string[]): string[] {
  const order = ["BR", "FR", "NFR", "IR"];
  const key = (id: string): [number, number] => {
    const [prefix = "", num = "0"] = id.split("-");
    return [order.indexOf(prefix), Number.parseInt(num, 10)];
  };
  return [...ids].sort((a, b) => {
    const [ka, na] = key(a);
    const [kb, nb] = key(b);
    return ka - kb || na - nb;
  });
}

export function criteriaCounts(r: Requirement): { total: number; proposed: number; accepted: number } {
  const c = r.criteria ?? [];
  return {
    total: c.length,
    proposed: c.filter((x) => x.lifecycle === "proposed").length,
    accepted: c.filter((x) => x.lifecycle === "accepted" || x.lifecycle === "amended").length,
  };
}
