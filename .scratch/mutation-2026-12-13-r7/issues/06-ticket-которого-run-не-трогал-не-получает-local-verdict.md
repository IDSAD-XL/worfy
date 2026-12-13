# 06 — Ticket, которого Run не трогал, не получает local verdict

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M3

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `1d8ef591b` Flight Recorder собирает Run view (`FlightRecorder.view`, `src/main/flight-recorder/service.ts:237`).
Для Ticket-ов без PR он читает local verdict — marks-файл и git (`readLocalVerdicts`,
`src/main/flight-recorder/local-verdicts.ts:96`, вызов на `service.ts:604`). Но только для Ticket-ов, над которыми Run
работал: `:594` — `worked` берёт из journal события `status` со статусом не `open`; `localTickets` (`:595`–`:601`)
отбирает Ticket-ы из `worked` без PR.

Выживший mutant: `&& event.state !== 'open'` убрано (`:594`). Test-ы остаются зелёными: в journal-ах test-ов
`test/contract/flight-recorder-service.test.ts` у каждого Ticket-а есть статус, отличный от `open` (например,
`claimed` в `queueRun`, `:197`). С таким кодом Ticket, который Run только поставил в очередь и не трогал, получает в Run
view local verdict из marks-файла и git или строку потери.

## Что делаем

Добавить test в `test/contract/flight-recorder-service.test.ts`, в блок `a Run over a queue …` (`:195`) или рядом, по
образцу test-а `the Ticket of the second Epic without a PR reads its own marks file, beta-01` (`:235`): Silent mode
(`profileOf({ mode: 'silent' })`, `:63`), `git: noGit` (`:66`), оба marks-файла (`markFilePath`, alpha/01 и beta/01)
битые, `console.warn` под spy. Journal: у alpha/01 `ticket-status` `claimed`, у beta/01 — только `ticket-status`
`open`. `recorder.view` → warning называет marks-файл alpha/01 и не называет marks-файл beta/01.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/flight-recorder-service.test.ts`: с mutant-ом «убрано `&& event.state !== 'open'`»
      (`src/main/flight-recorder/service.ts:594`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/flight-recorder-service.test.ts`),
      снимает mutant (`git checkout -- src/main/flight-recorder/service.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/flight-recorder-service.test.ts` exit 1 with mutant M3 (state open guard removed at service.ts worked), exit 0 without it · mac - · fd628e0b38f6bc1eeb8689713c45115ee0019d5e
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/flight-recorder-service.test.ts` exit 0 (27 passed, 2 skipped; diff adds one test, changes none) · mac - · fd628e0b38f6bc1eeb8689713c45115ee0019d5e
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/flight-recorder-service.test.ts` — критерий 1 (extend: блок `a Run over a queue …`, `:195`; образец `:235`)

## Где в коде

- `src/main/flight-recorder/service.ts` — `view` (`:237`), Ticket-ы в работе (`:594`), `localTickets` (`:595`), вызов `readLocalVerdicts` (`:604`).
- `src/main/flight-recorder/local-verdicts.ts` — `readLocalVerdicts` (`:96`).
- `test/contract/flight-recorder-service.test.ts` — `profileOf` (`:63`), `noGit` (`:66`), блок очереди (`:195`), test marks-файла (`:235`).

## Итог

- Добавлен test `a Ticket the Run only queued (status open, never worked) reads no marks file: only alpha-01 is read`
  в `test/contract/flight-recorder-service.test.ts:257`, в блоке `a Run over a queue …`. Journal свой (не `queueRun`):
  alpha/01 `claimed`, beta/01 — только `open`; Silent mode, `noGit`, оба marks-файла битые, `console.warn` под spy.
  Test требует warning о marks-файле alpha/01 и ни одного о marks-файле beta/01.
- Mutant M3 «убрано `&& event.state !== 'open'`» (`src/main/flight-recorder/service.ts:594`) — exit 1 (падает только
  новый test); без mutant-а — exit 0 (27 прошли, 2 пропущены). Второй mutant «убрано `worked.has(ticket) &&`»
  (`service.ts:600`) — тоже exit 1.
- Код не менялся: test показал, что код и сейчас верен. Существующие test-ы не тронуты.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. Gate не запускался (на этом Mac он зависает); `ci-ok` — за
  Orchestrator-ом.
