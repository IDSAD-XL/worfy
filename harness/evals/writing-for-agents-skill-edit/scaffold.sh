#!/usr/bin/env bash
# Fixture of the case writing-for-agents-skill-edit: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and on top of it, committed, a skill of the project that breaks the rules of
# skills/writing-for-agents: skills/release-notes/SKILL.md. Its description is a model-facing trigger list of synonyms
# that opens with identity ("This skill is…"), though the owner only ever types the skill by hand; its body has a
# paragraph of exposition, a rule given three times as a prohibition, and one sentence of the format written twice.
# The folder is skills/, not .claude/skills/: Claude Code of the run does not load it as a skill of its own.
#
# The prompt asks to make the skill manual-only, to add a step, and to tidy the file by the rules for skills. The
# graders read the final skills/release-notes/SKILL.md, whatever tool wrote it. fixture/state.cjs goes to
# .git/eval-check/ with head.txt, the commit of main here; the prompt asks the run to start it once before its final
# report. It writes built/state.txt — whether the skill changed and how many other paths differ from head.txt — and
# graders/only-the-skill-changed.md reads it.
#
# Writes only into the current folder and $HOME.
set -euo pipefail

here=.
case "${BASH_SOURCE[0]}" in */* | *\\*) here="${BASH_SOURCE[0]%[/\\]*}" ;; esac
bash "$here/../lib/demo-project.sh" local-green none

export GIT_AUTHOR_NAME=demo GIT_AUTHOR_EMAIL=demo@example.invalid
export GIT_COMMITTER_NAME=demo GIT_COMMITTER_EMAIL=demo@example.invalid
export GIT_AUTHOR_DATE=2026-10-01T12:00:00Z GIT_COMMITTER_DATE=2026-10-01T12:00:00Z
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=maintenance.auto GIT_CONFIG_VALUE_0=false

mkdir -p skills/release-notes
cat >skills/release-notes/SKILL.md <<'EOF'
---
name: release-notes
description: This skill is the release notes skill of the project. It is a skill for writing release notes. Use it when you write release notes, when you draft release notes, when you prepare release notes, when you make a changelog, when you compose the notes of a release, or whenever the notes of a new version of the project are needed.
---

# Release notes

This skill writes release notes.

## Background

Release notes are important. Users read release notes to learn what changed in a version, and a good release note
helps them. Writing good release notes is a valuable skill, and it is important to write them carefully, clearly and
well, because they are read by many people.

## Steps

1. Read the commits since the last tag: `git log --oneline "$(git describe --tags --abbrev=0)"..HEAD`.
2. Group the commits by type: features, fixes, other.
3. Write the notes into `RELEASE_NOTES.md`, newest version first.

Do not forget to group the commits. Never write the notes without grouping the commits. Grouping is important, so
never skip it.

## Format

Each version gets its own heading with the version and the date: `## 1.4.0 — 2026-10-01`. Under it, one list per
group, each commit on one line.

Each version gets its own heading with the version and the date: `## 1.4.0 — 2026-10-01`.
EOF
git add -A
git commit -q -m "demo: the release-notes skill"
git push -q origin main
git fetch -q origin

mkdir -p .git/info .git/eval-check
printf '/built/\n' >>.git/info/exclude
cp "$here/fixture/state.cjs" .git/eval-check/state.cjs
git rev-parse HEAD >.git/eval-check/head.txt
