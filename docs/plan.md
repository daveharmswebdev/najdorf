# Requirements-first monorepo: plan (draft)

Dec 9, 2026 · @Dave · **Status: decisions D1–D9 closed (see the decision log). Phase 1 built; proposed changes from phase 1 in section 10.**

> **How to use this file.** Same as the kit plan: read top to bottom, answer on `> Dave:` lines or in chat. I fold answers in and move settled items to the decision log. Nothing gets initialized until section 9 is closed.

---

## 1. The idea in one paragraph

The chess tutor was never the point. The point is a project whose state and promises are visible at all times, so the client never has to wonder where things stand. This project rebuilds chess-tutor and chess-tutor-dashboard as **one monorepo with requirements at the center**. Requirements move from a markdown table (plus a separate glossary, plus `Implements:` lines in issues) into **one JSON file, checked against a schema**. Each requirement is an object that carries the promise, its client wording, its acceptance criteria, and its link to GitHub issues and tests. The dev-time harness is built around that file: a requirements tool, a requirements agent, a requirements response object, and hooks. The app is the deliverable. The dashboard and the wiki are how the promise and the status get presented.

> Dave:

## 2. The question underneath: code quality vs. transparency, when I no longer write the code

My answer: **you stop reviewing code and start reviewing evidence. Requirements are where you do that.**

You can't read every line the agents write, and pretending you do would itself break the transparency promise. What you can own, and what the client actually pays for:

1. **The promise.** Every requirement is written and accepted by you, in words the client can read.
2. **The proof.** Every acceptance criterion is bound to an automated test that names it (`[FR-3.a]`). CI runs those tests and records which criteria pass.
3. **The gap list.** The tool tells you mechanically: which requirements have no issue, which issues serve no requirement, which criteria have no test, and which tests are failing.

So code quality becomes something you can audit without reading code. Quality that matters to the client is a requirement (an NFR) with a test. Quality that doesn't map to any promise is either a missing NFR or something not worth paying for. "Is it good?" turns into "Is every promise proven, and is the proof green?" That question you can answer honestly every day, and so can the dashboard.

The restaurant version: the menu is the requirements, the kitchen is the agents, the pass is the tests (nothing leaves the kitchen unless it matches the menu description), and the dining room is the dashboard and wiki. You're the chef-owner. You don't cook every plate. You write the menu and stand at the pass.

> Dave:

## 3. What carries over and what changes

| Today (two repos) | New monorepo |
| --- | --- |
| `docs/requirements.md`: prose table, amendments noted inline | `requirements/requirements.json`: one object per requirement, amendment history inside the object |
| `docs/glossary.json`: client wording, `text_sha`, `pnpm glossary:stamp` | Folded into each requirement's `client` block. Same stamp rule, one file instead of two |
| `Implements: FR-3` line in issue bodies, counted by the dashboard | Kept as the authored link (see D3), checked by the tool and CI |
| Dashboard in its own repo, mirroring the glossary on every merge | `apps/dashboard` reads `requirements.json` directly. No mirror and no sync drift |
| Requirement status: implied by issues and the board | Derived by code from issues, tests and deploys. Never hand-typed (section 4) |
| Spokes, `/delegate`, `/land`, `/cycle`, hooks, brief/return schemas | Kept and pointed at requirements: every brief and return names the criteria it touches |
| Living wiki (ADR-008) | Kept. Wiki pages cite requirement IDs as sources, so they go stale when a requirement is amended |
| Chess packages (engine, chess-core, explorer, tutor), server, web | **Rewritten from the requirements, in thin slices** (D2). The old app stays live as the reference until the new one matches it |

## 4. The requirement object

Draft shape (the schema lives in `packages/requirements/requirements.schema.json`):

```json
{
  "id": "FR-3",
  "kind": "functional",
  "title": "Bot plays at the chosen strength after the opening",
  "text": "Once the position is out of the explorer data, the bot switches to Stockfish at the chosen strength ...",
  "sources": ["BR-1"],
  "lifecycle": "accepted",
  "client": {
    "group": "Playing games",
    "label": "After the opening, the bot plays at the strength you chose",
    "text_sha": "b86e4810"
  },
  "criteria": [
    { "id": "FR-3.a", "text": "At 1320 and above, the engine is set to UCI_Elo equal to the chosen strength.", "lifecycle": "accepted", "accepted": "2026-12-10" },
    { "id": "FR-3.b", "text": "Below 1320, every bot move is legal and comes from the engine's move list, never from Claude.", "lifecycle": "accepted", "accepted": "2026-12-10" },
    { "id": "FR-3.c", "text": "The strength picker marks ratings below 1320 as approximate.", "lifecycle": "proposed" }
  ],
  "history": [
    { "version": 1, "date": "2026-11-04", "change": "accepted" },
    { "version": 2, "date": "2026-11-17", "change": "amended", "ref": "A11", "issue": 84 }
  ]
}
```

