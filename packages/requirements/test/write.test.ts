import { describe, expect, it } from "vitest";
import { accept, amend, check, pending, propose, reject, renderMarkdown, retire, signoff, stamp, textSha, writeErrors, type RequirementsFile } from "../src/index.ts";
import { clone, req, sample } from "./helpers.ts";

const TODAY = "2026-12-10";
const ok = (f: RequirementsFile) => check({ data: f, rendered: renderMarkdown(f) });

const proposeFr = (f: RequirementsFile = sample()) =>
  propose(f, { kind: "FR", text: "The player can resign.", sources: ["br-1"], criteria: ["Resigning ends the game.", "The result is saved."], group: "Playing games", label: "Resign a game" }, TODAY);

describe("propose", () => {
  it("adds a proposed requirement with the next free ID, proposed criteria, and unreviewed wording", () => {
    const { file, data } = proposeFr();
    expect(data).toEqual({ id: "FR-2", criteria: ["FR-2.a", "FR-2.b"] });
    const r = req(file, "FR-2");
    expect(r).toMatchObject({ lifecycle: "proposed", sources: ["BR-1"], client: { group: "Playing games", label: "Resign a game" } });
    expect(r.client?.text_sha).toBeUndefined();
    expect(r.criteria?.map((c) => c.lifecycle)).toEqual(["proposed", "proposed"]);
    expect(r.history).toEqual([{ version: 1, date: TODAY, change: "added", state: "proposed" }]);
    expect(writeErrors(file)).toEqual([]);
    expect(ok(file).errors).toEqual([]);
    expect(ok(file).warnings[0]).toMatch(/1 proposed requirement \(FR-2\)/);
  });

  it("never reuses an ID, even of a rejected or retired requirement", () => {
    const f = clone(sample());
    f.requirements.push({ ...clone(req(f, "IR-1")), id: "IR-7", lifecycle: "retired" });
    expect(propose(f, { kind: "IR", text: "Node 24.", sources: ["NFR-1"] }, TODAY).data.id).toBe("IR-8");
  });

  it("leaves the original file untouched", () => {
    const f = sample();
    proposeFr(f);
    expect(f.requirements.map((r) => r.id)).toEqual(["BR-1", "FR-1", "NFR-1", "IR-1"]);
  });

  it("a file that breaks the rules is refused at write time: FR without criteria, unknown source", () => {
    const noCriteria = propose(sample(), { kind: "FR", text: "x", sources: ["BR-1"], group: "g", label: "l" }, TODAY).file;
    expect(writeErrors(noCriteria).join("\n")).toMatch(/FR-2 .*criteria/);
    const badSource = propose(sample(), { kind: "FR", text: "x", sources: ["BR-9"], criteria: ["c"], group: "g", label: "l" }, TODAY).file;
    expect(writeErrors(badSource)).toEqual(["FR-2: source BR-9 does not exist"]);
  });

  it("refuses an unknown kind, missing text, or half the client wording", () => {
    expect(() => propose(sample(), { kind: "XR", text: "x" }, TODAY)).toThrow(/unknown kind/);
    expect(() => propose(sample(), { kind: "FR", text: " " }, TODAY)).toThrow(/--text is required/);
    expect(() => propose(sample(), { kind: "FR", text: "x", group: "g" }, TODAY)).toThrow(/both --group and --label/);
    expect(() => propose(sample(), { kind: "FR", text: "x", label: "l", excluded: "e" }, TODAY)).toThrow(/not both/);
  });
});

