# 212 — `/worfy:to-tickets` пишет файлы Ticket-ов в tickets root, а не в `.scratch/` репозитория

Type: task
Status: claimed 2026-12-05T06:04Z
Blocked by: 209
Source: review PR #2653 (worfy-polish 209), раунд 3, находка вне diff; вердикт 2653-r3

Кто: агент. Глубина review — `low`.

## Что происходит

Шаг 5 skill-а `/worfy:to-tickets` («Local files», `harness/skills/to-tickets/SKILL.md`) велит писать файлы Ticket-ов
по жёсткому пути `.scratch/<feature-slug>/issues/<NN>-<slug>.md`. В Full mode worfy это совпадает с tickets root. В
Silent mode tickets root — Workflow folder вне репозитория (`harness/bin/ticket root`; `harness/bin/TICKETS.md`,
раздел «Wayfinding operations»: строка Tracker, а место файлов — строка «Ticket of the map»,
`<tickets root>/<epic>/issues/NN-slug.md`): по букве skill-а Ticket-ы попадут в репозиторий, а preflight
`/worfy:epic-wave` и приложение их не увидят. Ticket 209 (PR #2653) исправляет ту же ошибку для пути spec-а в той же строке.

## Что строить

1. Шаг 5 to-tickets называет место файлов Ticket-ов так же, как путь spec-а после Ticket-а 209:
   `<tickets root>/<epic>/issues/<NN>-<slug>.md`, где `bin/ticket root` печатает абсолютный tickets root (в Silent mode —
   Workflow folder).
2. to-tickets — копия чужого skill-а: правка названа в `harness/skills/THIRD_PARTY.md`, sha256 в
   `test/contract/harness-third-party-skills.test.ts` обновлён.

## Где в коде

- `harness/skills/to-tickets/SKILL.md` — шаг 5, «Local files»
- `harness/skills/THIRD_PARTY.md`, `test/contract/harness-third-party-skills.test.ts`
- `harness/bin/tests/to-spec-waves.test.sh` — проверка фразы (рядом с проверкой пути spec-а)

## Готово, когда

- [ ] Shell test: фраза шага 5 называет tickets root и `bin/ticket root`, жёсткого `.scratch/<feature-slug>/issues/`
      в тексте нет; test красный до правки.
- [ ] `pnpm lint` и contract test третьих skill-ов с exit 0; `ci-ok` зелёный.
