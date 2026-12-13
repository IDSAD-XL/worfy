# 08 — Agent turn: ожидание другого вызова и отметки тишины живого turn-а

Type: task
Status: claimed 2026-12-13T01:12Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы обоих файлов зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/agent-turn-time.test.ts` — критерий 1 (extend: test-ы `waitedIn`, `:112`)
- `test/unit/agent-turn-model.test.ts` — критерий 1 (extend)

## Где в коде

- `src/shared/agent-turn/time.ts` — `waitedIn` (`:44`), проверка вызова (`:49`).
- `src/shared/agent-turn/model.ts` — `agentTurns` (`:231`), `live` (`:234`), отметки тишины (`:431`).
- `test/unit/agent-turn-time.test.ts` — test-ы `waitedIn` (`:112`).
- `test/unit/agent-turn-model.test.ts`.
