# 08 — Agent turn: ожидание другого вызова и отметки тишины живого turn-а

Type: task
Status: done 2026-12-13T05:02Z
PR: #2916
Branch: mutation-2026-12-13-08
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M5 и M6

Кто: агент. Глубина review — `low`.

## Что происходит

На базовом коммите `9bd6ece6f` модель turn-а агента (`src/shared/agent-turn/`) считает, сколько вызов ждал человека,
и где агент молчал:

- `src/shared/agent-turn/time.ts:44` — `waitedIn`: «Waited for you» одного вызова. `:49` — ожидание чужого вызова
  (`wait.toolUseId !== call.id`) пропускается.
- `src/shared/agent-turn/model.ts:231` — `agentTurns`. `:234` — Session живая, если в событиях есть `init` или
  `result`. `:431` — отметки тишины из пауз файла (`fileQuiet`, паузы от 10 минут, `QUIET_MARK_MS` в
  `src/shared/agent/quiet.ts:19`) ставятся только turn-у не живой Session, где не было событий `quiet` (`toldQuiet`).

Выжившие mutant-ы, test-ы с ними зелёные:

- M5: проверка `:49` снята. Вызов показывает «Waited for you» с ожиданием другого вызова того же turn-а.
- M6: без `!live` (`:431`) живой turn получает отметки тишины из пауз файла journal-а, которых живая разметка не
  ставила бы.

## Что делаем

1. В `test/unit/agent-turn-time.test.ts` рядом с test-ами `waitedIn` (`:112`): `waitedIn` вызова `c1` с ожиданием,
   которое перекрывает вызов, но имеет `toolUseId: 'c2'`, даёт 0.
2. В `test/unit/agent-turn-model.test.ts`: живые события (с `init` или `result`), journal без событий `quiet`, пауза
   внутри turn-а больше 10 минут — в turn-е нет отметок тишины.

Если test-ы покажут, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test 1: с mutant-ом M5 (проверка `toolUseId` снята, `src/shared/agent-turn/time.ts:49`) он красный, без mutant-а —
      зелёный. Test 2: с mutant-ом M6 (`!live` снят, `src/shared/agent-turn/model.ts:431`) он красный, без mutant-а —
      зелёный. Исполнитель ставит каждый mutant отдельно в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/agent-turn-time.test.ts test/unit/agent-turn-model.test.ts`),
      снимает mutant (`git checkout`) и записывает оба exit code каждого как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-turn-time.test.ts test/unit/agent-turn-model.test.ts` exit 1 with M5 (toolUseId check of waitedIn removed), exit 1 with M6 (!live removed before fileQuiet), exit 0 with neither · mac - · d9f52c27e8dc82b49aca978cd552e0fb8bf4dff6
  - evidence: review pass · PR #2916 · - - · 6a0845f9a5070ab0da6af2e4bbd967d09adafcdf
- [ ] Ни один существующий test не изменён; остальные test-ы обоих файлов зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-turn-model.test.ts test/unit/sequence-live-script.test.ts test/contract/transcript-parse.test.ts test/unit/agent-turn-time.test.ts test/contract/agent-turn-run-history.test.ts test/contract/agent-turn-read.test.ts` exit 0 (102 tests, git diff shows only added tests) · mac - · d9f52c27e8dc82b49aca978cd552e0fb8bf4dff6
  - evidence: review pass · PR #2916 · - - · 6a0845f9a5070ab0da6af2e4bbd967d09adafcdf
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058260421/job/150905479304 · ci - · 6a0845f9a5070ab0da6af2e4bbd967d09adafcdf

## Тесты

- `test/unit/agent-turn-time.test.ts` — критерий 1 (extend: test-ы `waitedIn`, `:112`)
- `test/unit/agent-turn-model.test.ts` — критерий 1 (extend)

## Где в коде

- `src/shared/agent-turn/time.ts` — `waitedIn` (`:44`), проверка вызова (`:49`).
- `src/shared/agent-turn/model.ts` — `agentTurns` (`:231`), `live` (`:234`), отметки тишины (`:431`).
- `test/unit/agent-turn-time.test.ts` — test-ы `waitedIn` (`:112`).
- `test/unit/agent-turn-model.test.ts`.

## Итог

- Только test-ы: код и так был верен, ни один test не красный без mutant-а.
- `test/unit/agent-turn-time.test.ts:116` — ожидание с `toolUseId: 'c2'` внутри вызова `c1` даёт `waitedIn` 0, у
  законченного вызова и у вызова, который ещё идёт (`now`). С mutant-ом M5 (снята проверка `toolUseId` в
  `src/shared/agent-turn/time.ts:49`) — exit 1, без него — exit 0.
- `test/unit/agent-turn-model.test.ts:344` — живой turn (`init` и `result`), journal без событий `quiet`, пауза 11 минут
  между записями: отметок тишины нет. Те же события без `init` и `result` (как из файла) с тем же journal-ом дают
  отметку — так test показывает, что дело именно в `live`. С mutant-ом M6 (`!live` снят в
  `src/shared/agent-turn/model.ts:431`) — exit 1, без него — exit 0.
- Существующие test-ы не менялись; все test-ы модулей `agent-turn/model` и `agent-turn/time` (6 файлов, 102 test-а) —
  exit 0.