describe("amend", () => {
  it("records a pending amendment while the accepted text keeps binding", () => {
    const { file, data } = amend(sample(), "FR-1", { text: "The player can start or resume a game.", ref: "A13", issue: 7 }, TODAY);
    expect(data).toEqual({ id: "FR-1", version: 2, added: [] });
    const r = req(file, "FR-1");
    expect(r.text).toBe("The player can start a game.");
    expect(r.history.at(-1)).toEqual({ version: 2, date: TODAY, change: "amended", state: "proposed", ref: "A13", issue: 7, text: "The player can start or resume a game." });
    expect(ok(file).errors).toEqual([]);
    expect(ok(file).warnings[0]).toMatch(/1 proposed amendment \(FR-1\)/);
    expect(renderMarkdown(file)).toContain("  - New text: The player can start or resume a game.");
  });

  it("allows one pending amendment at a time", () => {
    const once = amend(sample(), "FR-1", { text: "A." }, TODAY).file;
    expect(() => amend(once, "FR-1", { text: "B." }, TODAY)).toThrow(/already has a pending amendment/);
  });

  it("adds criteria as proposed with the next letter, without an amendment entry", () => {
    const { file, data } = amend(sample(), "FR-1", { addCriteria: ["A game starts at 1400 by default."] }, TODAY);
    expect(data).toEqual({ id: "FR-1", version: null, added: ["FR-1.c"] });
    expect(req(file, "FR-1").history).toHaveLength(1);
  });

  it("retires an accepted criterion only by amendment, and checks it exists", () => {
    const { file } = amend(sample(), "FR-1", { retireCriteria: ["FR-1.a"] }, TODAY);
    expect(req(file, "FR-1").history.at(-1)?.retire_criteria).toEqual(["FR-1.a"]);
    expect(() => amend(sample(), "FR-1", { retireCriteria: ["FR-1.z"] }, TODAY)).toThrow(/no criterion FR-1.z/);
    expect(() => amend(sample(), "FR-1", { retireCriteria: ["FR-1.b"] }, TODAY)).toThrow(/FR-1.b is proposed/);
  });

  it("revises a draft in place while the requirement is still a proposal", () => {
    const draft = proposeFr().file;
    const { file, data } = amend(draft, "FR-2", { text: "The player can resign at any time." }, TODAY);
    expect(data.version).toBeNull();
    expect(req(file, "FR-2").text).toBe("The player can resign at any time.");
    expect(req(file, "FR-2").history).toHaveLength(1);
  });

  it("refuses an empty amendment, the same text, or a retired requirement", () => {
    expect(() => amend(sample(), "FR-1", {}, TODAY)).toThrow(/needs --text/);
    expect(() => amend(sample(), "FR-1", { text: "The player can start a game." }, TODAY)).toThrow(/same as/);
    const gone = retire(sample(), "IR-1", "No longer needed.", TODAY).file;
    expect(() => amend(gone, "IR-1", { text: "x" }, TODAY)).toThrow(/retired/);
  });
});

describe("accept", () => {
  it("turns a proposal and its criteria into a promise, stamping the wording the person saw", () => {
    const { file, data } = accept(proposeFr().file, "FR-2", TODAY, { stamp: true });
    expect(data).toEqual({ id: "FR-2", accepted: ["FR-2", "FR-2.a", "FR-2.b"], retired: [], stamped: true });
    const r = req(file, "FR-2");
    expect(r.lifecycle).toBe("accepted");
    expect(r.history).toEqual([{ version: 1, date: TODAY, change: "added", accepted: TODAY }]);
    expect(r.criteria?.every((c) => c.lifecycle === "accepted" && c.accepted === TODAY)).toBe(true);
    expect(r.client?.text_sha).toBe(textSha(r.text));
    expect(ok(file).errors).toEqual([]);
    expect(ok(file).warnings).toEqual(["Waiting for a decision: 1 proposed criterion (FR-1.b). Drafts are not promises until a person accepts them."]);
  });

  it("applies an amendment: new text, retired criteria; wording is stale until stamped", () => {
    const amended = amend(sample(), "FR-1", { text: "The player can start or resume a game.", retireCriteria: ["FR-1.a"] }, TODAY).file;
    const { file, data } = accept(amended, "FR-1", "2026-12-11", { stamp: false });
    expect(data).toEqual({ id: "FR-1", accepted: ["FR-1 v2", "FR-1.b"], retired: ["FR-1.a"], stamped: false });
    const r = req(file, "FR-1");
    expect(r.text).toBe("The player can start or resume a game.");
    expect(r.criteria?.[0]).toMatchObject({ lifecycle: "retired", reason: "retired by amendment v2" });
    expect(r.history.at(-1)).toMatchObject({ version: 2, accepted: "2026-12-11" });
    expect(r.history.at(-1)?.state).toBeUndefined();
    expect(ok(file).errors).toEqual([expect.stringMatching(/^FR-1: its text changed since its client wording was last reviewed/)]);
    expect(ok(stamp(file, "FR-1").file).errors).toEqual([]);
    expect(renderMarkdown(file)).toContain("v2 2026-12-10 amended, accepted 2026-12-11");
  });

  it("accepts a single criterion", () => {
    const { file, data } = accept(sample(), "FR-1.b", TODAY, { stamp: false });
    expect(data.accepted).toEqual(["FR-1.b"]);
    expect(req(file, "FR-1").criteria?.[1]).toMatchObject({ lifecycle: "accepted", accepted: TODAY });
  });

  it("refuses when nothing is pending", () => {
    expect(() => accept(sample(), "NFR-1", TODAY, { stamp: true })).toThrow(/nothing waiting for a decision/);
    expect(() => accept(sample(), "FR-1.a", TODAY, { stamp: true })).toThrow(/FR-1.a is accepted, not proposed/);
    expect(() => pending(sample(), "FR-9")).toThrow(/no requirement FR-9/);
  });
});

