# 574: Tabs, sidebar и Settings: мелочи после 552, 553, 555 и 536

Type: task
Status: open
Blocked by: 536, 552, 553, 555
Source: review этих Ticket-ов, находки уровня low, 2026-12-28

Кто: агент. Глубина review — `low`.

## Что делаем

1. Node показанной Session ушёл, пока курсор стоял в её поле: фокус переходит в поле соседнего tab-а.
2. Текст в поле Rename у Vendor-а не теряется молча при уходе из раздела (`src/renderer/settings/VendorsSection.tsx:258`).
3. Demo: папка, удалённая руками вместе с Project-ом на экране, и возврат после неудачного запуска спрашивают о несохранённом, как любой переход (`demo.ts`, `forget`, `:421`).
4. ⌘Z после Remove возвращает тот же Node, а не второй (`src/renderer/canvas/history.ts:802`).
5. Test-ы: `isLeaving` и `waits` у «New session» (`src/renderer/session/new-session.ts:26`), `agentId` в `session-tabs.ts:170`. `palette-commands.test.tsx:687,914` зелёный с `--repeats 9`.

## Готово, когда

- [ ] Пункты 1–5: test на каждый, красный без исправления.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/`, `src/renderer/settings/VendorsSection.tsx`, `src/renderer/canvas/history.ts`, `src/main/getting-started/demo.ts`
