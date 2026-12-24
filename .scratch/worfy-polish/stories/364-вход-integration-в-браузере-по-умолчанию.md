# Code story — worfy-polish 364: Вход в Integration открывается в браузере человека, окно worfy — запасной путь

Kind: pr · Epic: worfy-polish · Ticket: 364 · PR: - · Language: ru

## 1. Что было не так

Sign in открывал окно worfy. Google просил в нём passkey и висел, хотя в браузере по умолчанию у человека уже есть входы, пароли и passkey. Main умел вход через браузер, но ни один экран его не предлагал.

- Требование: [Что происходит](../issues/364-вход-integration-в-браузере-по-умолчанию.md#что-происходит)

## 2. Listener берёт один ответ

Code: `src/main/integrations/auth/oauth.ts:255-266` · key lines: 257, 263, 265

```ts
  const server: Server = createServer((incoming, response) => {
    const address = `http://127.0.0.1:${port}${incoming.url ?? '/'}`
    const found = open && incoming.method === 'GET' ? redirectOutcome(address, request.id, request.state, port) : null
    if (found === null) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' })
      response.end('Not found')
      return
    }
    if ('code' in found) waiting = response
    else showPage(response, new URL(address).searchParams.get('error') === 'access_denied' ? 'denied' : 'refused')
    end(found)
  })
```

- Что делает: сравнивает адрес запроса с адресом, `state` и портом этого входа. Первый подходящий GET закрывает listener, остальные получают 404. Страница после кода ждёт конца обмена.
- Почему здесь: `src/main/integrations/auth/oauth.ts` назван в «Где в коде»; правило записано в Amendment к ADR-0111.
- Без него: второй или чужой ответ мог бы подменить код входа, а страница говорила бы «Signed in» до того, как сервис выдал token.
- Требование: [Что делаем](../issues/364-вход-integration-в-браузере-по-умолчанию.md#что-делаем)
- Риски и пробелы test-ов: listener проверен настоящими HTTP-запросами на этом Mac; настоящий браузер и Windows не проверялись.

## 3. Один вход на Integration

Code: `src/main/integrations/auth/oauth.ts:885-918` · key lines: 888, 894, 905, 906, 913

```ts
  async signIn(id: string, request: { via: SignInVia } = { via: 'window' }): Promise<IntegrationSignIn> {
    const integration = this.integration(id)
    const before = this.running.get(id)
    if (before !== undefined && before.via === request.via) {
      // A browser that does not open now does not end the sign-in in the page opened before, and one that hangs does not
      // hold its answer.
      void before.openAgain?.().catch(() => undefined)
      return before.outcome
    }
    before?.end(SIGN_IN_REPLACED)
    const control = new AbortController()
    let kept = false
    const aborted = new Promise<void>((resolve) => control.signal.addEventListener('abort', () => resolve(), { once: true }))
    const attempt: Attempt = {
      via: request.via,
      end: (reason) => {
        if (!kept) control.abort(new Error(reason))
      },
      openAgain: null,
      // The one before is closed whole first: its clean-up must not touch the client this one registers.
      outcome: Promise.resolve(before?.outcome.catch(() => undefined))
        .then(() => Promise.race([this.signingOut.get(id), aborted]))
        .then(() => this.run(integration, attempt, control.signal, () => (kept = true)))
        .finally(() => {
          if (this.running.get(id) === attempt) this.running.delete(id)
        }),
    }
    // From here on, the wait for a Sign out or for the sign-in before included: nothing of it holds the sign-in for good.
    const timer = setTimeout(() => attempt.end(OUT_OF_TIME), this.options.timeoutMs ?? SIGN_IN_TIMEOUT_MS)
    attempt.outcome.catch(() => undefined).finally(() => clearTimeout(timer))
    this.running.set(id, attempt)
    this.ended.set(id, attempt.outcome)
    return attempt.outcome
  }
