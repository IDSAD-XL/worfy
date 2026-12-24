# 404 — Undo архива нескольких Session работает, когда одной из них уже нет

Type: task
Status: claimed 2026-12-24T18:56Z
Branch: worfy-polish/404
Blocked by: 395
Source: review 395 (2026-12-24): то же, что 395 исправил для движения группы

Кто: агент. Глубина review — `low`.

## Что происходит

Человек архивировал несколько Session вместе. Одна из них с тех пор исчезла (её убрал агент, другое окно или уборка). Undo и redo отказывают целиком: `archive` и `restore` в
`src/renderer/canvas/history.ts` ведут себя так, как `moveMany` до тикета 395. Toast отказа называет Node его id, а не названием.

## Что делаем

- Undo и redo `archive` и `restore` действуют на те Session, которые есть, как `moveMany` после 395. Не осталось ни одной — шаг уходит из истории с toast-ом.
- Toast называет Session её названием; если его нет, говорит «a Node that is gone», без id.

## Готово, когда

- [ ] Test-ы на undo и redo обоих действий с одной исчезнувшей и со всеми исчезнувшими, красные без исправления.
- [ ] Прежние test-ы истории Canvas зелёные, mutant-ы красные. `docs/features/canvas.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/history.ts`
