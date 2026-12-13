# 07 — Start now не отдаёт сообщения человека из очереди в Session Autopilot-а

Type: task
Status: claimed 2026-12-13T04:10Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M9

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `76a5016f1` Start now (кнопка, которая отдаёт Orchestrator Autopilot-у сразу, даже если он занят) работает
так:

- `src/main/autopilot/run.ts:1609` — run зовёт `takeNow` Orchestrator-ов.
- `src/main/agent/orchestrator.ts:543` — `takeNow` останавливает Session человека, откладывает её очередь сообщений
  (`keep`, `:572`; вызов на `:560`) и перезапускает Orchestrator без человека (`relaunch`, `:952`).
- `:959` — `relaunch` добавляет отложенные сообщения в очередь новой Session, первыми и на паузе, только когда Session
  снова для человека (`!launch.unattended`).

Выживший mutant: убрано `!launch.unattended` (`:959`). Test-ы остаются зелёными: test
(`test/contract/autopilot-background.test.ts:1009`) проверяет, что сообщение вернулось к человеку и не было отправлено,
но не смотрит очередь Session Autopilot-а. С таким кодом сообщения человека уходят в очередь Session без человека: на
паузе они не отправляются, а при возврате переезжают обратно, поэтому test этого не видит. Но пока идёт run, сообщения
человека лежат в очереди Session Autopilot-а и уйдут агенту run-а, если эту очередь снимут с паузы («Send queued»).

## Что делаем

Добавить test в `test/contract/autopilot-background.test.ts`, рядом с `:1009`: у человека в очереди есть сообщение,
Start now (`h.autopilot.startNow`), run идёт. Ожидается: `queued().items` у Session без человека (`unattended: true`)
пустой; после возврата Orchestrator-а сообщение снова в очереди Session человека, на паузе.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/autopilot-background.test.ts`: с mutant-ом «убрать `!launch.unattended`»
      (`src/main/agent/orchestrator.ts:959`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/autopilot-background.test.ts`),
      снимает mutant (`git checkout`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/autopilot-background.test.ts` — критерии 1 и 2 (extend: рядом с test-ом Start now, `:1009`)

## Где в коде

- `src/main/agent/orchestrator.ts` — `takeNow` (`:543`), вызов `keep` (`:560`), `keep` (`:572`), `relaunch` (`:952`), условие возврата очереди (`:959`).
- `src/main/autopilot/run.ts` — вызов `takeNow` из Start now (`:1609`).
- `test/contract/autopilot-background.test.ts` — test Start now (`:1009`).
