# Code story — audit-2026-12-21 23: Integrations: proxy скрывает секреты в блоках `resource` и `_meta` и в ошибке после обновления токена

Kind: pr · Epic: audit-2026-12-21 · Ticket: 23 · PR: - · Language: ru

## 1. Что было не так

Proxy Integration-ов заменяет на `[redacted]` секрет, который сервер случайно вернул в ответе. Он смотрел только
текстовые блоки и `structuredContent`: текст блока `resource` и `_meta` уходили Session как есть. В ошибке он искал
секреты, с которыми соединение открыто, и не знал токена, обновлённого на этом же соединении.

- Требование: [Что происходит](../issues/23-integrations-proxy-скрывает-секреты-в-resource-meta-и-после-refresh.md#что-происходит)

## 2. Скрытие в `resource` и в каждом `_meta`

Code: `src/main/integrations/proxy.ts:668-676` · key lines: 669, 672, 673, 676

```ts
  const content = result.content.map((block): McpToolContent => {
    const scrubbed = scrubMeta(block, secrets)
    if (scrubbed.type === 'text') return { ...scrubbed, text: hide(scrubbed.text, secrets) }
    if (scrubbed.type !== 'resource') return scrubbed
    const resource = scrubMeta(scrubbed.resource, secrets)
    return { ...scrubbed, resource: typeof resource.text === 'string' ? { ...resource, text: hide(resource.text, secrets) } : resource }
  })
  const structured = result.structuredContent
  return { ...scrubMeta(result, secrets), content, ...(structured === undefined ? {} : { structuredContent: hideInJson(structured, secrets) }) }
```

- Что делает: у каждого блока скрывает `_meta`, у текста — `text`, у `resource` — ещё `resource.text` и `_meta` самого `resource`; затем `_meta` всего ответа.
- Почему здесь: п. 1 «Что делаем» называет `scrubResult`, `resource.text` и `_meta` ответа и блоков.
- Без него: сервер, который отдаёт отладочный дамп запроса, показывает токен агенту.
- Требование: [Что делаем, п. 1](../issues/23-integrations-proxy-скрывает-секреты-в-resource-meta-и-после-refresh.md#что-делаем)
- Риски и пробелы test-ов: `uri` блоков, `blob`, картинки и звук не просматриваются.

## 3. Обход JSON по значениям

Code: `src/main/integrations/proxy.ts:686-695` · key lines: 688, 689, 690, 694

```ts
function hideInJson(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') return hide(value, secrets)
  if (typeof value === 'number') {
    const text = hide(String(value), secrets)
    return text === String(value) ? value : text
  }
  if (Array.isArray(value)) return value.map((item) => hideInJson(item, secrets))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [hide(key, secrets), hideInJson(item, secrets)]))
}
```

- Что делает: проходит строки, ключи и числа; число, в котором нашёлся секрет, становится строкой, остальное сохраняет тип.
- Почему здесь: Ticket просит для `_meta` тот же обход, что у `structuredContent`. Прежний заменял текст в `JSON.stringify` и разбирал его снова; теперь оба зовут этот.
- Без него: секрет из одних цифр внутри числа давал не-JSON, `JSON.parse` бросал, и вызов tool-а падал.
- Требование: [Что делаем, п. 1](../issues/23-integrations-proxy-скрывает-секреты-в-resource-meta-и-после-refresh.md#что-делаем)
- Риски и пробелы test-ов: число проверено только в `_meta`; для `structuredContent` есть прежний test со строкой.

## 4. Ошибка после обновления токена

Code: `src/main/integrations/proxy.ts:457-459` · key lines: 459

```ts
        // The secrets kept now too, as in callTool: a token refreshed on this connection may be in the error.
        const failure: Failure =
          live !== null && signal?.aborted === true ? { kind: 'call', message: 'the call was cancelled' } : await this.failureOf(error, [...(live?.secrets ?? []), ...this.secretsOf(id)], live !== null)
```

- Что делает: отдаёт `failureOf` секреты открытого соединения вместе с теми, что хранятся сейчас.
- Почему здесь: п. 2 «Что делаем»; путь успеха в `callTool` уже берёт оба набора.
- Без него: OAuth обновил токен, соединение осталось, сервер ответил ошибкой с новым токеном — он виден агенту и в статусе Integration-а.
- Требование: [Что делаем, п. 2](../issues/23-integrations-proxy-скрывает-секреты-в-resource-meta-и-после-refresh.md#что-делаем)
- Риски и пробелы test-ов: test меняет токен в store и подставляет его в запрос сам, без настоящего OAuth refresh.

## 5. Что сознательно не меняли

- `scrubServiceText` в `auth/tokens.ts`: он уже скрывает то, что ему дали; не хватало списка секретов.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/integrations-proxy.test.ts` — exit 1 до правки (четыре новых test-а красные), exit 0 после; с `--repeats 9` — exit 0.
- Все `test/contract/integrations-*.test.ts` и `test/unit/integrations-*.test.ts` — exit 0; `pnpm typecheck` и `pnpm lint` — exit 0.
- Восемь mutant-ов (каждое место скрытия, список секретов ошибки, числа, ключи, прежний обход) — каждый exit 1.
- Ответ `gate fast` — в описании PR: к моменту коммита gate ещё не прошёл.

## Проверить себя

### 1. Почему для ошибки мало секретов, с которыми соединение открыто?
Ответ: обновлённый токен OAuth не открывает новое соединение, поэтому запрос уже несёт новый токен, а список соединения хранит старый.
Строки: `src/main/integrations/proxy.ts:457-459`

### 2. Что получит Session, если секрет `7331`, а в `_meta` стоит число `73310`?
Ответ: строку `[redacted]0`; вызов не падает, остальные числа остаются числами.
Строки: `src/main/integrations/proxy.ts:686-695`
