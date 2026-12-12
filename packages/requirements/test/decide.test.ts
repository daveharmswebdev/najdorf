// The person-only commands through the CLI: refused without a terminal, shown and confirmed with one.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderMarkdown, runCli, serialize, type Deps, type RequirementsFile } from "../src/index.ts";
import { sample } from "./helpers.ts";

function repo(file: RequirementsFile = sample()): string {
  const root = mkdtempSync(join(tmpdir(), "req-decide-"));
  mkdirSync(join(root, "requirements"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "requirements", "requirements.json"), serialize(file));
  writeFileSync(join(root, "docs", "requirements.md"), renderMarkdown(file));
  return root;
}

const stored = (root: string): RequirementsFile => JSON.parse(readFileSync(join(root, "requirements", "requirements.json"), "utf8"));

/** A person at a terminal who answers each question in turn; the previews are kept for inspection. */
function person(...answers: boolean[]): Deps & { shown: string[] } {
  const shown: string[] = [];
  return {
    interactive: true,
    today: "2026-12-10",
    who: () => "Dave Harms",
    shown,
    confirm: async (preview, question) => {
      shown.push(`${preview}\n${question}`);
      return answers.shift() ?? false;
    },
  };
}
const agent: Deps = { interactive: false, today: "2026-12-10", who: () => "Agent", confirm: async () => true };

describe("person-only commands", () => {
  for (const args of [["accept", "FR-1.b"], ["reject", "FR-1.b", "--reason", "x"], ["retire", "IR-1", "--reason", "x"], ["stamp", "FR-1"], ["signoff", "FR-1.a", "--note", "x"]]) {
    it(`${args[0]} refuses without a terminal, and writes nothing`, async () => {
      const root = repo();
      const before = readFileSync(join(root, "requirements", "requirements.json"), "utf8");
      const result = await runCli([...args, "--json"], root, agent);
      expect(result.code).toBe(2);
      expect(JSON.parse(result.stdout).errors[0]).toMatch(new RegExp(`^"${args[0]}" is Dave's decision`));
      expect(readFileSync(join(root, "requirements", "requirements.json"), "utf8")).toBe(before);
    });
  }

  it("accept shows the exact text, and writes only on yes", async () => {
    const root = repo();
    const no = person(false);
    expect((await runCli(["accept", "FR-1.b"], root, no)).stdout).toBe("Nothing changed.\n");
    expect(no.shown[0]).toContain("FR-1.b  A game starts as Black.");
    expect(stored(root).requirements[1]?.criteria?.[1]?.lifecycle).toBe("proposed");

    const yes = person(true);
    const result = await runCli(["accept", "FR-1.b"], root, yes);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Accepted FR-1.b.");
    expect(stored(root).requirements[1]?.criteria?.[1]).toMatchObject({ lifecycle: "accepted", accepted: "2026-12-10" });
    expect((await runCli(["check"], root, agent)).code).toBe(0);
  });

  it("accepting an amendment asks about the client wording; a no leaves it stale and CI failing", async () => {
    const root = repo();
    await runCli(["amend", "FR-1", "--text", "The player can start or resume a game."], root, agent);
    const dave = person(true, false);
    const result = await runCli(["accept", "FR-1"], root, dave);
    expect(dave.shown[0]).toContain("Text after amendment v2:\n    The player can start or resume a game.");
    expect(dave.shown[1]).toContain('Shown to the client as "Start a game" (Playing games)');
    expect(result.stdout).toContain("The client wording is not stamped: update it, then run req stamp FR-1.");
    expect((await runCli(["check"], root, agent)).code).toBe(1);

    await runCli(["stamp", "FR-1", "--group", "Playing games", "--label", "Start or resume a game"], root, person(true));
    expect((await runCli(["check"], root, agent)).code).toBe(0);
    expect(stored(root).requirements[1]?.client?.label).toBe("Start or resume a game");
  });

  it("signoff records who from git, with the date", async () => {
    const root = repo();
    await runCli(["signoff", "FR-1.a", "--note", "Checked on a phone."], root, person(true));
    expect(stored(root).requirements[1]?.criteria?.[0]?.signoff).toEqual({ date: "2026-12-10", by: "Dave Harms", note: "Checked on a phone." });
  });
});

