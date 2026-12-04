# 15: Codex — отказ push и `gh pr create` scheduled run-а в hook guard Harness-а

Type: task
Status: claimed 2026-12-04T13:55Z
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
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, Windows job-ы guard прошли.