describe("reject", () => {
  it("marks a proposal rejected with the reason, keeping it in the file", () => {
    const { file, data } = reject(proposeFr().file, "FR-2", "Out of scope for v1.");
    expect(data.rejected).toEqual(["FR-2", "FR-2.a", "FR-2.b"]);
    expect(req(file, "FR-2")).toMatchObject({ lifecycle: "rejected", history: [{ state: "rejected", reason: "Out of scope for v1." }] });
    expect(ok(file).errors).toEqual([]);
  });

  it("rejects a pending amendment, leaving the accepted text in force", () => {
    const amended = amend(sample(), "FR-1", { text: "Something else." }, TODAY).file;
    const { file } = reject(amended, "FR-1", "Not needed.");
    expect(req(file, "FR-1").text).toBe("The player can start a game.");
    expect(req(file, "FR-1").history.at(-1)).toMatchObject({ state: "rejected", reason: "Not needed." });
    expect(() => amend(file, "FR-1", { text: "Try again." }, TODAY)).not.toThrow();
  });

  it("needs a reason", () => {
    expect(() => reject(sample(), "FR-1.b", "")).toThrow(/--reason is required/);
  });
});

describe("retire", () => {
  it("withdraws a promise with a history entry, and warns about requirements that still cite it", () => {
    const { file, data } = retire(sample(), "NFR-1", "Replaced by NFR-2.", TODAY);
    expect(data).toEqual({ id: "NFR-1", version: 2 });
    expect(req(file, "NFR-1").history.at(-1)).toEqual({ version: 2, date: TODAY, change: "retired", reason: "Replaced by NFR-2." });
    const result = ok(file);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toContain("IR-1 cites NFR-1, which is retired");
  });

  it("refuses a proposal or a requirement with a pending amendment", () => {
    expect(() => retire(proposeFr().file, "FR-2", "x", TODAY)).toThrow(/reject a proposal instead/);
    const amended = amend(sample(), "FR-1", { text: "x" }, TODAY).file;
    expect(() => retire(amended, "FR-1", "x", TODAY)).toThrow(/pending amendment/);
  });
});

describe("stamp and signoff", () => {
  it("stamp records the fingerprint, and can replace the wording", () => {
    const f = clone(sample());
    req(f, "FR-1").text = "Changed.";
    const { file } = stamp(f, "FR-1", { group: "Playing games", label: "Start or resume a game" });
    expect(req(file, "FR-1").client).toEqual({ group: "Playing games", label: "Start or resume a game", text_sha: textSha("Changed.") });
  });

  it("an accepted requirement whose wording was never reviewed fails check", () => {
    const f = clone(sample());
    delete req(f, "FR-1").client!.text_sha;
    expect(ok(f).errors).toEqual(["FR-1: its client wording has never been reviewed against its text. Read both, then run req stamp FR-1"]);
  });

  it("signoff records date, who and note on an accepted criterion only (D7)", () => {
    const { file } = signoff(sample(), "FR-1.a", "Checked on an iPhone.", "Dave Harms", TODAY);
    expect(req(file, "FR-1").criteria?.[0]?.signoff).toEqual({ date: TODAY, by: "Dave Harms", note: "Checked on an iPhone." });
    expect(renderMarkdown(file)).toContain("*(signed off by hand 2026-12-10 by Dave Harms: Checked on an iPhone.)*");
    expect(() => signoff(sample(), "FR-1.b", "x", "Dave", TODAY)).toThrow(/only an accepted criterion/);
    expect(() => signoff(sample(), "FR-1", "x", "Dave", TODAY)).toThrow(/takes a criterion ID/);
  });
});

describe("check rules for decisions", () => {
  it("only the latest history entry may wait for a decision", () => {
    const f = clone(sample());
    req(f, "BR-1").history = [
      { version: 1, date: "2026-11-04", change: "accepted", state: "proposed" },
      { version: 2, date: "2026-11-05", change: "amended" },
    ];
    expect(ok(f).errors).toContain("BR-1: history version 1 is still proposed but is not the latest entry; only one change can wait at a time");
  });

  it("a sign-off needs an accepted criterion", () => {
    const f = clone(sample());
    req(f, "FR-1").criteria![1]!.signoff = { date: TODAY, by: "x", note: "y" };
    expect(ok(f).errors).toContain("FR-1.b: signed off, but it is proposed");
  });
});
