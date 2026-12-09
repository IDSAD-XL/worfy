# 11: «Save» в Full mode — правки обзора уходят Orchestrator-у на docs PR

Type: task
Status: claimed 2026-12-09T07:05Z
Blocked by: 10
Source: [spec.md](../spec.md), «Ticket-ы», 11; «Решение», 5 (Full mode); решения владельца по возражениям критика 1 и 3;
«Решения по реализации» («Save» в Full mode); «Риски» («Несохранённая правка в Full mode»); история 10; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Сигнал сохранения Product Session привязан к `docs/product`: `git status` (`src/main/product/save-signal.ts:89`,
  `statusArgs`), `ls-tree` main (`:143`, `mainHashes`) и script Orchestrator-а после merge. Он берёт изменённые файлы из
  checkout-а Project-а и сравнивает их с main, не с HEAD checkout-а (`save-signal.ts:11-12`). Инструмент
  `product_save` — `src/main/mcp/mind-map-server.ts`; сообщение Orchestrator-у уходит через `Session.send` и ждёт конца
  его хода.
- Правки обзора в checkout не лежат: они в папке данных worfy, с blob версии main (Ticket 10). В checkout worfy не пишет
  (ADR-0107, ADR-0005).

## Что строить

1. «Save» (вызов из Ticket-а 12, здесь — функция и канал) собирает все несохранённые правки обзора Project-а: путь,
   blob версии main, новый текст.
2. Сообщение Orchestrator-у расширяет сообщение `product_save`: пути вне `docs/product/` (spec, Ticket-ы, материалы),
   тексты правок и их версия main. Просьба: commit в ветку от main и обычный docs PR, другие изменения checkout-а не
   трогать.
3. Если main изменил файл после версии правки, Orchestrator поверх не пишет и сообщает об этом; правка остаётся в папке
   данных, обзор показывает обе версии.
4. После merge PR, когда main несёт текст правки, правка уходит из папки данных (пометка «not in main yet» гаснет).
5. Правок нет — сообщения нет, как у `product_save`.

## Где в коде

- `src/main/product/save-signal.ts`, `src/main/mcp/mind-map-server.ts`
- `src/main/ipc/epic-edit.ts` — список правок папки данных (канал Ticket-а 10)
- `src/main/agent/node-sessions.ts` — только если меняется отправка сообщения
- `test/contract/product-save-signal.test.ts` — дополнить; `test/contract/epic-save.test.ts` — новый (имя — предложение)

## Test-ы

Contract test-ы сигнала: сообщение с правками вне `docs/product/` и их версией main; правка, чей файл main уже
изменил, — названа отдельно; после merge правка уходит из папки данных; нет правок — нет сообщения; прежнее поведение
`product_save` для `docs/product/` не изменилось.

## Готово, когда

- [ ] Contract test: «Save» с правкой spec-а и Ticket-а — одно сообщение Orchestrator-у с путями, текстами и версией main.
- [ ] Contract test: файл, изменённый в main после версии правки, назван отдельно; правка в папке данных сохранена.
- [ ] Contract test: когда main несёт текст правки, правка уходит из папки данных.
- [ ] Contract test: без правок сообщения нет; `test/contract/product-save-signal.test.ts` зелёный без правок ожиданий.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
