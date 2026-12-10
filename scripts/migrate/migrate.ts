// One-time migration: chess-tutor's docs/requirements.md + docs/glossary.json (copied unchanged
// into scripts/migrate/source/) become requirements/requirements.json.
//
// Keeps every ID, every requirement text exactly as written (amendment notes included, so the
// glossary's text_sha fingerprints stay valid), every amendment note (parsed into `history`), and
// every non-requirement section as a note. Drafted acceptance criteria come from
// draft-criteria.json and are all imported as `proposed`: drafts, not promises.
//
//   pnpm migrate:chess-tutor            writes requirements/requirements.json (refuses to overwrite)
//   pnpm migrate:chess-tutor --force    overwrites it
//   pnpm migrate:chess-tutor --dry-run  prints the report only
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  KINDS,
  PREFIX,
  check,
  serialize,
  servedBusiness,
  byId,
  textSha,
  writeAtomic,
  type Client,
  type HistoryEntry,
  type Kind,
  type Note,
  type Requirement,
  type RequirementsFile,
  type Section,
} from "../../packages/requirements/src/index.ts";

export const LEGACY_REPO = "daveharmswebdev/chess-tutor";
const LEGACY_BLOB = `https://github.com/${LEGACY_REPO}/blob/main/docs/`;

export interface MigrateInput {
  requirementsMd: string;
  glossary: unknown;
  drafts: Record<string, unknown>;
  /** The day the migration runs, recorded in `legacy.migrated`. */
  today: string;
}

export interface MigrateReport {
  counts: Record<"BR" | "FR" | "NFR" | "IR", number>;
  criteriaDrafted: number;
  historyEntries: number;
  amendmentsFromSectionIntro: string[];
  notes: string[];
  linksRewritten: number;
  /** Where the hand-kept traceability matrix (old §9) disagrees with the one generated from sources. */
  matrixDifferences: string[];
  droppedGlossaryNote: boolean;
}

interface ParsedSection {
  number: string;
  title: string;
  lines: string[];
  subsections: Array<{ title: string; lines: string[] }>;
}

const ROW = /^\|\s*((?:BR|FR|NFR|IR)-\d+)\b/;
const KIND_BY_PREFIX: Record<string, Kind> = Object.fromEntries(KINDS.map((k) => [PREFIX[k], k]));

