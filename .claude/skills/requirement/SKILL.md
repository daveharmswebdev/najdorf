---
name: requirement
description: The interview that turns a conversation into a requirement proposal or amendment, or a retirement request: plain-language promise, client wording, testable criteria, duplicate and conflict check. Drafts through req (or the requirements-agent); Dave alone accepts. Use when Dave wants something new promised, changed or withdrawn, or when a spoke returns amends-needed.
argument-hint: "[propose | amend <ID> | retire <ID>] [what it's about]"
---

# Requirement

Arguments: `$ARGUMENTS`

Requirements are promises to the client. An agent may draft anything; **only Dave makes a promise**,
by running `pnpm req accept <ID>` himself at his terminal. You never run accept, reject, retire,
stamp or signoff (a hook denies them), and you never edit the requirements files.

## 1. Understand what Dave wants promised

Ask, in plain language, only what you can't find out yourself:

- **What should be true** for the client when this is done? One sentence, no implementation.
- **Why** (which business requirement it serves): `pnpm req list --kind BR`.
- **How would we know?** Each answer becomes an acceptance criterion: one thing a test can prove,
  with numbers where there are numbers ("within 2 s", "500 to 2500 in steps of 100"). If only a
  person can check it ("looks right on a phone"), say so: it will need a sign-off by hand (D7).
- **How the client sees it**: a dashboard group and a label in their words, or why it's not shown.

For a larger or fuzzier request, dispatch the `requirements-agent` through `/delegate` with the
conversation summarized in its brief; it returns `requirement_proposals` you then apply.

## 2. Check before drafting

- **Duplicates and conflicts:** `pnpm req list` and `pnpm req show` on anything nearby. Would this
  contradict an accepted requirement, or restate one? Then it's an amendment of that one, not a new one.
- **Traceability:** sources point at the requirements this serves.
- **Rule placement (D9):** if it's about how we work rather than what the client gets, it's a
  working agreement (a skill step, hook or CI check), not a requirement. If it's one chosen way
  among several to meet a requirement, it's an ADR.

## 3. Draft it

```bash
pnpm req propose --kind FR --text "<the promise>" --source BR-1 \
  --criterion "<testable criterion>" --criterion "<another>" \
  --group "<dashboard group>" --label "<client wording>" [--title "<short name>"] [--section <id>]
pnpm req amend FR-3 [--text "<new text>"] [--add-criterion "<new criterion>"] [--retire-criterion FR-3.c] [--issue <n>]
```

(Or the MCP tools `req_propose` / `req_amend`, same arguments.) To withdraw a promise, draft nothing:
ask Dave to run `pnpm req retire <ID> --reason "…"`.

## 4. Hand the decision to Dave

Show him, in plain language: what's promised, how each criterion will be proven, and how the
client will see it. Then name the exact command for him to run, e.g.:

> To make this a promise, run `pnpm req accept FR-32` in your terminal. It shows you the exact
> text and asks you to confirm. To turn it down: `pnpm req reject FR-32 --reason "…"`.

After he runs it, `pnpm req check` confirms the file is clean; commit the change with the
requirement IDs in the message.
