# Code story — mutation-2026-12-13-r13 02: результат SDK с `is_error` не становится командой в строке Terminal

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Terminal AI (Suggestion, Fix, Next command и `# request` в Terminal-е) спрашивает Claude через SDK и читает поток
сообщений. Сообщение `result` даёт команду, только если оно успешное и не помечено ошибкой. Mutation testing нашёл
выживший mutant S21-M6: если удалить проверку `is_error`, текст ошибки API с `subtype: 'success'` и `is_error: true`
принимается за команду, и все test-ы остаются зелёными. Test-ы файла давали `is_error: true` только вместе с
`subtype` ошибки.

- Требование: [Что происходит](../issues/02-результат-sdk-с-is-error-не-становится-командой-terminal.md#что-происходит)

## 2. Проверка, которую держит новый test

Code: `src/main/terminal-ai/assist.ts:514-519` · key lines: 517, 518

```ts
        if (m?.type === 'result') {
          // One request, one process of one turn (its spare is closed after it): the result's cost is the request's.
          noteOneTurnResult(m)
          if (m.subtype === 'success' && m.is_error !== true) result = typeof m.result === 'string' ? m.result : ''
          else error = typeof m.result === 'string' ? m.result : String(m.subtype ?? 'error')
        }
```

- Что делает: строка 517 берёт текст `result` как ответ, только когда `subtype` — `success` и флага `is_error` нет;
  иначе строка 518 кладёт текст в `error`, и запрос кончается ответом `failed`. Код не менялся: новый test на нём
  зелёный.
- Почему здесь: Ticket называет строку 517 местом выжившего mutant-а S21-M6.
- Без него: Fix или `# request` вставляет «API Error: …» в строку Terminal-а, и человек может запустить её Enter-ом.
- Требование: [Что происходит](../issues/02-результат-sdk-с-is-error-не-становится-командой-terminal.md#что-происходит)
- Риски и пробелы test-ов: новый test проверяет только `request`; Fix, Suggestion и Next command идут через тот же
  разбор потока, отдельного test-а на них нет — Ticket его не просит.

## 3. Новый test

Code: `test/contract/terminal-ai-assist.test.ts:547-556` · key lines: 550, 552, 554, 555

```ts
  it('fails a request whose success result is flagged is_error, never offering its text as a command', async () => {
    const { service, sdk } = world()
    const { answer } = await start(service, 'request', { request: 'status' })
    sdk.claimedSpare.query?.push({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 529 Overloaded' })
    sdk.claimedSpare.query?.end()
    sdk.claimedSpare.resolveClaim()
    const got = await answer
    expect(got).toMatchObject({ ok: false, reason: 'failed' })
    expect(got).not.toHaveProperty('command')
  })
```

- Что делает: запускает `# request`, отдаёт в query успешный по `subtype` результат с флагом `is_error` и текстом
  ошибки API, кончает поток и доводит claim запасного процесса; ответ — отказ `failed` без поля `command`.
- Почему здесь: Ticket просит test в блоке «a request in flight» с этими сообщением и ожиданием.
- Без него: mutant S21-M6 проходит незамеченным.
- Требование: [Готово, когда, п. 1](../issues/02-результат-sdk-с-is-error-не-становится-командой-terminal.md#готово-когда)
- Риски и пробелы test-ов: `resolveClaim()` нужен потому, что после ответа ошибкой код ждёт, чем кончится claim
  (`assist.ts:522`); без него test ждал бы вечно. Поле `detail` ответа test не проверяет: для текста «API Error…»
  оно `unknown`, и Ticket его не задаёт.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/contract/terminal-ai-assist.test.ts` — exit 0, 49 passed.
- Mutant S21-M6 (`&& m.is_error !== true` удалено, строка 517): та же команда — exit 1, красный только новый test.
- Mutant «`else error = …` → `else text = …`» (строка 518): та же команда — exit 1, красные новый test и
  `does not retry a cold query twice…`.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test вызывает `resolveClaim()` после `end()`, хотя поток уже кончился?
   Ответ: после результата ошибкой код ждёт, чем кончится claim запасного процесса, прежде чем ответить `failed`.
   Строки: `src/main/terminal-ai/assist.ts:521-522`, `test/contract/terminal-ai-assist.test.ts:552`
2. Чем для человека опасен результат с `subtype: 'success'` и `is_error: true`, если его принять за ответ?
   Ответ: текст ошибки API встаёт в строку Terminal-а как команда, и Enter её запустит.
   Строки: `src/main/terminal-ai/assist.ts:517`, `test/contract/terminal-ai-assist.test.ts:555`
