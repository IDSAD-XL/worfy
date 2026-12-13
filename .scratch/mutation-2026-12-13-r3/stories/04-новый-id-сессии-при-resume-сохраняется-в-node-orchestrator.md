# Code story — mutation-2026-12-13-r3 04: Новый id сессии, который пришёл при resume, сохраняется в данных Node Orchestrator-а

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Node Orchestrator-а хранит в своих данных id сессии Claude Code (`sessionId`), чтобы после перезапуска приложения
продолжить тот же разговор. Когда resume сохранённой сессии получает в событии `init` другой id, код записывает новый
id в данные Node. Mutation testing показал: если условие `event.sdkSessionId !== entry.savedSessionId` заменить на
`entry.savedSessionId === null`, все test-ы остаются зелёными — test перезапуска проверял только resume, при котором
id не меняется. С таким кодом в данных Node остаётся старый id, и после следующего перезапуска последние turn-ы
пропадают.

- Требование: [Что происходит](../issues/04-новый-id-сессии-при-resume-сохраняется-в-node-orchestrator.md#что-происходит)

## 2. Ветка resume, которую охраняет test

Code: `src/main/agent/orchestrator.ts:871-880` · key lines: 872, 874

```ts
        run.initSeen = true
        if (event.sdkSessionId !== entry.savedSessionId) {
          entry.savedSessionId = event.sdkSessionId
          this.patch(entry, { sessionId: event.sdkSessionId, ...this.accountRecord(entry) })
        } else {
          // A resumed session of a Node that named no account, or no fingerprint yet, names them now.
          const record = this.accountRecord(entry)
          if (Object.keys(record).length > 0) this.patch(entry, record)
        }
        break
```

- Что делает: при `init` возобновлённой сессии сравнивает пришедший id с сохранённым; если они разные, записывает
  новый id в данные Node и не трогает стоимость. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строки `:872` (сравнение id) и `:874` (запись id) как место выжившего mutant-а.
- Без него: данные Node продолжают указывать на старый разговор, и следующий перезапуск открывает его.
- Требование: [Что происходит](../issues/04-новый-id-сессии-при-resume-сохраняется-в-node-orchestrator.md#что-происходит)
- Риски и пробелы test-ов: test проверяет одну смену id при одном resume; повторный `init` в том же run-е с третьим id
  не проверен.

## 3. Test: resume `sdk-a` отвечает id `sdk-b`

Code: `test/contract/orchestrator.test.ts:291-308` · key lines: 294, 303, 304

```ts
  it('after a restart keeps the new session id that the resumed session reports, and its cost (mutation-2026-12-13-r3 ticket 04)', async () => {
    savedNode({ sessionId: 'sdk-a', costUsd: 1 })
    // Claude Code resumes the saved conversation under another session id: the fake agent's system/init carries 'sdk-b'.
    const newId = (fake: QueryFactory): QueryFactory => (request) => fake(request.resume === 'sdk-a' ? { ...request, resume: 'sdk-b' } : request)
    const h = harness({ factory: newId })
    await h.orchestrators.open(PROJECT)
    expect(h.requests.map((request) => request.resume)).toEqual(['sdk-a'])
    h.registry.get(h.sessionId()).send('one')
    // Turn 1 of the script answers with its block after system/init and holds the turn open.
    await vi.waitFor(() => expect(h.view().statusBlock).toBe(BLOCK_1))
    // The next restart resumes 'sdk-b', not the older conversation; the cost is the resumed session's, not zero.
    expect(h.view().sessionId).toBe('sdk-b')
    expect(h.data()).toStrictEqual({ sessionId: 'sdk-b', costUsd: 1 })
    expect(h.view().costUsd).toBe(1)
    void h.registry.get(h.sessionId()).interrupt()
    await vi.waitFor(() => expect(h.view().state).toBe('idle'))
    expect(h.data()).toMatchObject({ sessionId: 'sdk-b' })
  })
```

- Что делает: в данных Node сохранён id `sdk-a` и стоимость 1. Обёртка фабрики подменяет для fake agent-а resume
  `sdk-a` на `sdk-b`: Orchestrator просит resume `sdk-a`, а `init` приходит с `sdk-b`. После первого ответа test
  требует в данных Node ровно `{ sessionId: 'sdk-b', costUsd: 1 }`.
- Почему здесь: Ticket просит test рядом с test-ом перезапуска этого файла. Fake agent берёт id сессии из `resume`
  запроса, поэтому подмена делается в фабрике, а не в скрипте; список `requests` пишется до фабрики и показывает
  то, что просил сам Orchestrator.
- Без него: mutant «`entry.savedSessionId === null`» выживает — в данных Node остаётся `sdk-a`.
- Требование: [Готово, когда, п. 1](../issues/04-новый-id-сессии-при-resume-сохраняется-в-node-orchestrator.md#готово-когда)
- Риски и пробелы test-ов: `init` fake agent-а приходит только после первого сообщения, поэтому test шлёт `one` и
  ждёт блок статуса; стоимость после прерванного turn-а test не фиксирует точным числом — только id.

## 4. Как проверено

- Mutant «`event.sdkSessionId !== entry.savedSessionId` → `entry.savedSessionId === null`» (`orchestrator.ts:872`):
  `node scripts/vitest-electron.mjs test/contract/orchestrator.test.ts` — exit 1, красный только новый test.
- Mutant «в ветке resume `this.patch` пишет ещё и `costUsd: 0`»: та же команда — exit 1, красный новый test и test
  `shows state, model, cost…`.
- Mutant «строка `this.patch(...)` в ветке resume удалена»: та же команда — exit 1, красные 7 test-ов, новый среди них.
- Без mutant-а: та же команда — exit 0, 49 из 49; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему подмена id сделана в фабрике, а не в скрипте fake agent-а?
   Ответ: fake agent называет сессию по `resume` запроса, а скрипт берёт её как `{{session}}`; подмена `resume` в
   фабрике даёт `init` с `sdk-b`, а `requests` при этом показывает, что Orchestrator просил `sdk-a`.
   Строки: `test/contract/orchestrator.test.ts:294-297`
2. Чем этот test отличается от mutant-а, который обнуляет стоимость при новом id?
   Ответ: test требует в данных Node `costUsd: 1` — стоимость возобновлённой сессии, а не ноль, как у новой сессии.
   Строки: `test/contract/orchestrator.test.ts:303`
