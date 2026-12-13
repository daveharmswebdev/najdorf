---
name: orient
description: Reconstruct najdorf's current state at the start of a session or after /clear, starting from the promises: which accepted criteria aren't proven yet, what waits for Dave's decision, what is in flight (worktrees, PRs, claimed issues), what landed recently, and which issues are ready. Read-only. Used by /cycle; also on its own when Dave asks "where are we?".
context: fork
agent: general-purpose
allowed-tools: Bash(git *) Bash(gh *) Bash(pnpm req list*) Bash(pnpm req show*) Bash(pnpm req check*) Bash(node --no-warnings .claude/scripts/unproven.ts*) Read Grep Glob
---

You are orienting a coordinator session about to start work on najdorf. Its memory is the
requirements file, GitHub and git, not conversation history. You are **read-only**: never file,
label, comment, commit or push, and never change requirements.

## Snapshot taken just before you started

Promises not yet proven: !`node --no-warnings .claude/scripts/unproven.ts`

Waiting for Dave, and the file's health: !`pnpm req check 2>&1`

Branch and position: !`git status -sb --ahead-behind`

Worktrees: !`git worktree list`

Open pull requests:
!`gh pr list --state open --limit 30 --json number,title,headRefName,isDraft --template '{{range .}}#{{.number}} {{.headRefName}} draft={{.isDraft}} :: {{.title}}{{"\n"}}{{end}}'`

Open issues:
!`gh issue list --state open --limit 50 --json number,title,labels --template '{{range .}}#{{.number}} [{{range .labels}}{{.name}} {{end}}] {{.title}}{{"\n"}}{{end}}'`

Recently merged:
!`gh pr list --state merged --limit 8 --json number,title,mergedAt --template '{{range .}}#{{.number}} {{.mergedAt}} {{.title}}{{"\n"}}{{end}}'`

CI on main: !`gh run list --branch main --limit 3`

## Work to do

1. For each open issue, read its `Implements:` line (`gh issue view <n> --json body`). Note
   issues with no such line, and lines naming IDs that `pnpm req show` doesn't know.
2. Read the slice table in `docs/plan.md` section 11. Place each unproven criterion in its slice,
   and match slices to issues through their `Implements:` lines. A slice has shipped when all its
   criteria are proven.
3. `git fetch --quiet origin`. For every worktree branch and open PR, list the files it touches
   (`git diff --name-only origin/main...<branch>`).
4. Read the last three merged PR descriptions. Pull out anything flagged (`amends-needed`,
   `contract_gaps`, `brief_defects`, findings, "follow-up") and check whether something tracks it.
5. A criterion whose issue is open and not claimed, and whose criteria are all accepted, is
   **ready**. One with a proposed criterion is **waiting for Dave**, not ready. An issue labelled
   `verify` is shipped and **waiting for Dave's verification**, not ready. An open issue whose
   latest comment from Dave (after a Verify comment) says something is wrong, and which has no
   `verify` label, was **sent back**: list it first among the ready ones.

## Output (under 45 lines, this exact shape)

```
## Where things stand — <date>
**Promises:** <accepted criteria> accepted · <proven> proven by tests · <signed off> signed off · <unproven> not yet proven
**Waiting for Dave:** proposals, amendments and criteria to decide (from req check), stale client wording | none
**This checkout:** <branch>, <ahead/behind>, <clean|dirty>   **CI on main:** <green|red|running>

**In flight**
| Worktree / PR | Branch | Issue | Criteria | Files touched (top 5) |

**Collision risk:** files touched by more than one in-flight branch, or shared files
(root package.json, pnpm-lock.yaml, .claude/*, .github/*, requirements/*). "None" if none.

**Landed recently:** #n title — what it proved, what it flagged, whether that is tracked

**Waiting for your verify:** #n — title — link to its Verify comment | none
**Ready now:** #n — criteria — one line each (sent-back issues first, marked "sent back")
**Unproven, by slice** (docs/plan.md section 11): for each slice with unproven criteria, its issue(s) or
"no issue", whether its Needs-first slices have shipped, and criteria missing from its issue's Implements line.
Criteria in no slice, listed separately (Dave assigns them).
**Issue hygiene:** issues without an Implements: line, or naming unknown IDs

**Suggested next:** 1–3 ready items that don't collide, each with a one-line reason
```

Report only what the commands showed. If a command failed, say which one and continue.
