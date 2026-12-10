// The readable view: docs/requirements.md, generated from requirements.json (docs/plan.md 5b).
// Only decisions appear here, never delivery status: status changes with every CI run and would go
// stale in a committed file. The output is deterministic, so `req check` can compare it byte for byte.
import { KIND_HEADING, byId, servedBusiness, textIsLegacy } from "./model.ts";
import { KINDS, type Kind, type Note, type Requirement, type RequirementsFile } from "./types.ts";

export const GENERATED_LINE =
  "> **Generated file. Do not edit.** It is rendered from `requirements/requirements.json` by `pnpm req render`; change requirements through `req`, and CI checks that this file matches.";

export function renderMarkdown(file: RequirementsFile): string {
  const out: string[] = [GENERATED_LINE, "", `# ${file.title}`, ""];
  const index = byId(file);
  const legacyRepo = file.legacy?.repo;
  const linkIssues = (text: string, legacy: boolean | undefined): string =>
    legacy && legacyRepo ? legacyIssueLinks(text, legacyRepo) : text;

  const before = (file.notes ?? []).filter((n) => n.position === "before");
  const after = (file.notes ?? []).filter((n) => n.position === "after");
  const kinds = KINDS.filter((k) => file.requirements.some((r) => r.kind === k));

  // Contents.
  out.push("## Contents", "");
  for (const n of before) out.push(`- [${n.title}](#${n.id})`);
  for (const kind of kinds) {
    out.push(`- [${KIND_HEADING[kind]}](#${kind})`);
    for (const s of sectionsOf(file, kind)) out.push(`  - [${s.title}](#${s.id})`);
  }
  for (const n of after) out.push(`- [${n.title}](#${n.id})`);
  out.push("- [Traceability](#traceability)");
  if (file.events?.length) out.push("- [Dashboard event labels](#event-labels)");
  out.push("");

  const note = (n: Note): void => {
    out.push(anchor(n.id), `## ${n.title}`, "", linkIssues(n.body.trim(), n.legacy), "");
  };
  for (const n of before) note(n);

  for (const kind of kinds) {
    out.push(anchor(kind), `## ${KIND_HEADING[kind]}`, "");
    const intro = file.intros?.[kind];
    if (intro) out.push(intro.trim(), "");
    const reqs = file.requirements.filter((r) => r.kind === kind);
    const unsectioned = reqs.filter((r) => !r.section);
    for (const r of unsectioned) out.push(...renderRequirement(r, "###", linkIssues, legacyRepo));
    for (const s of sectionsOf(file, kind)) {
      out.push(anchor(s.id), `### ${s.title}`, "");
      if (s.intro) out.push(linkIssues(s.intro.trim(), s.legacy), "");
      for (const r of reqs.filter((x) => x.section === s.id)) {
        out.push(...renderRequirement(r, "####", linkIssues, legacyRepo));
      }
    }
  }

  for (const n of after) note(n);

  // Traceability: generated from `sources`, never kept by hand.
  out.push(anchor("traceability"), "## Traceability", "");
  out.push(
    "Generated from each requirement's sources, followed all the way up: a requirement appears under every business requirement it serves, directly or through another requirement.",
    "",
  );
  const columns = kinds.filter((k) => k !== "business");
  out.push(`| Business | ${columns.map((k) => KIND_HEADING[k].replace(" requirements", "")).join(" | ")} |`);
  out.push(`|---|${columns.map(() => "---").join("|")}|`);
  for (const br of file.requirements.filter((r) => r.kind === "business")) {
    const cells = columns.map((k) => {
      const ids = file.requirements
        .filter((r) => r.kind === k && servedBusiness(r.id, index).includes(br.id))
        .map((r) => r.id);
      return ids.length ? ids.map(link).join(", ") : "—";
    });
    out.push(`| ${link(br.id)}${br.title ? ` ${br.title}` : ""} | ${cells.join(" | ")} |`);
  }
  out.push("");

  if (file.events?.length) {
    out.push(anchor("event-labels"), "## Dashboard event labels", "");
    out.push("Client wording for each event code the dashboard shows.", "");
    out.push("| Code | Label |", "|---|---|");
    for (const e of file.events) out.push(`| \`${e.code}\` | ${e.label} |`);
    out.push("");
  }

  return `${out.join("\n").trimEnd()}\n`;
}

