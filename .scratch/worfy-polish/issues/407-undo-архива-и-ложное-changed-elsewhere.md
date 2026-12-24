# 407 — Undo на Canvas не возвращает лишнего и говорит понятно; заметка не пишет ложное «Changed elsewhere»

Type: task
Status: done 2026-12-24T23:29Z
PR: #3415
Blocked by: 401, 404
Source: review 401 и 404 (2026-12-24), вне diff-ов; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Undo архива возвращает лишнее.** Архивировали группу с несколькими Session, одной из них больше нет. ⌘Z возвращает остальные Session и вместе с ними Browser-ы той, которой нет (`src/renderer/canvas/history.ts`, `browsersBack`).
2. **Отказ говорит id.** Undo или redo удаления, которому main отказал, показывает «The Layout has a Node with id …» (`src/main/layout/trash.ts:239, :304`). Человек id не знает.
3. **Ложное «Changed elsewhere».** На Linked machine человек печатает в Note и сразу закрывает окно; текст дошёл, но окно запомнило его как несохранённый. Потом агент дописал Note, и при следующем открытии стоит «Changed elsewhere», хотя ничего не потеряно (`src/renderer/canvas/nodes/note-unsaved.ts`).

## Что делаем

- **1.** Browser-ы возвращаются только с Session, которая вернулась.
- **2.** Текст называет Node так, как его видит человек (вид и заголовок), и говорит, что делать. Id остаётся в журнале.
- **3.** При открытии запомненный текст, который main уже принял, не считается несохранённым, даже если Note потом изменили. Если различить это нельзя, не теряя настоящий несохранённый текст, оставь как есть и напиши почему: потерять текст хуже, чем показать лишнюю пометку.

## Готово, когда

- [x] Test-ы на три пункта, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on note-unsaved (in two parts), history, linked-read-only, trash and canvas-tools tests: exit 0 · mac - · 57c67b365a17c4cbf02bc7a0c0587b1f54aeee64
- [x] Прежние test-ы Canvas, Layout и Note зелёные, mutant-ы красные. Страницы docs/features говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 303 test files of the Canvas, the Layout, Notes, the Trash and the fakes of src/renderer/ipc: exit 0, 27 mutants red, `pnpm lint` exit 0 · mac - · 57c67b365a17c4cbf02bc7a0c0587b1f54aeee64
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3414 · - - · a313efc1c7dc413e8049f4417165126ff1740670

## Где в коде

- `src/renderer/canvas/history.ts`
- `src/main/layout/trash.ts`
- `src/renderer/canvas/nodes/note-unsaved.ts`

## Итог

- **Browser-ы.** Undo сначала возвращает Session, потом Browser-ы только тех Session, чей Node снова в Layout и не в архиве. Правило одно для исчезнувшей Session и для той, которую
  с тех пор архивировали другой партией. Browser, оставленный человеку, не получает обратно `openedBy` и takeover Session, которой нет.
- **Отказ по-человечески.** «Undo did not finish: Note “Buy milk” is on the Canvas again; delete it, then restore this one from the Trash». main пишет, что случилось и что делать, с id: он
  остаётся в журнале main (`[ipc] trash.restore threw …`). Окно ставит на место id вид и заголовок (`trashReason` в `history.ts`), потому что заголовок Session знает только оно. Так
  же говорят отказ Delete в toolbar, отказ Restore в Trash и ответы старого worfy на другой машине. Имя канала («trash.restore failed: ») человек больше не видит.
- **«Changed elsewhere».** Различить можно, не теряя текст. Запись из окна Linked machine кладёт в данные Note рядом с текстом свой id (`textWrite`), одной операцией. Правка агента
  меняет только текст, id остаётся. Окно помнит id вместе с несохранённым текстом. Id совпал — main этот текст принял, что бы ни стояло в Note сейчас, и пометки нет. Не совпал или его
  нет — всё как раньше, текст остаётся с пометкой.

Что стоит знать:

- Id относится ровно к одному тексту: набранное после отправленного его не получает. На это три test-а с настоящей чужой правкой.
- Заодно закрыт остаток 394: если запись прошла, а Note потом вернули к прежнему тексту, набранное больше не пишется поверх.
- Лишний вопрос остаётся в одном случае: после записи Note изменили из окна ещё одной Linked machine, её id заменил прежний (`shortcut:` в модуле).
- Окно на своей машине id не пишет: ему main отвечает, пока оно открыто. Данные таких Note не изменились.
- Кроме файлов из «Где в коде» изменены `NoteNode.tsx`, `TrashPopover.tsx`, `SelectionToolbar.tsx`, `src/main/ipc/trash.ts` (отказ «has a running Session» — тот же отказ redo).
- Node без известного заголовка назван «this Note», после «no» — «no such Note», а рядом со словами о его Session — «this Node». Session в списке Trash по-прежнему стоит под id: это не отказ, а строка списка.

Проверено: новые test-ы красные без исправления; 27 mutant-ов красные; 303 файла test-ов Canvas, Layout, Note, Trash и всех, кто подменяет `src/renderer/ipc`. `note-unsaved.test.tsx` с
`--repeats 9` пришлось прогнать двумя частями: каждый test загружает окно заново, и на 510 запусках в одном процессе кончается память; прежний файл падает так же при `--repeats 13`.
gate fast не запускался: полный run делает CI. Не проверялись две настоящие машины, окно Electron и Windows.

Раунд 1 (VERIFIED, четыре low): test-ы на чужой id в отказе, на заголовок в отказе Delete из toolbar и на Note своей машины, чья запись идёт без id; отказ старого worfy о Node без
заголовка читается правильно («The trash has no such Note»). 6 mutant-ов красные.
