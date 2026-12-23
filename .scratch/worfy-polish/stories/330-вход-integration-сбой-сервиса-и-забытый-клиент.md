# Code story — worfy-polish 330: Вход Integration: сбой сервиса не «Sign-in needed», забытый сервисом клиент не закрывает вход

Kind: pr · Epic: worfy-polish · Ticket: 330 · PR: - · Language: ru

## 1. Что было не так

Access token истёк, а сервер авторизации ответил 503. MCP SDK шёл к новому входу, proxy видел `UnauthorizedError`, и агент просил человека
войти, хотя вход цел. Второй случай: сервис забыл клиента worfy, и каждый Sign in открывал страницу ошибки, а стереть клиента было нечем.

- Требование: [Что происходит](../issues/330-вход-integration-сбой-сервиса-и-забытый-клиент.md#что-происходит)

## 2. Что в ответе refresh-а — сбой, а что — отказ

Code: `src/main/integrations/auth/oauth.ts:404-414` · key lines: 405, 412

```ts
function refreshTrouble({ status, body }: Captured): string | null {
  if (status >= 200 && status < 300) return carriesAccessToken(body) ? null : 'the service answered without a token'
  let error: unknown
  try {
    error = (JSON.parse(body) as { error?: unknown } | null)?.error
  } catch {
    error = undefined
  }
  const trouble = status >= 500 || status === 408 || status === 429 || ENDPOINT_TROUBLE.includes(String(error))
  return trouble ? `the service answered HTTP ${status}` : null
}
```

- Что делает: возвращает причину, если ответ ничего не говорит о самом входе, и `null` для token-ов и отказа.
- Почему здесь: `src/main/integrations/auth/oauth.ts` назван в «Где в коде»; refresh и раньше шёл через его `fetchOf`.
- Без него: 5xx и страница без token-а снова стали бы «Sign-in needed».
- Требование: [Что делаем](../issues/330-вход-integration-сбой-сервиса-и-забытый-клиент.md#что-делаем)
- Риски и пробелы test-ов: 408, 429, `server_error` и `temporarily_unavailable` в Ticket-е не названы. 4xx с HTML-страницей остаётся отказом.

## 3. Сбой доходит до proxy своей ошибкой

Code: `src/main/integrations/auth/oauth.ts:421-424` · key lines: 423

```ts
async function refreshFailed(why: string): Promise<Error> {
  const { TemporarilyUnavailableError } = await import('@modelcontextprotocol/sdk/server/auth/errors.js')
  return new TemporarilyUnavailableError(`the sign-in could not be refreshed: ${why}. The sign-in is kept; try again later.`)
}
```

- Что делает: делает ошибку с текстом для агента, без ответа сервиса.
- Почему здесь: `auth()` из MCP SDK отдаёт такой класс как есть, а прочие ошибки refresh-а глотает.
- Без него: SDK начал бы новый вход, и proxy ответил бы «Sign-in needed».
- Требование: [Что делаем](../issues/330-вход-integration-сбой-сервиса-и-забытый-клиент.md#что-делаем)
- Риски и пробелы test-ов: зависит от поведения SDK 1.32.0; если новая версия начнёт глотать и этот класс, test-ы покраснеют.

## 4. Забытый клиент уходит вместе с неудавшимся входом

Code: `src/main/integrations/auth/oauth.ts:754-760` · key lines: 758

```ts
      const outcome = await current.outcome.catch((error: unknown) => {
        // No redirect came back: closed by the person, or out of time — perhaps because the service no longer knows the
        // client and shows its own error page, at every sign-in with it (worfy-polish ticket 330). With no tokens that
        // work, the client worfy registered goes, and the next sign-in registers another.
        if (!this.tokensWork(id) && registeredByWorfy(keptOf(this.store, id).client, id)) keepOnly(this.store, id, ['access', 'refresh'])
        throw error
      })
```

- Что делает: redirect не пришёл, рабочих token-ов нет, клиента зарегистрировала worfy — клиент удаляется, ошибка идёт дальше.
- Почему здесь: Ticket: «Вход окончился без redirect-а обратно… сохранённый клиент удаляется».
- Без него: следующий Sign in снова открыл бы страницу ошибки сервиса.
- Требование: [Что делаем](../issues/330-вход-integration-сбой-сервиса-и-забытый-клиент.md#что-делаем)
- Риски и пробелы test-ов: человек, который просто передумал при первом входе, получит нового клиента в следующий раз: так просит Ticket.

## 5. Какой клиент — worfy

Code: `src/main/integrations/auth/oauth.ts:291-293` · key lines: 292

```ts
function registeredByWorfy(client: OAuthClientInformationMixed | undefined, id: string): boolean {
  return client !== undefined && 'redirect_uris' in client && Array.isArray(client.redirect_uris) && client.redirect_uris.includes(redirectUrlOf(id))
}
```

- Что делает: узнаёт регистрацию worfy по её redirect URI.
- Почему здесь: в Ticket-е: «Клиент, которого человек ввёл сам, не удаляется никогда»; почему признак именно redirect URI — не записано.
- Без него: введённый человеком клиент стирался бы, как раньше при `invalid_client`.
- Требование: [Что делаем](../issues/330-вход-integration-сбой-сервиса-и-забытый-клиент.md#что-делаем)
- Риски и пробелы test-ов: сервис, который вернул `redirect_uris` в другом виде, клиента worfy сохранит.

## 6. Рабочие ли token-ы

Code: `src/main/integrations/auth/oauth.ts:689-694` · key lines: 692, 693

```ts
  private tokensWork(id: string): boolean {
    const { access, refresh } = keptOf(this.store, id)
    const { refused, last } = this.lock(id)
    if (access !== undefined && !refused.has(access)) return true
    return refresh !== undefined && !(last?.from === refresh && last.refused)
  }
```

- Что делает: рабочий — access token, на который не было 401, или refresh token, который сервис не отклонил.
- Почему здесь: отказы уже помнил refresh lock в этом же файле.
- Без него: отменённый Re-sign in стёр бы клиента, которым token-ы ещё обновляются.
- Требование: [Готово, когда](../issues/330-вход-integration-сбой-сервиса-и-забытый-клиент.md#готово-когда)
- Риски и пробелы test-ов: после перезапуска worfy отказы забыты: до первого вызова token-ы считаются рабочими.

## 7. Sign out знает, есть ли что стирать

Code: `src/main/ipc/integrations.ts:321-323` · key lines: 322

```ts
function keptOf(store: IntegrationStore, id: string, status: IntegrationStatus): { kept?: true } {
  return status.state === 'needs-sign-in' && store.keepsSignIn(id) ? { kept: true } : {}
}
```

- Что делает: при «Sign-in needed» добавляет к ответу `kept: true`, если что-то от входа хранится.
- Почему здесь: оба экрана получают статус отсюда.
- Без него: Sign out остался бы неактивным, и клиент стирался бы только вместе с Integration-ом.
- Требование: [Что делаем](../issues/330-вход-integration-сбой-сервиса-и-забытый-клиент.md#что-делаем)
- Риски и пробелы test-ов: Settings после неудачного Sign in список не перечитывает, поэтому `kept` там может быть устаревшим; лишний Sign out безвреден.

## 8. Что сознательно не меняли

- Timeout на запрос refresh-а не добавлен: refresh token одноразовый, и прерванный запрос мог бы потерять новый.
- Health check по-прежнему советует войти заново при любой ошибке OAuth.
- Sign out стирает и введённого клиента: это прямое действие человека.

## 9. Как проверено

- `integrations-oauth.test.ts`: на прежнем коде 10 новых test-ов красные, exit 1; на новом exit 0, с `--repeats 9` тоже. Сервис — stub на `127.0.0.1`.
- `integrations-section.test.tsx`, `settings-integrations.test.tsx`: Sign out активен только с `kept`.
- 16 mutant-ов, все красные. `pnpm typecheck`, `pnpm lint` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему нельзя просто бросить обычную ошибку из fetch-а?
Ответ: SDK глотает её внутри `auth()` и начинает новый вход. До proxy дошёл бы `UnauthorizedError`.
Строки: `src/main/integrations/auth/oauth.ts:421-424`

### 2. Человек открыл Re-sign in и закрыл окно, а token-ы работают. Что изменится?
Ответ: ничего: проверка `tokensWork` не даёт тронуть ни клиента, ни token-ы.
Строки: `src/main/integrations/auth/oauth.ts:689-694`
