# Code story — mutation-2026-12-13-r11 03: новый вход OAuth без refresh token не оставляет refresh token прошлого входа

Kind: pr · Epic: mutation-2026-12-13-r11 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

`saveTokens` provider-а Integration-а с входом через OAuth сначала оставляет из секретов только client, потом пишет
новый access token и refresh token, если сервис его дал. Выживший mutant S18-M3 удаляет эту очистку: после нового
входа без `refresh_token` в ответе остаётся refresh token прошлого входа, и proxy потом обновляет им новый access token.
Test-ы его не видели: OAuth stub на `authorization_code` всегда отдаёт `refresh_token`, и новый затирает старый.
Ticket — только test и fixture; код верен, правки кода нет.

- Требование: [Что происходит](../issues/03-новый-вход-oauth-без-refresh-token-не-оставляет-старый.md#что-происходит)

## 2. Код, который держит новый test

Code: `src/main/integrations/auth/oauth.ts:339-346` · key lines: 342, 344

```ts
    saveTokens: (tokens) => {
      // Both are replaced: after a refresh that gave no new refresh token the package hands the old one back itself
      // (refreshAuthorization, RFC 6749 6).
      keepOnly(store, id, ['client'])
      store.setSecret(id, 'access', tokens.access_token)
      if (tokens.refresh_token !== undefined) store.setSecret(id, 'refresh', tokens.refresh_token)
      onSaved()
    },
```

- Что делает: перед записью новых token-ов убирает все секреты Integration-а, кроме client; refresh token пишется,
  только если сервис его дал.
- Почему здесь: ticket называет `saveTokens` и очистку на `:342` в разделе «Где в коде»; почему после refresh без
  нового refresh token старый не теряется — сказано в комментарии: пакет сам возвращает старый.
- Без него: со входа без `refresh_token` остаётся refresh token прошлого входа — proxy может вернуть прежний аккаунт
  или получить отказ.
- Требование: [Что происходит](../issues/03-новый-вход-oauth-без-refresh-token-не-оставляет-старый.md#что-происходит)
- Риски и пробелы test-ов: строка не меняется в этом PR; её держит test шага 4.

## 3. Stub умеет вход без refresh token

Code: `test/fixtures/integrations/oauth-stub.ts:226-231` · key lines: 226, 228

```ts
          if (options.codeRefresh === false) {
            const { refresh_token: unissued, ...rest } = issue(given.clientId)
            refresh.delete(String(unissued))
            return json(response, 200, rest)
          }
          return json(response, 200, issue(given.clientId))
```

- Что делает: при `codeRefresh: false` ответ на обмен code идёт без `refresh_token`, а выданный `issue` refresh token
  снимается с учёта stub-а, чтобы его нельзя было предъявить. Без опции — прежний ответ.
- Почему здесь: ticket, «Что делаем», п. 1 — опция в `OAuthStubOptions`, по умолчанию прежнее поведение; ответ на
  grant `refresh_token` она не трогает (там `rotate`).
- Без него: stub всегда отдаёт новый refresh token, и он затирает старый даже с mutant-ом.
- Требование: [Что делаем, п. 1](../issues/03-новый-вход-oauth-без-refresh-token-не-оставляет-старый.md#что-делаем)
- Риски и пробелы test-ов: остальные пользователи stub-а опцию не передают; их test-ы зелёные.

## 4. Новый вход не оставляет старый refresh token

Code: `test/contract/integrations-oauth.test.ts:212-223` · key lines: 217, 222

```ts
  it('a new sign-in whose answer has no refresh token leaves no refresh token of an earlier sign-in', async () => {
    await stub.close()
    stub = await startOAuthStub({ codeRefresh: false })
    const id = addOAuth('Acme — client A')
    // What an earlier sign-in kept: the proxy would refresh the new access token with it, as the account signed in then.
    store.setSecret(id, 'refresh', 'rt-old-fake')
    await oauth.signIn(id)
    const kept = secrets()
    expect(kept[`${id}:access`]).toBeDefined()
    expect(stub.honours(kept[`${id}:access`] ?? '')).toBe(true)
    expect(kept).not.toHaveProperty(`${id}:refresh`)
  })
```

- Что делает: кладёт в store refresh token «прошлого входа» `rt-old-fake`, проходит вход через `IntegrationOAuth.signIn`
  против stub-а без refresh token и требует: access token есть и stub его принимает, ключа `<id>:refresh` нет.
- Почему здесь: ticket, «Что делаем», п. 2 — блок «sign-in with OAuth»; `providerOf` не экспортирован, поэтому test
  идёт через `signIn`.
- Без него: mutant S18-M3 выживает.
- Требование: [Что делаем, п. 2](../issues/03-новый-вход-oauth-без-refresh-token-не-оставляет-старый.md#что-делаем)
- Риски и пробелы test-ов: прошлый вход изображён записью в store, а не настоящим первым входом; что proxy делает,
  когда новый access token истекает без refresh token, здесь не проверено.

## 5. Как проверено

`node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts`: с mutant-ом S18-M3 (строка `keepOnly`
удалена) — exit 1, красный только новый test; с mutant-ом `keepOnly(store, id, ['client', 'refresh'])` — exit 1;
без mutant-ов — exit 0, 31 из 31. Три файла, которые берут stub (`integrations-oauth`, `integrations-linked-machine`,
`integrations-autopilot`) — exit 0, 40 test-ов. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему существующие test-ы входа не ловили mutant S18-M3?
   Ответ: stub на обмен code всегда давал новый refresh token, и `saveTokens` записывал его поверх старого — с очисткой
   и без неё результат одинаковый.
   Строки: `test/fixtures/integrations/oauth-stub.ts:226-231`
2. Зачем stub снимает с учёта refresh token, который не отдал?
   Ответ: `issue` регистрирует его как живой; без удаления stub принимал бы token, которого клиент никогда не получал.
   Строки: `test/fixtures/integrations/oauth-stub.ts:227-228`
