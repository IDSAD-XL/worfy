# 03: Поиск в Add integration и пометка источника «from Claude plugins»

Type: task
Status: done 2026-12-12T17:36Z
PR: #2878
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/add-integration-dialog.test.tsx test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx` exit 0 · mac - · 305f17422
  - evidence: review pass · PR #2878 · - - · 8f6326265c7f405c53204216249baea13b23bbfa
- [ ] e2e test: поиск находит строку «from Claude plugins», Add открывает вход.
  - evidence: review pass · PR #2878 · - - · 8f6326265c7f405c53204216249baea13b23bbfa
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49003090390/job/150729136768 · ci - · 8f6326265c7f405c53204216249baea13b23bbfa

## Итог

- Сначала падающие: 10 новых unit test-ов в `test/unit/add-integration-dialog.test.tsx`,
  `test/unit/integrations-section.test.tsx`, `test/unit/settings-integrations.test.tsx` и новый файл
  `test/unit/integrations-service-entry.test.ts` — красные до правки, после — зелёные. Четыре mutant-а, каждый красный:
  `status !== 401` → `status >= 500` в `signInWayOf` (его пропустило review Ticket-а 02; ловит новый contract test);
  без отсева строки с host-ом проверенного списка; без строки из plugin-ов для сервера Claude Code; main без файла-замены.
- Окно Add integration: поле поиска «Search the catalogue» по имени и описанию, каждое слово, без регистра, локально
  (`catalogueView` в `src/renderer/integrations/model.ts`). Сверху группа «worfy» без пометки, ниже «From Claude
  plugins», у каждой строки пометка «from Claude plugins» вместо способов входа; список plugin-ов прокручивается, описание —
  не больше двух строк. Строка из plugin-ов с host-ом проверенного списка не показывается (данные Ticket-а 01 их уже не
  содержат; отсев в окне — вторая защита). Custom server виден при любом поиске; ничего не нашлось — строка об этом.
- Ключи строк в списке — `entry.key` (`claude-plugins:<plugin>` или `claude-plugins:<plugin>:<server>`, как пишет скрипт
  импорта Ticket-а 01), не индекс; test проверяет, что они совпадают с ключами каталога и не повторяются. Формат ключа не
  менялся: он уже хранится в `service` добавленных Integration-ов.
- Integration из строки plugin-а показывает имя сервера, а не ключ: Project settings → Integrations и Settings →
  Integrations ищут строку через `serviceEntry`. «Add as integration» в «From Claude Code» теперь есть и у сервера
  plugin-а, которого каталог знает: Claude Code называет его `plugin:<plugin>:<server>` (worfy свой пишет через `_`);
  сначала, как раньше, проверенный список по словам в имени.
- Contract test: сервер, который пускает `initialize` без token-а (200), получает token, хотя metadata OAuth у него есть.
- e2e (Seam 3) написан, локально не запускался (правило владельца: без локального e2e): поиск «context7» находит строку с
  пометкой, строка открывает форму, main спрашивает сервер. **Решено без владельца:** чтобы e2e не ходил в сеть, main
  берёт строки из plugin-ов из файла `WORFY_CLAUDE_PLUGINS_FILE`, если он задан (`src/main/integrations/service-entry.ts`,
  `mainServiceEntry`; через него ищут `store.add` и канал `integrations.signInWay`). В e2e это та же строка context7 с
  адресом `https://localhost:<закрытый порт>/mcp`: сервер не отвечает, форма показывает причину и поле token-а. Окно
  по-прежнему показывает строки встроенного файла данных.
- **Вне следа Ticket-а:** `src/main/integrations/service-entry.ts` (новый), `src/main/integrations/store.ts`,
  `src/main/ipc/integrations.ts`, `src/shared/integrations/plugin-catalogue.ts` (`pluginRowsOf`) — ради e2e без сети;
  `src/renderer/integrations/IntegrationsSection.tsx`, `src/renderer/settings/IntegrationsSection.tsx`,
  `src/renderer/integrations/ClaudeServers.tsx` — имя сервера вместо ключа (по брифу); `docs/features/integrations.md` —
  поиск, группа и файл-замена (русский перевод не правился, ADR-0088).
- Открытый вопрос владельцу: публичный сервер без входа (например, context7 работает анонимно) всё равно получает поле
  token-а — способа «без входа» у строки из plugin-ов нет, как велит spec («иначе — поле token-а»).
