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
  - evidence: screenshot pass · `../evidence/605-find.png` · mac dev · 3f7480ec6ed99908d46ac4c631264fe840becbb1 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/605-narrow-and-assistant.png` · mac dev · 3f7480ec6ed99908d46ac4c631264fe840becbb1 · scrub: 2026-12-30
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <the 16 changed test files> --repeats 9 -t "<the names CI picks>"` exit 0 · mac - · 3f7480ec6ed99908d46ac4c631264fe840becbb1
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Девять пунктов верны и исправлены, десятый неверен: код по нему не менялся.

1. **Поиск.** Читать закрытые Session сразу недёшево. Замер на 30 выдуманных transcript-ах (временный test, удалён): по 1 MB — 1,4 с, самый долгий ответ 122 ms, 29 MB через IPC; по 4 MB — 4,2 с, 274 ms, 115 MB; по 12 MB — 11,2 с, 337 ms, 345 MB. Поэтому под полем стоит строка «3 Sessions not searched» и кнопка «Search them too» (`src/renderer/find/unread-sessions.ts`). Нажали — «Reading 2 of 3 Sessions…», потом совпадения появляются все сразу. Чего прочитать не удалось: «… could not be read» и «Try again». Закрыли поиск — чтение останавливается, тексты уходят из памяти.
2. **Limits в Summary.** Любой пункт Limits, и предупреждение, и достигнутый предел, ничего не просит: одно условие в `asksNothing`. В записи для модели он «state of the Limits that asks nothing of the person». Инструкция модели не менялась: она уже велит не ставить метку на такие записи. Вкладка Waits показывает его, как прежде.
3. **«Could not…» после удачного повтора.** У toast-а появилось поле `about`: он закрывается, когда удалось то же действие с тем же Node, а не любое. Для Binding хватает ключа. Та же ошибка есть в местах, которых ticket не называет, и они не тронуты: `canvas/archive-toast.ts` (undo архива), `claude-home/subagents.ts` (Hide и Show Subagents), Remove и Send в очереди сообщений (`session/queue-removals.ts`), `machines/open-project-file.ts`.
4. **Причины словами.** History и Results идут через `shownReason`. Она же заменяет домашнюю папку на `~`: `/Users/…`, `/home/…`, `X:\Users\…`, кроме общих папок Shared, Public и Default.
5. **Новые commit-ы.** Число считает main. `rev-list` нет среди команд git, которые ADR-0110 разрешает Changes, а менять ADR здесь нельзя. Поэтому `git log --format=tformat:. <since>..<head>`; test сравнивает его с `rev-list --count`. С GitHub берётся `ahead_by` того же compare, который читает Since my review. Поле `since` в `changes.commits` необязательное с обеих сторон: старая сборка на Linked machine его не шлёт, и берётся место в списке, как раньше. Не посчиталось — «The head moved since you started», без числа.
6. **Чат Assistant-а.** `ResizeObserver` на чате и панели. Внизу — остаётся внизу; ушёл вверх, раскрыл что-то или пишет ответ — не двигается. Проверено и в настоящем Chrome: внизу расстояние до конца 7 px осталось 7 после роста на 300 px, в середине чат не сдвинулся.
7. **Нажатие в Needs you.** Копия чата от прошлого визита помечена `kept`, и прыжок ждёт, пока этот визит прочитает файл.
8. **Поздний ответ.** Ответ на опрос, услышанный раньше чтения transcript-а, теперь начинает чтение, а не отмечает всё решённым.
9. **`notes.md:42`.** `cleanTarget` убирает `:42`, `:42:7`, `:42-50` после имени файла; порт адреса остаётся. Копия этой функции в `spec-text.ts` удалена. Файл открывается с начала.
10. **Неверен.** Поле растёт вместе с подсказкой с worfy-polish 584 (`growing-field.ts`, test «the box is as tall as the words in it» в `test/unit/assistant-pair.test.tsx`). В Chrome с длинным именем Machine при ширине 240 px высота поля равна высоте текста (62 и 62 px), при 420 px тоже (44 и 44). Та же причина стоит в строке над полем и в подсказке кнопки Send.

### Mutant-ы: 25, все красные

- 1: число не сказано; посчитан скрытый Node; прочитано только последнее окно файла; чтение идёт после закрытия поиска.
- 2: Limits снова просят.
- 3: toast снимает любое действие; не снимает `applySaid`; не снимает Canvas; не снимает показ Node; не снимает Binding.
- 4: домашняя папка видна; сырой текст у Resume.
- 5: место в списке вместо числа; число без влитых commit-ов; неудача счёта пропущена молча.
- 6: рост не учтён; чат двигается у того, кто ушёл вверх, кто пишет, кто раскрыл; любое событие scroll уводит от конца.
- 7: прыжок в старой копии; копия не помечена.
- 8: ответ заканчивает чтение.
- 9: место осталось в имени; порт адреса пропал.

### Проверено

- `pnpm lint`, проверка типов — exit 0. Новые и изменённые test-ы с `--repeats 9` — exit 0.
- Test-ы тронутых модулей и все, что называют изменённые файлы: 438 файлов в 14 частях, `WORFY_TEST_TIMEOUT_SCALE=6` там, где Mac под нагрузкой не успевал за 15 с. Два test-а покраснели под нагрузкой и поодиночке зелёные: `changes-tray.test.tsx` («a comment with only an image…») и `results-list.test.ts` («left while the first read runs…», 90 с).
- Сценарий `asks-hub` из `main-thread-budget.test.ts` — exit 0 (p99 25,5 ms).
- Картинки поиска (до нажатия, найдено, чтение, не прочитано) и поля Assistant-а, в обеих темах, широкие и узкие.
- Не запускались: `pnpm test` целиком, gate fast, e2e, окно приложения, Windows, вторая Machine, настоящий GitHub.

qmd: решений именно об этих местах нет; рядом Ticket 539 и ADR-0098.

Общие файлы с worfy-live-blocks 07: `src/renderer/polls/poll-jump.ts` (одно условие) и `src/main/asks/session-polls.ts` (одна ветка).
