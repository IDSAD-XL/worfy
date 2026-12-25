# 445 — Правки Epic-а и Restore из Trash ничего не теряют

Type: task
Status: done 2026-12-25T06:19Z
PR: #3458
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

- [x] Test-ы на каждый пункт, красные без исправления; для 1 с настоящим диском и неудачной записью; для 2 также BOM и CRLF.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/trash.test.ts test/contract/canvas-images.test.ts test/contract/epic-save.test.ts test/contract/epic-edit.test.ts test/contract/product-save-signal.test.ts test/unit/epic-overview-edit.test.tsx --repeats 9` exit 0; 14 of the 15 new tests red before the fix, the BOM and CRLF one green on both · mac - · f4203e91fb011ff3721a3d054d4955ffa02b464b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the tests of the four review lows and of the merge, `--repeats 9`, exit 0; the tests of lows 1 to 3 red before the fix, the mutant of low 4 red · mac - · 2406e44bdfabf28ba13fe312646ba0852d708301
- [x] Прежние test-ы Layout, Trash, Epic overview и Save зелёные, mutant-ы красные. `docs/features/epic-overview.md`, `storage-and-diagnostics.md`, `product-session.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the other test files of Layout, Trash, Epic overview, Save and the Mind map tools exit 0; 17 mutants of the new conditions red · mac - · f4203e91fb011ff3721a3d054d4955ffa02b464b
  - evidence: test-run pass · after the merge of origin/main: 14 test files of Trash, images, Epic edits, Save and the profile exit 0; `pnpm lint` and `pnpm typecheck` exit 0; 12 more mutants red · mac - · 2406e44bdfabf28ba13fe312646ba0852d708301
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3442 · - - · 186ab59eb4d59faee39fc112d55330658c4d4e1f

## Где в коде

- `src/main/layout/trash.ts`, `store.ts`, `src/main/ipc/epic.ts`, `epic-edit.ts`, `src/main/workflow/main-ref.ts`, `src/main/product/save-signal.ts`, `src/renderer/epic-overview/SectionEditor.tsx`

## Итог

Все четыре пункта подтвердились: 14 из 15 новых test-ов красные без исправления. Пятнадцатый проверяет, что файл с BOM и CRLF правится как раньше.

1. **Restore из Trash.** `layout.json` пишется до того, как изменение принято (`saveFirst` в `LayoutStore.apply`), и только потом уходит запись Trash.
   Запись не удалась — отказ «The Canvas could not be saved, so nothing was changed» с причиной: Node нет, Card и картинка вернулись в запись.
   - После crash-а между переносом файлов и записью Layout повторный Restore раньше отказывал: «A Card with id … exists again». Теперь он видит, что
     файл уже на месте, а из записи ушёл, и доводит дело до конца.
   - После такого же crash-а очистка при старте удаляла вернувшуюся картинку, если ей больше 10 минут. Теперь она щадит картинку Node из Trash, если в его записи
     своей копии нет (`src/main/ipc/canvas-images.ts`, файла нет в списке ticket-а).
   - Node уже на Canvas, а запись осталась: Restore отказывает, второго Node нет. Если файлы Card или картинки из записи уже ушли, он говорит
     «is restored already» и убирает запись.
2. **Файл не в UTF-8 в Full mode.** worfy сверяет прочитанный текст с blob-ом main. Не совпал — файл read only с причиной на экране, правка отказана.
   Правка, которую успела сохранить прежняя версия worfy, остаётся, в Save не уходит и не считается; Save называет файл, Undo или Discard edit её убирает. BOM, CRLF и сам
   символ U+FFFD в исправном файле правке не мешают.
3. **B → X → B → Y.** Берётся последнее появление версии, на которой сделана правка. Она остаётся и показана как конфликт. То же правило считает правки при
   переносе в Silent mode (ticket 416).
4. **Send again.** Кнопка стоит рядом с «These edits were sent to the Orchestrator already». `product_save` получил параметр `again: true`, и его ответ говорит
   агенту, когда параметр уместен. Под Autopilot-ом повтор тоже не уходит.

Что стоит знать:

- Каждый Restore теперь пишет `layout.json` сразу, не дожидаясь паузы. На Windows занятый файл он ждёт до пяти раз по 100 мс, как и переносы Trash.
  Если файл занят дольше, Restore отказан. Из Trash его можно нажать ещё раз, а ⌘Z повторять не надо: отказанный шаг уходит из истории, и следующее ⌘Z
  отменит другое изменение. Удалённое тогда возвращает Restore в Trash.
- worfy не знает, что сообщение убрали из очереди, поэтому первый ответ по-прежнему «already».
- Причина read only показана только для кодировки; остальные причины экран не называет, как и раньше.
- Undo хранит до десяти правок файла, поэтому испорченную правку целиком убирает Discard edit. Отказ переноса в Silent mode называет его же.

### Review

VERIFIED, четыре замечания low, все закрыты:

1. **Совет «delete it, then restore this one» после crash-а** для Card вёл к `ENOENT`. Теперь Restore говорит, что Node уже возвращён, и убирает запись.
2. **Занятый `layout.json` на Windows** ждут по правилу `moveWhenFree`: до пяти раз по 100 мс.
3. **Испорченная правка после одиннадцати правок** получила Discard edit; отказ переноса в Silent mode его называет.
4. **Два нажатия подряд на «Send again»** закреплены test-ом: один вызов с `again: true`.

После review в ветку влит `origin/main`. Там Restore картинки, чей файл снова лежит в папке картинок, советует перезапустить worfy: очистка при старте
удалит лишний файл. Очистка этого ticket-а щадила картинку каждого Node из Trash, и совет бы не сработал. Теперь она щадит её, только если в записи нет
своей копии; на это есть test.