function renderRequirement(
  r: Requirement,
  level: string,
  linkIssues: (text: string, legacy: boolean | undefined) => string,
  legacyRepo: string | undefined,
): string[] {
  const out = [anchor(r.id), `${level} ${r.id}${r.title ? ` · ${r.title}` : ""}`, ""];
  out.push(linkIssues(r.text.trim(), textIsLegacy(r)), "");
  out.push(`- **Lifecycle:** ${r.lifecycle}`);
  if (r.sources?.length) out.push(`- **Sources:** ${r.sources.map(link).join(", ")}`);
  if (r.client?.excluded) out.push(`- **Not shown to the client:** ${r.client.excluded}`);
  else if (r.client?.label) out.push(`- **Client wording:** “${r.client.label}” (${r.client.group})`);
  const pending = r.lifecycle !== "proposed" && r.history.at(-1)?.state === "proposed" ? r.history.at(-1) : undefined;
  if (pending) {
    out.push(`- **Proposed amendment** (v${pending.version}, ${pending.date}; not a promise until accepted):`);
    if (pending.text) out.push(`  - New text: ${pending.text}`);
    if (pending.retire_criteria?.length) out.push(`  - Retires ${pending.retire_criteria.join(", ")}`);
  }
  if (r.criteria?.length) {
    out.push("- **Acceptance criteria:**");
    for (const c of r.criteria) {
      const mark =
        c.lifecycle === "accepted"
          ? c.signoff
            ? ` *(signed off by hand ${c.signoff.date} by ${c.signoff.by}: ${c.signoff.note})*`
            : ""
          : ` *(${c.lifecycle}${c.reason ? `: ${c.reason}` : ""})*`;
      out.push(`  - **${c.id}** ${c.text}${mark}`);
    }
  }
  const history = r.history.map((h) => {
    const bits = [h.ref, h.issue !== undefined ? issueRef(h.issue, h.legacy ? legacyRepo : undefined) : undefined]
      .filter(Boolean)
      .join(", ");
    const decided =
      h.state === "proposed"
        ? ", proposed"
        : h.state === "rejected"
          ? `, rejected: ${h.reason ?? ""}`
          : h.accepted && h.accepted !== h.date
            ? `, accepted ${h.accepted}`
            : "";
    const why = h.change === "retired" && h.reason ? `: ${h.reason}` : "";
    return `v${h.version} ${h.date} ${h.change}${bits ? ` (${bits})` : ""}${why}${decided}`;
  });
  out.push(`- **History:** ${history.join(" · ")}`, "");
  return out;
}

function sectionsOf(file: RequirementsFile, kind: Kind) {
  return (file.sections ?? []).filter((s) => s.kind === kind && file.requirements.some((r) => r.section === s.id));
}

function anchor(id: string): string {
  return `<a id="${id}"></a>`;
}

function link(id: string): string {
  return `[${id}](#${id})`;
}

function issueRef(n: number, legacyRepo: string | undefined): string {
  return legacyRepo ? `${legacyRepo}#${n}` : `#${n}`;
}

/**
 * Issue numbers restarted with this repo (D4). In text written in the old repo, "#84" means the old
 * repo's issue 84, so the readable view spells it out as "owner/repo#84", which GitHub links there.
 * The stored text is left as it was, so its fingerprint (text_sha) still matches.
 */
export function legacyIssueLinks(text: string, repo: string): string {
  return text.replace(/(^|[^\w/#&])#(\d+)\b/g, `$1${repo}#$2`);
}
