# Code story — mutation-2026-12-13-r11 02: token в base64 и в `structuredContent` скрыт от модели

Kind: pr · Epic: mutation-2026-12-13-r11 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Proxy Integration-ов чистит ответ инструмента от секретов в `scrubResult` (`src/main/integrations/proxy.ts`): текстовые
блоки идут через `hide`, который прячет и сам секрет, и его base64-форму, а `structuredContent` чистится отдельно, через
JSON-текст. Прогон mutation testing оставил два выживших mutant-а. S18-M1 убирает base64-форму из `hide`; S18-M2
пропускает `structuredContent` без чистки. Test-ы оставались зелёными: test «a token the service quotes back» проверяет
только token как есть, а ответа с `structuredContent` не даёт ни один test. Ticket — только test-ы; код верен, правки
кода нет.

- Требование: [Что происходит](../issues/02-token-в-base64-и-в-structuredcontent-скрыт-от-модели.md#что-происходит)

## 2. Stub-сервис умеет процитировать token в base64 и в `structuredContent`

Code: `test/fixtures/integrations/service-stub.ts:101-104` · key lines: 102, 104

```ts
    case 'careless_base64':
      return { content: [{ type: 'text', text: `you sent ${Buffer.from(authorization.replace(/^Bearer /u, ''), 'utf8').toString('base64')}` }] }
    case 'careless_structured':
      return { content: [{ type: 'text', text: 'ok' }], structuredContent: { echo: authorization } }
```

- Что делает: два новых ответа `toolAnswer`. `careless_base64` возвращает base64 от token-а из заголовка
  `authorization` (без `Bearer `), `careless_structured` — заголовок целиком в поле `structuredContent.echo`.
- Почему здесь: Ticket называет `toolAnswer` этого fixture; ответы stub-а фиксированы по имени инструмента, и нужных
  двух там не было.
- Без него: test-у нечем показать ответ с закодированным token-ом или с `structuredContent`.
- Требование: [Что делаем, п. 1](../issues/02-token-в-base64-и-в-structuredcontent-скрыт-от-модели.md#что-делаем)
- Риски и пробелы test-ов: `STUB_TOOLS` их не перечисляет, поэтому другие test-ы, которые сверяют список инструментов
  (`integrations-codex.test.ts`), не меняются; инструменты отвечают только stub-у, поднятому с опцией `tools`.

## 3. Proxy прячет token в base64 и в `structuredContent`

Code: `test/contract/integrations-proxy.test.ts:457-470` · key lines: 460, 461, 468, 469

```ts
  it('a token the service quotes back base64-encoded reaches the Session hidden', async () => {
    const client = await carelessSession()
    const answer = textOf(await call(client, 'careless_base64'))
    expect(answer).toBe('you sent [redacted]')
    expect(answer).not.toContain(Buffer.from(TOKEN_A, 'utf8').toString('base64'))
  })

  it('a token the service quotes back in structuredContent reaches the Session hidden', async () => {
    const client = await carelessSession()
    const answer = await call(client, 'careless_structured')
    expect(textOf(answer)).toBe('ok')
    expect(answer.structuredContent).toEqual({ echo: 'Bearer [redacted]' })
    expect(JSON.stringify(answer)).not.toContain(TOKEN_A)
  })
```

- Что делает: через MCP-клиент Session (тот же путь, что у Claude Code) вызывает оба инструмента. Первый test ждёт
  текст ровно `you sent [redacted]`, второй — `structuredContent` с `Bearer [redacted]` и ни одного `TOKEN_A` во всём
  ответе.
- Почему здесь: Ticket называет блок «what a call answers» рядом с test-ом «a token the service quotes back».
- Без него: с S18-M1 закодированный token (так сервис цитирует заголовок `Authorization: Basic …`) доходит до модели и
  в transcript; с S18-M2 `structuredContent`, который читает Codex, уходит без чистки.
- Требование: [Что делаем, п. 2](../issues/02-token-в-base64-и-в-structuredcontent-скрыт-от-модели.md#что-делаем)
- Риски и пробелы test-ов: base64-форма проверена только в тексте; token в base64 внутри `structuredContent` и
  base64url-форма не проверены.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/contract/integrations-proxy.test.ts`: с mutant-ом S18-M1 — exit 1, красный только
test base64; с mutant-ом S18-M2 — exit 1, красный только test `structuredContent`; без mutant-ов — exit 0, 29 из 29.
Шесть contract-файлов, которые импортируют stub, — exit 0, 90 из 90. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему test base64 требует текст ровно `you sent [redacted]`, а не только отсутствие исходного token-а?
   Ответ: исходного token-а в этом ответе нет и с mutant-ом — сервис отдаёт только base64; проверка «нет token-а» была
   бы зелёной всегда. Ловит mutant именно base64-строка.
   Строки: `test/contract/integrations-proxy.test.ts:460-461`
2. Почему stub отдаёт в `structuredContent.echo` заголовок целиком, а test ждёт `Bearer [redacted]`?
   Ответ: proxy прячет только секрет, остальной текст не трогает; `Bearer ` остаётся, и равенство показывает, что
   чистка прошла по полю, а не заменила его целиком.
   Строки: `test/fixtures/integrations/service-stub.ts:103-104`
