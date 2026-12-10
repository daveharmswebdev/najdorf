---
name: cycle
description: One full coordinator cycle with Dave's standing answers already given: orient from the promises, then work the ready issues in parallel (one spoke worktree each) through /delegate and /land, and report which promises became proven. Can repeat for N rounds or until the work runs out. Use when Dave says "cycle", "the usual", or "keep going".
argument-hint: "[#issue ...] [max-parallel, default 2] [rounds: a number or 'all', default 1]"
---

# Cycle

Dave's standing answer: "work the ready items in parallel, in separate worktrees, and land them".
Don't ask that again; report what you did. **Standing answers never cover decisions about
promises**: accepting, rejecting, retiring, stamping and signing off stay Dave's, at his terminal.

Arguments: `$ARGUMENTS`. Tokens `#n` are **focus issues**, worked first, in order. Of the bare
numbers left, the first is how many to work at once (default 2), the second how many rounds
(a number, or `all` until a stop condition fires; default 1).

**Prerequisite:** the hooks must be active (`.claude/settings.json` has a `hooks` block). If
they aren't, stop and tell Dave: parallel spokes without the contract gates are the case they exist for.

## 0. The ledger

A cycle can outlive its context. Keep a ledger at `"$(git rev-parse --git-dir)/cycle-ledger.md"`
(untracked, survives compaction): a header per cycle (`# Cycle <date> — args …`, `main-at-start <sha>`,
focus issues), one **In flight** line per pick (issue, agent, agent ID, worktree, branch, round,
next step), gaps judged not worth filing under **Not filed** with the reason, and each round's report.
Read it first whenever it exists, and straight after any compaction.

## 1. Orient

Run `/orient`. Its report is this round's state; don't re-derive it.

## 2. Gaps

Unproven criteria with no issue, and issue-hygiene problems from orient: file an issue for each
real gap (title in plain words, body with the `Implements:` line and the criteria quoted), unless
the ledger already lists it under **Not filed** with no new evidence. Anything that needs a
decision about a promise (an `amends-needed`, an untestable criterion, a proposal) goes to
**Needs Dave**, never into a brief.

## 3. Pick the batch

Up to max-parallel issues: focus issues first, then **Ready now** from orient. Skip an issue when
its files collide with an in-flight branch or another pick, when any criterion it names is not
accepted, or when it needs a dependency or shared contract change first (do that inline, commit
it, pick the issue next round). Nothing ready is a valid answer: say why each candidate was skipped.

## 4. Work the batch in parallel

1. Claim every pick (`/delegate` step 3).
2. Prepare each brief (`/delegate` steps 4–5); each brief's `concurrency` names the other picks
   and their files. Launch all implementation spokes in **one message**, each with `isolation: "worktree"`.
3. Carry each return on its own: hook verdict, your verification (`/delegate` step 6, including
   reading the evidence tests), the reviewer, then the next round or `/land`. One failure doesn't
   hold the others: park it with a comment on its issue and keep going. **At most 3 rounds per pick.**
4. Ship one at a time; rebase the next pick onto `main` before its PR.

## 5. Report (under 25 lines), also appended to the ledger

```
## Cycle — <date>, round <k> of <rounds|all>
**Promises:** <proven before> → <proven now> of <accepted> proven
**Shipped:** #n → PR #p — proves FR-3.b, FR-3.c (tests: N passed, CI green)
**Filed:** #n … | none   **Not filed:** <gap — reason>
**Parked:** #n — <why, and what's needed>
**Skipped:** #n — <reason>
**Needs Dave:** <amends-needed, criteria to accept, proposals to decide> | none
```

## 6. Next round, or stop

When every pick has shipped or been parked, start again at step 1. Stop, and say which fired, when:
the rounds are done; with `all` and focus issues, every focus issue shipped or parked; nothing is
ready and nothing was filed; two rounds in a row shipped nothing; or something needs Dave before
anything else can safely go ahead (red `main`, a decision blocking the rest).

At the end, a one-line total across all rounds, summed from the ledger.
