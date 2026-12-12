// The promise board (#18, D14): GET /promises, built from the requirements file and the test files.
// Fixture requirement IDs (FR-900, NFR-901, ...) do not exist in the requirements file, so the
// fixtures below are never counted as proof of a real promise, by this board or by unproven.ts.
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { RequirementsFile } from "@najdorf/requirements";
import { findRoot, pathsFor, readJson } from "@najdorf/requirements";
import { afterEach, describe, expect, it } from "vitest";
import { unproven } from "../../../.claude/scripts/unproven.ts";
import { GITHUB_REPO } from "../src/config.ts";
import { createGames } from "../src/games.ts";
import { type Board, buildBoard, findTaggedTests, loadBoard, renderBoard, TAG_PATTERN } from "../src/promises.ts";
import { start, type StartDeps } from "../src/runtime.ts";
import { scanTestFiles } from "../src/scan.ts";
import { createServer } from "../src/server.ts";
import { FakeEngines } from "./fake-engine.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";

function fixture(): RequirementsFile {
  return {
    title: "fixture",
    requirements: [
      {
        id: "FR-900",
        kind: "functional",
        text: "x",
        lifecycle: "accepted",
        client: { group: "Playing <fixture> games", label: "Play a fixture & win" },
        criteria: [
          { id: "FR-900.a", text: "A proven criterion", lifecycle: "accepted" },
          { id: "FR-900.b", text: "A signed-off criterion", lifecycle: "accepted", signoff: { date: "2026-11-30", by: "Fixture Person", note: "checked by hand" } },
          { id: "FR-900.c", text: "A criterion with no proof", lifecycle: "accepted" },
          { id: "FR-900.d", text: "Proven and signed off", lifecycle: "accepted", signoff: { date: "2026-11-01", by: "Someone Else", note: "n" } },
          { id: "FR-900.e", text: "A proposed criterion text", lifecycle: "proposed" },
        ],
        history: [],
      },
      {
        id: "FR-901",
        kind: "functional",
        text: "x",
        lifecycle: "proposed",
        client: { group: "Playing <fixture> games", label: "A proposed requirement label" },
        criteria: [{ id: "FR-901.a", text: "under a proposed requirement", lifecycle: "accepted" }],
        history: [],
      },
      {
        id: "FR-902",
        kind: "functional",
        text: "x",
        lifecycle: "accepted",
        criteria: [{ id: "FR-902.a", text: "No client wording here", lifecycle: "accepted" }],
        history: [],
      },
      {
        id: "NFR-903",
        kind: "non-functional",
        text: "x",
        lifecycle: "accepted",
        client: { group: "Quality fixture", label: "An excluded label", excluded: "internal only" },
        criteria: [{ id: "NFR-903.a", text: "Excluded criterion", lifecycle: "accepted" }],
        history: [],
      },
      {
        id: "NFR-904",
        kind: "non-functional",
        text: "x",
        lifecycle: "accepted",
        client: { group: "Quality fixture", label: "Fast enough" },
        criteria: [{ id: "NFR-904.a", text: "Answers quickly", lifecycle: "accepted" }],
        history: [],
      },
      {
        id: "FR-905",
        kind: "functional",
        text: "x",
        lifecycle: "accepted",
        client: { group: "Playing <fixture> games", label: "Second in the first group" },
        criteria: [{ id: "FR-905.a", text: "Another one", lifecycle: "accepted" }],
        history: [],
      },
    ],
  };
}

