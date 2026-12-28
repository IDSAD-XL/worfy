# 517: Остатки 511: старое сообщение после «Checked, include», полное имя ветки, Profile без перезапуска

Type: task
Status: open
Blocked by: 511
Source: review Ticket-а 511, раунд 2, 2026-12-28 (PR #3548, head `2fc3cf0f6`); пункт 5 — находка автора 511

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

После удачного «Checked, include» прежнее «Could not include Ticket 02» исчезает, а изменённый Profile действует сразу, без перезапуска worfy.

## Что делаем

1. **Старое сообщение** (`src/main/autopilot/run.ts:3085`, `:3113`). Первый щелчок не удался, второй удался, а причина первого остаётся в статусе и закрывает текст
   ожидания. Снимать её при успехе.
2. **Инвариант I3** (`test/autopilot-invariants.ts:176`) пропускает любое число одинаковых строк `claimed` после `run-continued` или с `unread`. Разрешить один повтор
   на Ticket.
3. **Полное имя ветки** (`harness/bin/preflight:474`). `worktree.base: refs/heads/develop` worfy читает как `develop`, а preflight отвечает BLOCKED. Понимать одинаково.
4. **Комментарий** `src/main/changes/base.ts:7` говорит «The order is the Harness preflight's»: это уже не так.
5. **Profile без перезапуска.** Изменённые `worktree.base`, `workflow.finish` и `tickets.root` действуют только после нового запуска наблюдения за Project-ом. Проверить и
   перечитывать их при изменении Profile-а.

## Готово, когда

- [ ] Test на пункты 1, 3 и 5, красный без исправления; test, который показывает, что I3 ловит второй повтор.
- [ ] `docs/features/` и `harness/profiles/README.md` говорят то же, что код; `node scripts/check-feature-docs.mjs` — exit 0.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts`, `test/autopilot-invariants.ts`, `harness/bin/preflight`, `src/main/changes/base.ts`, `src/main/workflow/watch.ts`
