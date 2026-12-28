# Code story — worfy-polish 544: Integrations: долгий вызов на Codex и оборванный ответ сервиса

Kind: pr · Epic: worfy-polish · Ticket: 544 · PR: - · Language: ru

## 1. Что было не так

Codex прекращает вызов tool через 60 секунд, если config сервера не говорит другого, а worfy говорил это только для
`worfy-canvas`. Когда поток ответа сервиса обрывался, MCP SDK никому об этом не сообщал, и вызов стоял до своего предела в
10 минут. Отмена, пришедшая, пока endpoint читал список tools, не находила вызова, и он уходил в сервис.

- Требование: [Что делаем](../issues/544-integrations-long-call-and-cut-answer.md#что-делаем)

## 2. Codex ждёт tool Integration 11 минут

Code: `src/main/vendors/codex/mcp.ts:516-519` · key lines: 517

```ts
    for (const server of servers) {
      const more = server.name === CANVAS_SERVER_NAME ? CODEX_CANVAS_KEYS : byName.has(server.name) ? CODEX_INTEGRATION_KEYS : {}
      config[`mcp_servers.${server.name}`] = { url: grant.urls[server.name]!, bearer_token_env_var: MCP_TOKEN_ENV, ...more }
    }
```

- Что делает: даёт серверу каждой Integration `tool_timeout_sec` 660, на минуту больше предела proxy.
- Почему здесь: ticket называет это место. Здесь собираются ключи каждого сервера Session.
- Без него: вызов дольше минуты кончается на Codex ошибкой, хотя на Claude Code проходит.
- Требование: [Что делаем](../issues/544-integrations-long-call-and-cut-answer.md#что-делаем)
- Риски и пробелы test-ов: настоящий Codex не запускался, test читает config, который worfy посылает.

## 3. Конец потока становится событием

Code: `src/main/integrations/cut-answers.ts:150-163` · key lines: 151, 159, 161

```ts
    pull: async (stream) => {
      const read = await reader?.read().catch(() => null)
      if (read && !read.done) {
        last = read.value.at(-1) ?? last
        stream.enqueue(read.value)
        return
      }
      // An event cut in the middle is not the service's word: its line ends, and an empty id and a name of its own make
      // the SDK pass it by, as it does an event no empty line ended.
      const line = last === undefined || last === LF || last === CR ? '' : '\n'
      const ended = JSON.stringify({ jsonrpc: '2.0', method: ENDED, params: { id } })
      stream.enqueue(new TextEncoder().encode(`${line}id:\nevent: cut\n\ndata: ${ended}\n\n`))
      stream.close()
    },
```

- Что делает: читает поток сервиса дальше как есть, а после его конца или обрыва дописывает своё событие с номером запроса.
- Почему здесь: `fetch` видит каждый POST и знает его запрос. Событие идёт тем же путём, что ответы, поэтому к его чтению SDK уже разобрал всё, что прислал сервис.
- Без него: о конце потока знает только SDK, и он молчит.
- Требование: [Что делаем](../issues/544-integrations-long-call-and-cut-answer.md#что-делаем)
- Риски и пробелы test-ов: сервис в test-ах — локальный server. Обрыв настоящей сети и сон Mac не проверялись.

## 4. Завершается только этот запрос

Code: `src/main/integrations/cut-answers.ts:97-102` · key lines: 100

```ts
      transport.onmessage = (message) => {
        if ('method' in message) {
          const id = message.method === ENDED ? (message.params as { id: RequestId }).id : null
          if (id !== null && waiting.get(id)?.resumable === false) end(id)
        } else if (message.id !== undefined) waiting.delete(message.id)
      }
```

- Что делает: если ответа не было и сервис не давал event id, посылает клиенту ошибку протокола с номером этого запроса.
- Почему здесь: общий `client.onerror` не годится, туда приходит и поток, который SDK переподключает сам.
- Без него: пришлось бы закрыть соединение, и упали бы вызовы других Sessions.
- Требование: [Что делаем](../issues/544-integrations-long-call-and-cut-answer.md#что-делаем)
- Риски и пробелы test-ов: параллельный вызов на том же соединении проверен, он получает свой ответ.

## 5. Поток с event id, который продолжить нельзя

Code: `src/main/integrations/cut-answers.ts:57-77` · key lines: 60, 70, 71, 74

```ts
  const resumed = async (id: RequestId, request: Waiting, ask: () => Promise<Response>): Promise<Response> => {
    const failed = (): void => {
      request.failed += 1
      if (request.failed >= RECONNECTION.maxRetries) end(id)
    }
    let response: Response
    try {
      response = await ask()
    } catch (error) {
      failed()
      throw error
    }
    // 405: the service resumes no streams. 401: the SDK signs in, then opens a stream that is not this request's.
    if (response.status === 405 || response.status === 401) end(id)
    else if (!response.ok) failed()
    else {
      request.failed = 0
      return toldAtEnd(response, id)
    }
    return response
  }
```

- Что делает: следит за попытками SDK продолжить поток и завершает вызов, когда SDK сдался или продолжать нечем.
- Почему здесь: в ticket-е этого случая нет, он назван в «Итоге». Причина та же: SDK сдаётся молча, и вызов стоит до предела.
- Без него: сервис с event id после обрыва связи держал бы вызов те же 10 минут.
- Требование: [Что получает человек](../issues/544-integrations-long-call-and-cut-answer.md#что-получает-человек)
- Риски и пробелы test-ов: число попыток передано SDK явно, иначе счёт разошёлся бы с его умолчанием после обновления.

## 6. Когда агенту говорят, что сервис мог выполнить вызов

Code: `src/main/integrations/proxy.ts:268-273` · key lines: 271, 272

```ts
function neverSent(error: unknown): boolean {
  const cause = error instanceof Error ? (error.cause as { code?: unknown; syscall?: unknown; errors?: unknown } | undefined) : undefined
  if (cause === undefined || cause === null) return false
  if (cause.code === 'UND_ERR_CONNECT_TIMEOUT' || cause.syscall === 'connect' || cause.syscall === 'getaddrinfo') return true
  return Array.isArray(cause.errors) && cause.errors.length > 0 && cause.errors.every((each) => (each as { syscall?: unknown } | null)?.syscall === 'connect')
}
```

- Что делает: узнаёт запрос, который точно не ушёл. Все прочие ошибки без ответа на открытом соединении получают слова «The service may have run the call all the same».
- Почему здесь: `failureOf` видит ошибку любого запроса. Review показал, что при обрыве до заголовков агент читал только `fetch failed`.
- Без него: агент повторял бы вызов, который сервис уже выполнил, и заводил бы вторую запись.
- Требование: [Что делаем](../issues/544-integrations-long-call-and-cut-answer.md#что-делаем)
- Риски и пробелы test-ов: закрытый port проверен настоящим запросом, остальные причины подставлены в test-е. В сомнении слова стоят.

## 7. Отмена во время чтения списка

Code: `src/main/mcp/http-server.ts:151-166` · key lines: 152, 163

```ts
      // Before the tools are read, which may take the service a while: a cancel that comes meanwhile finds the call.
      const call = message.method === 'tools/call' ? calls.start(id) : null
      try {
        let tools: readonly McpTool[]
        try {
          tools = await toolsOf(server)
        } catch (error) {
          return failure(id, INTERNAL_ERROR, error instanceof Error ? error.message : String(error))
        }
        if (call === null) return answer(id, { tools: tools.map(listed) })
        const tool = tools.find((each) => each.name === params.name)
        if (tool === undefined) return failure(id, INVALID_PARAMS, `Unknown tool: ${String(params.name)}`)
        if (call.signal.aborted) return answer(id, { content: [{ type: 'text', text: 'the call was cancelled' }], isError: true })
        return answer(id, await called(tool, params.arguments, call.signal))
      } finally {
        call?.end()
```

- Что делает: записывает вызов до чтения списка и не начинает его, если за это время пришла отмена.
- Почему здесь: ticket называет `reply`. Проверка стоит перед запуском tool, потому что не каждый tool смотрит на signal.
- Без него: отменённый вызов выполнялся у сервиса.
- Требование: [Что делаем](../issues/544-integrations-long-call-and-cut-answer.md#что-делаем)
- Риски и пробелы test-ов: шлёт ли Codex отмену, не закрывая соединения, не проверено.

## 8. Что сознательно не меняли

- Approvals Codex для tools Integration: `approval_mode` не задан.
- Повторов вызова нет: сервис мог его выполнить, и текст ошибки говорит об этом агенту.
- Тексты ошибок HTTP и вызова, который дошёл до предела в 10 минут, прежние.

## 9. Как проверено

- Новые test-ы красные без исправления; каждый изменённый файл с `--repeats 9`: exit 0. Ещё 23 test-файла соседних модулей и правил репозитория: exit 0.
- 27 mutant-ов нынешнего кода красные. Type check и lint: exit 0.
- Не запускались настоящие Codex и Claude Code, e2e, окно приложения и Windows.

## Проверить себя

### 1. Почему worfy не повторяет вызов, если поток оборвался?
Ответ: сервис мог его выполнить, и повтор записал бы второй раз. Агенту сказано проверить это прежде, чем повторять.
Строки: `src/main/integrations/proxy.ts:492-493`

### 2. Зачем после обрыва дописываются пустой id и своё имя события?
Ответ: в парсере могла остаться половина события сервиса. Пустой id не даёт SDK продолжить с события, которого он целиком не видел, а незнакомое имя заставляет его пропустить.
Строки: `src/main/integrations/cut-answers.ts:157-161`

### 3. Почему при обрыве во время открытия соединения текст другой?
Ответ: вызов ещё не уходил, поэтому сервис не мог его выполнить.
Строки: `src/main/integrations/proxy.ts:714-717`
