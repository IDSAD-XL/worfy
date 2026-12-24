# 373 — Schedules: run на Codex тоже ждёт Allow перед любой записью на GitHub

Type: task
Status: claimed 2026-12-24T02:04Z
Branch: worfy-polish/373
Blocked by: 369
Source: отчёт агента и review тикета 369, 2026-12-24

Кто: агент. Глубина review — `medium`.

## Что происходит

На Claude Code после 369 любая запись run-а на GitHub ждёт Allow. На Codex guard Harness-а останавливает только `git push` и `gh pr create`: `gh pr comment`,
`gh pr review`, `gh pr merge` и пишущий `gh api` уходят сами.

## Что делаем

- Guard run-а на Codex судит команду тем же правилом, что `scheduledRunCommand`: одно правило, а не вторая копия, или копия с test-ом, который держит их равными.
- Чтение идёт без вопроса. Отказ и ожидание — как у push-а на Codex сейчас.
- Остаток review тикета 369 (`src/main/agent/product-guard.ts`):
  - Много незакрытых `((` читаются за квадратичное время, и main process стоит (117 KB — 16 с): `arithmeticEnd`, дошедший до конца текста, больше в этом тексте не вызывается.
  - Mutation не проходит как чтение: `\"""` внутри block string, незакавыченный `$` после query, `query=$'…\n…'`. Первые два до 369 ждали Allow.
  - `cmd /c git commit -m "… gh pr merge 1"` не ждёт: при склейке слов кавычки сохраняются.

## Готово, когда

- [ ] Test: общий список команд даёт на Codex и на Claude Code один ответ.
- [ ] Test: comment, review, merge и пишущий `gh api` ждут Allow; чтение идёт.
- [ ] Test: остаток review тикета 369 — время на незакрытых `((`, три формы mutation, `cmd /c` с текстом в кавычках, сдвиг `<<` внутри `((…))`, предел глубины незакрытых `$(`.
- [ ] `docs/features/schedules.md` говорит то же. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/hooks/` (guard run-а на Codex), `src/main/agent/product-guard.ts`, `src/main/schedules/approval.ts`
