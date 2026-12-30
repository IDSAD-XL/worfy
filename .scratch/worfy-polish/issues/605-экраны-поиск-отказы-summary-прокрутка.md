# 605: Экраны: поиск, причины отказов, Summary и прокрутка

Type: task
Status: open
Blocked by: None — can start immediately
Source: остатки worfy-polish 520, 524, 541, 542, 589 и worfy-live-blocks 04, 06, 08, проверены по коду 30 декабря 2026

Кто: агент. Глубина review — `medium`. Номера строк — по head-у batch 68 (6a15402ea), места искать по словам.

## Что получает человек

Поиск на Canvas говорит, где он не искал. Сообщение об отказе уходит, когда повтор прошёл, и написано словами, а не именами каналов. Summary не просит внимания там, где делать нечего.

## Что строить

1. `src/renderer/find/CanvasFind.tsx:313`: после смены Project текст закрытых Session, чьи log-и выгружены из окна, не ищется, и поиск об этом молчит. Искать и в них, если это недорого (измерить на 30 Session); иначе строка с числом Session, в которых не искали, и кнопка, которая ищет и там.
2. `src/main/assistant/summary/digest.ts:187`, `src/main/assistant/core/sources.ts:407`: предупреждение о Limits стоит в Summary как ждущее человека. Делать по нему нечего: показать как сведение.
3. `src/renderer/canvas/said-refusal.ts:41`, `binding/said-refusal.ts:14`, `canvas/show-node.ts:37`: «Could not…» висит и после удачного повтора. Снимать по тому же ключу.
4. `src/renderer/session/HistoryPopover.tsx:187`, `project-panel/results-actions.ts:60` и `:71`: в причине виден сырой текст с именем канала. Провести через `shownReason`; там же `src/shared/ipc/channels.ts:203`: путь домашней папки в ошибке диска заменить на `~`.
5. `src/renderer/pr-review/ReviewMode.tsx:243`: «N new commits since you started» занижено, когда в PR влили main. Считать `rev-list --count`.
6. `src/renderer/assistant/AssistantPanel.tsx:519`: `atEnd` меняется только от scroll; рост содержимого не учтён, и чат остаётся не внизу или прыгает.
7. `src/renderer/polls/poll-jump.ts:69`: нажатие в Needs you может прокрутить старую копию чата. Ждать открытия этого визита.
8. `src/main/asks/session-polls.ts:283`: поздний ответ на старый раунд убирает из Needs you строку о новом.
9. `src/renderer/epic-overview/spec-text.ts:48`: ссылка вида `notes.md:42` не открывается.
10. `src/renderer/assistant/AssistantPanel.tsx:717`: длинная причина в поле обрезана и полностью не видна нигде.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

Файлы `src/renderer/polls/` и `src/main/asks/` в этой волне трогает и worfy-live-blocks/07: правки в них держать маленькими.

## Где в коде

- места из списка
- `docs/features/canvas.md`, `assistant.md` и русские страницы, если меняется то, что там сказано

## Готово, когда

- [ ] Картинки изменённых экранов в обеих темах просмотрены.
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
