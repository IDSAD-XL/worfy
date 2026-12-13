# 12 — Stop во время tool-а — прерванный turn

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M8

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` `mapResult` (`src/shared/vendors/claude/events.ts:374`) переводит сообщение `result` Claude
Agent SDK в событие модели worfy. Turn, остановленный кнопкой Stop, кончается одной из двух причин:
`aborted_streaming` (остановлен, пока модель писала ответ) или `aborted_tools` (пока работал tool). `:397` —
`interrupted: m.terminal_reason === 'aborted_streaming' || m.terminal_reason === 'aborted_tools'`.

Выживший mutant: убрано `|| m.terminal_reason === 'aborted_tools'`. Test-ы остаются зелёными: записанные сообщения SDK
(`test/fixtures/sdk-messages/`) и fixture-ы agent-scripts содержат только `aborted_streaming`. С таким кодом Stop во
время работы tool-а (например, долгой команды Bash) показан как ошибка turn-а, а не как прерванный turn, и
оповещение об ошибке зовёт человека разбираться в том, что он сам остановил.

## Что делаем

Добавить test в `test/unit/claude-events.test.ts`, в блок `the Claude translation of SDK messages` (`:24`):
`sdkMessageToEvents` над сообщением `result` с `is_error: true`, `subtype: 'error_during_execution'` и
`terminal_reason: 'aborted_tools'` → событие `result` с `interrupted: true` и `terminalReason: 'aborted_tools'`; то же
с `aborted_streaming` → `interrupted: true`; с другой причиной → `interrupted: false`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/claude-events.test.ts`: с mutant-ом «убрать `|| m.terminal_reason === 'aborted_tools'`»
      (`src/shared/vendors/claude/events.ts:397`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/claude-events.test.ts`), снимает
      mutant (`git checkout -- src/shared/vendors/claude/events.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-events.test.ts` exit 1 with the mutant without the aborted_tools check (events.ts:397), exit 0 without it · mac - · a7563d69f022591939f256f524c439faa9cacd4f
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-events.test.ts` exit 0, 46 tests; diff adds one describe block only · mac - · a7563d69f022591939f256f524c439faa9cacd4f
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/claude-events.test.ts` — критерии 1 и 2 (extend: блок `the Claude translation of SDK messages`, `:24`)

## Где в коде

- `src/shared/vendors/claude/events.ts` — `mapResult` (`:374`), `interrupted` (`:397`).
- `test/unit/claude-events.test.ts` — импорт `sdkMessageToEvents` (`:12`), блок `the Claude translation of SDK messages` (`:24`).

## Итог

- Новый блок test-ов `test/unit/claude-events.test.ts:76` («a turn stopped by Stop is interrupted, whatever it was
  doing»): `sdkMessageToEvents` над сообщением `result` с `is_error: true`, `subtype: 'error_during_execution'` и
  тремя причинами. `aborted_tools` и `aborted_streaming` дают событие `result` с `interrupted: true`, `model_error` —
  с `interrupted: false`; `terminalReason` в событии равен причине, событие проходит схему модели `agentEvent`.
- Код верен и сейчас: test без mutant-а зелёный (exit 0), код не менялся.
- Mutant «убрать `|| m.terminal_reason === 'aborted_tools'`» (`src/shared/vendors/claude/events.ts:397`) — test
  красный, exit 1: красный только случай `aborted_tools`.
- Mutant «`interrupted: m.is_error`» (`:397`) — exit 1: красные случай `model_error` и прежний test записи
  `no-login.jsonl`.
- Существующие test-ы не менялись: новый блок стоит отдельно, перед test-ом `leaves only the model …`.
