# 15: Codex — отказ push и `gh pr create` scheduled run-а в hook guard Harness-а

Type: task
Status: done 2026-12-04T17:18Z
PR: #2593
Blocked by: 06
Source: решение владельца 2026-12-03 — вариант (г) [ADR-0118](../../../docs/adr/0118-schedules.md), «Как держится Q1
spec-а»: на Claude Code hook ждёт человека, на Codex — отказ

Кто: агент. Глубина ревью — `medium`.

До старта: trail этого Ticket-а получает файлы guard-а отдельным docs PR-ом с отметкой `owner` (кнопка «Allow verification
change»): guard — путь проверок, без такой записи его Subagent-у править нельзя, и `land` PR не вольёт.

## Что происходит

- unattended Codex идёт в Full access: запросов нет, Approval policy push не видит. Hook guard Harness-а на Codex работает,
  но `WORFY_UNATTENDED` стоит и у Autopilot-а, которому push нужен.
- Ticket 06 ставит run-у свой признак `WORFY_SCHEDULED_RUN`.

## Что строить

- Guard Harness-а при `WORFY_SCHEDULED_RUN` на Codex отказывает `git push` и `gh pr create` с причиной «A scheduled run does
  not push: it waits for a person». Узнаёт команды тем же разбором, что и нынешние правила push. На Claude Code этого
  отказа нет: там ждёт hook worfy.
- Фраза на feature page guard-а: на Codex push из scheduled run-а — отказ, без Harness его не держит ничто.

## Где в коде

- `docs/features/skills-agents-and-hooks.md` и `docs/features/ru/skills-agents-and-hooks.md`
- `.scratch/worfy-schedules/issues/15-codex-отказ-push-в-guard.md`
- `.scratch/worfy-schedules/stories/15-codex-отказ-push-в-guard.md`
- `harness/hooks/guard.mjs` — правило push в `mergeSection` (путь проверок: эта строка trail-а вливается с отметкой `owner`)
- `harness/hooks/tests/guard-merge.test.sh` — test-ы правил push на Codex

## Готово, когда

- [ ] Codex и `WORFY_SCHEDULED_RUN` — отказ push и `gh pr create`; Autopilot на Codex и Claude Code — как раньше. Test-ы,
      красные до правки.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 (264 passed; 9 new deny cases red before the guard change) · mac - · 827f12dd053377bffa9edbbd0866151cab261f66
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 (267 passed; round 2: gh -R/--repo before pr and WORFY_SCHEDULED_RUN=true cases, red against their mutants) · mac - · 9948a23e9224477c2595fa086a84f2c2e5b13895
  - evidence: review pass · PR #2593 · - - · b77510a446158e89528aa65c12f22d76cca812f1
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, Windows job-ы guard прошли.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47356915691/job/145131745204 · ci - · b77510a446158e89528aa65c12f22d76cca812f1

## Итог

`harness/hooks/guard.mjs`, раздел 6 (`mergeSection`): `scheduledCodex` — Codex и `WORFY_SCHEDULED_RUN=1`. Тогда каждый
`git push`, который узнаёт прежний `gitPush`, и `gh pr create` (`ghCreatesPr`) получают отказ `refuseScheduled` с
правилом `scheduled-push` и причиной «A scheduled run does not push: it waits for a person». Отказ идёт до прежних
правил push и merge. Без Codex или без признака ничего не меняется: Autopilot (`WORFY_UNATTENDED`) на Codex и Claude
Code делает push как раньше, `push-main` у него держится. Новый id правила — в заголовке `guard.mjs`.

`harness/hooks/tests/guard-merge.test.sh` — 23 новых случая; 9 случаев отказа были красными до правки (255 passed,
9 failed), после — 264 passed. Девять mutant-ов guard-а (без проверки Codex, без проверки признака, признак как
«задан», признак как «не пустой и не `0`», без alias `new`, без пропуска значения `-R`/`--repo`, без отказа push, без
отказа `gh pr create`, признак Autopilot-а вместо своего) — каждый роняет хотя бы один test. Второй раунд review:
случаи `gh -R acme/shop pr create` и `gh --repo acme/shop pr new` (флаг до `pr`) и `WORFY_SCHEDULED_RUN=true` — allow;
красные против своих mutant-ов, зелёные на коде, 267 passed. Feature page `skills-agents-and-hooks.md` и её перевод — абзац о scheduled run на Codex.

Решено по ходу, где Ticket молчит:

- **В любой папке:** отказ не ждёт Profile-а Project-а, как прочие правила push, — scheduled run не делает push нигде.
- **`gh pr new`** — alias `gh pr create` у gh, отказ и ему.
- **Признак — ровно `WORFY_SCHEDULED_RUN=1`**, как ставит его Ticket 06; `0` или пусто — признака нет.
- **Только `git push` и `gh pr create`:** запись PR через `gh api …/pulls` и скрипт, который сам зовёт git, проходят —
  guard лексический, как и прежние правила.
- **Сбой разбора:** прежний fail-closed раздела 6 ловит `git … push`, а `gh pr create` после сбоя проходит; не
  расширялся.
- **Слова Run history** для `scheduled-push` в `src/shared/autopilot/guard-deny.ts` не добавлены (вне trail-а): блок
  Guard покажет сам id.
