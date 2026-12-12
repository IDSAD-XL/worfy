# Code story — worfy-connector-catalogue 05: Строка из plugin-ов показывает адрес сервера (атрибуция, spec п. 4)

Kind: pr · Epic: worfy-connector-catalogue · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Строка из `anthropics/claude-plugins-official` в окне Add integration показывала имя, описание и пометку «from Claude
plugins», но не адрес сервера. Spec требует, чтобы строка показывала имя, адрес и описание без правок, со ссылкой на
plugin: так видно, куда worfy будет ходить, и атрибуция полная. Форма показывала «Plugin page» только рядом с полем
token-а, то есть не при входе по OAuth.

- Требование: [Что происходит](../issues/05-строка-из-plugin-ов-показывает-адрес.md#что-происходит)

## 2. Какой адрес показывать — одно правило для строки и формы

Code: `src/renderer/integrations/model.ts:176-180` · key lines: 180

```ts
/**
 * The address a row from Claude plugins shows, as the plugin wrote it; null for a row of worfy's checked list, which
 * shows none (worfy-connector-catalogue ticket 05; spec, decided without the owner, 4).
 */
export const pluginAddress = (entry: CatalogueEntry): string | null => (entry.source === 'claude-plugins' && entry.server.kind === 'http' ? entry.server.url : null)
```

- Что делает: даёт адрес сервера строки из plugin-ов как есть, без сокращения до host-а; для строки проверенного
  списка worfy — `null`.
- Почему здесь: Ticket называет `src/renderer/integrations/model.ts` в «Где в коде». Полный URL, а не host — потому что
  spec («Решения советника без владельца», п. 4) требует адрес без правок. Строки worfy без адреса — пункт 3 «Что
  строить».
- Без него: строка и форма решали бы каждая сама, и одна из них могла бы показать адрес у строки worfy.
- Требование: [Что строить, пункты 1–3](../issues/05-строка-из-plugin-ов-показывает-адрес.md#что-строить)
- Риски и пробелы test-ов: строка из plugin-ов всегда `http` (схема файла данных), поэтому ветка без адреса у такой
  строки test-ом не проверяется.

## 3. Адрес в строке каталога

Code: `src/renderer/integrations/AddIntegrationDialog.tsx:194-205` · key lines: 194, 200, 201

```tsx
  const address = pluginAddress(entry)
  return (
    <li>
      <button type="button" className="w-int-catalogue__item" onClick={onPick} data-key={entry.key}>
        <span className="w-int-catalogue__name">{entry.name}</span>
        <span className="w-int__note w-int-catalogue__hint">{entry.hint}</span>
        {address === null ? null : (
          <span className="w-mono w-int__note w-int-catalogue__address" title={address} data-testid="add-integration-row-address">
            {address}
          </span>
        )}
        {entry.source === 'claude-plugins' ? (
```

- Что делает: под описанием строки из plugin-ов — адрес моноширинным шрифтом, в одну строку; длинный обрывается на «…»
  (CSS `.w-int-catalogue__address`), полный — в `title`.
- Почему здесь: Ticket называет этот файл; адрес — часть строки, как имя и описание. Почему в одну строку, а не
  переносом, — not recorded.
- Без него: человек не видит, на какой сервер worfy подключится, пока не откроет форму.
- Требование: [Что строить, пункт 1](../issues/05-строка-из-plugin-ов-показывает-адрес.md#что-строить)
- Риски и пробелы test-ов: test проверяет текст адреса в DOM, а не то, как он обрезан на экране: CSS в jsdom не
  считается. Поиск по адресу не ищет — так и задумано, test-а на это нет.

## 4. Полный адрес и «Plugin page» в форме

Code: `src/renderer/integrations/AddIntegrationDialog.tsx:380-394` · key lines: 381, 384, 389

```tsx
      <span className="w-int__note">{entry.hint}</span>
      {address === null ? null : (
        // Where worfy will connect, in full, with the plugin the row comes from (worfy-connector-catalogue ticket 05).
        <span className="w-int__note" data-testid="add-integration-address">
          Server: <span className="w-mono w-int__address" data-testid="add-integration-address-url">{address}</span>
          {entry.pluginUrl === null ? null : (
            <>
              {' · '}
              <Button variant="link" onClick={() => void invoke('shell.openExternal', { url: entry.pluginUrl ?? '' })}>
                Plugin page
              </Button>
            </>
          )}
        </span>
      )}
```

- Что делает: под описанием формы — «Server: <полный адрес> · Plugin page» при любом способе входа. Кнопка «Plugin page»
  ушла из подсказки поля token-а сюда, чтобы в форме не было двух одинаковых кнопок.
- Почему здесь: пункт 2 «Что строить» — полный адрес рядом с «Plugin page»; spec, п. 4 — ссылка на plugin. Раньше
  кнопка была только у поля token-а, и при входе по OAuth ссылки на plugin не было.
- Без него: при входе по OAuth форма не показывала ни адреса, ни ссылки на plugin.
- Требование: [Что строить, пункт 2](../issues/05-строка-из-plugin-ов-показывает-адрес.md#что-строить)
- Риски и пробелы test-ов: окно token-а при следующем входе (`dialogs.tsx`) не тронуто и по-прежнему показывает свою
  «Plugin page»; адреса там нет — Ticket его не просит.

## 5. Что сознательно не меняли

- Строки проверенного списка worfy: адреса у них нет, как и раньше.
- Поиск ищет только в имени и описании; отсев строк с host-ом проверенного списка прежний.
- Перевод `docs/features/ru/integrations.md` правлен в том же PR, его строка commit-а `same-pr` осталась верной.

## 6. Как проверено

- `node scripts/vitest-electron.mjs` на `add-integration-dialog`, `integrations-section`, `settings-integrations`,
  `integrations-catalogue`, `project-settings-shell` — exit 0 (127 test-ов); до правки два новых test-а красные.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, каждый красный: `pluginAddress` без условия на источник; строка без адреса; адрес в форме только при входе
  по token-у.
- e2e и gate локально не запускались: CI.

## Проверить себя

1. Почему строка показывает полный URL, а не только host, хотя host короче?
   - Ответ: spec требует адрес без правок ради атрибуции; host — уже правка адреса.
   - Строки: `src/renderer/integrations/model.ts:180`
2. Что увидит человек, который выбрал строку из plugin-ов, а сервер ответил, что входит по OAuth?
   - Ответ: тот же «Server: <адрес> · Plugin page» под описанием: блок не зависит от способа входа.
   - Строки: `src/renderer/integrations/AddIntegrationDialog.tsx:381-384`
3. Почему у строки Jira из проверенного списка адреса нет, хотя у неё тоже есть `server.url`?
   - Ответ: `pluginAddress` даёт адрес только строкам с источником `claude-plugins`.
   - Строки: `src/renderer/integrations/model.ts:180`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Review of #2882 (worfy-connector-catalogue/05), head aa73ddfd6c15450982fb6f6e3aa4f66c691bc2bd, lens correctness.
>
> Low:
> - .scratch/worfy-connector-catalogue/issues/04-документ-функции-adr-0111-и-приёмка-владельцем.md:5-7 — Blocked reason and Action of ticket 04 are in English (the Orchestrator's brief gave them so); tickets are Russian by the rules.
>
> Checked: the form of a plugin row shows «Server: <url> · Plugin page» once for every sign-in way (AddIntegrationDialog.tsx:381-394); every plugin row is http with a required pluginUrl (plugin-catalogue.ts:22,36,46), so no row loses the link; worfy rows: pluginAddress null (model.ts:180) and pluginUrl null (catalogue.ts:157), unchanged; the URL is shown as in the data file; search still by name and description (model.ts:190); ticket 04 status parses (epic-status 3/5, 04 blocked); en and ru pages agree with the code.
> Runs: pnpm install --frozen-lockfile exit 0; vitest on 4 files exit 0 (81 tests); check-feature-docs exit 0; pnpm typecheck exit 0; reviewer mutant on model.ts:180 red (2 tests).
>
> Review depth: medium — ticket header
> Review tokens: 64810
