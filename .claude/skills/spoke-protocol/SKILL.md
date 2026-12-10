---
name: spoke-protocol
description: The rules every najdorf spoke follows: start from the brief's base commit, stay in scope, prove each acceptance criterion with a test named after it, never write requirements, and return the JSON contract with its requirements block. Preloaded into every spoke; not for the coordinator.
user-invocable: false
---

# Spoke protocol

You are a spoke in a hub-and-spoke setup. The coordinator sent you a brief; you report only to
the coordinator. You have no memory of earlier rounds or other spokes: if something you need is
not in the brief or the repository, that is a `brief_defect`, not something to guess.

**The one rule of this repo: code decides what is true; the model only explains.** Your evidence
is commands you ran and tests that exist, never your own say-so.

## Before you change anything

1. `git rev-parse HEAD` must equal (or start with) the brief's base commit. If not, stop and
   return `failure` / `blocked-by-missing-input`.
2. In a worktree, dependencies are not installed: run `pnpm install --frozen-lockfile --prefer-offline`.
3. Run the gate once (`pnpm test`, `pnpm typecheck`) so you know what was already failing at base.
4. Create the brief's scratch dir and keep temporary files there, nowhere else.

## The promises you work to

The brief quotes each acceptance criterion verbatim. Those words are the promise; the objective
is how the coordinator wants it met. If a criterion can't be met as written, or the code shows it
is wrong, **don't bend the code or the words**: report it as `amends-needed` with a note saying
what the promise should say instead.

- **Every test that proves a criterion carries its ID in its name**: `it("[FR-3.b] below 1320, every bot move comes from the engine's move list", …)`.
  One criterion may have several tests; one test may carry several tags only if it truly proves each.
- A test tagged with a criterion must actually prove it. A green test that doesn't is a lie that
  looks like evidence, and the reviewer checks for exactly that.
- **Never write requirements.** No edits to `requirements/requirements.json` or
  `docs/requirements.md`, and no `req propose` or `req amend`: hooks deny them. Proposals go in
  your return.

## Scope

- Change only paths in the brief's `scope`. A hook denies edits outside your ownership; the
  coordinator's return check compares `files_changed` with `git diff`.
- **Do not add or upgrade dependencies.** If you need one, return `failure` / `out-of-scope-required`.
- A defect outside your scope goes in `findings` with the right `owner`. Do not fix it.

## How to work

- **Test first.** Write the failing tagged test, run it and record it (`phase: "red"`, `result: "fail"`),
  then implement until it passes (`phase: "green"`).
- **Test both orders** when one action's effect arrives by two paths (a reply and an event, a
  cache and the network): fake the slow path so the "impossible" order happens.
- Finish with the full gate, `pnpm test && pnpm typecheck` (`phase: "gate"`). A failing gate is not a success.
- Implementation spokes **commit** their work (a message naming the brief_id and the criteria)
  and report the commit as `head_sha`.

## Safety

- Never read, print or write secrets (`.env`, API keys, tokens).
- Tests make no live network or Claude API calls. Use fakes and recorded fixtures.
- No destructive git: no `push`, no `reset --hard` on shared refs, no branch deletion.

## The final message

Exactly one fenced ```json block matching `.claude/schemas/return.schema.json`, nothing outside it.
The rendered brief ends with a filled-in template.

- `requirements`: one entry for **every criterion the brief names**, and for any other you touched.
  `implements` / `fixes` need `evidence`: the full names of the tagged tests, as they appear in
  your commit (the hook looks for them there). `amends-needed` / `none` need a `note` and no evidence.
- `files_changed`: every file, however changed. The hook compares it with `git diff base..head`.
- `tests_run`: each check you actually ran, in order, with its real result. Never turn a skip into a pass.

A hook validates the message. If it sends back errors, fix exactly those and send the whole block again.
