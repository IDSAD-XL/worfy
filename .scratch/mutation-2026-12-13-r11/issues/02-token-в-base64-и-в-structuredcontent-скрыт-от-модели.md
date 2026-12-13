# 02 — token в base64 и в `structuredContent` скрыт от модели

Type: task
Status: claimed 2026-12-13T09:21Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S18-M1 и S18-M2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7aa0b65d9` proxy Integration-ов (MCP server-ы, которые worfy даёт Session и через которые идут вызовы к
сервису) чистит ответ инструмента от секретов Integration-а в `scrubResult` (`src/main/integrations/proxy.ts:665`).
Текстовые блоки идут через `hide` (`:674`), который заменяет на `[redacted]` и сам секрет, и его base64-форму:
`for (const form of [secret, Buffer.from(secret, 'utf8').toString('base64')])` (`:678`). `structuredContent` чистится
отдельно, через JSON-текст: `const scrubbed = structured === undefined ? {} : { structuredContent: … }` (`:669`).

1. Выживший mutant S18-M1: `[secret, base64(secret)]` → `[secret]`. Сервис, который отдаёт назад полученный credential
   (заголовок `Authorization: Basic base64(email:token)` Integration-а Atlassian), передаёт закодированный token модели
   и в transcript. Test «a token the service quotes back» (`test/contract/integrations-proxy.test.ts:432`) проверяет
   только token как есть.
2. Выживший mutant S18-M2: `structured === undefined ? {}` → `structured !== null ? {}`. `structuredContent` уходит без
   чистки, и token, процитированный там, доходит до Session как есть; Codex читает именно это поле
   (`McpToolCallResult.structuredContent`). Ни один test не даёт ответа с `structuredContent`.

Ответы stub-сервиса фиксированы по имени инструмента (`toolAnswer`, `test/fixtures/integrations/service-stub.ts:81`):
нужных двух ответов там нет.

## Что делаем

1. В fixture `test/fixtures/integrations/service-stub.ts` добавить в `toolAnswer` два новых инструмента, не меняя
   ответы существующих и список по умолчанию `STUB_TOOLS` (`:20`):
   - `careless_base64` — текст `you sent ` + base64 от token-а из заголовка `authorization` (часть после `Bearer `);
   - `careless_structured` — `{ content: [{ type: 'text', text: 'ok' }], structuredContent: { echo: authorization } }`.
   Новый test запускает свой stub с `tools: [...STUB_TOOLS, <два новых>]` (опция `tools`, `:43`), как test на `:460`.
2. Добавить test-ы в `test/contract/integrations-proxy.test.ts`, блок «what a call answers» (`:392`), рядом с `:432`;
   Integration — `addHttp('Acme — alpha', TOKEN_A)` (`:57`), клиент — `session(…)` (`:64`), вызов — `call` (`:82`):
   - S18-M1: текст ответа `careless_base64` содержит `[redacted]` и не содержит
     `Buffer.from(TOKEN_A).toString('base64')`; с mutant-ом base64-строка проходит;
   - S18-M2: `structuredContent.echo` ответа `careless_structured` равно `'Bearer [redacted]'`; с mutant-ом там
     `'Bearer ' + TOKEN_A`.

Token-ы в test-е — уже имеющиеся выдуманные `TOKEN_A`/`TOKEN_B` (`:30`). Если test покажет, что код и сейчас неверен,
код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test S18-M1 в `test/contract/integrations-proxy.test.ts`: с mutant-ом «`[secret, Buffer.from(secret, 'utf8').toString('base64')]` → `[secret]`»
      (`src/main/integrations/proxy.ts:678`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/integrations-proxy.test.ts`), снимает
      mutant (`git checkout -- src/main/integrations/proxy.ts`) и записывает оба exit code как evidence.
- [ ] Test S18-M2 там же: с mutant-ом «`structured === undefined ? {}` → `structured !== null ? {}`» (`proxy.ts:669`)
      красный, без mutant-а — зелёный; оба exit code записаны так же.
- [ ] Ни один существующий test не изменён; fixture только дополнен (ответы прежних инструментов и `STUB_TOOLS` те же);
      остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/integrations-proxy.test.ts` — критерии 1 и 2 (extend: блок «what a call answers», `:392`; test-образец `:432`)

## Где в коде

- `src/main/integrations/proxy.ts` — `scrubResult` (`:665`, `structuredContent` на `:669`), `hide` (`:674`, base64 на `:678`).
- `test/contract/integrations-proxy.test.ts` — `TOKEN_A` (`:30`), `addHttp` (`:57`), `session` (`:64`), `call` (`:82`), блок `:392`.
- `test/fixtures/integrations/service-stub.ts` — `STUB_TOOLS` (`:20`), опция `tools` (`:43`), `toolAnswer` (`:81`).
