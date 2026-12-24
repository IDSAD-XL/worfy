# Code story — worfy-polish 355: Обновлённые token-ы OAuth пишутся одной записью: отказ диска не стирает вход

Kind: pr · Epic: worfy-polish · Ticket: 355 · PR: - · Language: ru

## 1. Что было не так

После refresh-а worfy писал `secrets.json` до шести раз подряд: удалял секреты Integration, потом возвращал их по одному. Отказ одной записи
посередине терял вход: старый refresh token сервис уже погасил, новый не записан.

- Требование: [Что происходит](../issues/355-oauth-refresh-одна-запись-secrets.md#что-происходит)

## 2. Несколько ключей одной записью

Code: `src/main/link/secrets.ts:115-129` · key lines: 126, 127, 128

```ts
  update(changes: Readonly<Record<string, string | undefined>>): void {
    const current = this.load()
    const next = { ...current }
    let changed = false
    for (const [key, value] of Object.entries(changes)) {
      if (value !== undefined) next[key] = value
      else if (key in current) delete next[key]
      else continue
      changed = true
    }
    // Only keys that are not there to remove: nothing to write.
    if (!changed) return
    this.write(next)
    this.cache = next
  }
```

- Что делает: ставит и удаляет ключи в копии набора и пишет файл один раз; копия в памяти меняется только после удачной записи.
- Почему здесь: ticket называет хранилище секретов под `store.ts`; запись файла целиком через временный файл была здесь и раньше.
- Без него: замена набора остаётся цепочкой записей, и отказ между ними оставляет в файле половину.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: через `update` теперь идут и `set`, и `delete`, то есть секреты Link и Masking; их test-ы пройдены.

## 3. Набор после refresh-а и копия в памяти

Code: `src/main/integrations/store.ts:345-357` · key lines: 348, 352, 353

```ts
  replaceOrHoldSecrets(id: string, secrets: IntegrationSecrets): void {
    const change = this.wholeSet(this.existing(id), secrets)
    try {
      this.replaceSecrets(id, secrets)
    } catch (error) {
      this.forget(id)
      const held: HeldSecrets = { change, triedAt: this.clock.now(), clearTimer: () => undefined }
      held.clearTimer = this.clock.after(SECRETS_RETRY_MS, () => void this.writeHeld(id, held))
      this.unwritten.set(id, held)
      // The error of the secret store names the file and the code, never a value.
      console.warn(`[integrations] ${id}: its sign-in is kept in memory until it can be written: ${error instanceof Error ? error.message : 'the write failed'}`)
    }
  }
```

- Что делает: пишет новый набор вместо прежнего. Если система отказала, оставляет его в памяти, ставит один timer на повтор через секунду и пишет в log файл и код ошибки.
- Почему здесь: `store.ts` назван в ticket-е. Через store секреты читают и proxy, и вырезание token-ов, поэтому копию видят оба.
- Без него: tool отвечает ошибкой или «Sign-in needed», хотя сервис уже выдал новые token-ы. Без timer-а закрытие worfy до
  следующего чтения оставило бы в файле погашенные token-ы.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: копия живёт до закрытия worfy; закрытие в первую секунду её теряет. Отказ сыгран подменой `renameSync`, настоящий antivirus не проверялся.

## 4. Повтор записи при чтении

Code: `src/main/integrations/store.ts:384-388` · key lines: 386

```ts
  secret(id: string, part: IntegrationSecretPart): string | undefined {
    const held = this.unwritten.get(id)
    if (held !== undefined && (this.clock.now() - held.triedAt < SECRETS_RETRY_MS || !this.writeHeld(id, held))) return held.change[secretKey(id, part)]
    return this.secrets.get(secretKey(id, part))
  }
```

- Что делает: при чтении секрета дописывает отложенный набор, но не чаще раза в секунду; между попытками отвечает из памяти.
- Почему здесь: ticket просит повторять запись при следующем обращении к token-ам, а все обращения идут через этот метод.
- Без него: token-ы остались бы только в памяти. Без паузы один вызов tool-а пробовал бы запись 6–7 раз, и каждая держит main.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: часы в test-е подставные; сколько длится одна попытка на Windows, не измерено.

## 5. Sign out и Remove

Code: `src/main/integrations/store.ts:400-404` · key lines: 402, 403

```ts
  deleteSecrets(id: string): void {
    const integration = this.existing(id)
    this.forget(id)
    this.secrets.update(this.wholeSet(integration, {}))
  }
```

- Что делает: сначала забывает копию в памяти, потом удаляет все ключи Integration одной записью.
- Почему здесь: ticket требует, чтобы Sign out и Remove стирали и копию в памяти; `remove` вызывает этот же метод.
- Без него: следующее чтение вернуло бы token-ы в файл после Sign out.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: если отклонена и эта запись, Sign out кончается ошибкой, а в файле остаётся прежний набор.

## 6. Новый вход: всё или ничего

Code: `src/main/integrations/auth/oauth.ts:723-737` · key lines: 725, 727, 730

```ts
  private keepSignIn(id: string, signIn: IntegrationSignIn, secrets: IntegrationSecrets): void {
    const before = this.store.get(id)?.signIn ?? null
    this.store.setSignIn(id, signIn)
    try {
      this.store.replaceSecrets(id, secrets)
    } catch (error) {
      try {
        this.store.setSignIn(id, before)
      } catch {
        // The refusal of the secrets is the error to show.
      }
      throw error
    }
    this.saved(id)
  }
```

- Что делает: пишет время входа, потом token-ы вместе с client-ом. При отказе возвращает прежнее время и бросает ошибку; память не трогает.
- Почему здесь: решение после первого review; `oauth.ts` назван в ticket-е.
- Без него: вход показал бы Signed in, а после restart-а из файла вернулся бы прежний вход, возможно другого аккаунта.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: если система откажет и возврату времени, в списке останется время неудавшегося входа; token-ы будут прежние.

## 7. Client нового входа ждёт его token-ов

Code: `src/main/integrations/auth/oauth.ts:331-337` · key lines: 335

```ts
    saveClientInformation: async (information) => {
      // The proxy only stamps the kept client with its issuer; a new registration is a sign-in's.
      const kept = keptOf(store, id)
      if (signIn === undefined && kept.client?.client_id !== information.client_id) return unauthorized('sign-in needed: the client must register again')
      if (signIn !== undefined && (kept.access !== undefined || kept.refresh !== undefined)) registered = information
      else store.setSecret(id, 'client', JSON.stringify(information))
    },
```

- Что делает: пока есть token-ы прежнего входа, новый client остаётся у provider-а этого входа и пишется вместе с token-ами.
- Почему здесь: package сообщает о регистрации этим вызовом, ещё до окна входа.
- Без него: после неудачи прежние token-ы лежали бы рядом с чужим client-ом, и их refresh сервис отклонил бы.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: вход, не дошедший до token-ов, зарегистрирует client заново в следующий раз.

## 8. Что сознательно не меняли

`setSecret` при отказе по-прежнему бросает ошибку: token, введённый руками, человек видит и может ввести снова. ADR-0111 не меняется: файл,
права и ключи те же.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts test/contract/integrations-store.test.ts test/unit/link-secrets-write.test.ts --repeats 9` — exit 0.
- Test-ы Integrations — exit 0; `pnpm lint` и `pnpm typecheck` — exit 0.
- 14 mutant-ов первого круга, 11 второго и 7 третьего, все красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему отказ записи после refresh-а не ошибка, а при новом входе ошибка?
Ответ: refresh уже погасил старый token, терять новый нельзя. При новом входе прежний ещё работает, и человек у экрана может повторить.
Строки: `src/main/integrations/auth/oauth.ts:723-737`

### 2. Почему `deleteSecrets` забывает память до записи, а не после?
Ответ: если запись отклонена, после ошибки в памяти остались бы token-ы, от которых человек отказался.
Строки: `src/main/integrations/store.ts:400-404`
