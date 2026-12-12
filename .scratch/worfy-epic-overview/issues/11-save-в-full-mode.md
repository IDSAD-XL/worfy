# 11: «Save» в Full mode — правки обзора уходят Orchestrator-у на docs PR

Type: task
Status: done 2026-12-09T08:01Z
PR: #2836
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-save.test.ts test/contract/product-save-signal.test.ts` exit 0 · mac - · 3408f3e68652d21b08dbe2849ab0c24ec8053058
  - evidence: review pass · PR #2836 · - - · 9174c1e90632f918a60300de5c0befd0ae91d955
- [ ] Contract test: файл, изменённый в main после версии правки, назван отдельно; правка в папке данных сохранена.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-save.test.ts test/contract/product-save-signal.test.ts` exit 0 · mac - · 3408f3e68652d21b08dbe2849ab0c24ec8053058
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-save.test.ts test/contract/product-save-signal.test.ts` exit 0 · mac - · d4aa51f72f692e70463cbb9cbd4ac82164925765
  - evidence: review pass · PR #2836 · - - · 9174c1e90632f918a60300de5c0befd0ae91d955
- [ ] Contract test: когда main несёт текст правки, правка уходит из папки данных.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-save.test.ts` exit 0 · mac - · 3408f3e68652d21b08dbe2849ab0c24ec8053058
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-save.test.ts` exit 0 (merged only after the edit version) · mac - · d4aa51f72f692e70463cbb9cbd4ac82164925765
  - evidence: review pass · PR #2836 · - - · 9174c1e90632f918a60300de5c0befd0ae91d955
- [ ] Contract test: без правок сообщения нет; `test/contract/product-save-signal.test.ts` зелёный без правок ожиданий.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-save.test.ts test/contract/product-save-signal.test.ts` exit 0 · mac - · 3408f3e68652d21b08dbe2849ab0c24ec8053058
  - evidence: review pass · PR #2836 · - - · 9174c1e90632f918a60300de5c0befd0ae91d955
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48253126556/job/148137181741 · ci - · 9174c1e90632f918a60300de5c0befd0ae91d955

## Итог

«Save» в Full mode — канал `epic.save` (`project`, `write`; `src/shared/ipc/epic-edit.ts`, обработчик —
`src/main/ipc/epic-edit.ts`). Кнопку зовёт Ticket 12; без нажатия «Save» правки обзора никуда не уходят: `product_save` и
закрытие Node Product Session их не отправляют.

- **Сбор** — все несохранённые правки Project-а из папки данных (`epic-edits.json` Ticket-а 10, второго хранилища нет),
  против самого нового main, в той же очереди Project-а, что `epic.edit` и `epic.undo`. Отправка — после очереди.
- **Сообщение** — `overviewSaveMessage` в `src/main/product/save-signal.ts`, через тот же `send`, что у `product_save`
  (`appSaveSignal`: Session Orchestrator-а, занятый Orchestrator получает его после своего хода). В нём для каждой правки:
  путь в репозитории, blob main, на котором она сделана, blob нового текста и сам текст в блоке, чей забор длиннее
  любого ряда обратных кавычек в тексте; пометки «CRLF line endings» и «no newline at the end». Просьба: docs PR из ветки
  от main, остальные изменения checkout-а не трогать; перед записью сверить blob main с версией правки, после записи —
  `git hash-object` с новым blob-ом (иначе файл не commit-ить и сказать владельцу). Blob считается SHA-1 или SHA-256 —
  как у версии правки.
- **Конфликт** — правка, чей файл main изменил после её версии (или удалил), названа отдельным списком «do not save»
  без текста и остаётся в папке данных; чтение по-прежнему показывает обе версии.
- **После merge** — правка, текст которой main несёт сейчас или нёс раньше (docs PR влит, потом main изменил файл
  снова: история файла на main по `git log --raw`, от старых изменений к новым, только после изменения, которое дало
  версию правки), уходит из папки данных при «Save» и попадает в ответ `dropped`; это не конфликт. Текст, который main
  имел только до версии правки (правка возвращает раздел к старому тексту), влитым не считается: такая правка остаётся
  и, если main ушёл, названа конфликтом (review PR #2836). Пометка «not in main yet» гасла и раньше, при чтении.
- **Без отправки** — нет правок к сохранению (или только конфликты): ответ `nothing`, сообщения нет; те же правки второй
  раз — `already`; Autopilot ведёт Orchestrator-а — `autopilot`; Silent mode — `silent` (там «Done» и есть запись).

Test-ы: `test/contract/epic-save.test.ts` (8, канал над настоящим git и fake Orchestrator-ом), в
`test/contract/product-save-signal.test.ts` — 6 новых (сообщение, SHA-256, конфликт, нет правок, повтор и Autopilot,
`product_save` не изменился), прежние ожидания не тронуты; `test/unit/link-access.test.ts` — `epic.save` среди вызовов
`write`. Mutant-ы — красные: без проверки истории main, blob всегда SHA-1, конфликт среди правок к сохранению, забор
всегда из трёх кавычек, без удаления правки из папки данных; после review PR #2836 — поиск по всей истории main вместо
истории после версии правки, начало после изменения, которое увело файл с версии правки.
