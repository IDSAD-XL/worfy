# 05 — Последняя Stage Ticket-а не теряется в Ticket path

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r10/05
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S13-M3

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `2f3568507` `stagesOf` (`src/shared/flight-recorder/spans.ts:298`) делит отрезок Ticket-а на span-ы его
Stage (этапов pipeline: Implementing, CI, Agent review …). Stage, пройденная за нулевое время, span-а не получает —
кроме последней, на которой Ticket стоит сейчас:
`raws.filter((item, index) => item.until > item.start || index === raws.length - 1)` (`:454`). Последняя Stage
добавляется в `raws` на `:435`–`:451`, её `until` — `Math.max(ticket.until, openedAt)` (`:441`).

Выживший mutant S13-M3: условие `|| index === raws.length - 1` убрано. С mutant-ом последняя Stage, в которую Ticket
вошёл в самом конце своего отрезка, отбрасывается. Пример: остановленный Run обрезан по последнему событию
Ticket-а, и это событие перевело Ticket в новую Stage (открыт PR). Строка Flight Recorder тогда кончается прежней
Stage с отметкой ok, а Ticket path (`ticketPath`, `src/shared/flight-recorder/ticket-path.ts:445`) называет
прежнюю Stage `current` — человек видит Ticket ещё в Implementing, хотя PR уже открыт.

## Что делаем

Добавить test в `test/unit/ticket-path.test.ts`, блок «a Ticket of a manual Wave (no Run)» (`:265`). Хелперы файла:
`T` (`:15`), `claimed` (`:20`), `prOpened` (`:22`); `DEFAULT_PIPELINE` импортирован (`:13`).

1. `ticketPath({ ticket: 'e/01', events: [claimed('10:00'), prOpened('10:30')], pipeline: DEFAULT_PIPELINE, now: T('10:30') })`:
   последняя Stage, до которой Ticket дошёл (последняя в `stages` и последняя в `attempts`), — не `'implementing'`
   (с mutant-ом — `'implementing'`). Test проверяет точное значение: ту Stage, которую код без mutant-а даёт после
   `pr-opened` (исполнитель читает её из прогона и пишет в test как литерал).
2. Если путь через `ticketPath` с mutant-ом не краснеет, тот же сценарий идёт через Run: хелпер `runSpans` блока
   «the row of a Run’s Stage spans, round 1» (`:486`) и `stageRowOfTicket(ticket, spans).current` — не
   `'implementing'`.

Отчёт прогона предлагал `ticketPath(…).current`, но у `TicketPath` (`src/shared/flight-recorder/ticket-path.ts:110`)
поля `current` нет: оно есть только у `StageRow` (`:131`), который дают `stageRowOfSpans` и `stageRowOfTicket`
(`:437`). Поэтому пункты 1 и 2 проверяют `stages`/`attempts` или `StageRow.current`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/ticket-path.test.ts`: с mutant-ом
      «`raws.filter((item, index) => item.until > item.start || index === raws.length - 1)` →
      `raws.filter((item) => item.until > item.start)`» (`src/shared/flight-recorder/spans.ts:454`) красный, без
      mutant-а — зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/ticket-path.test.ts`), снимает mutant
      (`git checkout -- src/shared/flight-recorder/spans.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-path.test.ts` exit 1 with mutant S13-M3 at spans.ts:454 (new test red), exit 0 after git checkout (32 passed) · mac - · 0cf4804aa92a0afa9f5139a2f355a806ef655e21
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-path.test.ts` exit 0, 32 of 32; diff adds one test only · mac - · 0cf4804aa92a0afa9f5139a2f355a806ef655e21
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/ticket-path.test.ts` — пункты 1 и 2 «Что делаем» (extend: блок «a Ticket of a manual Wave (no Run)», `:265`; хелперы `:15`–`:22`; `runSpans`, `:486`)

## Где в коде

- `src/shared/flight-recorder/spans.ts` — `stagesOf` (`:298`), последняя Stage (`:435`–`:451`), фильтр span-ов (`:454`).
- `src/shared/flight-recorder/ticket-path.ts` — `TicketPath` (`:110`), `StageRow.current` (`:131`), `stageRowOfTicket` (`:437`), `ticketPath` (`:445`).
- `test/unit/ticket-path.test.ts` — хелперы (`:15`–`:22`), блок «a Ticket of a manual Wave (no Run)» (`:265`).

## Итог

- Код верен: новый test зелёный на текущем `spans.ts`, правки кода нет.
- Новый test в `test/unit/ticket-path.test.ts:310`, блок «a Ticket of a manual Wave (no Run)»: `claimed('10:00')`,
  `prOpened('10:30')`, `now` — `10:30`. Без CI-событий `pr-opened` переводит Ticket из Implementing сразу в Agent review
  (span прыжка покрывает и CI): `attempts` — `Implementing + CI` (10:00–10:30) и `Agent review` (с 10:30, `end` — `null`); последняя
  Stage в `stages` и в `attempts` — `'agent-review'`. Значение взято из прогона кода без mutant-а, как просит пункт 1.
- Mutant S13-M3 (`spans.ts:454`, фильтр без `|| index === raws.length - 1`): красный только новый test, exit 1;
  без mutant-а — 32 из 32, exit 0. Пункт 1 краснеет сам, поэтому запасной путь через `runSpans` и
  `stageRowOfTicket(…).current` (пункт 2) не понадобился.
- Ещё два mutant-а той же строки: `index === raws.length - 2` — красные новый test и test `:124`, exit 1;
  `index === 0` — красные 16 test-ов файла, exit 1.
- Существующие test-ы не тронуты.
