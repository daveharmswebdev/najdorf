---
name: cycle
description: One full coordinator cycle with Dave's standing answers already given: orient from the promises, then work the ready issues in parallel (one spoke worktree each) through /delegate and /land, and report which promises became proven. Can repeat for N rounds or until the work runs out. Use when Dave says "cycle", "the usual", or "keep going".
argument-hint: "[#issue ...] [max-parallel, default 2] [rounds: a number or 'all', default 1]"
---

# Cycle

Dave's standing answer: "work the ready items in parallel, in separate worktrees, and land them".
Don't ask that again; report what you did. **Standing answers never cover decisions about
promises**: accepting, rejecting, retiring, stamping and signing off stay Dave's (D13). Collect
them on one decision sheet in the report; run one only when his own message asks for it.

**Done means Dave has verified it, not that it merged.** Dave doesn't approve plans (that stalls
the work); he checks proof of work afterwards. Every shipped issue ends with a Verify comment
(`/land` step 5): what to look at, what you saw (screenshots or real output), and what didn't go
to plan. It stays open with the `verify` label until he okays it. Mistakes are fine; a mistake
nobody surfaced is not. A gap goes into the Verify comment and its own issue, never a footnote.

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

## 2. Gaps: work comes in slices, never one issue per requirement

The unit of work is a **slice** from `docs/plan.md` section 11 (D2: thin end-to-end slices,
each deployed before the next). Use orient's **Unproven, by slice** report:

- **No open issue for the next slice?** File one only when all of these hold: the slice plan is
  approved (section 11's heading no longer says "proposed"); every slice in its **Needs first**
  column has shipped (merged with CI green **and** deployed per D12: Dave can browse to a URL
  and see it; slice 0 only needs merged with CI green); its outside prerequisites (a token, a
  deploy target, a key) are in place.
  File **at most one new slice issue per round**: title = the slice name, body = the "When it's
  done, you can…" sentence, the `Implements:` line with every criterion of the slice, and the
  criteria quoted from `pnpm req show`, then a `## Plan (a record, not a gate)` section in plain
  language: the approach, what's in and what's out (with the reason for each thing left out), how
  each criterion will be proven, and what proof of work Dave will get. Read the old app's version
  of the feature before writing it: anything the old app shows that the plan leaves out is named
  under **Out**. A slice too big for one round may become several issues,
  each a coherent part, together covering the slice exactly.
- **An unproven criterion in no slice** (a requirement accepted after the plan was written):
  don't file it. It goes to **Needs Dave** as "assign FR-x to a slice": changing the plan is his call.
- **An unproven criterion whose slice has an issue that doesn't list it**: issue hygiene; fix the
  issue's `Implements:` line and say so in the report.
- The ledger's **Not filed** list still applies: no re-raising without new evidence.

Anything that needs a decision about a promise (an `amends-needed`, an untestable criterion, a
proposal) goes to **Needs Dave**, never into a brief.

## 3. Pick the batch

Up to max-parallel issues: focus issues first, then issues **sent back by Dave** (he said no to a
Verify; his comment says what to redo), then **Ready now** from orient. Never pick an issue labelled
`verify`: it is waiting for Dave. Skip an issue when
its files collide with an in-flight branch or another pick, when any criterion it names is not
accepted, when its slice's **Needs first** slices haven't shipped, or when it needs a dependency or
shared contract change first (do that inline, commit it, pick the issue next round). Two issues of
the same slice may run in parallel only if their files don't overlap. Nothing ready is a valid answer: say why each candidate was skipped.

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
**Shipped, waiting for your verify:** #n → PR #p — proves FR-3.b, FR-3.c (tests: N passed, CI green) — Verify: <comment link>
**Didn't go to plan:** <each gap, with its issue> | nothing
**Verified by Dave since last round:** #n … | none   **Sent back:** #n — <his reason>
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
