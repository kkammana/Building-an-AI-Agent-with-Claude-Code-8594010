---
description: Run npm test and explain the result in plain English (green, TDD red, regression, or test bug)
allowed-tools: Bash(npm test), Bash(git diff:*), Bash(git log:*), Bash(git status:*), Bash(git show:*), Read, Grep, Glob
---

## Test run

`npm test` is the only supported test entry point (PRD §16.2). Do not run tests any other way.

!`npm test 2>&1; echo "__EXIT_CODE__=$?"`

## Recent changes (for classifying failures)

Uncommitted changes:
!`git status --short 2>&1`

!`git diff HEAD --stat 2>&1`

Last 5 commits:
!`git log -5 --stat --format='--- %h %ar: %s' 2>&1`

## Your task

Report what happened in plain English. Be terse.

**If `__EXIT_CODE__=0`:** reply with exactly `All green — N tests passed.` (N = the passed count from the output). Say nothing else.

**If it failed:** classify the failure, reply in **one sentence**, then stop. Pick one:

- **Expected TDD red** — the failing test asserts on a symbol, export, file, or shape that doesn't exist in the source yet (e.g. "is not a function", "Cannot find module", undefined export, missing property). Say which symbol/shape isn't built yet and that they're on track.
- **Regression** — the failing test was passing before: its test file is unchanged in the working tree and recent commits, but source code it exercises was recently changed. Name the failing test and the likely-culprit change (file and/or commit hash).
- **Test bug** — the test file itself was just edited (it appears in uncommitted changes or the latest commit) and the assertion is wrong relative to the intended behavior, while the code under test already exists. Name the test and what it wrongly asserts.

To decide, you may inspect the failing test and relevant source with Read/Grep and `git diff` / `git log` / `git show` on specific files. If several tests fail, classify the dominant cause and mention the count.

Hard rules:
- Do **not** propose, suggest, or apply a fix. Do not edit any files.
- Do not re-run tests or run anything other than `npm test`.
- If `npm test` itself couldn't run (no package.json, missing script, install error), say so in one sentence and stop.
