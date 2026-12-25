# Code story — worfy-polish 470: Удалённая Integration не оставляет работающий сервер

Kind: pr · Epic: worfy-polish · Ticket: 470 · PR: - · Language: ru

## 1. Что было не так

Выход worfy уже заканчивал stdio-серверы вместе с их детьми. Но Remove, замена соединения после сбоя и сервер, который не прошёл `initialize`, полагались на закрытие MCP SDK: оно завершает один процесс, а запущенное им (браузер, сервер за shim-ом `npx`) остаётся. Отдельно: причина, по которой нет варианта с token-ом gh, терялась.

- Требование: [Что происходит и что делаем](../issues/470-removed-integration-leaves-no-process.md#что-происходит-и-что-делаем)

## 2. Любое закрытие ведёт в один конец

Code: `src/main/integrations/proxy.ts:649-669` · key lines: 654, 665, 666, 667

```ts
  private follow(id: string, transport: { close(): Promise<void> }): void {
    // The SDK gives the pid alone, and only until close(); whether that pid is still the server's, only its ChildProcess tells.
    const server = (transport as { _process?: ChildProcess })._process
    if (server === undefined) return
    const close = transport.close.bind(transport)
    transport.close = () => this.endServer(server, close)
    this.servers.set(server, { id, close: transport.close })
    server.once('close', () => this.servers.delete(server))
  }

  /**
   * Ends the stdio server `server`, whose connection `close` closes, with the processes under it (endServers), once
   * however often it is asked. While worfy quits only the connection closes: end() ends the servers.
   */
  private endServer(server: ChildProcess, close: () => Promise<void>): Promise<void> {
    const known = this.endings.get(server)
    if (known !== undefined) return known
    if (this.ending) return close()
    const ending = endServers([server], () => void close().catch(() => undefined)).finally(() => this.endings.delete(server))
    this.endings.set(server, ending)
    return ending
```

- Что делает: подменяет `close` у transport-а запущенного сервера. Кто бы ни закрыл соединение, сервер получает тот же конец, что на выходе (`endServers`), и только один раз.
- Почему здесь: файл назван в ticket-е, он же просит заканчивать сервер через `endServers`. MCP SDK закрывает соединение после сбоя `initialize` и сам, поэтому подмена стоит на transport-е, а не у каждого вызова `close`.
- Без него: после Remove, замены соединения и сбоя `initialize` остаётся процесс, который сервер запустил.
- Требование: [Что происходит и что делаем](../issues/470-removed-integration-leaves-no-process.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ветка Windows (`taskkill /T`) проверяется только в CI. Процесс, чей сервер упал раньше закрытия, не находится.

## 3. Сервер, который не прошёл initialize

Code: `src/main/integrations/proxy.ts:606-609` · key lines: 607, 609

```ts
      // A server that started but failed `initialize` is not left running; the calls that wait hear of the failure now.
      void client.close().catch(() => undefined)
      // Removed while it opened: its server was ended for that (close).
      throw this.store.get(id) === undefined ? new IntegrationGone() : error
```

- Что делает: закрывает соединение, не дожидаясь конца сервера, и сразу отдаёт причину. Если Integration за это время удалили, причина другая: её больше нет на Machine.
- Почему здесь: место названо в ticket-е (пункт 3).
- Без него: вызов ждал бы причину до нескольких секунд, а удалённая Integration получила бы статус ошибки и строку в Health check.
- Требование: [Что происходит и что делаем](../issues/470-removed-integration-leaves-no-process.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: mutant без этого `client.close()` остаётся зелёным, потому что то же закрытие делает сам MCP SDK.

## 4. Remove не ждёт initialize

Code: `src/main/integrations/proxy.ts:699-701` · key lines: 700

```ts
        // One still opening for an Integration that is gone ends now, not after an `initialize` that may never come.
        if (this.store.get(each) === undefined) for (const server of [...this.servers.values()]) if (server.id === each) void server.close().catch(() => undefined)
        const live = await opening?.catch(() => null)
```

- Что делает: для удалённой Integration заканчивает все её серверы сразу, и тот, чьё соединение ещё открывается. Серверы других Integration не берёт.
- Почему здесь: ticket называет `close` местом Remove и требует не трогать другие Integration.
- Без него: сервер, который молчит на `initialize`, живёт после Remove до минуты, пока MCP SDK не сдастся.
- Требование: [Что происходит и что делаем](../issues/470-removed-integration-leaves-no-process.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Sign out вызывает тот же `close(id)`, но Integration остаётся, и открывающееся соединение ждёт как раньше; это держит отдельный test.

## 5. Выход во время закрытия

Code: `src/main/integrations/proxy.ts:677-684` · key lines: 680, 681

```ts
  end(): Promise<void> | undefined {
    this.ending = true
    const close = (): void => void this.close().catch(() => undefined)
    const waits = [...this.endings.values()]
    const running = [...this.servers.keys()].filter((server) => !this.endings.has(server))
    if (running.length > 0) waits.push(endServers(running, close))
    else close()
    return waits.length === 0 ? undefined : Promise.all(waits).then(() => undefined)
```

- Что делает: ждёт концы, которые уже идут, и сам заканчивает только остальные серверы.
- Почему здесь: ticket требует, чтобы выход ждал те же серверы и не убивал их второй раз.
- Без него: выход или ушёл бы раньше, чем закончится удалённый сервер, или убивал бы его процессы дважды.
- Требование: [Что происходит и что делаем](../issues/470-removed-integration-leaves-no-process.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: два конца идут параллельно, поэтому выход не дольше прежнего предела; отдельного test-а на время нет.

## 6. Причина у поля token-а

Code: `src/renderer/integrations/AddIntegrationDialog.tsx:418-422` · key lines: 421

```tsx
    void call('integrations.ghOffer', { projectId: project.id }).then((result) => {
      if (!active) return
      if (result.ok) setGh(result.value.offer)
      else setGhProblem(integrationReason('integrations.ghOffer', result.error))
    })
```

- Что делает: сохраняет причину отказа без имени channel-а, форма показывает её строкой над полем token-а. Остальные отказы main в этом окне читаются так же.
- Почему здесь: файл и строки названы в ticket-е (пункт 4).
- Без него: вариант с token-ом gh молча не появляется.
- Требование: [Что происходит и что делаем](../issues/470-removed-integration-leaves-no-process.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящее окно не запускалось, строка проверена в jsdom.

## 7. Что сознательно не меняли

`endServers` остался прежним, вместе с пределом ожидания и проверкой времени старта. `src/main/ipc/integrations.ts` не тронут: его правит 441. Процессы упавшего сервера по-прежнему не ищутся.

- Требование: [Что происходит и что делаем](../issues/470-removed-integration-leaves-no-process.md#что-происходит-и-что-делаем)

## 8. Как проверено

- На базовом коммите красные: 6 test-ов соединения и test формы.
- `node scripts/vitest-electron.mjs --repeats 9` на двух изменённых файлах: exit 0.
- `node scripts/vitest-electron.mjs` на 31 файле (Integrations и правила исходников): exit 0.
- `pnpm typecheck` и `eslint` на изменённых файлах: exit 0. После review добавлены test Sign out во время `initialize` и отказы main с именем channel-а, как main их шлёт. 17 mutant-ов красные, один равносилен исходному коду (шаг 3).

- Требование: [Готово, когда](../issues/470-removed-integration-leaves-no-process.md#готово-когда)

## Проверить себя

### 1. Почему во время выхода `close` не заканчивает сервер сам?
Ответ: его уже заканчивает `end()` одним вызовом на все серверы. Второй конец снова спрашивал бы `ps` и убивал бы те же процессы.
Строки: `src/main/integrations/proxy.ts:666`

### 2. Что будет, если MCP SDK и proxy закроют одно соединение почти одновременно?
Ответ: второй получит тот же идущий конец из `endings`, сервер заканчивается один раз.
Строки: `src/main/integrations/proxy.ts:664-665`

### 3. Почему Remove не трогает серверы другой Integration?
Ответ: у каждого сервера записано, чей он, и берутся только серверы удалённой.
Строки: `src/main/integrations/proxy.ts:700`
