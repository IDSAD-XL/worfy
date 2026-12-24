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

## 3. Замена набора и копия в памяти

Code: `src/main/integrations/store.ts:310-320` · key lines: 313, 316

```ts
  replaceSecrets(id: string, secrets: IntegrationSecrets): void {
    const change = this.wholeSet(this.existing(id), secrets)
    try {
      this.secrets.update(change)
      this.unwritten.delete(id)
    } catch (error) {
      this.unwritten.set(id, change)
      // The error of the secret store names the file and the code, never a value.
      console.warn(`[integrations] ${id}: its sign-in is kept in memory until it can be written: ${error instanceof Error ? error.message : 'the write failed'}`)
    }
  }
```

- Что делает: пишет новый набор вместо прежнего. Если система отказала, оставляет его в памяти и пишет в log файл и код ошибки.
- Почему здесь: `store.ts` назван в ticket-е. Почему копия в store, а не в OAuth: через store читают секреты и proxy, и вырезание token-ов.
- Без него: tool отвечает ошибкой или «Sign-in needed», хотя сервис уже выдал новые token-ы.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: копия живёт до закрытия worfy. Отказ сыгран подменой `renameSync`, настоящий antivirus не проверялся.

## 4. Повтор записи при чтении

Code: `src/main/integrations/store.ts:328-340` · key lines: 332, 336

```ts
  secret(id: string, part: IntegrationSecretPart): string | undefined {
    const change = this.unwritten.get(id)
    if (change !== undefined) {
      try {
        this.secrets.update(change)
        this.unwritten.delete(id)
      } catch {
        // Still refused: replaceSecrets has said so in the log.
        return change[secretKey(id, part)]
      }
    }
    return this.secrets.get(secretKey(id, part))
  }
```

- Что делает: при чтении секрета сначала дописывает отложенный набор; при новом отказе отвечает из памяти.
- Почему здесь: ticket просит повторять запись при следующем обращении к token-ам, а все обращения идут через этот метод.
- Без него: token-ы остались бы только в памяти, и после закрытия worfy пришлось бы входить снова.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: пока диск отказывает, каждое чтение секрета этой Integration — ещё одна попытка записи; цена не измерена.

## 5. Sign out и Remove

Code: `src/main/integrations/store.ts:352-356` · key lines: 354, 355

```ts
  deleteSecrets(id: string): void {
    const integration = this.existing(id)
    this.unwritten.delete(id)
    this.secrets.update(this.wholeSet(integration, {}))
  }
```

- Что делает: сначала забывает копию в памяти, потом удаляет все ключи Integration одной записью.
- Почему здесь: ticket требует, чтобы Sign out и Remove стирали и копию в памяти; `remove` вызывает этот же метод.
- Без него: следующее чтение вернуло бы token-ы в файл после Sign out.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: если отклонена и эта запись, Sign out кончается ошибкой, а в файле остаётся прежний набор.

## 6. Token-ы после refresh-а

Code: `src/main/integrations/auth/oauth.ts:344-350` · key lines: 348

```ts
    saveTokens: (tokens) => {
      // Both are replaced: after a refresh that gave no new refresh token the package hands the old one back itself
      // (refreshAuthorization, RFC 6749 6). In one write, and from memory while the disk refuses it: the service has
      // ended the refresh token before this one (worfy-polish ticket 355).
      store.replaceSecrets(id, { client: store.secret(id, 'client'), access: tokens.access_token, refresh: tokens.refresh_token })
      onSaved()
    },
```

- Что делает: отдаёт store весь набор сразу: прежний client, новый access и новый refresh.
- Почему здесь: `saveTokens` назван в ticket-е как место, где записей было несколько.
- Без него: новые token-ы шли бы в файл отдельными записями.
- Требование: [Что делаем](../issues/355-oauth-refresh-одна-запись-secrets.md#что-делаем)
- Риски и пробелы test-ов: тем же путём идёт и новый вход, поэтому при отказе записи он тоже работает из памяти.

## 7. Что сознательно не меняли

`setSecret` при отказе по-прежнему бросает ошибку: token, введённый руками, человек видит и может ввести снова. ADR-0111 не меняется: файл,
права и ключи те же.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts test/contract/integrations-store.test.ts test/unit/link-secrets-write.test.ts --repeats 9` — exit 0.
- Test-ы Integrations, Link и Masking — exit 0; `pnpm lint` и `pnpm typecheck` — exit 0.
- 14 mutant-ов, все красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему отклонённая запись не кончается ошибкой, как у `setSecret`?
Ответ: сервис уже погасил старый refresh token; если отбросить новый набор, вход потерян.
Строки: `src/main/integrations/store.ts:310-320`

### 2. Почему `deleteSecrets` забывает память до записи, а не после?
Ответ: если запись отклонена, после ошибки в памяти остались бы token-ы, от которых человек отказался.
Строки: `src/main/integrations/store.ts:352-356`
