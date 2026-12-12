# 03: Поиск в Add integration и пометка источника «from Claude plugins»

Type: task
Status: claimed 2026-12-12T17:02Z
Branch: worfy-connector-catalogue/03
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 3; «Решение»; «Решения советника без владельца», 3; «Решения по
реализации»; «Решения по test-ам», Seam 3; истории 1, 2, 5, 8; «Волны», Wave 2;
[заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md), «Связи с другими
Epic-ами» (общие экраны)

Кто: агент. Глубина review — `medium`.

## Что происходит

- Окно Add integration — короткий список и Custom server (`src/renderer/integrations/AddIntegrationDialog.tsx`,
  `src/renderer/integrations/model.ts`); поиска нет.
- Файл данных каталога и источник строки — Ticket 01; вход для строки без способа входа — Ticket 02.
- `worfy-mcp-accounts/01` меняет те же экраны Integrations: если Wave-ы двух Epic-ов совпадут по времени, не держать
  эти два Ticket-а в одно время.

## Что строить

1. **Поле поиска** по имени и описанию, локально, без сети.
2. **Группы**: сверху «worfy» (проверенный список, без пометки), ниже — «from Claude plugins». Строка с host-ом из
   проверенного списка показывается только проверенной. Custom server — как сейчас.
3. **Add** создаёт Integration, как сейчас; две Integration одного сервиса — с разными метками.
4. ADR нет.

## Где в коде

- `src/renderer/integrations/AddIntegrationDialog.tsx`, `src/renderer/integrations/model.ts`,
  `src/renderer/integrations/integrations.css`
- `test/unit/add-integration-dialog.test.tsx`, `test/e2e/integrations.spec.ts` — новые случаи рядом

## Test-ы

- Unit: поиск по имени и описанию; группы и пометка; строка с host-ом из проверенного списка не дублируется.
- e2e (Seam 3): поиск находит строку «from Claude plugins», Add открывает вход.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Unit test окна: поиск, группы, пометка источника, без дублей.
- [ ] e2e test: поиск находит строку «from Claude plugins», Add открывает вход.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