describe("decisions on Dave's instruction (D13)", () => {
  const coordinator: Deps = { interactive: false, today: "2026-12-12", who: () => "Dave Harms", confirm: async () => false };

  it("--yes works without a terminal, shows the exact text, and records who and how", async () => {
    const root = repo();
    const result = await runCli(["accept", "FR-1.b", "--yes"], root, coordinator);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("FR-1.b  A game starts as Black.");
    expect(result.stdout).toContain("Accepted FR-1.b.");
    expect(stored(root).requirements[1]?.criteria?.[1]).toMatchObject({ lifecycle: "accepted", accepted: "2026-12-12" });
    expect(stored(root).decisions).toEqual([{ date: "2026-12-12", command: "accept", id: "FR-1.b", by: "Dave Harms", via: "approval-prompt" }]);
    expect((await runCli(["check"], root, agent)).code).toBe(0);
  });

  it("a decision at the terminal is recorded as via terminal", async () => {
    const root = repo();
    await runCli(["accept", "FR-1.b"], root, person(true));
    expect(stored(root).decisions?.[0]).toMatchObject({ command: "accept", id: "FR-1.b", via: "terminal" });
  });

  it("--yes on an amendment leaves the client wording unconfirmed unless --wording-ok says it fits", async () => {
    const without = repo();
    await runCli(["amend", "FR-1", "--text", "The player can start or resume a game."], without, agent);
    await runCli(["accept", "FR-1", "--yes"], without, coordinator);
    expect(stored(without).decisions?.[0]?.note).toBe("client wording not confirmed");
    expect((await runCli(["check"], without, agent)).code).toBe(1);

    const withOk = repo();
    await runCli(["amend", "FR-1", "--text", "The player can start or resume a game."], withOk, agent);
    const result = await runCli(["accept", "FR-1", "--yes", "--wording-ok"], withOk, coordinator);
    expect(result.stdout).toContain('Shown to the client as "Start a game" (Playing games)');
    expect(stored(withOk).decisions?.[0]?.note).toBe("client wording confirmed");
    expect((await runCli(["check"], withOk, agent)).code).toBe(0);
  });

  it("each kind of decision is appended, oldest first, with its reason or note", async () => {
    const root = repo();
    await runCli(["reject", "FR-1.b", "--reason", "Not needed.", "--yes"], root, coordinator);
    await runCli(["signoff", "FR-1.a", "--note", "Checked on a phone.", "--yes"], root, coordinator);
    expect(stored(root).decisions?.map((d) => [d.command, d.id, d.note])).toEqual([
      ["reject", "FR-1.b", "Not needed."],
      ["signoff", "FR-1.a", "Checked on a phone."],
    ]);
  });
});

describe("propose and amend through the CLI (anyone)", () => {
  it("propose writes the JSON and the readable view together", async () => {
    const root = repo();
    const result = await runCli(
      ["propose", "--kind", "FR", "--text", "The player can resign.", "--source", "BR-1", "--criterion", "Resigning ends the game.", "--criterion", "The result is saved.", "--group", "Playing games", "--label", "Resign", "--json"],
      root,
      agent,
    );
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).data).toEqual({ id: "FR-2", criteria: ["FR-2.a", "FR-2.b"] });
    expect(readFileSync(join(root, "docs", "requirements.md"), "utf8")).toBe(renderMarkdown(stored(root)));
    expect((await runCli(["check"], root, agent)).code).toBe(0);
  });

  it("propose writes nothing when the result would break the rules", async () => {
    const root = repo();
    const result = await runCli(["propose", "--kind", "FR", "--text", "x", "--source", "BR-9", "--criterion", "c", "--group", "g", "--label", "l", "--json"], root, agent);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).errors).toEqual(["FR-2: source BR-9 does not exist"]);
    expect(stored(root).requirements).toHaveLength(4);
  });

  it("amend takes an issue number and rejects a bad one", async () => {
    const root = repo();
    expect((await runCli(["amend", "FR-1", "--text", "New.", "--issue", "#12"], root, agent)).code).toBe(0);
    expect(stored(root).requirements[1]?.history.at(-1)?.issue).toBe(12);
    expect((await runCli(["amend", "NFR-1", "--text", "New.", "--issue", "twelve"], root, agent)).code).toBe(2);
  });
});
