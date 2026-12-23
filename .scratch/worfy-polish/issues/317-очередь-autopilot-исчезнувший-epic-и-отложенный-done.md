# 317 — Очередь Autopilot-а: исчезнувший Epic не «done», отложенный done не останавливает очередь

Type: task
Status: done 2026-12-23T12:52Z
PR: #3325
Branch: worfy-polish/317
Blocked by: 315
Source: чтение Schedules и Autopilot на main `f936f05b8` агентом Orchestrator-а, 2026-12-23; test на fake agent, который это показывает, красный

Кто: агент. Глубина review — `low`.

## Что происходит

`epicOutcome` (`src/shared/autopilot/epic-queue.ts`) решает, что делать с Epic-ом, когда его Wave-ы кончились:

1. Папку Epic-а в очереди переименовали или удалили, пока шёл другой. Ticket-ов у него нет, `left.length === 0`, и journal
   пишет `epic-finished … done` без единой Wave.
2. Все Ticket-ы Epic-а merged, а их отметка done ждёт в docs queue `land` (запись задержана или flush не удался).
   `doneInCheckout` её не видит, run останавливается с `no-ready-wave`, следующий Epic не начинается. `cycle.ts` и
   `waves.ts` считают такие Ticket-ы сделанными.

## Готово, когда

- [ ] Unit test: у Epic-а нет ни одного Ticket-а в модели — исход не `done`; человек видит причину, следующий Epic начинается или нет — решение в «Итоге».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts test/contract/autopilot-queue.test.ts test/unit/autopilot-queue-line.test.ts test/unit/flight-recorder-journal.test.ts --repeats 9` exit 0 · mac - · 81716329777f1a373eb048c9d96c463ce5e128ff
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts test/contract/autopilot-queue.test.ts --repeats 9` exit 0 (a read without any Ticket passes no Epic) · mac - · 5db1d5383a6d50020d230782983c9ed91df1f1e5
- [ ] Unit test: Ticket-ы с отложенным done — следующий Epic начинается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts test/contract/autopilot-queue.test.ts --repeats 9` exit 0 · mac - · 81716329777f1a373eb048c9d96c463ce5e128ff
- [ ] Одно правило «сделан» на `cycle.ts`, `waves.ts` и `epic-queue.ts`, или в «Итоге» сказано, почему их два.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts test/unit/waves.test.ts test/unit/autopilot-cycle.test.ts` exit 0 · mac - · 81716329777f1a373eb048c9d96c463ce5e128ff
- [ ] Mutant-ы красные; `docs/features/autopilot.md` обновлена, английская и русская.
  - evidence: test-run pass · 11 mutants, each: `node scripts/vitest-electron.mjs` over the six test files of the queue, the ready Wave and Run history exit 1; `pnpm lint` exit 0 · mac - · 81716329777f1a373eb048c9d96c463ce5e128ff
  - evidence: test-run pass · 2 more mutants after the review, each: `node scripts/vitest-electron.mjs test/unit/epic-queue.test.ts test/contract/autopilot-queue.test.ts` exit 1 · mac - · 5db1d5383a6d50020d230782983c9ed91df1f1e5
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3314 · - - · 77b31097676f45155e7b1579a6c2e445718a1cf5

## Где в коде

- `src/shared/autopilot/epic-queue.ts` — `epicOutcome`, `doneInCheckout`
- `src/shared/autopilot/cycle.ts`, `src/shared/workflow/waves.ts` — `donePending`

## Итог

- Дефекты повторены до правки: 11 новых и изменённых test-ов красные.
- **Epic без Ticket-ов — не «done».** Решение: он пропускается с новым исходом `no-tickets`, и очередь идёт дальше, как мимо
  Epic-а, который ведёт другая Machine. ADR-0100 другого не требует. Причина — в journal (`epic-finished`), в tooltip строки run-а
  (`skipped: no Tickets found: was the Epic renamed or removed?`), в chip-е `No Tickets found` на рамке, если она ещё есть, и
  отметкой в Run history.
- Последний Epic очереди без Ticket-ов тоже получает `epic-finished` `no-tickets`; run останавливается с `no-ready-wave`.
- **Пустое чтение не доказывает, что Epic исчез** (review, раунд 1). `epic-status` на пропавшую или нечитаемую папку Ticket-ов
  отвечает пустым списком и exit 0. Поэтому очередь останавливается с `no-ready-wave`, если в модели нет Ticket-ов ни одного
  Epic-а или у её `source` есть `notice`: читали рабочую папку вместо main. Epic, чьи Ticket-ы в модели есть, решается как раньше.
- **Отложенный done не останавливает очередь.** Влитый Ticket, чья отметка done ждёт в docs queue `land`, для очереди сделан.
- **Правило одно:** `isDone` в `src/shared/workflow/waves.ts`. По нему решают готовая Wave, run по названным Ticket-ам (`cycle.ts`)
  и очередь (`epic-queue.ts`); test сверяет их ответы по всем состояниям Ticket-а.
- Новый исход или статус без своих слов, chip-а или решения об отметке в Run history — ошибка typecheck-а, а не молчаливое «done».
- Вне списка файлов, с разрешения Orchestrator-а: `src/shared/ipc/autopilot.ts` и `src/shared/flight-recorder/from-journal.ts`.
- Цена: Linked machine с прежней версией worfy не принимает состояние run-а со словом `no-tickets`; кончается её обновлением.
  Прежняя версия, читая такой journal, пропускает эту строку. Journal без нового слова читается как раньше.
- Проверка: 13 mutant-ов красные (2 из них — после review).
- Остаётся: Run, который ведёт worfy после перезапуска, по-прежнему ждёт решения человека, если его текущего или ещё не начатого
  Epic-а в Project-е больше нет: в строке состояния «The Project has no Epic …».
