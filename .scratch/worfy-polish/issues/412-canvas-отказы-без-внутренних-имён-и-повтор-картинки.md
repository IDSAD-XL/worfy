# 412 — Canvas: отказы без внутренних имён, картинка с Linked machine загружается сама после обрыва

Type: task
Status: done 2026-12-25T01:29Z
PR: #3424
Branch: worfy-polish/412
Blocked by: None — can start immediately
Source: review тикетов 407 и 410, scan хранилища (2026-12-24 и 2026-12-25)

Кто: агент. Глубина review — `medium`.

## Что происходит

Прочитано в коде, test-ом не показано:

1. **Имя канала в отказе.** Отказ undo или другой операции Canvas может дойти до человека как «layout.apply failed: …» (`src/renderer/canvas/history.ts`, около 949; `useLayout.ts`, около 112).
2. **id вместо имени.** Session без заголовка стоит в Trash под своим id (`src/renderer/canvas/overlays/TrashPopover.tsx`, `entry.title ?? entry.nodeId`). Отказ вернуть картинку говорит «An image file <id>.png exists again» (`src/main/layout/trash.ts`, около 324).
3. **Картинка не возвращается.** После короткого обрыва связи с Linked machine Node картинки так и показывает «Image not available: the Linked machine is not reachable», хотя связь уже есть (`src/renderer/canvas/nodes/ImageNode.tsx`, `failed`).

## Что делаем

- **1.** Человек читает причину без имени канала. Те же слова в консоли могут остаться.
- **2.** Node без заголовка назван видом («Session without a title» или как такой Node назван на Canvas); id человеку не показан ни в строке, ни в tooltip-е. Отказ о картинке говорит, что делать, без имени файла.
- **3.** Когда Linked machine снова доступна, картинка загружается сама. Без опроса по таймеру, если о возврате связи окно и так узнаёт. Остальные причины («Image too large», файла нет) ведут себя как сейчас.

## Готово, когда

- [x] Test-ы на три пункта, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on trash-popover, image-node, screen-channel, history and canvas-images tests: exit 0; 14 of them red without the fix · mac - · eaf5fbbde8b5269a962394812c644e87dbd13696
- [x] Прежние test-ы Canvas, Trash и картинок зелёные, mutant-ы красные. Страницы docs/features говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 176 test files of the Canvas, the Trash, images and the link: exit 0, 15 mutants red, `pnpm lint` exit 0 · mac - · eaf5fbbde8b5269a962394812c644e87dbd13696
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3417 · - - · 710cf4cf1cbfa3bb5005262c278f0615d8800ac1

## Где в коде

- `src/renderer/canvas/history.ts`, `src/renderer/canvas/useLayout.ts`
- `src/renderer/canvas/overlays/TrashPopover.tsx`, `src/main/layout/trash.ts`
- `src/renderer/canvas/nodes/ImageNode.tsx`

## Итог

- **Имя канала.** Отказ `layout.apply` и `layout.get` доходит до человека без имени канала, в том числе когда Linked machine недоступна («Mini is unreachable»). Имя снимает одна функция,
  `shownReason` в `src/shared/ipc/channels.ts`: любой отказ вызова, от кого бы он ни пришёл, и без id Machine. Через неё идут undo, первая операция, «The canvas could not be loaded: …», Trash,
  «Could not undo the archive: …», «… could not be added: …», архив из Command palette и причина у «Not saved» на Note. Консоль хранит ответ main целиком.
- **Где ticket ошибся.** Отказ из `history.ts` около 949 (`ipcTrash.send`) человек не видит: он нужен только возврату Browser-ов и пишется в консоль. Эта строка не менялась.
- **Trash.** Строка без заголовка читается «Session without a title»: вид стоит слева, «without a title» — на месте заголовка, tooltip даёт фразу целиком. Id нет нигде.
- **Отказ о картинке.** «The picture of this image is in worfy's data folder again; restart worfy in 10 minutes or later, which deletes a picture no Node shows, then restore the image from
  the Trash». Совет опирается на `sweepImages`: при старте worfy удаляет файл, который не показывает ни один Node, если файл старше 10 минут. Если в записи Trash файла уже нет, а в папке картинок он
  есть (возврат оборвался и не откатился), это единственная копия: Restore считает её возвращённой.
- **Картинка с Linked machine.** После короткого обрыва связи (до 10 секунд) окно не загружается заново, поэтому картинка оставалась плашкой. Теперь она загружается снова, когда `linked.changed`
  сообщил о перемене, а Machine на связи и открыла доступ к Project-ам. Таймера нет. Если main отдаёт картинку
  сразу после неудачи, она загружается ещё раз, один раз на неудачу. «Image too large» и «Image not available» для пропавшего файла ведут себя как раньше.

Что стоит знать:

- Trash не хранит заголовок Session, поэтому «without a title» стоит и у Session, у которой на Canvas заголовок был. Чтобы показать его, записи Trash нужен id Session или заголовок: это
  другая форма данных в `src/shared/ipc/trash.ts`, отдельный ticket.
- Если Machine не ответила за 30 секунд, а соединение не рвалось и ничего о связи не изменилось, окно ни о чём не узнаёт, и плашка остаётся до загрузки окна.
- `failureReason` не изменён: по нему `src/main/link/ipc-adapter.ts` отличает слова handler-а от остальных отказов и маскирует только первые. Остальной renderer пользуется прежними функциями.
- Единственную копию картинки спасает Restore. Если до него перезапустить worfy, `sweepImages` её удалит, как и раньше.

Проверено: 14 новых и изменённых test-ов красные без исправления; изменённые файлы с `--repeats 9`; 176 файлов test-ов Canvas, Trash, картинок и связи; 15 mutant-ов на новом коде красные.
Настоящий Chromium на странице с этими компонентами: после ответа 502 картинка с тем же адресом запрошена снова и показана. Не проверялись окно Electron, две настоящие машины и Windows.
gate fast не запускался: полный run делает CI.

Раунд 1 (VERIFIED, пять low): 12 test-ов красные до исправления, 16 mutant-ов красные. Отказ «images folder leads off this machine» проверен дважды: с подменённой проверкой ссылок на любой
системе и с настоящей ссылкой в `test/contract/remote-guards-links.test.ts`, который идёт только на Windows и здесь не запускался.

С `--repeats 9` в `test/unit/palette-commands.test.tsx` красные два прежних test-а («archives main's candidates…» и «"Remove machine…"…»): они хранят состояние между повторами. Их текст не менялся, без повторов
они зелёные. Новые и изменённые test-ы этого файла с повторами зелёные.
