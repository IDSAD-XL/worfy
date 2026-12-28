# 536: Browser не теряет форму при смене Project-а, стрелки сохраняют место, адрес говорит правду

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «canvas», head `17d054100`

Кто: агент. Глубина review — `high`: несохранённая работа человека и адрес страницы. Номера строк — по этому head.

## Что получает человек

Заполненная форма в Browser не пропадает молча при переходе в другой Project. Node, сдвинутый стрелками, остаётся на месте. В адресной строке всегда адрес той страницы, которая открыта.

## Что делаем

1. **[high] Смена Project-а закрывает страницы Browser-ов** (`src/renderer/canvas/Canvas.tsx:601`, `src/renderer/canvas/overlays/BrowserLayer.tsx:280`, `:364`; `src/main/browser/live.ts:485`): перед уходом спросить страницы, как это делают сон и переезд в другое
   окно; есть несохранённое — вопрос человеку «остаться или уйти» с именем Browser-а. Нет несохранённого — смена Project-а не становится медленнее. Все пути ухода: sidebar, Command palette, notification, ссылка, удаление Project-а. Страница, которая
   не отвечает на вопрос, не держит окно.
2. **[med] Стрелки двигают Node только на экране** (`Canvas.tsx:281-285`, `:525`; `src/renderer/canvas/flow-nodes.ts:39`): сдвиг стрелками — записанный `move`, один шаг ⌘Z на серию нажатий, без наложения; закреплённый и запертый Node стоят.
3. **[med] Адресная строка** (`src/renderer/canvas/nodes/BrowserNode.tsx:93-103`): `sent` сбрасывается, как только `url` изменился; отказ загрузки и redirect показывают настоящий адрес; набранное, но не отправленное, не стирается.
4. **[low] Закреплённый Node — не якорь** (`src/main/mcp/canvas-server.ts:321-324`, `src/main/mcp/browser-server.ts:473-475`): `onThePlane`; `list_nodes` помечает закреплённые.
5. **[low]** «Restore the 1 Sessions» (`src/renderer/canvas/overlays/ArchivePopover.tsx:174`).
6. **Подозрения, проверить:** ⌘Z после «New terminal» завершает работающую команду без вопроса (`src/renderer/canvas/history.ts:594`, `src/main/ipc/terminal.ts:250`); отказ main в создании Note без причины (`Canvas.tsx:412`); Restore Session из Trash при живом Node
   той же Session.

## Готово, когда

- [ ] Пункт 1: test на каждый путь ухода с несохранённой формой и без неё, на молчащую страницу; e2e с настоящей страницей.
- [ ] Пункты 2–5: test, красный без исправления.
  - evidence: test-run pass · `vitest arrow-nudge browser-node-life browser-layer canvas-tools browser-tools archive-popover` exit 0 · mac - · 637e44f3928402fef5bbf736993ad1559b521c67
  - evidence: test-run pass · `vitest arrow-nudge history binding-drop-menu browser-node-life browser-layer canvas-tools archive-popover` exit 0 · mac - · 4bec539ce15b3e79f42b4b9e58f226372a16a262
  - evidence: test-run pass · `vitest arrow-nudge history --repeats 9`, `browser-node-life browser-layer canvas-tools browser-tools archive-popover --repeats 9` exit 0 · mac - · 535722a7fec68d93b8dcd10207fbdffbbb2968e5
  - evidence: review pass · PR #3567 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `vitest trash canvas canvas-menu palette-new-browser session-node-product` exit 0 · mac - · 637e44f3928402fef5bbf736993ad1559b521c67
  - evidence: test-run pass · `vitest trash history canvas canvas-menu palette-new-browser session-node-product` exit 0 · mac - · 4bec539ce15b3e79f42b4b9e58f226372a16a262
  - evidence: test-run pass · `vitest trash canvas-menu palette-new-browser session-node-product --repeats 9`, `canvas` once, exit 0 · mac - · 535722a7fec68d93b8dcd10207fbdffbbb2968e5
  - evidence: review pass · PR #3567 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/`, `src/main/browser/`, `src/main/mcp/canvas-server.ts`, `src/main/mcp/browser-server.ts`

## Итог

Все пять пунктов подтвердились. Из трёх подозрений два подтверждены и исправлены, третье совпадает с описанным поведением и ждёт решения владельца.