```

- Что делает: тот же путь присоединяется к идущему входу и ещё раз открывает его страницу; другой путь завершает прежний вход и ждёт, пока тот закроется. Начатый во время Sign out вход ждёт его конца, и срок 10 минут считает это ожидание.
- Почему здесь: `oauth.ts` назван в «Где в коде»; правило «один вход на Integration» записано в Amendment к ADR-0111.
- Без него: старый вход, закрываясь, мог бы стереть client, который зарегистрировал новый, а Sign out — стереть вход, начатый после него.
- Требование: [Что делаем](../issues/364-вход-integration-в-браузере-по-умолчанию.md#что-делаем)
- Риски и пробелы test-ов: если token-ы уже сохранены, Cancel ничего не отменяет: вход уже состоялся.

## 4. Адрес listener-а в регистрации

Code: `src/main/integrations/auth/oauth.ts:351-360` · key lines: 354

```ts
function clientMetadataOf(id: string, scope: string | undefined, redirectUrl: string = redirectUrlOf(id)): OAuthClientMetadata {
  return {
    client_name: 'worfy',
    redirect_uris: [...new Set([redirectUrlOf(id), redirectUrl])],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...(scope === undefined ? {} : { scope }),
  }
}
```

- Что делает: регистрирует у сервиса адрес окна и адрес listener-а вместе с портом; следующий вход слушает тот же порт.
- Почему здесь: `oauth.ts` назван в «Где в коде»; причина записана в Amendment к ADR-0111: сравнивают ли сервисы порт, не проверено.
- Без него: сервис, который сравнивает адрес посимвольно, отказал бы браузеру: порт каждый раз был бы другим.
- Требование: [Что делаем](../issues/364-вход-integration-в-браузере-по-умолчанию.md#что-делаем)
- Риски и пробелы test-ов: проверено на stub-сервисе, который сравнивает порт. Если порт занят, worfy регистрирует ещё один client.

## 5. Какую страницу можно открыть

Code: `src/main/integrations/auth/oauth.ts:691-695` · key lines: 693

```ts
function signInPage(url: URL): string {
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !local) throw new Error('the service named a sign-in page that is not https://: it was not opened')
  return url.href
}
```

- Что делает: пропускает https и http на этом компьютере, остальное отклоняет до вызова `shell.openExternal`.
- Почему здесь: `oauth.ts` назван в «Где в коде»; правило записано в Amendment к ADR-0111.
- Без него: адрес называет сервис, и он мог бы открыть на компьютере человека `file:` или схему другой программы.
- Требование: [Что делаем](../issues/364-вход-integration-в-браузере-по-умолчанию.md#что-делаем)
- Риски и пробелы test-ов: сам текст страницы worfy не видит: ошибку на странице сервиса видит только человек, поэтому строка подсказывает окно worfy.

## 6. Строка, пока вход идёт

Code: `src/renderer/integrations/SignInLines.tsx:52-91` · key lines: 63, 65, 74, 79, 84

```tsx
  return (
    <div
      ref={box}
      tabIndex={-1}
      className={state === 'idle' ? 'w-signing w-signing--idle' : 'w-signing'}
      data-testid={state === 'idle' ? undefined : failed ? 'integration-sign-in-failed' : 'integration-signing-in'}
      data-via={via}
      onFocus={() => (inside.current = true)}
      onBlur={() => (inside.current = false)}
    >
      <span role="status" className="w-signing__text">
        {via === undefined ? null : waiting ? 'Signing out first…' : signingInText(via, machine)}
      </span>
      {via === 'browser' && !waiting ? <span className="w-signing__note">If it shows an error instead of the sign-in page, use a worfy window.</span> : null}
      {why === null ? null : (
        <span role="alert" className="w-signing__problem" data-testid="integration-sign-in-problem">
          {why}
        </span>
      )}
      {via === undefined && !(failed && problem?.via === 'browser') ? null : (
        <span className="w-signing__acts">
          {via === 'browser' && !waiting ? (
            <Button disabled={disabled} onClick={() => void signIns.openAgain(id)} data-testid="integration-open-again">
              Open again
            </Button>
          ) : null}
          {via === 'window' || waiting ? null : (
            <Button disabled={disabled} onClick={via === undefined ? onUseWindow : () => signIns.useWindow(id)} data-testid="integration-use-window">
              Use a worfy window
            </Button>
          )}
          {via === undefined ? null : (
            <Button disabled={disabled} onClick={() => void signIns.cancel(id)} data-testid="integration-sign-in-cancel">
              Cancel
            </Button>
          )}
        </span>
      )}
    </div>
  )
```

- Что делает: говорит, где закончить вход и на какой Machine, и даёт «Open again», «Use a worfy window» и «Cancel». Пока вход ждёт конца Sign out, говорит «Signing out first…» и даёт только «Cancel».
- Почему здесь: папка `src/renderer/integrations/` названа в «Где в коде»; отдельный файл нужен, потому что те же строки стоят в четырёх местах: раздел Project-а, Settings, Add integration и chip «MCP n/m».
- Без него: человек видел бы только «Signing in» и не мог бы ни вернуться к странице, ни отменить вход.
- Требование: [Что делаем](../issues/364-вход-integration-в-браузере-по-умолчанию.md#что-делаем)
- Риски и пробелы test-ов: раскладка проверена глазами на снимках обеих тем, широкое и узкое окно; данные на них вымышленные. О Sign out, начатом в другом окне worfy, строка не знает и говорит о браузере раньше, чем он откроется.

## 7. Что сознательно не меняли

- `integrations.signIn` без `via` по-прежнему открывает окно: так его зовут старые сборки по связи между Machine.
- У каждого окна свои cookie на Integration: это путь для второго аккаунта того же сервиса.

## 8. Как проверено

- Test-ы Integrations и их прямых пользователей, изменённые test-ы с `--repeats 9` (кроме «asks main once» в `mcp-chip`: с повторами он падает и без этих правок), `pnpm lint`, `pnpm typecheck` — exit 0. 96 mutant на оба ticket-а (364 и 376), все красные.
- e2e через браузер-заглушку и через окно написан, но локально не запускался: его, как и полный run, делает CI. gate fast не запускался. Настоящий вход в сервис не проверялся.

## Проверить себя

### 1. Человек нажал «Use a worfy window», а вкладка браузера потом вернулась с верным кодом. Что произойдёт?
Ответ: ничего: выбор другого пути завершил первый вход, его listener закрыт, а новый вход начинается после этого закрытия.
Строки: `src/main/integrations/auth/oauth.ts:885-918`

### 2. Почему браузеру не говорят «Signed in» сразу, как пришёл код?
Ответ: код ещё надо обменять на token, и сервис может отказать; ответ страницы ждёт конца входа.
Строки: `src/main/integrations/auth/oauth.ts:255-266`
