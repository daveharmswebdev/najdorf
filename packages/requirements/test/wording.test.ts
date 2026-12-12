// NFR-18: client wording. Every FR and NFR carries it (or a reason it is excluded), every event code
// has a label, CI fails on a missing, stale or duplicate entry, and the wording records the
// fingerprint of the text it was reviewed against.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { check, renderMarkdown, runCli, serialize, stampErrors, textSha, type Deps, type RequirementsFile } from "../src/index.ts";
import { clone, req, sample } from "./helpers.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const real = (): RequirementsFile => JSON.parse(readFileSync(join(ROOT, "requirements", "requirements.json"), "utf8"));

const agent: Deps = { interactive: false, today: "2026-12-10", who: () => "Agent", confirm: async () => true };

/** A sample with two labelled dashboard events. */
function withEvents(): RequirementsFile {
  const f = sample();
  f.events = [
    { code: "deploy.live", label: "A new version went live" },
    { code: "tutor.reply", label: "The tutor answered" },
  ];
  return f;
}

const errorsOf = (data: unknown): string[] => {
  // Render only what renders; the wording errors are what these tests look for.
  let rendered: string | null = null;
  try {
    rendered = renderMarkdown(data as RequirementsFile);
  } catch {
    rendered = null;
  }
  return check({ data, rendered }).errors;
};

/** A temporary repository holding `data` as requirements.json, with the readable view rendered from it when possible. */
function repo(data: unknown): string {
  const root = mkdtempSync(join(tmpdir(), "req-wording-"));
  mkdirSync(join(root, "requirements"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "requirements", "requirements.json"), serialize(data as RequirementsFile));
  let rendered = "";
  try {
    rendered = renderMarkdown(data as RequirementsFile);
  } catch {
    rendered = "";
  }
  writeFileSync(join(root, "docs", "requirements.md"), rendered);
  return root;
}

async function cliCheck(data: unknown): Promise<{ code: number; errors: string[] }> {
  const result = await runCli(["check", "--json"], repo(data), agent);
  const body = JSON.parse(result.stdout) as { errors?: string[] };
  return { code: result.code, errors: body.errors ?? [] };
}

describe("NFR-18.a: every FR and NFR has client wording, every event code a label", () => {
  it("[NFR-18.a] every FR and NFR in requirements/requirements.json has a group and a label, or a reason it is excluded", () => {
    const file = real();
    const shown = file.requirements.filter((r) => r.kind === "functional" || r.kind === "non-functional");
    expect(shown.length).toBeGreaterThan(0);
    const without = shown
      .filter((r) => {
        const c = r.client;
        if (!c) return true;
        const labelled = c.group !== undefined && /\S/.test(c.group) && c.label !== undefined && /\S/.test(c.label);
        const excluded = c.excluded !== undefined && /\S/.test(c.excluded);
        return labelled === excluded; // neither, or both
      })
      .map((r) => r.id);
    expect(without).toEqual([]);
  });

  it("[NFR-18.a] every dashboard event code in requirements/requirements.json has a non-empty label", () => {
    const events = real().events ?? [];
    expect(events.length).toBeGreaterThan(0);
    expect(events.filter((e) => typeof e.label !== "string" || !/\S/.test(e.label)).map((e) => e.code)).toEqual([]);
  });

  it("[NFR-18.a] check passes a file whose FR, NFR and events all carry wording", () => {
    expect(errorsOf(withEvents())).toEqual([]);
  });

  it("[NFR-18.a] check fails an FR or an NFR that has no client wording", () => {
    for (const id of ["FR-1", "NFR-1"]) {
      const f = clone(withEvents());
      delete req(f, id).client;
      expect(errorsOf(f).join("\n"), id).toMatch(/must have required property 'client'/);
    }
  });

  it("[NFR-18.a] check fails client wording with a group but no label, a label but no group, or neither nor a reason", () => {
    const cases: Record<string, unknown>[] = [{ group: "Playing games" }, { label: "Start a game" }, {}];
    for (const client of cases) {
      const f = clone(withEvents()) as unknown as { requirements: { id: string; client?: unknown }[] };
      f.requirements.find((r) => r.id === "FR-1")!.client = { ...client, text_sha: textSha("The player can start a game.") };
      expect(errorsOf(f), JSON.stringify(client)).not.toEqual([]);
    }
  });

  it("[NFR-18.a] check fails blank client wording: a group, label or exclusion reason of only spaces", () => {
    const sha = textSha("The player can start a game.");
    for (const client of [
      { group: " ", label: "Start a game", text_sha: sha },
      { group: "Playing games", label: "   ", text_sha: sha },
      { excluded: "  ", text_sha: sha },
    ]) {
      const f = clone(withEvents());
      req(f, "FR-1").client = client;
      expect(errorsOf(f), JSON.stringify(client)).not.toEqual([]);
    }
  });

  it("[NFR-18.a] check fails an event code with no label, an empty label or a blank label", () => {
    for (const label of [undefined, "", "  "]) {
      const f = clone(withEvents()) as unknown as { events: { code: string; label?: string }[] };
      if (label === undefined) delete f.events[1]!.label;
      else f.events[1]!.label = label;
      expect(errorsOf(f), JSON.stringify(label)).not.toEqual([]);
    }
  });
});