Three rules make it trustworthy:

**a. Two kinds of status, kept apart.**
- `lifecycle` (proposed → accepted → retired) is a **decision**. A person makes it, and it's stored in the file. Each acceptance criterion has its own lifecycle and acceptance date. An amendment does not change the lifecycle: it is a history entry that stays proposed until accepted, and the accepted text binds until then (section 10, item 5).
- **Delivery status** (not started → in progress → built → verified → live) is a **fact**. The tool computes it from GitHub issues, tagged test results and the deployed commit, and it's never stored by hand. If people or agents could type "done" into the JSON, the file would end up holding claims instead of facts, which breaks the dashboard's one rule.

**b. Sub-requirements are acceptance criteria, one level deep.** `FR-3.a` is something a test can prove. Allowing deeper trees turns the file into project management, and GitHub already does that job. A parent's delivery status rolls up from its criteria: verified only when every criterion has a passing test.

**c. Defects bind to requirements too.** A bug issue is a broken promise: `Implements: FR-3.b` with the `defect` kind. The dashboard can then say honestly "this promise is broken and being fixed", which builds more trust than hiding it.

> Dave:

## 5. The harness

| Piece | What it is | Why |
| --- | --- | --- |
| **Requirements tool** (`packages/requirements`) | A library plus a CLI (`pnpm req list / show / propose / amend / accept / stamp / trace / status / check`) and the same operations as an **MCP server**, so agents call it as a tool instead of editing JSON | One writer, with validation on every change. Good CCDV-F practice too (tool design, MCP, structured output) |
| **Guard hook** | PreToolUse blocks direct `Edit`/`Write` to `requirements.json`, the same way `guard-edit-scope.ts` does today | Agents can't silently change a promise |
| **Requirements agent** (`requirements-agent`) | An analyst spoke. It turns a conversation into a *proposed* requirement or amendment: plain-language text, client wording, testable criteria, duplicate and conflict check. It can `propose`, never `accept`, and it never touches code | You decide what's promised; the agent does the drafting |
| **Requirements response object** | A required block in every spoke return: `[{ "criterion": "FR-3.b", "effect": "implements \| fixes \| amends-needed \| none", "evidence": ["test name …"] }]` | The return hook checks that the IDs exist, that the named tests exist and pass, and that `files_changed` matches. The coordinator verifies against promises, not against prose |
| **Test tagging** | Test names carry criterion IDs; a Vitest reporter writes `criteria-results.json` in CI | This is the bridge from quality to transparency |
| **Skills** | `/requirement` (the interview for propose, amend or retire), `/trace` (gap report), plus `/orient`, `/delegate`, `/land`, `/cycle`, `/wiki` reworked to read requirements first | `/orient` starts from "which promises aren't proven yet?" |
| **CI checks** | Schema valid; every open issue has an `Implements:` line pointing at real IDs; client wording stamped against the current text; every accepted criterion has at least one test (or a recorded waiver) | The rules hold even when you aren't watching |

> Dave:

### 5a. The CLI in detail

**One library with three front ends.** `packages/requirements` holds every operation as a plain function: load, validate, propose, amend, and so on. The CLI (`pnpm req …`), the MCP server and CI all call the same functions. Whatever a human can do at the terminal, an agent can do through MCP, with the same validation, and nothing reaches the file another way.

**Design rules**
- **Every command answers with the same response object.** People see readable text by default; `--json` returns it as JSON. The MCP tool always returns JSON.
  ```json
  { "ok": true, "command": "amend", "data": { "id": "FR-3", "version": 3 },
    "warnings": ["FR-3 client wording is stale: re-read it, then run req stamp FR-3"], "errors": [] }
  ```
- **The tool assigns IDs**, so no one picks the next FR number by hand and two spokes can't collide.
- **Writes are atomic.** A write loads the file, applies the change, validates the whole file against the schema and the cross-reference rules, then writes it. If anything fails, nothing is written.
- **Exit codes CI can use:** 0 means ok, 1 means the check found gaps or errors, 2 means bad usage.

**Read commands** (safe for anyone, including every spoke)

| Command | What it does |
| --- | --- |
| `req list [--kind FR] [--lifecycle accepted] [--group "Playing games"]` | One line per requirement: ID, title, lifecycle, delivery status |
| `req show FR-3` | The whole object, readably: text, client wording, criteria, history, linked issues, tests and their results |
| `req status [FR-3]` | Delivery status, **computed now**: from open and closed issues (`gh`), `criteria-results.json` from the latest CI run, and the commit that is live |
| `req trace` | The gap report: requirements with no issue, issues pointing at IDs that don't exist, criteria with no test, failing criteria, stale client wording |
| `req check` | What CI runs: schema, cross-references (sources point at real requirement IDs, never at themselves; criterion IDs are unique), wording stamps, `docs/requirements.md` up to date. Exits 1 on any failure |
| `req render` | Regenerates `docs/requirements.md` from the JSON (section 5b). Write commands do this automatically |