export function migrate(input: MigrateInput): { file: RequirementsFile; report: MigrateReport } {
  const md = input.requirementsMd.replace(/\r\n/g, "\n");
  const lines = md.split("\n");
  const title = (lines.find((l) => l.startsWith("# ")) ?? "# Requirements").slice(2).trim();

  // Header table (Status / Date / Owner) and the paragraph before §1.
  const firstSection = lines.findIndex((l) => /^## \d+\./.test(l));
  const preamble = lines.slice(1, firstSection);
  const header = preamble.filter((l) => l.startsWith("|"));
  const acceptedDate = /\|\s*Date\s*\|\s*(\d{4}-\d{2}-\d{2})/.exec(header.join("\n"))?.[1];
  if (!acceptedDate) throw new Error("requirements.md: no `| Date | yyyy-mm-dd |` row in the header table");
  const intro = paragraphs(preamble.filter((l) => !l.startsWith("|") && l.trim() !== "---"));

  const sections = parseSections(lines.slice(firstSection));
  const byNumber = (n: string): ParsedSection => {
    const s = sections.find((x) => x.number === n);
    if (!s) throw new Error(`requirements.md: no section ${n}`);
    return s;
  };

  // Glossary entries by ID.
  const glossary = input.glossary as {
    _note?: unknown;
    requirements?: Array<{ id: string; group?: string; label?: string; excluded?: string; text_sha?: string }>;
    events?: Array<{ code: string; label: string }>;
  };
  if (!Array.isArray(glossary?.requirements)) throw new Error("glossary.json: no requirements array");
  const wording = new Map(glossary.requirements.map((e) => [e.id, e]));

  const requirements: Requirement[] = [];
  const fileSections: Section[] = [];
  const amendmentsFromSectionIntro: string[] = [];
  const kindIntros: Partial<Record<Kind, string>> = {};

  const takeRows = (rowLines: string[], sectionId: string | undefined, sectionAmendment: HistoryEntry | null): void => {
    for (const line of rowLines) {
      const m = ROW.exec(line);
      if (!m?.[1]) continue;
      const r = parseRow(line, m[1], acceptedDate, sectionAmendment);
      if (r.fromSection) amendmentsFromSectionIntro.push(r.requirement.id);
      if (sectionId) r.requirement.section = sectionId;
      const g = wording.get(r.requirement.id);
      if (g) r.requirement.client = clientOf(g, r.requirement);
      requirements.push(r.requirement);
    }
  };

  // §2–§5: the requirement tables, in document order.
  for (const n of ["2", "3", "4", "5"]) {
    const s = byNumber(n);
    const firstRow = s.lines.find((l) => ROW.test(l)) ?? s.subsections.flatMap((x) => x.lines).find((l) => ROW.test(l));
    const kind = firstRow ? KIND_BY_PREFIX[ROW.exec(firstRow)?.[1]?.split("-")[0] ?? ""] : undefined;
    if (!kind) throw new Error(`requirements.md §${n}: no requirement rows`);
    const sectionIntro = paragraphs(s.lines.filter((l) => !l.startsWith("|")));
    if (sectionIntro) kindIntros[kind] = sectionIntro;
    takeRows(s.lines, undefined, null);
    for (const sub of s.subsections) {
      const id = `${PREFIX[kind].toLowerCase()}-${slug(sub.title)}`;
      const subIntro = paragraphs(sub.lines.filter((l) => !l.startsWith("|")));
      const section: Section = { id, kind, title: sub.title, legacy: true };
      if (subIntro) section.intro = subIntro;
      fileSections.push(section);
      takeRows(sub.lines, id, subIntro ? amendmentIn(subIntro) : null);
    }
  }

  // §9: business requirement titles ("BR-1 Handle deviations"), and the hand-kept matrix.
  const matrix = byNumber("9").lines.filter((l) => /^\|\s*BR-\d+/.test(l));
  const oldMatrix = new Map<string, string[][]>();
  for (const row of matrix) {
    const cells = splitRow(row);
    const m = /^(BR-\d+)\s+(.+)$/.exec(cells[0] ?? "");
    if (!m?.[1] || !m[2]) continue;
    const br = requirements.find((r) => r.id === m[1]);
    if (br) br.title = m[2];
    oldMatrix.set(m[1], cells.slice(1).map((c, i) => expandIds(c, ["FR", "NFR", "IR"][i] ?? "")));
  }

  // Every other section becomes a note, verbatim except for relative links into the old docs/.
  let linksRewritten = 0;
  const relink = (text: string): string =>
    text.replace(/\]\((?!https?:|#|\/)([^)]+)\)/g, (_all, path: string) => {
      linksRewritten++;
      return `](${LEGACY_BLOB}${path})`;
    });
  const notes: Note[] = [
    { id: "status-at-migration", title: "Status at migration", position: "before", body: header.join("\n"), legacy: true },
  ];
  if (intro) notes.push({ id: "how-requirements-flow", title: "How requirements flow", position: "before", body: relink(intro), legacy: true });
  for (const s of sections) {
    if (["2", "3", "4", "5", "9"].includes(s.number)) continue;
    const body = relink(paragraphs(s.lines, true));
    notes.push({ id: slug(s.title), title: s.title, position: s.number === "1" ? "before" : "after", body, legacy: true });
  }

  // Drafted criteria: every one `proposed`.
  let criteriaDrafted = 0;
  for (const r of requirements) {
    const drafts = input.drafts[r.id];
    if (drafts === undefined) continue;
    if (!Array.isArray(drafts) || !drafts.every((d) => typeof d === "string" && d.trim())) {
      throw new Error(`draft-criteria.json: ${r.id} must be a list of non-empty strings`);
    }
    if (drafts.length > 26) throw new Error(`draft-criteria.json: ${r.id} has more than 26 criteria`);
    r.criteria = drafts.map((text, i) => ({ id: `${r.id}.${String.fromCharCode(97 + i)}`, text, lifecycle: "proposed" as const }));
    criteriaDrafted += drafts.length;
  }
  const unknownDrafts = Object.keys(input.drafts).filter((k) => !k.startsWith("_") && !requirements.some((r) => r.id === k));
  if (unknownDrafts.length) throw new Error(`draft-criteria.json names requirements that don't exist: ${unknownDrafts.join(", ")}`);

  const unknownWording = [...wording.keys()].filter((id) => !requirements.some((r) => r.id === id));
  if (unknownWording.length) throw new Error(`glossary.json names requirements that don't exist: ${unknownWording.join(", ")}`);

  const file: RequirementsFile = {
    $schema: "../packages/requirements/requirements.schema.json",
    title,
    legacy: {
      repo: LEGACY_REPO,
      migrated: input.today,
      note: "Migrated from chess-tutor's docs/requirements.md and docs/glossary.json. Issue numbers in legacy text and history refer to that repo.",
    },
    notes,
    intros: kindIntros,
    sections: fileSections,
    requirements,
    events: glossary.events ?? [],
  };

  const counts = { BR: 0, FR: 0, NFR: 0, IR: 0 };
  for (const r of requirements) counts[PREFIX[r.kind] as keyof typeof counts]++;

  return {
    file,
    report: {
      counts,
      criteriaDrafted,
      historyEntries: requirements.reduce((n, r) => n + r.history.length, 0),
      amendmentsFromSectionIntro,
      notes: notes.map((n) => n.title),
      linksRewritten,
      matrixDifferences: compareMatrix(file, oldMatrix),
      droppedGlossaryNote: glossary._note !== undefined,
    },
  };
}

/** The cells of a table row, without the outer pipes. */
export function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

/** The requirement text exactly as chess-tutor's glossary check read it: the cells between ID and source. */
export function legacyText(line: string, kind: Kind): string {
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
  const textCells = kind === "business" ? cells.slice(1) : cells.slice(1, -1);
  return textCells.join("|").replace(/\s+/g, " ").trim();
}

function parseRow(
  line: string,
  id: string,
  acceptedDate: string,
  sectionAmendment: HistoryEntry | null,
): { requirement: Requirement; fromSection: boolean } {
  const prefix = id.split("-")[0] ?? "";
  const kind = KIND_BY_PREFIX[prefix];
  if (!kind) throw new Error(`unknown requirement prefix in ${id}`);
  const cells = splitRow(line);
  const text = legacyText(line, kind);
  const r: Requirement = { id, kind, text, lifecycle: "accepted", history: [] };
  const titleMatch = /\*\*(.+?)\*\*/.exec(cells[0] ?? "");
  if (titleMatch?.[1]) r.title = titleMatch[1];
  if (kind !== "business") {
    const sources = (cells.at(-1) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (sources.length) r.sources = sources;
  }

  // History, from the notes in the text ("*Added by A3, 2026-11-15.*", "Amended by A11, 2026-11-17 (#84)").
  const found = amendments(text);
  let fromSection = false;
  const entries: Array<Omit<HistoryEntry, "version">> = [];
  if (found[0]?.change === "added") {
    // Added by an amendment: that amendment is version 1.
  } else if (sectionAmendment && !found.some((f) => f.change === "added")) {
    // The row says nothing, but its section was added by an amendment (FR-26 to FR-30, A7).
    entries.push({ date: sectionAmendment.date, change: "added", ref: sectionAmendment.ref ?? "", legacy: true });
    fromSection = true;
  } else {
    entries.push({ date: acceptedDate, change: "accepted", legacy: true });
  }
  entries.push(...found);
  r.history = entries.map((e, i) => ({ version: i + 1, ...e }));
  return { requirement: r, fromSection };
}

function amendments(text: string): Array<Omit<HistoryEntry, "version">> {
  const out: Array<Omit<HistoryEntry, "version">> = [];
  for (const m of text.matchAll(/\b(Added|Amended|amended) by (A\d+), (\d{4}-\d{2}-\d{2})(?: \(#(\d+)\))?/g)) {
    const entry: Omit<HistoryEntry, "version"> = {
      date: m[3] ?? "",
      change: m[1] === "Added" ? "added" : "amended",
      ref: m[2] ?? "",
      legacy: true,
    };
    if (m[4]) entry.issue = Number(m[4]);
    out.push(entry);
  }
  return out;
}

function amendmentIn(text: string): HistoryEntry | null {
  const first = amendments(text)[0];
  return first?.change === "added" ? { version: 1, ...first } : null;
}

function clientOf(g: { group?: string; label?: string; excluded?: string; text_sha?: string }, r: Requirement): Client {
  if (!g.text_sha) throw new Error(`glossary.json: ${r.id} has no text_sha`);
  if (g.text_sha !== textSha(r.text)) {
    throw new Error(`glossary.json: ${r.id}'s text_sha does not match its text; the wording was not reviewed against it`);
  }
  if (g.excluded) return { excluded: g.excluded, text_sha: g.text_sha };
  if (!g.group || !g.label) throw new Error(`glossary.json: ${r.id} needs a group and a label, or excluded`);
  return { group: g.group, label: g.label, text_sha: g.text_sha };
}

function parseSections(lines: string[]): ParsedSection[] {
  const out: ParsedSection[] = [];
  for (const line of lines) {
    const h2 = /^## (\d+)\.\s+(.+)$/.exec(line);
    if (h2?.[1] && h2[2]) {
      out.push({ number: h2[1], title: h2[2].trim(), lines: [], subsections: [] });
      continue;
    }
    const current = out.at(-1);
    if (!current) continue;
    const h3 = /^### \d+\.\d+\s+(.+)$/.exec(line);
    if (h3?.[1]) {
      current.subsections.push({ title: h3[1].trim(), lines: [] });
      continue;
    }
    if (line.trim() === "---") continue;
    (current.subsections.at(-1)?.lines ?? current.lines).push(line);
  }
  return out;
}

/** Lines joined back into Markdown with leading/trailing blank lines removed. Tables kept when asked. */
function paragraphs(lines: string[], keepTables = false): string {
  const kept = keepTables ? lines : lines.filter((l) => !l.startsWith("|"));
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function slug(title: string): string {
  return title
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** "FR-1–6, 9, 11" → FR-1 … FR-6, FR-9, FR-11. "—" → none. */
export function expandIds(cell: string, prefix: string): string[] {
  const out: string[] = [];
  let current = prefix;
  for (const part of cell.split(",").map((p) => p.trim()).filter((p) => p && p !== "—")) {
    const m = /^(?:(BR|FR|NFR|IR)-)?(\d+)(?:\s*[–-]\s*(\d+))?$/.exec(part);
    if (!m?.[2]) throw new Error(`traceability matrix: can't read "${part}"`);
    if (m[1]) current = m[1];
    const from = Number(m[2]);
    const to = m[3] ? Number(m[3]) : from;
    for (let n = from; n <= to; n++) out.push(`${current}-${n}`);
  }
  return out;
}

function compareMatrix(file: RequirementsFile, oldMatrix: Map<string, string[][]>): string[] {
  const index = byId(file);
  const diffs: string[] = [];
  for (const [br, columns] of oldMatrix) {
    const handKept = new Set(columns.flat());
    const generated = new Set(
      file.requirements.filter((r) => r.kind !== "business" && servedBusiness(r.id, index).includes(br)).map((r) => r.id),
    );
    const missing = [...generated].filter((id) => !handKept.has(id));
    const extra = [...handKept].filter((id) => !generated.has(id));
    if (missing.length) diffs.push(`${br}: the old matrix left out ${missing.join(", ")}, which serve ${br} through their sources`);
    if (extra.length) diffs.push(`${br}: the old matrix listed ${extra.join(", ")}, whose sources don't lead to ${br}`);
  }
  return diffs;
}

// --- Command line -------------------------------------------------------------------------------

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

export function loadSources(): MigrateInput {
  return {
    requirementsMd: readFileSync(join(here, "source", "requirements.md"), "utf8"),
    glossary: JSON.parse(readFileSync(join(here, "source", "glossary.json"), "utf8")),
    drafts: JSON.parse(readFileSync(join(here, "draft-criteria.json"), "utf8")),
    today: localDate(new Date()),
  };
}

/** yyyy-mm-dd in local time (toISOString is UTC, which is a day ahead in the evening). */
function localDate(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function main(argv: string[]): number {
  const force = argv.includes("--force");
  const dryRun = argv.includes("--dry-run");
  const { file, report } = migrate(loadSources());

  // Validate everything except the readable view, which `req render` produces next.
  const result = check({ data: file, rendered: null });
  const errors = result.errors.filter((e) => !e.startsWith("docs/requirements.md"));
  if (errors.length) {
    console.error(`Migration produced an invalid file; nothing written.\n${errors.map((e) => `  ${e}`).join("\n")}`);
    return 1;
  }

  console.log(`Requirements: ${report.counts.BR} BR, ${report.counts.FR} FR, ${report.counts.NFR} NFR, ${report.counts.IR} IR`);
  console.log(`Acceptance criteria drafted (all proposed): ${report.criteriaDrafted}`);
  console.log(`History entries: ${report.historyEntries}`);
  console.log(`Notes kept: ${report.notes.join("; ")}`);
  console.log(`Relative links rewritten to the old repo: ${report.linksRewritten}`);
  if (report.amendmentsFromSectionIntro.length) {
    console.log(`Dated by their section's note, not their own row: ${report.amendmentsFromSectionIntro.join(", ")}`);
  }
  if (report.droppedGlossaryNote) console.log("Dropped: the glossary's _note (it described the old file)");
  if (report.matrixDifferences.length) {
    console.log("The old hand-kept traceability matrix disagrees with the sources:");
    for (const d of report.matrixDifferences) console.log(`  ${d}`);
  }

  const out = join(root, "requirements", "requirements.json");
  if (dryRun) return 0;
  if (existsSync(out) && !force) {
    console.error(`${out} exists. This migration runs once; pass --force to overwrite it.`);
    return 1;
  }
  mkdirSync(dirname(out), { recursive: true });
  writeAtomic(out, serialize(file));
  console.log("Wrote requirements/requirements.json. Next: pnpm req render");
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}