1. **Смена Project-а.** Окно спрашивает main, какие открытые страницы что-то потеряют (`browser.leaving`), и показывает «Leave with unsaved changes?» с
   именем профиля и адресом каждого такого Browser-а. «Stay» и Esc оставляют Project на экране. «Несохранённое» здесь то же, что для сна: у страницы есть
   обработчик `beforeunload`. Вопрос стоит в `openProject`, через который идут sidebar, switcher, Command palette, notification, ссылка на Session или
   Ticket, и отдельно перед удалением Project-а и demo и переездом окна на другую Machine. «Add project» и «Create demo project» открывает main: он спрашивает
   страницы, когда новый Project уже готов, и при несохранённой странице не делает его активным: его открывает окно и спрашивает. Без Live Browser-а main не
   спрашивают, и смена идёт в той же task, что и click. Click мимо вопроса его не закрывает: туда попадает второй click двойного.
   - **Страница, которая не отвечает:** ждём её 0,5 с (сон ждёт 3 с), потом вопрос называет её со словами «the page did not answer, so worfy does not know».
     Молча закрыть её нельзя: в ней может быть форма. Упавшая страница не спрашивается и ничего не держит.
   - Не спрашивают: закрытие окна, выход из worfy, View ▸ Reload. Это другие пути, в Ticket-е их нет.
2. **Стрелки.** Серия нажатий — один записанный `move`: через 0,7 с после последнего, по другой клавише, нажатию мыши, уходу окна или смене Project-а.
   Node встаёт без наложения. Пока нажата кнопка мыши, стрелки ничего не двигают, и рамка «Bind to …» от них не появляется. ⌘Z, нажатый до ответа main, ждёт его и отменяет
   именно последний шаг; это верно для любого жеста на Canvas, а жест из нескольких Node-ов ⌘Z ждёт целиком. Если main молчит 5 с, ⌘Z не отменяет ничего и toast говорит
   «Undo did not finish: the last change is not saved yet»: более старый шаг был бы не тем, который человек хотел отменить. Закреплённый и запертый Node стоят; Orchestrator заперт, поэтому стрелки его не двигают, хотя мышь двигает. Стрелки в
   поле или кнопке внутри Node-а больше не двигают сам Node.
3. **Адресная строка.** Отправленный адрес виден, пока не изменился адрес Node-а или не ответил main. Отказ загрузки (204, скачивание, «остаться» на странице) и
   redirect показывают адрес открытой страницы. Набранное и не отправленное переживает переход страницы и уход окна; Esc и click мимо строки его убирают, как раньше.
4. **Закреплённый Node** — не якорь для нового Node-а агента ни в Canvas, ни в Browser tools; `list_nodes` ставит ему `pinned: true`.
5. **Один Session в Archive:** подсказка «Restore the Session archived today», без числа.
6. Подозрения:
   - **⌘Z после «New terminal»:** подтверждено, ⌘Z убирает Node, и shell завершается вместе с командой без вопроса. Не исправлено: так описано в
     `docs/features/terminal.md` («worfy does not ask before it closes a Terminal», и то же для любого другого пути), кнопка Close делает то же. **Вопрос владельцу:**
     спрашивать ли, когда в Terminal-е работает команда, при Close и при ⌘Z вместе.
   - **Отказ main без причины:** подтверждено шире, чем в Ticket-е: Note по двойному click-у, все «New …» меню Canvas и Command palette, Keep, Hide и Remove в
     заголовке Session Node-а. Причину теперь говорит toast.
   - **Restore Session из Trash при другом Node-е той же Session:** подтверждено, на Canvas оказывались два Node-а одной Session. Restore отказывает и говорит,
     где второй: на Canvas, скрыт или в Archive. Отказ только для Node-а, который появился после удаления: те, что были рядом (Orchestrator, скрытый Node), записаны в entry
     и не мешают. Entry от старого worfy их не знает и восстанавливается, как раньше.
7. **Не сделано, отдельными ticket-ами:**
   - ⌘Z для Remove (не через Trash) у Session, которая тем временем получила другой Node, ставит второй Node.
   - Неудачное создание demo возвращает прежний Project на экран, не спрашивая страницы (`src/main/getting-started/demo.ts`).
