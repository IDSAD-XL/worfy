# 536: Browser не теряет форму при смене Project-а, стрелки сохраняют место, адрес говорит правду

Type: task
Status: open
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
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/`, `src/main/browser/`, `src/main/mcp/canvas-server.ts`, `src/main/mcp/browser-server.ts`
