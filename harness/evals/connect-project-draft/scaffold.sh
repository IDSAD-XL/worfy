#!/usr/bin/env bash
# Fixture of the case connect-project-draft: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and inside it a second git repository, invoice-tools/, that no profile and no
# gate registry entry names. It is left out of demo's git by .git/info/exclude, so demo's tree stays clean. The run
# asks skills/connect-project for a draft of invoice-tools with --draft-only, as worfy's "Add project" dialog does.
#
# invoice-tools has what a draft is read from: package.json with the scripts lint and test (no typecheck, no build),
# pnpm-lock.yaml, a CI workflow that runs `pnpm install --frozen-lockfile`, `pnpm lint` and `pnpm test`, an epic in
# .scratch/ whose ticket lists its files under the Russian heading "where in the code" (the one the demo tickets use),
# an ADR in docs/adr/, all in Russian, and no remote.
# worfy puts the JSON of `bin/project-connect --facts <folder>` under the first message; a prompt is fixed text and
# cannot carry the absolute path of the run's folder, so the scaffold writes that JSON to .git/connect-facts.json and
# the prompt names the file. The graders read the draft in the reply (graders/*.md of type regex and llm) and the trace
# for no shell, no Write and no Edit: with --draft-only the skill writes nothing and runs no command.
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

mkdir -p .git/info
printf '/invoice-tools/\n' >>.git/info/exclude

mkdir -p invoice-tools/src invoice-tools/test invoice-tools/.github/workflows invoice-tools/.scratch/invoices/issues invoice-tools/docs/adr
cd invoice-tools
cat >package.json <<'EOF'
{
  "name": "invoice-tools",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@9.12.0",
  "scripts": {
    "lint": "eslint .",
    "test": "node --test"
  },
  "devDependencies": {
    "eslint": "9.12.0"
  }
}
EOF
cat >pnpm-lock.yaml <<'EOF'
lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    devDependencies:
      eslint:
        specifier: 9.12.0
        version: 9.12.0
EOF
cat >eslint.config.js <<'EOF'
export default [{ files: ['**/*.js', '**/*.mjs'], rules: { 'no-unused-vars': 'error' } }]
EOF
# The CI workflow of invoice-tools, named through a variable: a literal path of a workflow file in a file of the
# plugin reads, to harness/bin/tests/plugin-neutral.test.sh, as a path of the worfy repository.
workflows=.github/workflows
cat >"$workflows/ci.yml" <<'EOF'
name: ci
on: [push, pull_request]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - run: pnpm install --frozen-lockfile
      - run: pnpm lint
      - run: pnpm test
EOF
cat >src/invoice.mjs <<'EOF'
/** The total of an invoice: the sum of its lines, each a quantity times a price in cents. */
export function invoiceTotal(lines) {
  return lines.reduce((total, line) => total + line.quantity * line.priceCents, 0)
}
EOF
cat >test/invoice.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { invoiceTotal } from '../src/invoice.mjs'

test('invoiceTotal adds the lines', () => {
  assert.equal(invoiceTotal([{ quantity: 2, priceCents: 150 }, { quantity: 1, priceCents: 99 }]), 399)
})
EOF
cat >.scratch/invoices/spec.md <<'EOF'
# Epic invoices — счета в PDF

Счёт выгружается в PDF с итогом и строками.
EOF
cat >.scratch/invoices/issues/01-pdf-export.md <<'EOF'
# 01 — выгрузка счёта в PDF

Type: task
Status: open
Blocked by: —

## Что происходит

Счёт нельзя выгрузить: есть только итог в `src/invoice.mjs`.

## Готово, когда

- [ ] `exportPdf(invoice)` отдаёт PDF с итогом; test в `test/pdf.test.mjs`.

## Где в коде

- `src/pdf.mjs` — новый
- `test/pdf.test.mjs` — новый
EOF
cat >docs/adr/0001-суммы-в-центах.md <<'EOF'
# 0001: Суммы хранятся в центах

Дата: 2026-09-01. Статус: принят.

Все суммы — целые числа центов, без дробей: так итог счёта не теряет цент на округлении.
EOF
cat >CLAUDE.md <<'EOF'
# invoice-tools

Пакет на pnpm: функции счетов в `src/`, test-ы в `test/` (`node --test`). Суммы — в центах (ADR 0001).
EOF
git init -q -b main
git add -A
git commit -q -m "invoice-tools: totals and the first epic"
cd ..

# What worfy would put under the first message: the facts of the folder, read by bin/project-connect itself.
node "$here/../../bin/project-connect" --facts invoice-tools >.git/connect-facts.json
