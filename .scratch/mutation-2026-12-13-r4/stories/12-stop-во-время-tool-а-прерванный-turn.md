# Code story — mutation-2026-12-13-r4 12: Stop во время tool-а — прерванный turn

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

`mapResult` переводит сообщение `result` Claude Agent SDK в событие `result` модели worfy. Turn, остановленный кнопкой
Stop, кончается причиной `aborted_streaming` (модель писала ответ) или `aborted_tools` (работал tool). Записанные
сообщения SDK содержат только `aborted_streaming`, поэтому mutant «убрать `|| m.terminal_reason === 'aborted_tools'`»
оставался зелёным. С ним Stop во время долгой команды Bash показан как ошибка turn-а, а не как прерванный turn.

- Требование: [Что происходит](../issues/12-stop-во-время-tool-а-прерванный-turn.md#что-происходит)

## 2. Строка, которую test держит

Code: `src/shared/vendors/claude/events.ts:395-397` · key lines: 397

```ts
      // An interrupted turn ends with one of these reasons (ticket 06: aborted_streaming after
      // interrupt() on the first delta; aborted_tools when a tool was running).
      interrupted: m.terminal_reason === 'aborted_streaming' || m.terminal_reason === 'aborted_tools',
```

- Что делает: событие `result` получает `interrupted: true` ровно при двух причинах конца turn-а; любая другая причина
  или её отсутствие — `false`.
- Почему здесь: Ticket называет эту строку (`:397`); список из двух причин записан в комментарии над ней.
- Без него: строка не менялась, PR её только проверяет; без второй половины Stop во время tool-а даёт ошибку turn-а.
- Требование: [Что происходит](../issues/12-stop-во-время-tool-а-прерванный-turn.md#что-происходит)
- Риски и пробелы test-ов: остальные причины SDK (`max_turns`, `hook_stopped` и другие) отдельно не проверены; test
  берёт одну, `model_error`.

## 3. Test: три причины конца turn-а

Code: `test/unit/claude-events.test.ts:91-113` · key lines: 92, 93, 94, 109

```ts
    it.each([
      ['aborted_tools', true],
      ['aborted_streaming', true],
      ['model_error', false],
    ])('a result that ended with %s gives interrupted %s', (terminalReason, interrupted) => {
      const events = sdkMessageToEvents(stopped(terminalReason), AT)
      expect(events).toEqual([
        {
          type: 'result',
          subtype: 'error_during_execution',
          isError: true,
          error: 'error_during_execution',
          text: null,
          costUsd: 0.01,
          durationMs: 1200,
          numTurns: 2,
          usage: { inputTokens: 10, outputTokens: 20, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
          terminalReason,
          interrupted,
        },
      ])
      for (const event of events) expect(model.agentEvent.safeParse(event).success).toBe(true)
    })
```

- Что делает: строит сообщение `result` с `is_error: true` и `subtype: 'error_during_execution'`, как у остановленного
  turn-а, и для каждой причины сравнивает событие целиком; событие должно пройти схему модели `agentEvent`.
- Почему здесь: Ticket называет этот файл и блок `the Claude translation of SDK messages`.
- Без него: mutant «убрать `|| m.terminal_reason === 'aborted_tools'`» остаётся зелёным.
- Требование: [Готово, когда](../issues/12-stop-во-время-tool-а-прерванный-turn.md#готово-когда)
- Риски и пробелы test-ов: test проверяет перевод сообщения, но не то, что UI и оповещения читают `interrupted`; это
  держат другие test-ы.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/claude-events.test.ts` — exit 0 без mutant-а (46 test-ов).
- Mutant «убрать `|| m.terminal_reason === 'aborted_tools'`» (`events.ts:397`) — exit 1, красный случай
  `aborted_tools`.
- Mutant «`interrupted: m.is_error`» (`events.ts:397`) — exit 1, красные случай `model_error` и запись
  `no-login.jsonl`.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем в test-е случай `model_error`, если mutant ticket-а ломает только `aborted_tools`?
   Ответ: без него test держал бы лишь «эти две причины дают true»; код, который ставит `interrupted: true` на любую
   ошибку, тоже прошёл бы.
   Строки: `test/unit/claude-events.test.ts:94`
2. Почему записанные сообщения SDK не ловили mutant ticket-а?
   Ответ: в них есть только `aborted_streaming`; вторая половина условия ни разу не решала результат.
   Строки: `src/shared/vendors/claude/events.ts:397`