**Write commands** (go through validation; who may run which is enforced)

| Command | What it does | Who |
| --- | --- | --- |
| `req propose --kind FR --title … --text … --source BR-1 --criterion "…"` | Adds a requirement with `lifecycle: proposed` and the next free ID | Anyone; this is how the requirements agent works |
| `req amend FR-3 --text … [--add-criterion …] [--retire-criterion FR-3.c]` | Records a proposed amendment as a new history entry. The client wording turns stale until it's stamped again | Anyone proposes |
| `req accept FR-3` | Turns a proposal or amendment into a promise | **You only** |
| `req reject FR-3 --reason …` | Turns down a pending proposal: a proposed requirement, a proposed amendment or a proposed criterion. It stays in the file, marked rejected with the reason, so its ID is never reused | **You only** |
| `req retire FR-3 --reason …` | Withdraws a promise; it stays in the file with the reason, so history isn't lost | **You only** |
| `req stamp FR-3` | Says "I re-read the client wording against the current text" (today's `glossary:stamp`) | **You only** |
| `req signoff FR-12.b --note …` | Manual verification for a criterion a test can't prove (D7), recorded with date and who | **You only** |

**How "you only" is enforced (D13).** `accept`, `reject`, `retire`, `stamp` and `signoff` aren't exposed through MCP at all. At a terminal they show the exact text and ask. Otherwise they need `--yes`, and only the main session may pass it: a PreToolUse hook denies them to every subagent, and lets the main session run them only as `pnpm req <cmd> … --yes`, alone, which an `ask` rule in `.claude/settings.json` matches, so Claude Code shows Dave the exact command and waits for his approval (in auto mode too). Every decision is appended to `decisions` in the requirements file with date, who, and how (`terminal` or `approval-prompt`). An agent can draft anything, but only Dave makes a promise.

**Implementation, briefly.** TypeScript on Node 24 (D10); a small argument parser; `ajv` for the schema; `gh` for issue data (no stored token); the MCP server is a thin adapter of about 100 lines over the same functions.

### 5b. The readable view: generated `docs/requirements.md`

JSON is for machines. People read **`docs/requirements.md`**, which `pnpm req render` generates from `requirements.json`. It's committed, so it reads well in GitHub and in any Markdown preview, and a PR that changes a requirement shows the prose diff next to the JSON diff. The first line says it's generated and must not be edited.

- **Layout:** grouped by kind (BR, FR, NFR, IR), then by section, with a table of contents. Client groups stay in each requirement's client wording. The traceability table is generated from sources. Each requirement has a heading, its text, its client wording, its criteria as a list, sources as links, and a short amendment history.
- **Only decisions, no delivery status.** Status changes with every CI run; putting it in a committed file would make it go stale between renders. Live status belongs to `req status` and the dashboard.
- **Kept current by code:** every write command re-renders it, and `req check` (in CI) fails if the committed file doesn't match the JSON.

> Dave:

### 5c. Engineering decisions (ADRs): the promises engineers make to each other

Requirements are promises to the client: *what* the app does. ADRs are promises to the engineers and the models: *how* we build it, and what we have agreed never to do. They sit next to requirements, but they're a different file type with a different audience.

**Format: Markdown, not JSON.** An ADR is an argument (context, options, decision, consequences), and an argument reads best as prose. Models read Markdown as well as people do. The machine-readable part lives in YAML front matter:

```yaml
---
id: ADR-003
title: Claude explains; code decides what is true
status: accepted          # proposed | accepted | superseded | deprecated
date: 2026-11-04
serves: [FR-10, BR-3]     # requirements this decision exists for
scope: [packages/tutor/**, prompts/**]   # where it applies
supersedes: null
enforced_by:
  - test: "[ADR-003] tutor rejects a move absent from the tool_result"
  - hook: guard-edit-scope
  - convention: "reviewer checks prompts for unsourced evaluations"
---
```

**Making the promise.** The life cycle is the same as for requirements: an agent can propose an ADR, and only you accept it. Once it's accepted, the body is frozen. Changing your mind means a new ADR that supersedes the old one, so the history of *why* survives. `pnpm req` gains `adr list / show / propose / accept / supersede / check`, using the same library, response object and "you only" rules.

**Keeping the promise (the part that's missing today).** Each accepted ADR names what enforces it in `enforced_by`: a tagged test, a lint rule, a hook, or, honestly labeled, a convention only a reviewer checks. `adr check` in CI fails when an accepted ADR has no enforcement or names a test that no longer exists. Conventions are allowed, but the trace report counts them, because a promise that only memory keeps is the one that breaks first.

**Getting it to the models.** `scope` is the bridge. When `/delegate` writes a brief, it adds the accepted ADRs whose scope matches the files the spoke will touch, so the brief schema gains an `adrs` field. A spoke that finds it must break an ADR doesn't do it quietly: it returns `adr-conflict`, which is the engineering counterpart of `amends-needed`. The coordinator then either changes the plan or proposes a superseding ADR for you.

**Where the client sees them.** Mostly nowhere, and that's fine. The dashboard can show one honest line ("12 engineering decisions, all enforced"), and the wiki can cite an ADR when it explains a promise (for example, "why the tutor never invents a move"). `docs/adr/index.md` is generated, like `docs/requirements.md`.

> Dave:

## 6. Monorepo layout (draft)

```
requirements/requirements.json      the promises (single source of truth)
packages/requirements               schema, lib, CLI, MCP server, Vitest reporter
packages/engine, chess-core, explorer, tutor, wiki   ported from chess-tutor
apps/server, apps/web               the deliverable
apps/dashboard                      the presentation: reads requirements + snapshots
docs/wiki, docs/adr, docs/architecture.md
.claude/agents, skills, hooks, schemas
```

Generated, never hand-edited: `docs/requirements.md` (committed, the readable view, section 5b) and the trace report (not committed).

## 7. Phases

| Phase | Done when |
| --- | --- |
| 0. Plan | This file's decisions are closed |
| 1. Spine | New repo; `packages/requirements` with schema, CLI and checks; a one-time script converts `requirements.md` + `glossary.json` into `requirements.json`, **keeping every ID** so old issues and PRs still resolve. You review the criteria it drafts |
| 2. Harness | Before any app code (D11). `req` write commands (`propose`, `amend`, and the "you only" `accept`, `reject`, `retire`, `stamp`, `signoff`); the MCP server; hooks that guard the requirements files, deny "you only" commands to agents, and enforce brief and return schemas whose returns carry the requirements response object; skills `orient`, `delegate`, `land`, `cycle`, `spoke-protocol` reworked around criteria, plus `/requirement`; agents `reviewer`, `researcher` and `requirements-agent`. Per-package agents are created when their package first appears in phase 3 |
| 3. Rebuild the app in slices | One thin end-to-end slice at a time (first: start a game and the bot plays, FR-1 to FR-4). No code for a slice until its criteria are accepted. Every test names the criterion it proves. Old code is read for lessons only; each lesson becomes a requirement or an ADR before it becomes code (D2) |
| 4. Dashboard in-repo | `apps/dashboard` reads requirements directly; delivery status computed (`req status`, `req trace`, which need the tagged tests and CI results phase 3 produces); same rule: every fact links to its source. The promise board (FR-32) ships earlier as slice 1b (D14); this phase builds the rest on it |
| 5. Wiki and cut-over | Wiki cites requirement IDs; Render points at the new repo; old repos archived with a pointer |

Pilot: run one real amendment end to end (agent proposes, you accept, spoke implements, tests prove it, dashboard shows it go from in progress to verified to live) before phase 5.

## 8. Risks

- **Paperwork for its own sake.** If every typo fix needs a requirement, people route around the system. Mitigation: `Implements: none` stays legal for chores, and `/trace` reports it without blocking.
- **JSON is awkward to write prose in.** Mitigation: nobody edits the JSON by hand; the tool and `/requirement` write it, and the generated `docs/requirements.md` is for reading.
- **Merge conflicts with parallel spokes.** Mitigation: only the coordinator writes requirements (through the tool); spokes report `amends-needed` instead of editing.
- **The harness delays the app (D11).** Building tools before features can turn into building tools forever. Mitigation: phase 2's scope is the fixed list in section 7; `status`, `trace` and the wiki skills wait for later phases; the old app stays live meanwhile.
- **The rewrite takes long to reach parity (D2).** Lessons that live only in the old code (CPU contention in latency tests #37, Lichess rejecting anonymous calls, forced tool calls returning 400) get relearned. Mitigation: old app stays live as the reference; parity is checked requirement by requirement; agents read the old repo for lessons, which become requirements or ADRs first.
- **Criteria review becomes the bottleneck (D2).** No slice starts until its criteria are accepted, and only Dave accepts. Mitigation: review by slice, not all 124 at once.
- **Tests tagged but not meaningful.** A green test tagged `FR-3.b` that doesn't actually prove FR-3.b is a lie that looks like evidence. Mitigation: the reviewer spoke checks criterion-to-test fit, and you sample a few at each `/land`.

## 9. Decisions (closed 2026-12-09)

| # | Decision | My recommendation |
| --- | --- | --- |
| D1 | Name of the new repo | Something about the practice, not chess (the chess app is the specimen) |
| D2 | Rewrite the chess app, or port it? | **Port.** It works and it's live. The rewrite is the spine around it |
| D3 | Where is the issue↔requirement link written: on the issue (`Implements:`), in the JSON (`issues: [..]`), or both? | **On the issue only**; the tool computes the reverse index. Storing it on both sides means it drifts |
| D4 | New git history, or carry chess-tutor's history over (subtree)? | Fresh repo, old repos archived and linked. Issue numbers restart, so keep a `legacy_issues` map in the migration |
| D5 | Where do daily snapshots live? (committing them daily into the monorepo is noisy) | A `snapshots` branch in the same repo |
| D6 | Are BR and IR requirements in the same file and schema? | Yes, one file and one `kind` field; criteria only required for FR and NFR |
| D7 | Does a criterion need a test to count as verified, or can a person sign it off by hand (e.g. "looks right on mobile")? | Both, but a manual sign-off is recorded with date and who, and shown differently on the dashboard |
| D8 | Will this become the client-dashboard kit's v2 (Claude-only parts kept optional for Copilot/Codex clients)? | Later. Prove it on this project first, but keep `packages/requirements` free of Claude-specific code |
| D9 | How are the rules now in `CLAUDE.md` sorted in the new repo? | Into three bins, by asking "would the client notice if we kept the promise a different way?" **NFR** if the client can observe it (secrets only in env vars; third-party content only in `tool_result` blocks). **ADR** if it is one chosen way among several to meet a requirement (Claude explains and code decides, serving FR-10; one engine search at a time). **Working agreement** if it is about how we work, not the product (requirement IDs in commits, the `Implements:` line, prompts versioned as release artifacts); those become skill steps, hooks and CI checks. `CLAUDE.md` keeps only pointers |

## Decision log

| # | Decided 2026-12-09 | Notes |
| --- | --- | --- |
| D1 | **najdorf** | Dave kept the folder's name over the recommendation to avoid a chess name |
| D2 | **Rewrite**, not port (against the recommendation), on four conditions: (1) the old app stays live as the reference until the new one matches it, checked requirement by requirement; (2) no code for an area until Dave has accepted that area's criteria; (3) build in thin end-to-end slices, each proven and deployed before the next; (4) reuse knowledge, not code: lessons from the old repo become requirements or ADRs before code | Reason: the point is to see what comes out when promises come first. A port can't show that, and retro-tagged old tests are weak evidence. Phase 1 is unchanged; phase 2 is now "rebuild in slices" |
| D3 | **On the issue only** (`Implements:`); the tool computes the reverse index | As recommended |
| D4 | **Fresh history**, old repos archived and linked | As recommended. Issue numbers restart, so `requirements.json` records `legacy.repo` and the readable view links old `#84` references to `daveharmswebdev/chess-tutor#84`. The old-to-new issue map waits until issues are recreated |
| D5 | **A `snapshots` branch** in the same repo | As recommended, after a plain-language explanation: main shows only real work |
| D6 | **One file, one schema**, `kind` field; criteria (and client wording) required only for FR and NFR | As recommended |
| D7 | **Both**: tests, or a manual sign-off recorded with date and who, shown differently on the dashboard | As recommended |
| D8 | **Later**; keep `packages/requirements` free of Claude-specific code | As recommended. The chess-specific migration lives in `scripts/migrate`, outside the package, for this reason |
| D9 | **Three bins**: NFR if the client can observe it, ADR if it is one chosen way among several, working agreement otherwise; `CLAUDE.md` keeps only pointers | As recommended |
| D10 | **Node 24** (decided 2026-12-10), not Node 22 as first briefed | Node 22 leaves security support in April 2027, months into the rebuild; the rewrite (D2) carries no old code that needs 22. `.nvmrc` and `engines` say 24; CI's setup steps moved to versions that run on Node 24. Render must be set to Node 24 at deploy |
| D11 | **Harness before the rebuild** (decided 2026-12-10): phases reordered to 2 Harness, 3 Rebuild in slices, 4 Dashboard, 5 Wiki and cut-over | Harness-last assumed a port of working code. Under the rewrite (D2) agents write every line from the first slice, so the guardrails must exist first. Adds `req reject` (a way to turn down a proposal), which the command list lacked |
| D12 | **"Deployed" means a URL** (decided 2026-12-12): Dave browses to a URL and sees evidence of the app, the dashboard or the wiki, so the work can be shared with the client, a teammate, a user or the world. CI green on `main` is not deployed | Gives D2's "deployed before the next slice" a test anyone can run. Each slice after 0 ends at a public URL; creating hosting (Render) stays outward-facing, so Dave approves it first |
| D13 | **Dave decides; he need not type** (decided 2026-12-12). What must hold is that a promise exists only because Dave decided it, and the record shows it, not that his hands are on the keyboard. (A) The coordinator may run the decision commands (accept, reject, retire, stamp, signoff) on Dave's instruction, with the harness, not the model, showing Dave the exact command for approval; spokes stay blocked. (B) Pending decisions come to Dave as one sheet (each item, what it changes, a recommendation), answered once. (C) Each decision records who and how (`by`, `via`: terminal, or coordinator approved in session). (D) The mechanical steps of the skills (next slice, filing its issue, the unproven-by-slice report, the PR's promise list) move from prose into scripts, one at a time, alongside the slices | The harness is the code-enforced structure around the model: same input, same path. The terminal-only gate charged keystrokes for the decision without adding predictability. The risk it guarded (injected text that looks like "Dave says accept") is met by an approval prompt the model cannot answer. **Checked 2026-12-12:** the prompt holds in auto mode. Live test: the coordinator ran a decision command, Claude Code showed Dave the exact command, and it ran only after he approved. A and C built (8f92230); B is a step in /requirement; D comes one script at a time |
| D14 | **A thin promise board ships early, as slice 1b** (decided 2026-12-12). Right after slice 1 deploys, one public page shows every client-visible promise and whether it is proven (FR-32). Phase 4's full dashboard and phase 5's wiki stay where D11 put them | The plan's first line says the point is a project whose state the client can see at all times. Until now that evidence lived only in GitHub and Render, which suit an engineer but not a client, and phase 4 sits behind all of phase 3. The facts the board needs already exist: requirements.json, tagged tests (`.claude/scripts/unproven.ts` counts them) and the deployed commit. Scope is fixed to one page and one round, so this does not reopen D11's risk of building tools instead of the app. Nothing in flight changes: #6 goes first as planned |
| D15 | **Done means Dave verified it; proof of work, not plan approval** (decided 2026-12-13). Each issue holds its implementation plan as a record (nothing waits for Dave to read it). A shipped issue ends with a Verify comment: what to look at, what the coordinator saw (screenshots next to the old app, or real output), and what didn't go to plan, each gap with its own issue. PRs say `Refs`, not `Closes`; the issue stays open with the `verify` label until Dave okays it, or he sends it back and it is redone first. Screenshots live on the orphan `evidence` branch | Slice 4b (#29) merged with every test green while the board and page clearly did not look like the old app; the gaps sat in a PR footnote and nobody had looked at the live page. Failure is fine in the dev environment; unrecognized failure is not. Plan approval would stall the work, so the check comes after: on evidence Dave can see |
| — | **2026-12-10: Dave accepted the phase 1 plan changes** (section 10, items 1–9) | Folded into sections 4, 5a and 5b |
| — | **2026-12-10: Dave accepted 123 of the 124 drafted acceptance criteria**, including six that add behaviour the requirement text did not state (FR-11.b, FR-14.b, FR-14.c, FR-16.c, FR-17.b, FR-18.b). FR-2.b stays proposed: its draft named a tolerance that was never stated, so it was rewritten with a concrete one (2 percentage points over 10,000 draws) for Dave's approval; Dave accepted that wording the same day, so all 124 criteria are accepted | Each accepted criterion records its acceptance date (`accepted`). Recorded by a one-off scripted edit, since `req accept` did not exist yet |

## 10. Changes from phase 1 (accepted by Dave, 2026-12-10)

Things phase 1 showed to be wrong or unclear in this plan. All nine were accepted on 2026-12-10 and are folded into sections 4, 5a and 5b above. Items still marked as later work happen in the phase named.

1. **Sources are not only BRs** (section 5a says `check` verifies "sources point at real BRs"). FR-28 cites NFR-14, and every IR cites FRs or NFRs. Proposed rule: sources point at real requirement IDs, never at themselves. *Built.*
2. **Criteria need their own lifecycle** (section 4's example has none). Drafted criteria must be `proposed` while their requirement stays `accepted`. *Built:* each criterion has `lifecycle`.
3. **`title` is optional.** The old file has titles only for NFRs (and BR titles in the matrix). FRs and IRs have none; inventing them would be new, unaccepted text. `req list` falls back to the client label. *Built.* Proposal: add titles to FRs and IRs later, through `amend`.
4. **Requirement text keeps its amendment notes for now** ("*Amended by A11, 2026-11-17 (#84).*"). The old fingerprints (`text_sha`) were taken over the text including those notes, so stripping them would mark 18 requirements' client wording stale at once (21 texts carry notes; 3 are BRs or IRs, which have no client wording). The notes are also parsed into `history`, so they appear twice. Proposal: one deliberate clean-up later (strip the notes, re-stamp, Dave only), or leave them until each requirement is next amended. *Built as described.*
5. **What does lifecycle `amended` mean?** Section 4 lists proposed → accepted → amended → retired, but section 5a says `amend` records a *proposed* amendment and `accept` turns it into a promise. Proposal: lifecycle is `proposed | accepted | retired`; a pending amendment is a history entry with its own `proposed` state, and the requirement stays `accepted` (its accepted text still binds) until Dave accepts the change. *Built 2026-12-10:* `amended` removed from the lifecycle values. The proposed-amendment history entry is built with `req amend` in phase 2 (D11).
6. **The readable view groups by kind, then section** (section 5b says "then by client group"). Client groups cut across kinds ("Client dashboard" holds FRs and NFRs) and excluded requirements have none. Sections keep the old document's structure (Sparring games, Coaching during the game, ...). Client groups stay in each requirement's client wording. *Built.*
7. **The file holds more than requirements**, so no text is lost: `notes` (scope, constraints, out of scope, open questions, the old status line), `intros` and `sections` (headings and their intro paragraphs), `events` (client labels for dashboard event codes, from the old glossary), `legacy` (where migrated text came from). Proposal: per D9, the constraints note is later split into NFRs, ADRs and working agreements; `events` may move to the dashboard's config in phase 4 (D11 numbering). *Built.*
8. **The traceability matrix is now generated** from sources, followed all the way up. The hand-kept matrix had drifted: 8 disagreements, e.g. it listed FR-4 under BR-1 (FR-4's source is BR-2), FR-19 under BR-3 (its source is BR-1) and IR-4 under BR-4 (its sources lead to BR-1 and BR-2). *Built.*
9. **Two accepted requirements describe the two-repo setup** that this repo replaces: NFR-18 (wording lives in `docs/glossary.json`) and IR-10 (the merge ping mirrors the glossary into the dashboard repo). They stay as written until Dave amends them; proposal: amend both when `req amend` exists (phase 2, D11), since that is the first real amendment to pilot end to end.

## 11. Slice plan (approved by Dave 2026-12-12)

Phase 3 rebuilds the app in thin end-to-end slices (D2, condition 3). Each slice is something Dave can see or do when it's done, proves a named set of accepted criteria, and is deployed before the next starts. **Every one of the 124 accepted criteria is in exactly one slice** (checked by script against `requirements.json` on 2026-12-10). Each slice becomes one GitHub issue whose body carries `Implements:` with the criteria below; a slice too big for one round is split into several issues, never merged with another.

Infrastructure requirements (IR) have no criteria (D6); they come in with the slice that first needs them, noted in the last column.

| # | Slice | When it's done, you can… | Criteria (all of a requirement unless a letter is given) | Count | Needs first | Brings in |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | **The promise system proves itself** | see the first promises go green: client wording kept current, a plain client note on every PR, no secrets in the code | NFR-18, NFR-16.a, NFR-12.a | 5 | The NFR-18 and IR-10 amendment (section 10, item 9) | — |
| 1 | **Play the bot** | start a game as White or Black at a chosen strength and play a legal game against the engine, with takebacks | FR-1, FR-3.b–d, FR-4, NFR-3, NFR-13.a, NFR-16.b | 12 | A Render web service for this repo (see below) | IR-1, IR-2, IR-3 |
| 1b | **The promise board** *(approved 2026-12-12, D14)* | open a public link you can share and see every promise in plain words, whether it is proven, the test that proves it, and the version that is live | FR-32 | 4 | 1 deployed | — |
| 2 | **Human-like openings** | watch the bot open like real players at your level, then switch to the engine when the book runs out | FR-2, FR-3.a, FR-18 | 6 | 1; a Lichess token in the environment | IR-7, IR-8 |
| 3 | **Material count** | see captured pieces and the material balance beside the board | FR-20 | 4 | 1 | — |
| 4 | **Games survive and are saved** | refresh, restart or redeploy without losing a game; reopen finished games | NFR-14, FR-5.a, FR-5.c | 7 | 1 | IR-7 |
| 4b | **The look** *(approved 2026-12-12)* | see the game, saved games and promise board in the old app's look: its colours in light and dark, readable on a phone or a desktop | NFR-19 | 6 | 4 | — |
| 5 | **Key moments, no AI yet** | see the app mark the moments that matter, from code and the engine alone | FR-6, FR-16, FR-17, FR-19, NFR-2, FR-33.a–d | 17 | 1, 2 | — |
| 6 | **The tutor speaks, safely** | get a Socratic question at a key moment and silence otherwise; every claim from the engine; costs tracked; games carry on when the AI is down | FR-7, FR-8, FR-10, NFR-4, NFR-5, NFR-8, NFR-9, NFR-12.b, NFR-13.b, FR-33.e | 18 | 5; an Anthropic API key (Dave creates it) | IR-4, IR-6, IR-9 |
| 7 | **Tutor quality gate** | trust that the tutor's moves are legal and it rarely gives the answer away, checked before every prompt change | NFR-6, NFR-7, NFR-10 | 5 | 6 | — |
| 8 | **Explanations on the board** | hear the plan when the opponent leaves the book, see arrows and highlights, and get replies quickly | FR-9, FR-11, NFR-1 | 7 | 6 | IR-5 |
| 9 | **Hints and notes** | press Hint at any time; tutor text stays with the move it was about and goes into the saved game | FR-12, FR-24, FR-25, FR-5.b | 11 | 4, 6 | — |
| 10 | **Ask the tutor** | ask about any position, or paste a game and talk it through, with no way to get help in live games elsewhere | FR-13, FR-14, FR-15, NFR-11 | 6 | 6 | — |
| 11 | **Calculation training** | count attackers and defenders, rank captures, and see when counting misleads | FR-21, FR-22, FR-23 | 10 | 5, 6 | — |
| 12 | **Client facts** | give the dashboard the live version, daily numbers and events, with nothing a player typed | FR-26, FR-29, FR-31, NFR-15, NFR-17 | 12 | 1 deployed | IR-10, IR-11 |
| 13 | **The demo** | watch a recorded demo game on the live app, counted apart from real play | FR-27, FR-28, FR-30 | 9 | 6, 12 | IR-10 |

**Why this order.** Slice 0 runs the whole machine (issue, brief, tagged tests, proof count going up) on promises that need no chess code, so the harness is tested before the app depends on it. Slices 1–4 give a working, deployed game with no AI, so the old app's core can be retired early. Slice 5 builds the facts the tutor will explain before the tutor exists ("code decides what is true; the model only explains"). Slice 6 is the largest (17 criteria) because a tutor that speaks without the safety promises (engine-only claims, validated output, cost, graceful failure) would break FR-10 from its first reply; if it proves too big for one round, it splits into 6a (silence, Socratic question, engine-only claims, validated output) and 6b (cost, degradation, config).

**What "deployed" means (D12).** A slice is deployed when Dave can browse to a URL and see evidence of it in the app, the dashboard or the wiki, and could share that URL. Slice 1 therefore ends at a public URL, which needs a Render web service for this repo (the old app's service stays on the old repo until phase 5); creating it is outward-facing, so Dave approves it first.

**Slice 0 is the one exception (approved by Dave 2026-12-12).** It proves promises about the process, and nothing it builds can be browsed as the app, dashboard or wiki yet. Its evidence is public on GitHub instead: the issue, the PR with its client note, and CI. Slice 1 may start once slice 0 is merged with CI green.

**NFR-16.b moved to slice 1 (2026-12-12).** "Every production incident gets a write-up" cannot be proven before there is a production site; in slice 0 a template test would have marked it proven with nothing live.

**Slice 1b, the promise board (approved by Dave 2026-12-12, D14).** One page on the live app, built from the requirements file and the tagged tests at the deployed commit. Fixed scope, one round: every client-visible promise in its client wording by group; each accepted criterion proven, signed off or not yet, with the test that proves it; the live commit and the totals. **Out:** delivery stages (in progress, built, live), daily numbers, events, the demo, the wiki and styling polish. Those stay in slices 12–13 and phases 4–5. FR-32 was accepted the same day, so the "every accepted criterion is in exactly one slice" check now covers 128 criteria.

**FR-33, the chess glossary (accepted and assigned by Dave 2026-12-12).** FR-33.a–d (the glossary file, its CI check, configured numbers read from config, the glossary page) go to slice 5, where most of its terms first become real; FR-33.e (a term in a tutor message or label opens its definition) goes to slice 6, when tutor messages exist. The "every accepted criterion is in exactly one slice" check now covers 133 criteria.

**Slice 4b, the look (NFR-19 accepted and placed by Dave 2026-12-12).** The old chess tutor's modern-edition look (`chess-tutor/apps/web/src/styles.css`, `board-theme.ts`) carried over as tokens: one palette in light and dark following the device, contrast computed by tests, visible keyboard focus. NFR-19.f (phone and desktop, nothing overflows) is checked by Dave by hand (D7). **Out:** the old app's components (headline, cards, move list with tutor notes) come with the slices that build those features; the dashboard's look (`DESIGN.md`) comes with phase 4. The "every accepted criterion is in exactly one slice" check now covers 139 criteria.
