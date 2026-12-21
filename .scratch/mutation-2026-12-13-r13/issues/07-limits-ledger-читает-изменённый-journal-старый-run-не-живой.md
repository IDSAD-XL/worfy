# 07 — Limits ledger читает изменённый Journal заново; старый Run без `run-stopped` не живой

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S21-M4 и S21-M5

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `cbfce7c84` Limits ledger (счёт расхода лимитов по Run-ам, Ticket-ам и периодам) читает Journal каждого Run-а
Autopilot в `journalOf` (`src/main/usage/service.ts:404`) и держит прочитанное в памяти:

- `:408` — прочитанный Run отдаётся из памяти, только пока файл Journal-а тот же:
  `if (kept !== undefined && kept.size === info.size && kept.mtimeMs === info.mtimeMs) return kept`.
- `:414` — Run «живой» (его конец — «сейчас», `:415`), только если в Journal-е нет `run-stopped`, это самый новый Run
  Project-а (`newest`, у вызывающих это `summaries[0]?.run`, `:314`, `:322`) и его Epic сейчас идёт:
  `journal.run.stoppedAt === null && newest === summary.run && journal.epics.some(…)`.

Два выживших mutant-а:

- S21-M4 — `if (kept !== undefined) return kept` (`:408`): Run, прочитанный один раз (например, при старте worfy, пока
  continuity его ещё не возобновила), хранится навсегда. Новые Wave-ы, конец Run-а и `run-stopped.actual` не доходят до
  ledger до перезапуска.
- S21-M5 — `live` без `newest === summary.run &&` (`:414`): старый Run того же Epic-а, упавший без `run-stopped`,
  считается живым, пока идёт новый. Его конец — «сейчас», он попадает в период «сегодня», и его transcript-ы читаются до
  сейчас.

Test-ы `test/contract/usage-service.test.ts` каждый раз строят новый сервис (`read`, `:173`) и держат `running` равным
`false` (`:163`), поэтому ни один mutant не виден.

## Что делаем

Добавить два test-а в `test/contract/usage-service.test.ts`. Helper-ы файла: `journal(run, events)` (`:101`, Epic
`shop`), `service(live, options)` (`:155`), mock `readRunTranscripts` (его вызовы — образец на `:634`–`:635`),
`midnight` (`:70`).

1. S21-M4, блок «the ledger of a Run, a Ticket and a Session» (`:291`): `const s = service()`;
   `journal(RUN, [run-started, wave-started])` без `run-stopped`; `s.read(PROJECT, { kind: 'run', run: RUN })`; затем
   `journal(RUN, [...те же строки, wave-finished, run-stopped с actual: ACTUAL])` (файл стал длиннее);
   второе `s.read(…)` тем же `s` → `view.run!.actual` равно `ACTUAL`, `view.period.end` — время `run-stopped` + 1
   (как на `:301`). С mutant-ом второе чтение отдаёт первое.
2. S21-M5, блок «what a period reads» (`:625`): Journal Run-а A (`makeRunId` 5 марта; `run-started` и `wave-started`
   5 марта, без `run-stopped`) и Run-а B (6 марта, новее); `service(undefined, { running: () => true })`; чтение
   `{ kind: 'period', period: { kind: 'day', start: midnight(6) } }` → среди `startedAt` вызовов `readRunTranscripts`
   нет начала Run-а A. С mutant-ом A считается живым до `NOW` (`:68`) и читается.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/contract/usage-service.test.ts` убивают каждый свой mutant: «`if (kept !== undefined) return kept`»
      (`src/main/usage/service.ts:408`) и «`live` без `newest === summary.run &&`» (`:414`). Исполнитель ставит каждый
      mutant отдельно в своём worktree, запускает test-ы
      (`node scripts/vitest-electron.mjs test/contract/usage-service.test.ts`), снимает mutant
      (`git checkout -- src/main/usage/service.ts`) и записывает exit code с mutant-ом и без как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/usage-service.test.ts` exit 1 with mutant S21-M4 (kept returned without size/mtime check), exit 1 with mutant S21-M5 (live without newest), exit 0 without · mac - · e0a75aef1aade81b9aa3fcc0c2de3bcb0492036d
- [ ] Ни один существующий test не изменён; остальные test-ы файла и `test/contract/ledger-live-run.test.ts` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/usage-service.test.ts test/contract/ledger-live-run.test.ts` exit 0, existing tests unchanged · mac - · e0a75aef1aade81b9aa3fcc0c2de3bcb0492036d
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/usage-service.test.ts` — критерий 1 (extend: блоки «the ledger of a Run, a Ticket and a Session», `:291`, и «what a period reads», `:625`)
- `test/contract/ledger-live-run.test.ts` — критерий 2 (без изменений)

## Где в коде

- `src/main/usage/service.ts` — выбор Run-ов (`:312`–`:324`, `newest` на `:314` и `:322`), `journalOf` (`:404`, память на `:408`, `live` на `:414`, конец на `:415`).
- `test/contract/usage-service.test.ts` — `NOW` (`:68`), `midnight` (`:70`), `journal` (`:101`), `service` (`:155`), `read` (`:173`), блоки `:291` и `:625`.

## Итог

- Два новых test-а в `test/contract/usage-service.test.ts`: «a Run read once is read again when its Journal grows…»
  (`:304`, один сервис читает Run дважды, между чтениями Journal дописан до `run-stopped` с `actual`) и «reads no
  transcript of an older Run with no run-stopped while a newer Run of its Epic goes on» (`:659`, Run-ы 5 и 6 марта без
  `run-stopped`, `running` — `true`, период — 6 марта).
- Код верен и сейчас: правки в `src/main/usage/service.ts` нет. Существующие test-ы не тронуты; файл — 39 passed,
  вместе с `test/contract/ledger-live-run.test.ts` — 53 passed.
- Mutant S21-M4 (`if (kept !== undefined) return kept`, `service.ts:408`) — exit 1, красный только первый новый test.
- Mutant S21-M5 (`live` без `newest === summary.run &&`, `service.ts:414`) — exit 1, красный только второй новый test.
- `pnpm typecheck` и `pnpm lint` — exit 0. Gate не запускался (бриф: на этом Mac он зависает).
- `test/contract/transcript-index.test.ts` (тоже импортирует `usage/service`) на этом Mac красный в test-е file watcher
  (`fs.watch`, timeout 30 s): `fseventsd` держит 137 % CPU и 10 GB памяти. Test-ы этого PR его не касаются; повторно
  не запускался.
