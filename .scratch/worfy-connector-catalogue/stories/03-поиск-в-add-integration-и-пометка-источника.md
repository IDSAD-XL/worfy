# Code story — worfy-connector-catalogue 03: Поиск в Add integration и пометка источника «from Claude plugins»

Kind: pr · Epic: worfy-connector-catalogue · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Окно Add integration показывало только короткий проверенный список и Custom server. Строки из
`anthropics/claude-plugins-official` (Ticket 01) и вход для них (Ticket 02) уже были, но в окне до строки можно было
дойти только по ключу `service`: поиска, группы и пометки источника не было. Integration из строки plugin-а в списке
показывала ключ `claude-plugins:…` вместо имени сервера.

- Требование: [Что строить](../issues/03-поиск-в-add-integration-и-пометка-источника.md#что-строить)

## 2. Поиск и отсев дублей — без React

Code: `src/renderer/integrations/model.ts:181-192` · key lines: 182, 187, 189, 190

```ts
export function catalogueView(query: string, checked: readonly CatalogueEntry[] = CATALOGUE, plugins: readonly CatalogueEntry[] = CLAUDE_PLUGINS_CATALOGUE): CatalogueView {
  const words = query.toLocaleLowerCase().split(/\s+/u).filter((word) => word !== '')
  const matches = (entry: CatalogueEntry): boolean => {
    const text = `${entry.name} ${entry.hint}`.toLocaleLowerCase()
    return words.every((word) => text.includes(word))
  }
  const hosts = new Set(checked.map(hostOf).filter((host) => host !== null))
  return {
    worfy: checked.filter((entry) => entry.server.kind === 'custom' || matches(entry)),
    plugins: plugins.filter((entry) => !hosts.has(hostOf(entry) ?? '') && matches(entry)),
  }
}
```

- Что делает: делит каталог на две группы. Строка видна, когда каждое слово поиска есть в её имени или описании, без
  регистра. Custom server виден всегда. Строка из plugin-ов с host-ом проверенного списка выпадает.
- Почему здесь: Ticket называет `src/renderer/integrations/model.ts` в «Где в коде». Поиск локальный, без сети — spec,
  история 8. Отсев по host-у — spec, «Решения советника без владельца», 3. Почему поиск по каждому слову, а не по фразе,
  — not recorded.
- Без него: окну нечем найти строку среди сотни строк plugin-ов; строка с host-ом проверенного списка могла бы
  показаться дважды.
- Требование: [Что строить, пункты 1 и 2](../issues/03-поиск-в-add-integration-и-пометка-источника.md#что-строить)
- Риски и пробелы test-ов: данные Ticket-а 01 уже не содержат строк с host-ом проверенного списка, поэтому отсев
  проверен на строках, придуманных в test-е. Поиск не учитывает опечатки и порядок слов.

## 3. Две группы в окне

Code: `src/renderer/integrations/AddIntegrationDialog.tsx:127-142` · key lines: 127, 130, 133, 135, 138

```tsx
          <div className="w-int__sect">worfy</div>
          <ul className="w-int-catalogue" data-testid="add-integration-catalogue">
            {view.worfy.map((entry) => (
              <CatalogueRow key={entry.key} entry={entry} onPick={() => setStep({ kind: 'form', entry })} />
            ))}
          </ul>
          {view.plugins.length > 0 ? (
            <>
              <div className="w-int__sect">From Claude plugins</div>
              <ul className="w-int-catalogue w-int-catalogue--plugins" data-testid="add-integration-plugins">
                {view.plugins.map((entry) => (
                  <CatalogueRow key={entry.key} entry={entry} onPick={() => setStep({ kind: 'form', entry })} />
                ))}
              </ul>
            </>
          ) : null}
```

- Что делает: сверху группа «worfy», ниже «From Claude plugins». Ключ строки в React — её `entry.key`, не индекс. Выбор
  строки открывает ту же форму, что и раньше; для строки из plugin-ов форма спрашивает сервер (Ticket 02).
- Почему здесь: Ticket называет `AddIntegrationDialog.tsx`; ключ из `entry.key`, а не из индекса, — требование брифа
  по итогам review Ticket-ов 01 и 02.
- Без него: строки из plugin-ов не видны в окне; ключ-индекс путал бы строки при смене поиска.
- Требование: [Что строить, пункты 2 и 3](../issues/03-поиск-в-add-integration-и-пометка-источника.md#что-строить)
- Риски и пробелы test-ов: вид списка (прокрутка, две строки описания) проверен только CSS-ом, снимок e2e — в CI.

## 4. Пометка источника

Code: `src/renderer/integrations/AddIntegrationDialog.tsx:191-193` · key lines: 191, 192

```tsx
        {entry.source === 'claude-plugins' ? (
          <span className="w-int-catalogue__ways w-int-catalogue__source">from Claude plugins</span>
        ) : (
```

- Что делает: строка из plugin-ов несёт пометку «from Claude plugins» на месте способов входа; у проверенных строк
  пометки нет.
- Почему здесь: spec, «Решения советника без владельца», 3: источник виден.
- Без него: человек не отличит проверенную строку от строки чужого каталога — история 2.
- Требование: [Что строить, пункт 2](../issues/03-поиск-в-add-integration-и-пометка-источника.md#что-строить)
- Риски и пробелы test-ов: нет.

## 5. Имя сервера вместо ключа

Code: `src/renderer/integrations/IntegrationsSection.tsx:346-346` · key lines: 346

```tsx
              const service = serviceEntry(integration.service)?.name ?? integration.service
```

- Что делает: строку Integration ищет в обоих каталогах, так что Integration из строки plugin-а показывает имя сервера.
  То же в `src/renderer/settings/IntegrationsSection.tsx`.
- Почему здесь: бриф называет эту строку; review Ticket-а 02 нашло, что она показывает ключ.
- Без него: в списке видно `claude-plugins:<plugin>:<server>` вместо имени.
- Требование: [Что строить, пункт 3](../issues/03-поиск-в-add-integration-и-пометка-источника.md#что-строить)
- Риски и пробелы test-ов: нет.

## 6. «Add as integration» для сервера plugin-а

Code: `src/renderer/integrations/model.ts:155-163` · key lines: 157, 160, 163

```ts
  const rows = CLAUDE_PLUGINS_CATALOGUE.filter((entry) => {
    // A row's key is claude-plugins:<plugin>, or claude-plugins:<plugin>:<server> for a plugin of several servers.
    const [, plugin = '', server] = entry.key.toLocaleLowerCase().split(':')
    return [':', '_'].some((mark) => {
      const head = `plugin${mark}${plugin}${mark}`
      return server === undefined ? lower.startsWith(head) && lower.length > head.length : lower === `${head}${server}`
    })
  })
  return rows.length === 1 ? rows[0]!.key : null
```

- Что делает: сервер Claude Code с именем `plugin:<plugin>:<server>` (или через `_`), которого не нашёл проверенный
  список, получает строку из plugin-ов — и кнопку «Add as integration» в «From Claude Code».
- Почему здесь: бриф называет поиск строки для «Add as integration» в `model.ts`. Что Claude Code называет сервер
  plugin-а именно так — not recorded в документах проекта; `_` — так worfy регистрирует свой `plugin_worfy_qmd`.
- Без него: «Add as integration» был только у серверов проверенного списка.
- Требование: [Что строить, пункт 3](../issues/03-поиск-в-add-integration-и-пометка-источника.md#что-строить)
- Риски и пробелы test-ов: у строки plugin-а с одним сервером имя сервера в ключе не хранится, поэтому любой сервер
  этого plugin-а ведёт на неё.

## 7. e2e без сети: строки-замены в main

Code: `src/main/integrations/service-entry.ts:14-19` · key lines: 15, 16, 17, 18

```ts
export function mainServiceEntry(key: string, env: NodeJS.ProcessEnv = process.env): CatalogueEntry | undefined {
  const path = env.WORFY_CLAUDE_PLUGINS_FILE
  if (path === undefined || path === '') return serviceEntry(key)
  if (standIn?.path !== path) standIn = { path, rows: pluginRowsOf(JSON.parse(readFileSync(path, 'utf8'))) }
  return catalogueEntry(key) ?? standIn.rows.find((entry) => entry.key === key)
}
```

- Что делает: без переменной — прежний `serviceEntry`. С `WORFY_CLAUDE_PLUGINS_FILE` строки из plugin-ов в main берутся
  из этого файла (той же формы, что файл данных). Через неё ищут строку `store.add` и канал `integrations.signInWay`.
- Почему здесь: бриф требует, чтобы строки e2e были на `https://localhost` и e2e не ходил в сеть. Строки каталога
  встроены в код, способа подменить их для e2e не было; решение этого PR — подмена только в main, окно показывает
  встроенные строки.
- Без него: форма строки из plugin-ов в e2e спросила бы настоящий сервер.
- Требование: [Test-ы](../issues/03-поиск-в-add-integration-и-пометка-источника.md#test-ы)
- Риски и пробелы test-ов: e2e локально не запускался (правило владельца), его проверит CI.

## 8. 200 без token-а — token, даже при metadata OAuth

Code: `test/contract/integrations-oauth.test.ts:671-679` · key lines: 674, 677, 678

```ts
    const open: typeof globalThis.fetch = (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      asked.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`)
      if (url === stub.url && init?.method === 'POST') return Promise.resolve(new Response('{"jsonrpc":"2.0","id":1,"result":{}}', { status: 200, headers: { 'content-type': 'application/json' } }))
      return globalThis.fetch(input, init)
    }
    expect(await signInWayOf(stub.url, { fetch: open })).toEqual({ auth: 'bearer', note: null })
    expect(asked).toEqual(['POST /mcp'])
    expect(stub.registrations).toEqual([])
```

- Что делает: OAuth-stub отвечает на `initialize` 200, а его discovery нашёл бы OAuth с регистрацией. Ответ — token, и
  discovery даже не начинается.
- Почему здесь: review Ticket-а 02 — mutant `status !== 401` → `status >= 500` выжил.
- Без него: решение «только 401 ведёт к OAuth» ничем не закреплено.
- Требование: [Решения по реализации](../spec.md#решения-по-реализации)
- Риски и пробелы test-ов: нет.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на 19 файлов unit и contract test-ов затронутых модулей — exit 0 (366 test-ов); до
  правки 10 новых test-ов и файл `integrations-service-entry.test.ts` красные.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, каждый красный: `status >= 500` в `signInWayOf`; без отсева по host-у; без строки из plugin-ов для сервера
  Claude Code; `mainServiceEntry` без файла-замены.
- e2e и gate локально не запускались: CI.

## Проверить себя

1. Почему e2e не может попасть в сеть, хотя окно показывает настоящие строки каталога с настоящими адресами?
   - Ответ: адрес строки берёт только main, а с `WORFY_CLAUDE_PLUGINS_FILE` main берёт его из файла-замены на
     `https://localhost`; окно в сеть не ходит.
   - Строки: `src/main/integrations/service-entry.ts:15-18`
2. Что увидит человек, если строка из plugin-ов указывает на тот же host, что строка проверенного списка?
   - Ответ: только проверенную строку: строка plugin-а выпадает при отборе.
   - Строки: `src/renderer/integrations/model.ts:187-190`
3. Почему поиск, который ничего не нашёл, всё равно оставляет одну строку?
   - Ответ: Custom server не отбирается поиском — любой другой адрес остаётся в один клик.
   - Строки: `src/renderer/integrations/model.ts:189`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Review of #2878 (worfy-connector-catalogue/03), head 8f6326265c7f405c53204216249baea13b23bbfa, lens correctness.
>
> Low findings (no rework):
> - src/main/integrations/service-entry.ts:16 — WORFY_CLAUDE_PLUGINS_FILE is not gated by app.isPackaged; rows still pass the same zod schema (https only), and other test overrides (WORFY_GH, WORFY_UPDATE_API, WORFY_CLAUDE_HOME) are not gated either. Optional: read it only when !app.isPackaged.
> - The host filter of plugin rows removes nothing today (no plugin host matches a checked-catalogue host); it is a guard for later imports.
>
> Checked: renderer and main cannot disagree on a row without the variable (both use serviceEntry; mainServiceEntry looks in the checked list first); 111 keys unique, React keys are entry.key; stored claude-plugins:<plugin> keys unchanged; serviceEntry switch keeps checked-catalogue Integrations as before; no mass reformatting (19 files, +674/-39); docs/features/integrations.md matches the code.
> Runs: pnpm install --frozen-lockfile exit 0; vitest on 9 files exit 0 (166 tests); pnpm typecheck exit 0; 4 reviewer mutants all killed. e2e not run locally (CI runs it).
>
> Review depth: medium — ticket header
> Review tokens: 80101

Code: `src/main/integrations/service-entry.ts:16-16` · key lines: 16

```ts
  if (path === undefined || path === '') return serviceEntry(key)
```
