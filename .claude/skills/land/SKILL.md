---
name: land
description: Take a verified spoke round from its worktree branch to merged main and on to Dave's verification: a PR written for Dave that says which promises it proves, green CI, squash merge, clean up the worktree, then check the live result and post a Verify comment with proof of work. Used by /delegate and /cycle after verification passes.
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

## Didn't go to plan
<anything left out, changed, or not checked, each with its follow-up issue; or "nothing">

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

Refs #<n>
```

`Refs`, never `Closes`: the issue stays open until Dave verifies it (step 5).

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

## 5. Proof of work: the Verify comment

Merged is not done. Once the deploy is live (the page footer or `/api/health` shows the merge
commit), check the work the way Dave would, then hand it to him.

1. **Look at it yourself.** For anything visible, screenshot the live pages with headless Chrome,
   next to the old app (`https://chess-tutor-hyb9.onrender.com/`) for anything the old app has:
   ```bash
   C="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
   "$C" --headless=new --hide-scrollbars --force-dark-mode --virtual-time-budget=8000 \
     --window-size=1440,1100 --screenshot=<scratch>/ev<n>/<name>.png <url>
   ```
   Compare them. Anything that differs and isn't explained by the issue's **Out** list is a
   failure: say so. For non-visual work, use the real output (a curl response, a log line).
   Phone width: headless `--window-size=320,…` does not give a true 320 px viewport. Use
   `node .claude/scripts/shots.mjs <base-url> <game-id> <scratch>/ev<n>` instead: it drives Chrome
   over DevTools with real device metrics, captures the game, new-game, saved games and promise
   pages at 1440 and 320 px in light and dark, and prints each page's scrollWidth (exit 1 on overflow).
2. **Store the screenshots** on the `evidence` branch (orphan, never merged), one folder per issue:
   ```bash
   git fetch -q origin evidence && git worktree add <scratch>/evidence-wt evidence
   mkdir -p <scratch>/evidence-wt/issue-<n> && cp <scratch>/ev<n>/*.png <scratch>/evidence-wt/issue-<n>/
   git -C <scratch>/evidence-wt add -A && git -C <scratch>/evidence-wt commit -qm "Evidence for #<n>"
   git -C <scratch>/evidence-wt push -q origin evidence && git worktree remove <scratch>/evidence-wt
   ```
   Link them as `https://raw.githubusercontent.com/daveharmswebdev/najdorf/evidence/issue-<n>/<name>.png`.
3. **Post the Verify comment** and label the issue (`gh issue edit <n> --add-label verify`):
   ```markdown
   ## Verify — <ready for you | not passed>
   **Look at:** <live URL and the exact clicks>
   **What I saw:** <screenshots (old | new), or the real output>
   **What didn't go to plan:** <numbered list, each with its follow-up issue; or "nothing">
   Okay it by closing this issue; or comment what's wrong and it goes back to work.
   ```
   If your own check fails, say "not passed", file the follow-up, and report it as a failure.
4. Dave closes the issue to okay it. If he comments that something is wrong instead, remove
   `verify`: the issue is sent back and `/cycle` picks it first.
