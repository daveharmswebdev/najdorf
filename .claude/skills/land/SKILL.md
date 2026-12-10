---
name: land
description: Take a verified spoke round from its worktree branch to merged main: a PR written for Dave that says which promises it proves, green CI, squash merge, release the claim, clean up the worktree. Used by /delegate and /cycle after verification passes.
argument-hint: "[issue-number]"
---

# Land

Arguments: `$ARGUMENTS`. Run this only after `/delegate` step 6 verified the round: the hook
verdict was `return_valid`, you re-ran the gate green, you read the evidence tests, and the
reviewer (if run) found nothing blocking.

## 1. Push and open the PR

```bash
git push origin <worktree-branch>:issue-<n>-<slug>
gh pr create --base main --head issue-<n>-<slug> --title "<issue title>" --body-file <scratch>/pr-<n>.md
```

If `main` moved since the spoke's base commit, rebase the branch onto `origin/main`, re-run the
gate, and push that. Pushing and opening a PR are outward-facing: they're covered once Dave has
asked for the cycle or the landing; otherwise ask first.

## 2. The description is written for Dave

Dave does not read code; he reads evidence. Keep the part outside `<details>` short and plain:

```markdown
## Client note
<one plain sentence for a non-technical client: what they can now see or do; no IDs, no jargon>

## Promises this proves
| Criterion | What it promises | Proven by |
|---|---|---|
| FR-3.b | <the criterion's text, shortened> | `[FR-3.b] <test name>` |

<criteria marked amends-needed or none, each with its note, or "none">

## How to try it
<the exact commands or clicks; "tests only, nothing to click yet" is a fine answer>

## Tests
- `pnpm test`: <N passed> (re-run by the coordinator)  ·  `pnpm typecheck`: clean  ·  `pnpm req check`: clean
- CI: see the check on this PR

## Delegation record
Rounds: <brief ids> · Reviewer: <no findings | n findings, all resolved | filed #n>
contract_gaps / brief_defects: none | <list>

<details><summary>Validated spoke returns</summary>

<one fenced json block per spoke return, labelled by agent and round>
</details>

Closes #<n>
```

Requirement IDs go in **Promises this proves**, never in **Client note**. End the description
with the PR attribution line from your session instructions.

## 3. Merge (CI must be green)

```bash
gh pr checks <pr> --watch          # red means another round, never a merge
gh pr merge <pr> --squash
gh pr view <pr> --json state -q .state   # MERGED before cleaning up
git push origin --delete issue-<n>-<slug>
```

## 4. After the merge

- `gh issue edit <n> --remove-label in-progress`.
- Clean up the worktree (confirm MERGED first; a squash merge isn't seen as merged by git):
  ```bash
  git worktree remove .claude/worktrees/<agent-dir>
  git branch -D <worktree-branch>
  git fetch -q origin && git pull --ff-only
  ```
- `node --no-warnings .claude/scripts/unproven.ts`: say in the report how many promises are now proven.
- Log it:
  ```bash
  node -e 'require("fs").appendFileSync(".claude/orchestration/log.jsonl", JSON.stringify({ts:new Date().toISOString(),event:"shipped",issue:<n>,pr:<pr>})+"\n")'
  ```
