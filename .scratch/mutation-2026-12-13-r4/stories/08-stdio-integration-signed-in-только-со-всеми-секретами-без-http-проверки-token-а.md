# Code story — mutation-2026-12-13-r4 08: stdio Integration: signed-in только со всеми секретами, без HTTP проверки token-а

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

`statusOf` показывает `needs-sign-in`, пока задан не каждый секрет Integration (token и секретные переменные stdio
server-а), а `integrationsSetSecret` проверяет token через HTTP только у HTTP server-а. Единственный test stdio
server-а брал Integration с `auth: 'none'`, поэтому два mutant-а оставались зелёными: «`every` → `some`»
(`src/main/ipc/integrations.ts:313`) и «`||` → `&&`» (`:517`).

- Требование: [Что происходит](../issues/08-stdio-integration-signed-in-только-со-всеми-секретами-без-http-проверки-token-а.md#что-происходит)

## 2. Нужны все секреты, а не один

Code: `src/main/ipc/integrations.ts:312-313` · key lines: 313

```ts
function statusOf(store: IntegrationStore, integration: Integration, errors: ReadonlyMap<string, string>): IntegrationStatus {
  if (!neededSecrets(integration).every((part) => store.hasSecret(integration.id, part))) return { state: 'needs-sign-in' }
```

- Что делает: пока хоть один нужный секрет (`access` и каждый `env:<NAME>`) не задан, статус — `needs-sign-in`.
- Почему здесь: Ticket называет эту строку (`:313`); почему так решено, в Ticket-е сказано: без второго секрета
  Session запускает server, и он падает при первом вызове.
- Без него: строка не менялась, PR её только проверяет; с `some` stdio Integration с одним token-ом показана
  `signed-in`.
- Требование: [Что происходит](../issues/08-stdio-integration-signed-in-только-со-всеми-секретами-без-http-проверки-token-а.md#что-происходит)
- Риски и пробелы test-ов: Integration с двумя и более секретными переменными отдельно не проверена; её держит тот же
  `every`.

## 3. HTTP проверка token-а — только у HTTP server-а

Code: `src/main/ipc/integrations.ts:517-517` · key lines: 517

```ts
      if (part !== 'access' || !checksToken(integration)) return { status: statusOf(machine, integration, errors) }
```

- Что делает: секретная переменная или token Integration, которую нельзя проверить по HTTP, только сохраняется, и
  ответ — `statusOf`; к сервису никто не обращается.
- Почему здесь: Ticket называет эту строку (`:517`); `checksToken` истинно только для `transport.kind === 'http'`.
- Без него: строка не менялась; с `&&` token stdio Integration идёт в `verifyTokenSignIn`, тот бросает «does not sign
  in with a token over http», и верный token не даёт `signed-in`.
- Требование: [Что происходит](../issues/08-stdio-integration-signed-in-только-со-всеми-секретами-без-http-проверки-token-а.md#что-происходит)
- Риски и пробелы test-ов: не записано.

## 4. Test-ы: только token, затем переменная и token

Code: `test/contract/integrations-token-auth.test.ts:525-539` · key lines: 528, 535, 536, 537

```ts
  it('with only its token set it still needs sign-in: every secret is needed, not one of them', async () => {
    const b = bench()
    const id = await addStdioWithToken(b)
    expect(await setSecret(b, id, ALPHA)).toEqual({ status: { state: 'needs-sign-in' } })
    expect(await b.call('integrations.status', { projectId: 'p1' })).toEqual({ statuses: [{ id, status: { state: 'needs-sign-in' } }] })
  })

  it('with its variable and then its token set it is signed-in, and no HTTP check of the token was made', async () => {
    const b = bench()
    const id = await addStdioWithToken(b)
    expect(await b.call('integrations.setSecret', { id, part: 'env:A', value: 'stdio-variable-value' })).toEqual({ status: { state: 'needs-sign-in' } })
    expect(await setSecret(b, id, ALPHA)).toEqual({ status: { state: 'signed-in' } })
    expect(stub.log).toEqual([])
    expect(await b.call('integrations.status', { projectId: 'p1' })).toEqual({ statuses: [{ id, status: { state: 'signed-in' } }] })
  })
```

- Что делает: через каналы `integrations.add`, `integrations.setSecret` и `integrations.status` добавляет stdio
  Integration с `auth: 'bearer'` и `secretEnv: ['A']` (helper `addStdioWithToken`, `:514`); первый test задаёт только
  token, второй — переменную, потом token, и проверяет, что HTTP stub не получил запросов.
- Почему здесь: Ticket называет этот файл и блок `the secret variables of a stdio server` (`:479`).
- Без него: оба mutant-а остаются зелёными.
- Требование: [Готово, когда](../issues/08-stdio-integration-signed-in-только-со-всеми-секретами-без-http-проверки-token-а.md#готово-когда)
- Риски и пробелы test-ов: server stdio не запускается (`command: 'local-tool'`), test-ы проверяют только статус; запуск с
  секретами проверяет прежний test блока.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/contract/integrations-token-auth.test.ts` — exit 0 без mutant-а (36 test-ов).
- Mutant «`every` → `some`» (`integrations.ts:313`) — exit 1, красные оба новых test-а.
- Mutant «`||` → `&&`» (`integrations.ts:517`) — exit 1, красные оба новых test-а.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему второй test проверяет ответ `setSecret` на `env:A`, а не только итог после token-а?
   Ответ: итог «оба секрета заданы» при `some` тоже `signed-in`; промежуточный ответ `needs-sign-in` после одной
   переменной и есть то, что ломает mutant «`every` → `some`» во втором test-е.
   Строки: `test/contract/integrations-token-auth.test.ts:535`
2. Как mutant «`||` → `&&`» проявляется в test-ах, если `stub.log` при нём тоже пуст?
   Ответ: token stdio Integration уходит в `verifyTokenSignIn`, тот бросает ошибку до любого запроса, и ожидание
   статуса после `setSecret` с token-ом падает.
   Строки: `test/contract/integrations-token-auth.test.ts:528`, `test/contract/integrations-token-auth.test.ts:536`
