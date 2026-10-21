---
name: codex-handoff
description: Hand substantial planning, difficult investigation, or an independent implementation review to the local Codex CLI; use when a second engineering pass is likely to improve correctness or when the repository workflow calls for Codex review.
---

# Codex handoff

Use Codex as an independent read-only engineering reviewer, not as a second implementation owner.

## Before dispatch

1. Confirm `codex --version` and `codex login status` succeed.
2. Resolve the repository root, current branch/HEAD, issue or acceptance criteria, and the exact question Codex should answer.
3. Keep the scope narrow. Include relevant constraints and validation results; do not dump unrelated history.

## Planning or difficult investigation

Run Codex from the repository with a read-only sandbox and an ephemeral thread:

`codex exec -s read-only -C <repo> --ephemeral -o <output-file> <prompt>`

Ask for evidence, affected files/callers, risks, and the smallest viable approach. Treat the result as advice inside the GitHub issue scope.

## Independent review after implementation

Use the same read-only command. Tell Codex the base ref, ask it to inspect the relevant git diff and test results, and request only actionable findings with severity and file/line references. It must not edit files.

Do not turn review findings into requirements outside the issue. Verify each material finding against the code before acting.

## Model authority

Use the Codex CLI configured/default model. Do not select GPT-6 Astra unless the user explicitly authorizes Astra for that task.

Completion: Codex produced a focused plan/review and its material findings were summarized into the active task before implementation continues.
