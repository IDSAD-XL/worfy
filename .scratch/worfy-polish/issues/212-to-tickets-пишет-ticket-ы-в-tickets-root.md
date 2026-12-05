# 212 — `/worfy:to-tickets` пишет файлы Ticket-ов в tickets root, а не в `.scratch/` репозитория

Type: task
Status: done 2026-12-05T09:14Z
PR: #2663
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
  - evidence: test-run pass · `bash harness/bin/tests/to-spec-waves.test.sh` exit 0 (red before the edit: 2 failed) · mac - · 43414cfdd87ecd97a7982b70f4039ad98323dd12
  - evidence: review pass · PR #2663 · - - · 5ee55664adc8c5bd2a82ddedfd5c63df5006080f
- [ ] `pnpm lint` и contract test третьих skill-ов с exit 0; `ci-ok` зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-third-party-skills.test.ts` exit 0; `pnpm lint` exit 0 · mac - · 43414cfdd87ecd97a7982b70f4039ad98323dd12
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47487942885/job/145577983448 · ci - · 5ee55664adc8c5bd2a82ddedfd5c63df5006080f

## Итог

Шаг 5 `/worfy:to-tickets` («Local files») теперь пишет файлы Ticket-ов в `<tickets root>/<epic>/issues/<NN>-<slug>.md`,
а не в жёсткий `.scratch/<feature-slug>/issues/`. Пояснение «`bin/ticket root` печатает абсолютный tickets root; в Silent
mode — Workflow folder» стоит при первом упоминании tickets root в шаге, то есть у пути файлов Ticket-ов; путь spec-а
в той же строке ссылается на тот же root уже без повтора пояснения. Место файлов совпадает со строкой «Ticket of the map»
`bin/TICKETS.md`.

`to-tickets` — копия skill-а Matt Pocock: правка названа в `harness/skills/THIRD_PARTY.md` (вводный абзац, отдельный пункт
списка правок, строка 62 таблицы), sha256 файла в `EDITED` contract test-а обновлён.

`harness/bin/tests/to-spec-waves.test.sh` получил три проверки: фраза «write one file per ticket under
`<tickets root>/<epic>/issues/<NN>-<slug>.md`»; в тексте нет `.scratch/<feature-slug>/issues/`; строка «Ticket of the map»
`bin/TICKETS.md` по-прежнему называет этот путь. До правки skill-а — exit 1 (2 красных), после — exit 0 (42).

Выбор, о котором Ticket молчит: заполнитель `<epic>` вместо upstream-ового `<feature-slug>` — так же, как в пути spec-а
и в `bin/TICKETS.md`. Комментарий в test-е не называет номер Ticket-а: `plugin-neutral.test.sh` запрещает номера
Ticket-ов worfy в `harness/`.
