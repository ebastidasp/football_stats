---
name: git-commit
description: Use when the user explicitly asks to create or execute a Git commit. Reviews repository changes and commits them with a feat, fix, or refactor prefix.
---

# Git Commit

1. From the repository root, run `git diff` and `git status` as separate commands. Use the diff to review unstaged changes and the status to identify staged, unstaged, and untracked files. Review `git diff --cached` for any already staged changes, inspect relevant untracked files, and check `git log --oneline -10` for recent commit wording.
2. Stage only the intended files. Leave unrelated changes alone and never stage secrets. If unrelated changes are already staged, ask how to handle them before proceeding. Review `git diff --cached` before committing. If there are no intended changes, report that and stop.
3. Use exactly one prefix and a concise, imperative description in the format `<type>: <description>`:
   - `feat: add a league filter` for new functionality.
   - `fix: handle missing match scores` for a bug fix.
   - `refactor: simplify fixture mapping` for a structural change that preserves behavior.
4. Run `git commit -m "<type>: <description>"` without bypassing hooks. After it succeeds, run `git status` and report the commit hash, subject, and any remaining changes. Push only if separately requested.