const q = '"';
const FILES = [
  {
    path: "apps/x/test/a.test.ts",
    content: ["// header", `  it(${q}[FR-900.a] proves the first one${q}, () => {});`, "", `it(${q}[FR-900.d] proves the fourth${q}, () => {});`].join("\n"),
  },
  {
    path: "packages/y/test/b.test.ts",
    content: [`describe(${q}[FR-900.c] only a describe title${q}, () => {`, `  // it(${q}[FR-900.c] only in a comment${q})`, `  const s = ${q}[FR-900.c] a fixture string${q};`, "});"].join("\n"),
  },
  { path: "packages/y/test/c.test.ts", content: `test.skip('[NFR-904.a] answers within a second', () => {});\n` },
];

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function serve(board: Board): Promise<string> {
  const games = createGames({ createEngine: new FakeEngines().factory });
  const server = createServer({ version: "0123456", games, promises: board });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup = async () => {
    await games.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The HTML of one criterion's entry on the page. */
function entry(html: string, id: string): string {
  const m = new RegExp(`<li class="criterion[^"]*" id="${id.replace(".", "\\.")}">([\\s\\S]*?)</li>\\s*<!-- /criterion -->`).exec(html);
  expect(m, `the page has an entry for ${id}`).not.toBeNull();
  return m![1]!;
}

/** The text of the page with tags removed and entities decoded, whitespace collapsed. */
const plain = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

function realRepo(): { root: string; file: RequirementsFile } {
  const root = findRoot(import.meta.dirname)!;
  return { root, file: readJson(pathsFor(root).requirements) as RequirementsFile };
}

describe("the promise board page", () => {
  it("[FR-32.a] GET /promises answers 200 with no credentials and lists accepted client-worded requirements under their group and label with their accepted criteria only", async () => {
    const base = await serve(buildBoard(fixture(), FILES, { sha: SHA }));
    const res = await fetch(`${base}/promises`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    const html = await res.text();
    const text = plain(html);
    // Groups in file order, each requirement's label under its group, in file order.
    const order = ["Playing <fixture> games", "Play a fixture & win", "Second in the first group", "Quality fixture", "Fast enough"].map((s) => text.indexOf(s));
    for (const i of order) expect(i).toBeGreaterThanOrEqual(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain("<h2>Playing &lt;fixture&gt; games</h2>");
    expect(html).toContain("Play a fixture &amp; win");
    for (const c of ["A proven criterion", "A signed-off criterion", "A criterion with no proof", "Proven and signed off"]) expect(text).toContain(c);
    for (const id of ["FR-900.a", "FR-900.b", "FR-900.c", "FR-900.d", "NFR-904.a", "FR-905.a"]) expect(text).toContain(id);
    // Left out: a proposed criterion, a requirement not accepted, one with no client label, one excluded.
    for (const gone of ["A proposed criterion text", "FR-900.e", "A proposed requirement label", "FR-901", "No client wording here", "FR-902", "An excluded label", "NFR-903"]) {
      expect(text, gone).not.toContain(gone);
    }
    // HEAD works too, and the game page footer links here.
    expect((await fetch(`${base}/promises`, { method: "HEAD" })).status).toBe(200);
    expect(await (await fetch(`${base}/`)).text()).toMatch(/<footer[^>]*>[\s\S]*<a href="\/promises">[\s\S]*<\/footer>/);
  });

  it("[FR-32.a] against the real requirements file, every accepted client-worded requirement's label appears on the page", () => {
    const { root, file } = realRepo();
    const board = buildBoard(file, scanTestFiles(root), { sha: null });
    const text = plain(renderBoard(board));
    const expected = file.requirements.filter((r) => r.lifecycle === "accepted" && r.client?.label && !r.client.excluded);
    expect(expected.length).toBeGreaterThan(0);
    for (const r of expected) {
      expect(text, r.id).toContain(r.client!.label!);
      expect(text, r.id).toContain(r.client!.group!);
    }
    const listed = board.groups.flatMap((g) => g.requirements.map((r) => r.id));
    expect(new Set(listed)).toEqual(new Set(expected.map((r) => r.id)));
    expect(listed).toHaveLength(expected.length);
    // Groups in the order they first appear in the file; requirements in file order within each.
    expect(board.groups.map((g) => g.name)).toEqual([...new Set(expected.map((r) => r.client!.group!))]);
    for (const g of board.groups) {
      expect(g.requirements.map((r) => r.id)).toEqual(expected.filter((r) => r.client!.group === g.name).map((r) => r.id));
    }
  });
});

describe("proven, signed off, or not yet proven", () => {
  it("[FR-32.b] a tagged test proves a criterion; a sign-off without a test shows who and when; neither is not yet proven; proven wins over sign-off", async () => {
    const board = buildBoard(fixture(), FILES, { sha: SHA });
    const status = (id: string) => board.groups.flatMap((g) => g.requirements.flatMap((r) => r.criteria)).find((c) => c.id === id)!.status;
    expect(status("FR-900.a").kind).toBe("proven");
    expect(status("FR-900.b")).toEqual({ kind: "signed-off", by: "Fixture Person", date: "2026-11-30" });
    expect(status("FR-900.c")).toEqual({ kind: "not-proven" });
    expect(status("FR-900.d").kind).toBe("proven");
    expect(status("NFR-904.a").kind).toBe("proven");
    expect(status("FR-905.a")).toEqual({ kind: "not-proven" });

    const html = await (await fetch(`${await serve(board)}/promises`)).text();
    expect(plain(entry(html, "FR-900.a"))).toMatch(/Proven by/);
    const signed = plain(entry(html, "FR-900.b"));
    expect(signed).toContain("Signed off by Fixture Person on 2026-11-30");
    expect(signed).not.toMatch(/Proven by|Not yet proven/);
    expect(plain(entry(html, "FR-900.c"))).toContain("Not yet proven");
    const both = plain(entry(html, "FR-900.d"));
    expect(both).toMatch(/Proven by/);
    expect(both).not.toContain("Signed off");
  });

  it("[FR-32.b] a tag only under .claude/, node_modules or .git, in a non-test file, a comment, a describe() title or a fixture string does not count", () => {
    const root = mkdtempSync(join(tmpdir(), "promises-"));
    try {
      const put = (path: string, content: string) => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), content);
      };
      put("requirements/requirements.json", JSON.stringify(fixture()));
      put("apps/x/test/real.test.ts", `it(${q}[NFR-904.a] the real proof${q}, () => {});\n`);
      put("apps/x/test/spec.spec.ts", `  it.only(\`[FR-905.a] a spec file counts\`, () => {});\n`);
      put(".claude/hooks/test/h.test.ts", `it(${q}[FR-900.a] a harness fixture${q}, () => {});\n`);
      put("node_modules/pkg/test/n.test.ts", `it(${q}[FR-900.a] in a dependency${q}, () => {});\n`);
      put("apps/x/node_modules/pkg/n.test.ts", `it(${q}[FR-900.a] in a nested dependency${q}, () => {});\n`);
      put(".git/x.test.ts", `it(${q}[FR-900.a] in git's folder${q}, () => {});\n`);
      put("apps/x/src/helper.ts", `it(${q}[FR-900.a] not a test file${q}, () => {});\n`);
      put("apps/x/test/helper.test.js", `it(${q}[FR-900.a] not a .ts test file${q}, () => {});\n`);
      put(
        "apps/x/test/noise.test.ts",
        [`describe(${q}[FR-900.a] a describe title${q}, () => {`, `  // it(${q}[FR-900.a] a comment${q})`, `  const s = 'it(${q}[FR-900.a] a fixture string${q})';`, `  /* it(${q}[FR-900.a] a block comment${q}) */`, "});"].join("\n"),
      );
      const files = scanTestFiles(root);
      expect(files.map((f) => f.path).sort()).toEqual(["apps/x/test/noise.test.ts", "apps/x/test/real.test.ts", "apps/x/test/spec.spec.ts"]);
      const board = loadBoard({ root, sha: null });
      const status = (id: string) => board.groups.flatMap((g) => g.requirements.flatMap((r) => r.criteria)).find((c) => c.id === id)!.status;
      expect(status("FR-900.a")).toEqual({ kind: "not-proven" });
      expect(status("NFR-904.a").kind).toBe("proven");
      expect(status("FR-905.a").kind).toBe("proven");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("[FR-32.b] finds titles in it/test calls with .only, .skip, .each and any quote, and one test with two tags proves both", () => {
    const tests = findTaggedTests([
      {
        path: "t.test.ts",
        content: [
          `it(${q}[FR-910.a] double${q}, () => {});`,
          `  test('[FR-910.b] single', () => {});`,
          "  it.skip(`[FR-910.c] template`, () => {});",
          `  it.each([1, 2])(${q}[FR-910.d] each %i${q}, () => {});`,
          `  test.only(${q}[FR-910.e] and [FR-910.f] two tags${q}, () => {});`,
          `  it(${q}no tag here${q}, () => {});`,
          `  it(${q}an escaped \\${q}quote\\${q} [FR-910.g]${q}, () => {});`,
        ].join("\n"),
      },
    ]);
    expect(tests.map((t) => [t.tags, t.line])).toEqual([
      [["FR-910.a"], 1],
      [["FR-910.b"], 2],
      [["FR-910.c"], 3],
      [["FR-910.d"], 4],
      [["FR-910.e", "FR-910.f"], 5],
      [["FR-910.g"], 7],
    ]);
    expect(tests[6 - 1]!.title).toBe(`an escaped ${q}quote${q} [FR-910.g]`);
  });
});

describe("evidence links", () => {
  it("[FR-32.c] a proven criterion names its test titles and links each to its file and line at the deployed commit", async () => {
    const files = [
      ...FILES,
      { path: "apps/z/test/more.test.ts", content: ["", "", `it(${q}[FR-900.a] a second <proof>${q}, () => {});`].join("\n") },
    ];
    const html = await (await fetch(`${await serve(buildBoard(fixture(), files, { sha: SHA }))}/promises`)).text();
    const a = entry(html, "FR-900.a");
    expect(a).toContain(`<a href="${GITHUB_REPO}/blob/${SHA}/apps/x/test/a.test.ts#L2">[FR-900.a] proves the first one</a>`);
    expect(a).toContain(`<a href="${GITHUB_REPO}/blob/${SHA}/apps/z/test/more.test.ts#L3">[FR-900.a] a second &lt;proof&gt;</a>`);
    expect(entry(html, "FR-900.d")).toContain(`<a href="${GITHUB_REPO}/blob/${SHA}/apps/x/test/a.test.ts#L4">[FR-900.d] proves the fourth</a>`);
    expect(entry(html, "NFR-904.a")).toContain(`<a href="${GITHUB_REPO}/blob/${SHA}/packages/y/test/c.test.ts#L1">[NFR-904.a] answers within a second</a>`);
    expect(entry(html, "FR-900.c")).not.toContain("<a ");
  });

  it("[FR-32.c] locally, with no deployed commit, test links point at main", () => {
    const html = renderBoard(buildBoard(fixture(), FILES, { sha: null }));
    expect(html).toContain(`<a href="${GITHUB_REPO}/blob/main/apps/x/test/a.test.ts#L2">`);
  });
});

describe("commit and totals", () => {
  it("[FR-32.d] the page shows the short commit linked to the full commit on GitHub, and the totals of the fixture", async () => {
    const html = await (await fetch(`${await serve(buildBoard(fixture(), FILES, { sha: SHA }))}/promises`)).text();
    expect(html).toContain(`<a href="${GITHUB_REPO}/commit/${SHA}">0123456</a>`);
    // Accepted criteria of accepted requirements: FR-900.a-d, FR-902.a, NFR-903.a, NFR-904.a, FR-905.a = 8.
    // Proven: FR-900.a, FR-900.d, NFR-904.a = 3. Signed off: FR-900.b = 1. Not yet: FR-900.c, FR-902.a, NFR-903.a, FR-905.a = 4.
    const text = plain(html);
    expect(text).toContain("3 proven");
    expect(text).toContain("1 signed off");
    expect(text).toContain("4 not yet proven");
    expect(text).toContain("of 8 accepted criteria");
    expect(text).toMatch(/every accepted criterion/);
  });

  it("[FR-32.d] locally the page says dev and links no commit", () => {
    const html = renderBoard(buildBoard(fixture(), FILES, { sha: null }));
    expect(plain(html)).toContain("dev (not a deployed commit)");
    expect(html).not.toContain(`${GITHUB_REPO}/commit/`);
  });

  it("[FR-32.d] the totals from the real repository scan equal unproven.ts's counts given the same lines", () => {
    const { root, file } = realRepo();
    const files = scanTestFiles(root);
    const board = buildBoard(file, files, { sha: null });
    const tag = new RegExp(TAG_PATTERN);
    const lines = files.flatMap((f) => f.content.split("\n").filter((l) => tag.test(l))).join("\n");
    const expected = unproven(file, lines);
    const open = Object.values(expected.unproven).flat().length;
    expect(board.totals).toEqual({ proven: expected.proven, signedOff: expected.signedOff, notProven: open, total: expected.total });
    console.log(`real board: ${board.totals.proven} proven, ${board.totals.signedOff} signed off, ${board.totals.notProven} not yet proven, of ${board.totals.total}`);
  });
});

describe("the deployed app reads the requirements file", () => {
  it("render.yaml no longer ignores requirements/** so a recorded decision redeploys", () => {
    const yaml = readFileSync(join(findRoot(import.meta.dirname)!, "render.yaml"), "utf8");
    expect(yaml).not.toMatch(/^\s*-\s*requirements\/\*\*/m);
  });
});

describe("the started app serves the board for the deployed commit", () => {
  const DEPLOYED = "fedcba9876543210fedcba9876543210fedcba98";

  async function startApp(env: Record<string, string>, extra: Partial<StartDeps> = {}) {
    const proc = Object.assign(new EventEmitter(), { exit: (_code: number) => undefined });
    const logs: string[] = [];
    const dataDir = mkdtempSync(join(tmpdir(), "najdorf-promises-"));
    const app = await start({ PORT: "0", HOST: "127.0.0.1", DATA_DIR: dataDir, ...env }, { createEngine: new FakeEngines().factory, proc, log: (l) => logs.push(l), ...extra });
    cleanup = async () => {
      await app.games.closeAll();
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      app.store.close();
      rmSync(dataDir, { recursive: true, force: true });
    };
    return { base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`, logs };
  }

  it("[FR-32.c] with RENDER_GIT_COMMIT set, the started app links proving tests at that full commit", async () => {
    const { base } = await startApp({ RENDER_GIT_COMMIT: DEPLOYED });
    const html = await (await fetch(`${base}/promises`)).text();
    expect(html).toContain(`<a href="${GITHUB_REPO}/blob/${DEPLOYED}/`);
    expect(html).not.toContain(`${GITHUB_REPO}/blob/main/`);
  });

  it("[FR-32.d] with RENDER_GIT_COMMIT set, the started app shows the short commit linked to that full commit", async () => {
    const { base } = await startApp({ RENDER_GIT_COMMIT: DEPLOYED });
    const html = await (await fetch(`${base}/promises`)).text();
    expect(html).toContain(`<a href="${GITHUB_REPO}/commit/${DEPLOYED}">${DEPLOYED.slice(0, 7)}</a>`);
    expect(html).not.toContain("dev (not a deployed commit)");
  });

  it("when the board cannot be built, the app still starts: health is ok, the game page serves, /promises answers 503, and the error is logged", async () => {
    const { base, logs } = await startApp(
      { RENDER_GIT_COMMIT: DEPLOYED },
      {
        loadBoard: () => {
          throw new Error("fixture: no requirements file");
        },
      },
    );
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, version: DEPLOYED.slice(0, 7) });
    expect((await fetch(`${base}/`)).status).toBe(200);
    const res = await fetch(`${base}/promises`);
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    const body = await res.text();
    expect(body.trim().split("\n")).toHaveLength(1);
    expect(body).toMatch(/promise board could not be built/i);
    expect(logs.join("\n")).toContain("fixture: no requirements file");
  });
});
