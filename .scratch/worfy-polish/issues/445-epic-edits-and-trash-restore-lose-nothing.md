# 445 — Правки Epic-а и Restore из Trash ничего не теряют

Type: task
Status: claimed 2026-12-25T04:57Z
Branch: worfy-polish/445
Blocked by: 416
Source: глубокий review файлов (Opus, Fable; пункт 1 нашли обе), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `high`: файлы человека.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Restore из Trash (и ⌘Z после удаления) стирает запись Trash раньше, чем Node записан в `layout.json`: crash в эту секунду или неудачная запись, и заметки нет нигде (`src/main/layout/trash.ts:357-362`, `store.ts:508-532`). Запись Trash удаляется только после того, как Layout на диске; не записался — запись остаётся, человек видит ошибку. Повторный Restore после такого crash-а не создаёт двух Node. То же для картинки и Card.
2. Full mode: правка одного раздела файла не в UTF-8 (Latin-1) портит остальной текст: `main-ref.ts:407` декодирует с потерей, проверка кодировки есть только в Silent mode (`epic.ts:315`, `epic-edit.ts:270`). ADR-0123, пункт 7, обещает сохранить кодировку. Такой файл открывается как read only с причиной, правка отказана, уже начатые правки не отправляются испорченными.
3. «Save» стирает правку, если main возвращался к прежней версии файла (B → X → B → Y): `findIndex` в `src/main/ipc/epic-edit.ts:213` берёт первое появление B. Нужно последнее (`findLastIndex`); то же место в ветке ticket-а 416 на строке 214.
4. «Save» ставит сообщение Orchestrator-у в очередь; человек убирает его кнопкой ×, и следующий «Save» отвечает «were sent to the Orchestrator already» до перезапуска (`src/main/product/save-signal.ts:440-450`). Рядом с этим ответом есть «Send again», который отправляет. `product_save` получает тот же выход словами, понятными агенту. Без явного повтора второе такое же сообщение не уходит.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления; для 1 с настоящим диском и неудачной записью; для 2 также BOM и CRLF.
- [ ] Прежние test-ы Layout, Trash, Epic overview и Save зелёные, mutant-ы красные. `docs/features/epic-overview.md`, `storage-and-diagnostics.md`, `product-session.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/layout/trash.ts`, `store.ts`, `src/main/ipc/epic.ts`, `epic-edit.ts`, `src/main/workflow/main-ref.ts`, `src/main/product/save-signal.ts`, `src/renderer/epic-overview/SectionEditor.tsx`
