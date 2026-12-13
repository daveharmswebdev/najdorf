---
name: delegate
description: Hand one scoped task to one najdorf spoke: decide whether to delegate, check that the criteria it serves are accepted, write a schema-checked brief that names them, render it, launch it, then verify the hook-checked return and its requirements block. Use for every delegation in this repo.
argument-hint: "[agent] [task]"
---

# Delegate a round

Arguments: `$ARGUMENTS`

## 1. Should this be delegated?

Do it inline for a typo, a one-line fix, docs, or root config: those are coordinator territory.
Delegate implementation work inside an owned area (`.claude/ownership.json`). Pick **only the
spokes the task needs**: usually one implementation spoke, then the reviewer. Use the researcher
*before* the brief when an API question would otherwise be guessed. If no agent owns the area yet
(phase 3 adds them as packages appear), create its agent file and ownership entry first, inline.

## 2. Start from the promises

- `pnpm req show <ID>` for every requirement the task serves. The **criteria** are the unit of
  work: list them, and make sure each one lands in some brief.
- **Every criterion an implementation round names must be accepted** (D2: no code before the
  promise). The brief check refuses otherwise. If one is still proposed, stop and put it on Dave's
  decision sheet (`/requirement` step 4); accept it only when his own message says to. Never
  work around it by leaving the
  criterion out of the brief while building it anyway.
- If a criterion looks wrong or untestable, don't brief around it: draft the change with
  `/requirement` and let Dave decide first.
- Split parallel rounds so their `scope`s don't overlap.

## 3. Claim the issue

Every round belongs to a GitHub issue whose body carries one line `Implements: FR-3.b, FR-3.c`
(or `Implements: none` for chores). File one first if needed: Dave reads issues, not code.

```bash
gh issue edit <n> --add-label in-progress
gh issue comment <n> --body "Started: <agent> is building this (brief <brief_id>)."
```

The issue holds the implementation plan, as a record (Dave does not approve it; nothing waits for
him). If the body has no `## Plan` section, add one before launching (see `/cycle` step 2). The
brief is the same plan in the agent's form: write it from the issue's plan, and if the brief
leaves anything out that the plan includes, say so on the issue.

## 4. Prepare the base

- Commit anything the spoke depends on **first** (contract types, dependencies, config).
  Worktrees branch from HEAD; uncommitted work isn't carried over.
- **Check every premise** the brief states by running it, and paste the real output into `contract`.

## 5. Write and render the brief

```bash
node --no-warnings .claude/scripts/new-brief.ts <agent> <slug> --issue <n> --scratch <scratchpad> \
  --criteria FR-3.b,FR-3.c [--round <k> --base <spoke's last commit>] [--contract-file <path>]...
```

Fill the TODO fields (validation refuses a brief that still has one). `contract` must be
self-contained: the spoke can't see this conversation. Whole files go in `contract_files`. The
rendered brief quotes each criterion verbatim and ends with a return template, so don't restate either.

```bash
node --no-warnings .claude/hooks/delegation.ts render-brief .claude/orchestration/briefs/<id>.json --out <scratch>/<id>.prompt.md
```

Pass the rendered text as the Agent prompt, `subagent_type` = the spoke, and
`isolation: "worktree"` for implementation spokes. The `pre-agent` hook denies anything else.

## 6. When the spoke returns

The hooks have already checked the shape, the requirements block (criteria exist; each evidence
test carries the tag and exists at `head_sha`; every brief criterion is answered) and
`files_changed` against `git diff`. `post-agent` tells you the verdict.

- **Not `return_valid`**: the round failed as `malformed-return`. Use nothing from it; re-plan.
- **`failure`**: read `failure_type`, `retryable`, `alternatives`; fix the brief or input; next round.
- **`success`**: verify, don't trust:
  1. Re-run the gate (`pnpm test && pnpm typecheck`) on the spoke's commit yourself.
  2. **Read each test named as evidence.** Does it really prove its criterion? A tagged test that
     doesn't is the most dangerous kind of green. The reviewer checks this too; you sample.
  3. `amends-needed` entries: take them to `/requirement`, so Dave decides. The criterion stays
     unproven until then.
  4. `brief_defects` and `contract_gaps` are *your* errors to fix.
- Then the reviewer, for anything beyond a trivial change. Blocking findings mean another round.
- After each round, comment on the issue in plain words: what the round produced, what the review
  found, and what happens next (another round, landing, or parked). Anything the spoke left out,
  changed from the old app, or reported as a finding you won't fix now becomes its own issue,
  linked from that comment. The issue is the history of the work.
- Round 2 on the same branch: fresh brief (`round + 1`, `base_sha` = the spoke's last commit),
  sent with SendMessage to the same spoke.
- Then `/land <n>`.

## 7. Record

The hooks log dispatch and verdict in `.claude/orchestration/log.jsonl`. Append your own decision
with the cost from the spoke's completion notification:

```bash
node -e 'require("fs").appendFileSync(".claude/orchestration/log.jsonl", JSON.stringify({ts:new Date().toISOString(),event:"coordinator_verdict",brief_id:"<id>",agent:"<spoke>",verdict:"accepted|rejected|re-delegated",reason:"<one line>",tokens:<subagent_tokens>,duration_ms:<duration_ms>})+"\n")'
```