describe("NFR-18.b: CI (req check) fails on a missing, stale or duplicate wording entry", () => {
  it("[NFR-18.b] req check exits 0 on a repository whose wording is complete, current and unique", async () => {
    expect(await cliCheck(withEvents())).toEqual({ code: 0, errors: [] });
  });

  it("[NFR-18.b] req check exits 1 on a missing wording entry: an FR without client wording", async () => {
    const f = clone(withEvents());
    delete req(f, "FR-1").client;
    const result = await cliCheck(f);
    expect(result.code).toBe(1);
    expect(result.errors.join("\n")).toMatch(/must have required property 'client'/);
  });

  it("[NFR-18.b] req check exits 1 on a missing wording entry: an event code without a label", async () => {
    const f = clone(withEvents()) as unknown as { events: { code: string; label?: string }[] };
    delete f.events[0]!.label;
    const result = await cliCheck(f);
    expect(result.code).toBe(1);
    expect(result.errors.join("\n")).toMatch(/must have required property 'label'/);
  });

  it("[NFR-18.b] req check exits 1 on a stale wording entry: the text changed after the wording was stamped", async () => {
    const f = clone(withEvents());
    req(f, "NFR-1").text = "Moves appear within 2 s.";
    const result = await cliCheck(f);
    expect(result.code).toBe(1);
    expect(result.errors).toEqual([expect.stringMatching(/^NFR-1: its text changed since its client wording was last reviewed/)]);
  });

  it("[NFR-18.b] req check exits 1 on a duplicate wording entry: an event code listed twice", async () => {
    const f = clone(withEvents());
    f.events!.push({ code: "deploy.live", label: "Another wording for the same event" });
    const result = await cliCheck(f);
    expect(result.code).toBe(1);
    expect(result.errors).toEqual(["event deploy.live: listed more than once"]);
  });

  it("[NFR-18.b] req check exits 1 on a duplicate wording entry: two entries for the same requirement ID", async () => {
    const f = clone(withEvents());
    const copy = clone(req(f, "NFR-1"));
    copy.client = { group: "Speed", label: "Fast moves", text_sha: textSha(copy.text) };
    f.requirements.push(copy);
    const result = await cliCheck(f);
    expect(result.code).toBe(1);
    expect(result.errors).toContain("NFR-1: the ID is used more than once");
  });
});

describe("NFR-18.c: the wording records the fingerprint of the text it was reviewed against", () => {
  it("[NFR-18.c] the fingerprint is the first 8 hex characters of the SHA-256 of the text with whitespace collapsed", () => {
    const text = "  The player can\n start   a game. ";
    const expected = createHash("sha256").update("The player can start a game.").digest("hex").slice(0, 8);
    expect(textSha(text)).toBe(expected);
    expect(textSha(text)).toMatch(/^[0-9a-f]{8}$/);
    expect(textSha("The player can start a game.")).toBe(expected);
    expect(textSha("The player can start two games.")).not.toBe(expected);
  });

  it("[NFR-18.c] every accepted requirement in requirements/requirements.json records the fingerprint of its current text", () => {
    const file = real();
    expect(stampErrors(file)).toEqual([]);
    const unstamped = file.requirements.filter((r) => r.client && r.lifecycle === "accepted" && r.client.text_sha !== textSha(r.text)).map((r) => r.id);
    expect(unstamped).toEqual([]);
  });

  it("[NFR-18.c] check fails accepted wording that records no fingerprint: it was never reviewed", () => {
    const f = clone(withEvents());
    delete req(f, "FR-1").client!.text_sha;
    expect(errorsOf(f)).toEqual([expect.stringMatching(/^FR-1: its client wording has never been reviewed against its text/)]);
  });

  it("[NFR-18.c] check fails once the text changes, ignores a whitespace-only change, and passes again after a re-stamp", () => {
    const f = clone(withEvents());
    req(f, "FR-1").text = "The player can  start\na game.";
    expect(errorsOf(f)).toEqual([]);
    req(f, "FR-1").text = "The player can start a game, and resume it.";
    expect(errorsOf(f)).toEqual([expect.stringMatching(/^FR-1: its text changed since its client wording was last reviewed\. .*req stamp FR-1$/)]);
    req(f, "FR-1").client!.text_sha = textSha("The player can start a game, and resume it.");
    expect(errorsOf(f)).toEqual([]);
  });

  it("[NFR-18.c] an agent cannot re-stamp: req stamp without a person at a terminal is refused and the check stays failing", async () => {
    const f = clone(withEvents());
    req(f, "FR-1").text = "The player can start a game, and resume it.";
    const root = repo(f);
    const stamped = await runCli(["stamp", "FR-1", "--json"], root, agent);
    expect(stamped.code).toBe(2);
    expect((await runCli(["check"], root, agent)).code).toBe(1);
  });
});
