# Code story — mutation-2026-12-13-r3 08: Link закрывает соединение Machine, которая в `hello` называет чужой id

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Связанная Machine после соединения присылает кадр `hello` со своим id, именем и портом. `onHello` сверяет id: чужой id
закрывает соединение, свой — обновляет имя и порт в хранилище. Mutation testing показал: если сверку заменить на
`false`, все test-ы остаются зелёными — test-ы шлют `hello` только со своим id. С таким кодом Machine, назвавшаяся
чужим id, остаётся на связи, и её имя записывается поверх имени связанной Machine.

- Требование: [Что происходит](../issues/08-link-закрывает-соединение-machine-с-чужим-id-в-hello.md#что-происходит)

## 2. Сверка, которую охраняет test

Code: `src/main/link/service.ts:1075-1082` · key lines: 1076, 1078, 1079

```ts
  private onHello(hello: Hello, machineId: string): void {
    if (hello.id !== machineId) {
      this.warn(`[link] Machine ${machineId} introduced itself as ${hello.id}; the connection is closed`)
      for (const connection of this.connections.get(machineId) ?? []) connection.close(CLOSE_UNLINKED, 'wrong machine')
      return
    }
    this.store.touch(machineId, { name: hello.name, ...(hello.port === null ? {} : { port: hello.port }) })
  }
```

- Что делает: при чужом id пишет предупреждение, закрывает все соединения этой Machine кодом `CLOSE_UNLINKED` (4004)
  и не трогает хранилище; при своём id обновляет имя и порт. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет `onHello`, строку сверки `:1076` и закрытие `:1078` как место выжившего mutant-а.
- Без него: другой компьютер под чужим id остаётся на связи, и человек видит его под именем знакомой Machine.
- Требование: [Что происходит](../issues/08-link-закрывает-соединение-machine-с-чужим-id-в-hello.md#что-происходит)
- Риски и пробелы test-ов: reason `wrong machine` уходит только в close-кадр WebSocket; принимающая сторона читает
  лишь код, поэтому сам текст reason ни один test не видит.

## 3. Test: `hello` с чужим id от настоящей связанной Machine

Code: `test/contract/link-connections.test.ts:146-170` · key lines: 155, 165, 167, 168, 169

```ts
  // mutation-2026-12-13-r3 ticket 08: onHello in src/main/link/service.ts checks the id a `hello` names.
  // A closes with CLOSE_UNLINKED and the wire reason "wrong machine"; the receiving side reads only the
  // code (connection.ts), so the warning is what names this cause.
  it('a Linked machine whose hello names another id is cut off as unlinked, with a warning, and its record keeps the old name and port', async () => {
    const a = await bench.machine('a')
    const b = await bench.machine('b')
    const aId = a.service.machine.id
    const bId = b.service.machine.id
    // The next dial is a minute away: the connection the test cuts stays cut.
    keep(a, { firstDelayMs: 60_000, maxDelayMs: 60_000 })
    await bench.link(a, b)
    await until(() => online(a, b))
    const before = recordOf(a, b)
    const reasons: string[] = []
    a.service.on('disconnected', ({ id, reason }) => {
      if (id === bId) reasons.push(reason)
    })

    const otherId = '99999999-9999-4999-8999-999999999999'
    b.service.connectionTo(aId)?.send({ t: 'msg', name: 'hello', payload: { id: otherId, name: 'Someone else', protocol: 3, build: '0.1.0+other', port: 1 } })
    await until(() => !online(a, b))
    expect(reasons).toEqual([`closed by this Machine, code ${CLOSE_UNLINKED}`])
    expect(bench.captured.join('\n')).toContain(`Machine ${bId} introduced itself as ${otherId}; the connection is closed`)
    expect(recordOf(a, b)).toEqual({ ...before, connected: false })
  })
```

- Что делает: два настоящих link-сервиса на 127.0.0.1; B шлёт вручную `hello` с чужим id, другим именем и портом 1.
  Test ждёт, что A потеряет соединение, требует у A событие `disconnected` с кодом 4004, строку предупреждения в log
  и прежнюю запись B (имя, порт, адрес) — изменился только `connected`.
- Почему здесь: Ticket просит test рядом с test-ом отозванной Machine в этом файле, а кадр — вручную, как в
  `test/unit/link-notify.test.ts`. Пауза повторного соединения в минуту — чтобы A не соединился с B снова до проверки.
- Без него: mutant «сверка → `false`» выживает, как и mutant-ы «другой код закрытия» и «нет `return` после закрытия».
- Требование: [Готово, когда, п. 1](../issues/08-link-закрывает-соединение-machine-с-чужим-id-в-hello.md#готово-когда)
- Риски и пробелы test-ов: test проверяет только соединение, которое открыл A; Machine с двумя открытыми
  соединениями к одной Machine он не моделирует.

## 4. Как проверено

- Mutant «`hello.id !== machineId` → `false`» (`src/main/link/service.ts:1076`):
  `node scripts/vitest-electron.mjs test/contract/link-connections.test.ts` — exit 1, красный только новый test.
- Mutant «`CLOSE_UNLINKED` → `CLOSE_REVOKED`» (`:1078`): та же команда — exit 1.
- Mutant «`return` убран» (`:1079`): та же команда — exit 1, запись B изменилась.
- Без mutant-а: та же команда — exit 0, 28 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test не ищет текст `wrong machine`, хотя ticket называет его причиной закрытия?
   Ответ: это reason close-кадра WebSocket, а принимающая сторона читает только код; у A событие `disconnected`
   несёт «closed by this Machine, code 4004», а причину называет строка предупреждения.
   Строки: `test/contract/link-connections.test.ts:147-148`, `test/contract/link-connections.test.ts:167-168`
2. Что поймала бы последняя проверка test-а, если бы соединение закрывалось, но запись всё равно обновлялась?
   Ответ: имя `Someone else` и порт 1 попали бы в запись B у A, и сравнение с прежней записью упало бы.
   Строки: `test/contract/link-connections.test.ts:165`, `test/contract/link-connections.test.ts:169`
