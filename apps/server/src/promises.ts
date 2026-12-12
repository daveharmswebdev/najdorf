// The promise board (#18, D14): every promise the client can see and whether it is proven, computed
// from the requirements file and the test files at the deployed commit. Nothing here is typed by
// hand: groups, labels, criteria, statuses and totals all come from those two inputs.
// The rule matches .claude/scripts/unproven.ts: a criterion is proven when a test's name carries its
// tag ([FR-3.b]); otherwise signed off when a person signed it off; otherwise not yet proven.
import type { RequirementsFile } from "@najdorf/requirements";
import { findRoot, pathsFor, readJson } from "@najdorf/requirements";
import { GITHUB_REPO } from "./config.ts";
import { scanTestFiles } from "./scan.ts";

/** A criterion tag in a test name, as unproven.ts searches for it. */
export const TAG_PATTERN = "\\[(BR|FR|NFR|IR)-[0-9]+\\.[a-z]\\]";

export interface TestFile {
  /** Relative to the repo root, '/'-separated. */
  path: string;
  content: string;
}

export interface TaggedTest {
  title: string;
  path: string;
  /** 1-based line of the it()/test() call. */
  line: number;
  /** The criterion IDs the title carries. */
  tags: string[];
}

export type Status =
  | { kind: "proven"; tests: TaggedTest[] }
  | { kind: "signed-off"; by: string; date: string }
  | { kind: "not-proven" };

export interface BoardCriterion {
  id: string;
  text: string;
  status: Status;
}

export interface BoardRequirement {
  id: string;
  label: string;
  criteria: BoardCriterion[];
}

export interface BoardGroup {
  name: string;
  requirements: BoardRequirement[];
}

export interface Totals {
  proven: number;
  signedOff: number;
  notProven: number;
  /** Every accepted criterion of every accepted requirement, listed on the board or not. */
  total: number;
}

export interface Commit {
  /** The full deployed commit SHA, or null when not deployed (local dev). */
  sha: string | null;
}

export interface Board {
  commit: Commit;
  groups: BoardGroup[];
  totals: Totals;
}

/**
 * A test call at the start of a line: it(...) or test(...), with modifiers (.only, .skip, ...) and
 * .each(table)(...), whose first argument is a string literal. Calls in comments, describe() titles
 * and calls inside other strings don't start a line, so they don't match.
 */
const TEST_CALL = /^\s*(?:it|test)(?:\.(?:only|skip|todo|fails|concurrent|sequential))*(?:\.each\(.*?\))?\s*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/;

/** Every it()/test() whose title carries at least one criterion tag, in file and line order. */
export function findTaggedTests(files: TestFile[]): TaggedTest[] {
  const out: TaggedTest[] = [];
  for (const file of files) {
    file.content.split("\n").forEach((text, i) => {
      const m = TEST_CALL.exec(text);
      if (!m) return;
      const title = m[2]!.replace(/\\(.)/g, "$1");
      const tags = [...title.matchAll(new RegExp(TAG_PATTERN, "g"))].map((t) => t[0].slice(1, -1));
      if (tags.length > 0) out.push({ title, path: file.path, line: i + 1, tags });
    });
  }
  return out;
}

export function buildBoard(file: RequirementsFile, files: TestFile[], commit: Commit): Board {
  const byTag = new Map<string, TaggedTest[]>();
  for (const t of findTaggedTests(files)) {
    for (const tag of new Set(t.tags)) {
      const list = byTag.get(tag) ?? [];
      list.push(t);
      byTag.set(tag, list);
    }
  }

  const totals: Totals = { proven: 0, signedOff: 0, notProven: 0, total: 0 };
  const groups = new Map<string, BoardGroup>();
  for (const r of file.requirements) {
    if (r.lifecycle !== "accepted") continue;
    const criteria: BoardCriterion[] = [];
    for (const c of r.criteria ?? []) {
      if (c.lifecycle !== "accepted") continue;
      const tests = byTag.get(c.id);
      let status: Status;
      if (tests) {
        status = { kind: "proven", tests };
        totals.proven++;
      } else if (c.signoff) {
        status = { kind: "signed-off", by: c.signoff.by, date: c.signoff.date };
        totals.signedOff++;
      } else {
        status = { kind: "not-proven" };
        totals.notProven++;
      }
      totals.total++;
      criteria.push({ id: c.id, text: c.text, status });
    }
    const label = r.client?.label;
    if (!label || r.client?.excluded) continue;
    const name = r.client?.group ?? "";
    let group = groups.get(name);
    if (!group) groups.set(name, (group = { name, requirements: [] }));
    group.requirements.push({ id: r.id, label, criteria });
  }
  return { commit, groups: [...groups.values()], totals };
}

/** The board for a checkout: its requirements file and every test file in it. */
export function loadBoard({ root, sha }: { root?: string; sha: string | null }): Board {
  const dir = root ?? findRoot(import.meta.dirname);
  if (!dir) throw new Error("The promise board needs requirements/requirements.json above the server, and found none.");
  const file = readJson(pathsFor(dir).requirements) as RequirementsFile;
  return buildBoard(file, scanTestFiles(dir), { sha });
}

const escape = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

function statusHtml(status: Status, ref: string): string {
  if (status.kind === "proven") {
    const tests = status.tests
      .map((t) => `<li><a href="${escape(`${GITHUB_REPO}/blob/${ref}/${encodePath(t.path)}#L${t.line}`)}">${escape(t.title)}</a></li>`)
      .join("");
    return `<p class="status">Proven by:</p><ul class="tests">${tests}</ul>`;
  }
  if (status.kind === "signed-off") return `<p class="status">Signed off by ${escape(status.by)} on ${escape(status.date)}</p>`;
  return `<p class="status">Not yet proven</p>`;
}

export function renderBoard(board: Board): string {
  const { sha } = board.commit;
  const ref = sha ? encodeURIComponent(sha) : "main";
  const commit = sha
    ? `<a href="${escape(`${GITHUB_REPO}/commit/${encodeURIComponent(sha)}`)}">${escape(sha.slice(0, 7))}</a>`
    : "dev (not a deployed commit)";
  const { proven, signedOff, notProven, total } = board.totals;
  const groups = board.groups
    .map((g) => {
      const reqs = g.requirements
        .map((r) => {
          const criteria = r.criteria
            .map((c) => `<li class="criterion ${c.status.kind}" id="${escape(c.id)}"><span class="id">${escape(c.id)}</span> ${escape(c.text)}${statusHtml(c.status, ref)}</li> <!-- /criterion -->`)
            .join("\n");
          return `<section class="requirement">\n<h3>${escape(r.label)} <span class="id">${escape(r.id)}</span></h3>\n<ul class="criteria">\n${criteria}\n</ul>\n</section>`;
        })
        .join("\n");
      return `<section class="group">\n<h2>${escape(g.name)}</h2>\n${reqs}\n</section>`;
    })
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Najdorf: promises</title>
<link rel="stylesheet" href="/app.css">
</head>
<body class="promises">
<main>
  <h1>Promises</h1>
  <p>Built from commit ${commit}. Every fact on this page is computed from the requirements file and the tests in that commit.</p>
  <p class="totals"><strong>${proven} proven</strong>, <strong>${signedOff} signed off</strong>, <strong>${notProven} not yet proven</strong>, of ${total} accepted criteria.</p>
  <p class="note">The totals cover every accepted criterion, including those of promises not listed below.</p>
${groups}
</main>
<footer><a href="/">Back to the game</a></footer>
</body>
</html>
`;
}
