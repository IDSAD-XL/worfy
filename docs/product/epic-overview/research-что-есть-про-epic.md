# Что worfy знает и показывает про Epic сейчас

Заметка для темы [epic-overview](map.md), 2026-12-04. Здесь только факты с источниками. Дизайна и советов нет.

**Откуда факты.**

- Checkout репозитория worfy. В начале работы он стоял на `bb0930911`, к концу — на `9a86156d4`.
- Между ними менялись docs-файлы тем `affectui` и `epic-overview` и код `worfy-schedules/06`. Процитированные файлы кода и
  feature pages не менялись. Строки темы `affectui` перепроверены на `9a86156d4`.
- Счёт файлов — по checkout-у `9a86156d4`. `origin/main` (`dd17bcffc`) добавляет один Ticket, `worfy-schedules` 16.
- Приложение не запускалось. Поведение взято из кода и из feature pages `docs/features/`.
- Вызовов `gh` — ноль.

**Слова.**

- Epic — папка `.scratch/<epic>/` с `spec.md` и Ticket-ами (`CONTEXT.md:71-73`).
- Spec — текст Epic-а, файл `spec.md`. Ticket — файл `.scratch/<epic>/issues/NN-slug.md`.
- Wave — Ticket-ы Epic-а, которые можно делать сейчас и вместе. Stage — место Ticket-а в Pipeline.
- Binding — связь Session-а или Subagent-а с Ticket-ом или Epic-ом.
- Harness — plugin Claude Code с инструментами workflow (`ticket`, `epic-status`). Profile — настройки Project-а для
  Harness-а; их печатает `bin/profile`.

## 1. Поверхности, где сейчас видно Epic

### Epic frame на Canvas

- Каждый Epic — рамка на Canvas, если он не на Done shelf (`docs/features/epic-frames.md:11-12`).
- Шапка: тег «Epic», имя, title, полоса прогресса из 12 сегментов, счёт done/total, действия Epic-а, chevron
  (`docs/features/epic-frames.md:14-16`; `src/renderer/canvas/nodes/EpicFrameNode.tsx:103-128`).
- Title — это H1 файла `spec.md`. Другого текста spec-а в шапке нет (`docs/features/workflow.md:57`;
  `src/main/workflow/reader.ts:528-530`).
- Действия шапки — файлы `src/renderer/canvas/actions/*.tsx`. Каждый файл сам решает, рисоваться ли на Epic-е
  (`src/renderer/canvas/badges/index.ts:6-12`). На Epic-е их четыре, слева направо:

| Действие | Что делает | Источник |
|---|---|---|
| Run wave | Шлёт Orchestrator-у шаблон с Ticket-ами готовой Wave | `src/renderer/canvas/actions/EpicActions.tsx:8-31` |
| Autopilot и «⋯» | Открывает окно Start Autopilot. В «⋯»: Run history, Code story, Force stop, Add to queue, Remove from queue, Run all accepted | `src/renderer/canvas/actions/AutopilotAction.tsx:171`, `:767-830` |
| «N sessions» | Popover со списком архивных Session-ов Epic-а и его Ticket-ов. Show возвращает Node на Canvas | `src/renderer/canvas/actions/EpicSessionHistory.tsx:7-24`; `src/renderer/canvas/archive-list.ts:145-150` |
| Code story | Открывает `story.md` Epic-а в Story view. Без файла собирает story кнопкой | `src/renderer/canvas/actions/EpicStory.tsx:7-34` |

- «N sessions» не рисуется, когда архивных Session-ов нет (`src/renderer/canvas/session-history.tsx:104`).
- Во время Autopilot run-а над кнопкой стоит строка статуса, например `Wave 3 · running`
  (`src/renderer/canvas/actions/AutopilotAction.tsx:42-46`).
- Внутри рамки — колонки Done, Level 1…n и Needs attention (`docs/features/epic-frames.md:18-24`).
- Ticket-карточка: номер, Stage или статус, chip Ready, title, причина блока или строка блокеров, chip-ы Gate и
  GitHub, `Evidence n/m`, число архивных Session-ов, Ship ticket, Open PR (`docs/features/workflow.md:14-25`).
- Двойной щелчок по Ticket-карточке открывает focus mode (`docs/features/epic-frames.md:27-28`).
- Саму рамку нельзя выделить, в focus mode её нет (`docs/features/focus-mode.md:18`).
- Двойной щелчок обрабатывается только на пустом Canvas: там он создаёт Note (`src/renderer/canvas/Canvas.tsx:369-376`).
- Каждое действие шапки делает рамку шире. Под всё, кроме имени, шапка держит 625 px, на символ имени — 11 px
  (`src/renderer/canvas/epic-layout.ts:36-45`, `:302`). Кнопка «Code story» добавила к этому 90 px (`:40-41`).
- Команда меню Canvas «Arrange by Epic» ставит Session Node-ы группами по Epic-ам справа от рамок
  (`docs/features/canvas.md:105-108`).

### Done shelf

- Epic, у которого все Ticket-ы done и рамка свёрнута, — chip `✓ <epic> N/N` на полке «Done»
  (`docs/features/epic-frames.md:106-110`).
- Tooltip chip-а — `<epic>: every Ticket is done. Expand the frame`. Щелчок разворачивает рамку
  (`docs/features/epic-frames.md:109-111`).
- `epic-status` печатает 36 строк `closed` из 64 (checkout `9a86156d4`).

### Sidebar, Command palette, поиск, Session rail

- Раздел Epics в sidebar: имя, прогресс, `N in work`, время последней работы. Щелчок центрирует рамку
  (`docs/features/workflow.md:70-76`). Tooltip строки — title (`src/renderer/shell/sidebar/EpicsSection.tsx:149`).
- Command palette: «Go to» на каждый Epic и Ticket (`docs/features/workflow.md:79`), «Run wave <epic>»
  (`src/renderer/palette/commands.ts:324-334`), «Open code story» (`docs/features/workflow.md:200`).
- Поиск ⌘F по Canvas ищет в title Node-ов и Ticket-ов, в открытых transcript-ах, в HANDOFF и в тексте Card-ов. Текста
  Ticket-а и spec-а в индексе нет (`src/renderer/find/search-index.ts:7-9`).
- Session rail: блок Binding называет Epic или Ticket с title. «Show on Canvas» центрирует рамку
  (`docs/features/workflow.md:557`).

### Pipeline board

- Открывается View button «Pipeline», по умолчанию в footer (`docs/features/workflow.md:337`).
- Колонка на Stage, карточка на Ticket. Ticket-ы всех Epic-ов идут вместе. На карточке — `<epic> NN` и title
  (`src/renderer/pipeline/board.ts:14`; `src/renderer/pipeline/PipelineBoard.tsx:90-124`).
- Щелчок по карточке показывает Ticket на Canvas (`docs/features/workflow.md:338-339`).
- Группировки и фильтра по Epic-у нет. В `PipelineBoard.tsx` Epic есть только в подписи и в `data-epic` (grep).

### Pull requests (PR inbox)

- Открывается View button «Pull requests», строкой Command palette, группой раздела sidebar
  (`docs/features/pr-inbox.md:18-25`).
- Группы — по тому, что нужно человеку: Needs my review, Needs my answer, Needs a fix, Ready, Waiting on others
  (`docs/features/pr-inbox.md:33-41`).
- Epic виден только в Ticket chip-е `<epic> <NN>` строки PR (`docs/features/pr-inbox.md:46-51`).
- PR связан с Ticket-ом строкой `PR:` или веткой `<epic>/<NN>` (`docs/features/pr-inbox.md:76-79`).
- Chip-ы фильтра поиска: State, Review requested, Author, Involves me, Label, Draft, Review status, Reviewed by me,
  Asked or reviewed. Epic-а среди них нет (`docs/features/pr-inbox.md:177-178`).

### Run history, Flight Recorder, Work track

- Run history показывает один Autopilot run на оси времени: Wave, Ticket-ы, Stages, агенты, CI, gate, ожидания
  (`docs/features/flight-recorder.md:3-5`).
- С Epic frame: «Run history» в «⋯» открывает список run-ов этого Epic-а с chip-ом `Epic filter: <epic>`
  (`docs/features/flight-recorder.md:31-33`, `:47-50`). «History» стоит у строки статуса остановленного run-а (`:29-30`).
- Без Epic-а: View button «Runs», toast остановки run-а, Command palette (`docs/features/flight-recorder.md:18-37`).
- Work track — вторая половина вида Runs: работа Project-а за день, неделю или месяц. В нём есть дорожки `by Epic`,
  «Hours by Epic» и «Limits by Epic» (`docs/features/work-track.md:38`, `:50-51`, `:62-63`).
- Epic работы берётся из ветки `<epic>/<NN>` или из того, во что работа вложена. Иначе стоит `—`
  (`docs/features/work-track.md:235-238`).

### Autopilot

- Tooltip кнопки Autopilot называет Run mode и Epic forecast: сколько Wave и Ticket-ов осталось и какую долю недельных
  Limits они обычно берут (`docs/features/autopilot.md:14-21`; `docs/features/run-planning.md:118-131`).
- Щелчок открывает окно Start Autopilot: Project, Epic, его Ticket-ы и оставшиеся Wave, Orchestrator, прогноз, Limits,
  Modes (`docs/features/autopilot.md:23-27`).
- «Run all accepted» показывает очередь Epic-ов с принятым spec-ом и строкой `accepted <date>`
  (`docs/features/autopilot.md:34-40`).

### Команда `epic-status`

- Скрипт Harness-а. Без аргумента печатает строку на Epic: Stage, `done/total`, ветку, текущий Ticket
  (`harness/bin/epic-status:2-4`).
- Пример на `bb0930911`: `/implement · worfy-schedules 7/15 · bb0930911 · ticket 05: Планировщик Schedule-ов …`.
- Stage Epic-а: `closed`, `/implement`, `/to-tickets`, `/to-spec`, `/wayfinder` (`harness/bin/epic-status:622`, `:646`).
- Человек запускает его в Terminal. В UI worfy Stage-строки Epic-а нет.
- Строку получает агент: hook `UserPromptSubmit` кладёт её в каждый prompt (`harness/hooks/stage-lines.mjs:1-14`).
- worfy зовёт `epic-status --json`. Это единственный reader формата Ticket-ов (`docs/features/workflow.md:136-139`).
- Рядом есть скрипт `epic-board`: HTML-снимок всех Epic-ов и Ticket-ов. Файл `~/.claude/worfy-harness/state/epic-board.html`
  открывается в браузере системы (`harness/bin/epic-board:2-11`, `:36`, `:77-82`). В UI worfy его нет.

### Product Session

- Советник Product owner-а. Ведёт тему и пишет черновики Epic-ов (`docs/features/product-session.md:13-17`).
- Открывается кнопкой «Product Session» в разделе Sessions или командой «New Product Session»
  (`docs/features/product-session.md:19-24`).
- Session не привязана ни к Epic-у, ни к Ticket-у (`docs/features/product-session.md:59-60`).
- Панель Drafts показывает черновики `<topic>/drafts/*.md`, которые записал загруженный chat. Черновик, записанный
  раньше или руками, не виден (`docs/features/product-session.md:74-79`).
- Панель Critic показывает только разбор, который написал critic этой Session (`docs/features/product-session.md:65-67`).

### Card-ы

- Card — Node на Canvas. Её HTML пишет агент (ADR-0003, код Card-ов агент пишет файлами).
- `window.worfy.workflow.get()` отдаёт снимок только для чтения (`docs/features/cards.md:162-166`).
- Про Epic в снимке два поля: `epic` и `title` (`src/shared/cards/bridge.ts:143`).
- Про Ticket: номер, title, state, блокеры, Wave, gate, PR, CI (`src/shared/cards/bridge.ts:125-138`).
- Текста файлов в снимке нет. Доступа к файлам у Card нет (ADR-0015, API Card:
  `docs/adr/0015-card-api-window-worfy-postmessage.md:7-8`).

### Панель Project-а — черновик `worfy-project-panel`

- Черновик принят 2026-12-03 (`docs/product/claude-projects-parity/drafts/worfy-project-panel.md:5`).
- Он не реализован. Папки `.scratch/worfy-project-panel/` нет ни в checkout-е, ни в `origin/main`. Строки «Moved to» в
  черновике нет.
- Записка просит Orchestrator-а перенести черновик в Epic. Когда начинать — слово владельца
  (`docs/product/claude-projects-parity/для-orchestrator-а-worfy-project-panel.md:9-14`).
- Про Epic: в разделе In work строки работы сгруппированы по Epic-ам (`drafts/worfy-project-panel.md:68`).
- Над строками Epic-а — «worfy-memory · 5 of 7 done» и chip Autopilot (`drafts/worfy-project-panel.md:156`). Строк не
  больше пяти (`:158`).
- Детали строки Ticket-а: шаг, PR, кто работает, состояние, время и «Open Ticket»
  (`drafts/worfy-project-panel.md:162-164`).

### Results и Library — черновик `worfy-results`

- Черновик принят 2026-12-04. В Epic он не перенесён (`docs/product/claude-projects-parity/drafts/worfy-results.md:5`;
  `для-orchestrator-а-worfy-results.md:9-11`).
- Results — плитки результатов с картинкой: Card-ы, прототипы, скриншоты, клипы. Под ними строка Code stories
  (`drafts/worfy-results.md:55-56`).
- Library — все результаты Project-а по дням, фильтр по виду и поиск (`drafts/worfy-results.md:57-58`, `:166-172`).
- Поиск идёт по названию, Ticket-у, PR и Session. Фильтра по Epic-у нет (`drafts/worfy-results.md:171`).
- Card связана с Epic-ом или Ticket-ом через Binding. Прототип связан с темой (`drafts/worfy-results.md:118-119`).

## 2. Можно ли прочитать текст

### Текст Epic-а

- **Ни одна поверхность worfy не показывает текст spec-а.** Видна только его первая строка-заголовок, title.
- Модель Epic-а: `epic`, `hasSpec`, `hasMap`, `specStatus`, `acceptedAt`, `title`, `specAt`, `stories`
  (`src/shared/workflow/types.ts:12-24`, `:147-161`). Текста spec-а в ней нет.
- main читает spec целиком при каждом чтении workflow и оставляет только H1 (`src/main/workflow/reader.ts:528-530`).
- Ещё два места читают spec. Оба не для человека:
  - таблицу раздела Waves для команды `/worfy:epic-wave wave N of epic X` в chat (`src/main/ipc/agent.ts:141-159`;
    `src/shared/workflow/wave-plan.ts:1-3`);
  - Code story по кнопке: spec уходит в запрос модели (`src/main/stories/by-button.ts:80-81`, `:403-439`).
- Каналы текста spec не отдают. `docs.read` отдаёт только `HANDOFF.md` и ADR (`src/shared/ipc/docs.ts:4`, `:69`).
  `tickets.read` отдаёт только файл из `<epic>/issues/` (`src/shared/ipc/tickets.ts:14-25`).
- Открыть spec можно только снаружи worfy, по ссылке в отрисованном markdown.
- Ссылка на файл Project-а уходит в `shell.openInEditor`. Файл открывается в программе macOS по умолчанию
  (`src/renderer/markdown/Markdown.tsx:82-95`; `src/shared/ipc/shell.ts:11-14`).
- Ссылка `](../spec.md` есть в 839 из 1348 Ticket-ов (grep). Её видно в focus mode Ticket-а, обычно в строке `Source:`.
- По ссылке открывается файл с диска папки Project-а (`src/shared/ipc/shell.ts:11-14`). Текст Ticket-а при этом взят из
  commit-а main (ADR-0107, ниже). Когда папка отстаёт от main, версии расходятся.
- Epic story начинается разделом Start со ссылкой на `spec.md` (`docs/features/code-stories.md:65-66`).
- Текст черновика до переноса в spec виден в панели Drafts Product Session. Только пока загружен chat, который его
  записал (`docs/features/product-session.md:74-79`).

### Текст Ticket-а

- Да, внутри worfy. Двойной щелчок по карточке открывает focus mode: весь файл как markdown под шапкой карточки
  (`docs/features/workflow.md:43-44`; `src/renderer/canvas/nodes/TicketBody.tsx:17`).
- Над текстом — матрица Evidence: проверен ли каждый пункт раздела готовности (`docs/features/workflow.md:44-53`).
- Текст берётся из commit-а main. Файл больше 1 MB не читается (`docs/features/workflow.md:54-55`).
- «Open in editor» открывает файл в редакторе по умолчанию (`src/renderer/canvas/nodes/TicketNode.tsx:177-221`).
- Ticket-карточку можно выделить (`src/renderer/canvas/sources/epics.ts:475`). Focus mode открывает выделенные Node-ы
  плитками (`docs/features/focus-mode.md:11-17`). Читать так все Ticket-ы Epic-а разом в приложении не проверялось.
- Вид Acceptance показывает текст одного ручного пункта как markdown (`docs/features/acceptance.md:51-58`).

### ADR и HANDOFF — для сравнения

- ADR читаются внутри worfy. Раздел ADR в sidebar открывает панель поверх Canvas: markdown и «Open in Editor»
  (`src/renderer/shell/sidebar/AdrSection.tsx:116-165`).
- `HANDOFF.md` — HANDOFF Node на Canvas: markdown, только чтение (`src/renderer/canvas/nodes/HandoffNode.tsx:11-14`).

### Где лежат spec и Ticket-ы

- `bin/profile --field tickets` печатает:
  - `root` — `.scratch/`;
  - `path` — `.scratch/<epic>/issues/NN-*.md`;
  - `spec` — `.scratch/<epic>/spec.md`;
  - `branch` — `<epic>/<NN>`;
  - раздел следа по файлам — `## Где в коде`; раздел готовности — `## Готово, когда`; метка ручной проверки — `вручную`.
- `bin/profile --field mode` печатает `full`. В Full mode файлы workflow лежат в репозитории (ADR-0042, режимы
  Project-а: `docs/adr/0042-profile-on-machine-full-and-silent-modes.md:53-56`).
- worfy читает их из commit-а main, а не из папки (ADR-0107: `docs/adr/0107-workflow-read-from-main-branch.md:24-30`).

## 3. Части Epic-а: где лежат и что с ними делает worfy

### Spec

- Где: `.scratch/<epic>/spec.md`. Есть у 63 из 64 папок. Нет у `worfy-product`: это карта wayfinder.
- Как находит: имя по Profile (`tickets.spec`).
- Читает весь текст. Берёт H1, время и таблицу Waves. Отдаёт текст в Code story по кнопке
  (`src/main/workflow/reader.ts:528-542`).
- Показывает только title.
- Шапка spec-а несёт строки `Status:` (62 spec-а), `Critic:` (24) и `Source:` (59). В них ссылки на черновик, разбор
  критика, заметки и прототипы (grep `^Critic:` и т. п.).

### Ticket-ы

- Где: `.scratch/<epic>/issues/NN-*.md`.
- Как находит: Profile (`tickets.path`). Шапку разбирает `epic-status --json`: `Status:`, `Blocked by:`, `PR:`,
  `Branch:`, `Waits:`, `Blocked reason:`, `Repo:` (`harness/bin/TICKETS.md:19-58`).
- Сам worfy читает раздел следа, ручные пункты, Evidence и hash текста (`docs/features/workflow.md:136-139`).
- Показывает карточку в рамке и весь файл в focus mode.
- Раздел `## Итог` (результат Ticket-а) есть в 1109 Ticket-ах. Отдельно он не показывается, только в составе файла.

### Статус Epic-а

- Stage считает `epic-status` (`harness/bin/epic-status:622`, `:646`). В UI worfy Stage нет.
- Строку `Status:` spec-а `epic-status --json` отдаёт как `specStatus`. Дату принятия владельцем — как `acceptedAt`
  (`harness/bin/TICKETS.md:425-434`).
- `specStatus` в UI не используется. В `src/` он есть только в схеме (`src/shared/workflow/types.ts:21`; grep).
- `acceptedAt` идёт в очередь Autopilot как `accepted <date>` (`src/main/autopilot/prepare.ts:68`).
- Прогресс done/total и сегменты видны в рамке и в sidebar.

### ADR, на которые ссылается spec

- Где: `docs/adr/NNNN-*.md`, 114 файлов.
- Как находит: никак. Spec называет ADR текстом `ADR-NNNN` (60 из 63 spec-ов).
- ADR называет свой spec тоже текстом: 56 из 114 ADR ссылаются на `.scratch/`.
- worfy показывает все ADR списком и любой ADR текстом. Полей связи с Epic-ом у ADR нет: path, number, title, status,
  version (`src/shared/ipc/docs.ts:23-33`).

### Черновик Product Session

- Где: `docs/product/<topic>/drafts/<epic>.md` (ADR-0101, папка Product Session:
  `docs/adr/0101-product-session-folder-and-mind-map.md:12-23`).
- Как находит: поля «тема Epic-а» нет. Связь — ссылка текстом в строке `Status:` или `Source:` spec-а.
- После переноса в черновике стоит строка «Moved to» со ссылкой на spec (5 черновиков).
- Черновик с именем папки Epic-а есть у 5 из 63 Epic-ов: `worfy-memory`, `worfy-code-stories`, `worfy-harness-eval`,
  `worfy-assistant`, `worfy-ui-kit`. На `docs/product/` ссылаются 27 spec-ов (grep).
- Показывает только панель Drafts Product Session и только записанное в загруженном chat-е.

### Записка «для-orchestrator-а-*.md»

- Где: `docs/product/<topic>/для-orchestrator-а-*.md`, 12 файлов в 4 темах.
- Как находит: никак. Это привычка проекта. Правило Harness-а говорит только «name it for the orchestrator»
  (`harness/hooks/rules/product.md:86`).
- Не читает и не показывает.

### Разбор критика

- Где: `docs/product/critic/<epic>-<YYYY-MM-DD>.md`, 32 файла. 28 из них совпадают по имени с папкой Epic-а.
- Как находит: по имени файла; ещё по строке `Critic:` в шапке spec-а (24 spec-а).
- Читает все разборы, но только чтобы посчитать долю принятых советов (`src/shared/product/share.ts:1-13`).
- Показывает только разбор, который написал critic этой Product Session, в панели Critic
  (`src/renderer/session/product-agents.ts:13-17`).

### Прототипы, заметки, spike-и

- Где: `docs/product/<topic>/prototype-*.html`, `research-*.md`, `notes/*.md`; ещё `docs/research/` (14 записей).
- В папках 9 Epic-ов лежат `spike*.md`, `triage.md`, `trigger-matrix.md`, `acceptance-NN.md`, `measure-ask-author.md`,
  `fixtures/`.
- Как находит: никак. Ссылки на них есть только в строке `Source:` spec-а.
- Не читает. Watch следит только за `spec.md`, `map.md`, `issues/*.md`, `story.md`, `stories/*.md`
  (`docs/features/workflow.md:185-186`; `src/main/workflow/reader.ts:426-429`).
- Ссылка в markdown открывает файл снаружи. `.html` открывается только после вопроса (`src/main/ipc/shell.ts:170-177`).

### Ветки и PR

- Где: ветка `<epic>/<NN>` (Profile `tickets.branch`). В Ticket-е — строки `Branch:` (461 Ticket) и `PR:` (1223).
- Как находит: PR tracker. Это `gh pr list --limit 100` раз в 60 с и `--head <branch>` для ветки, которой нет в списке
  (`src/main/github/prs.ts:3-8`).
- Показывает PR и CI на карточке Ticket-а, Ticket chip в Pull requests, Stage в Pipeline. Списка PR Epic-а нет.
- В истории `origin/main` subject squash-commit-а называет Ticket по-разному: `<epic>/<NN>:` — 456 commit-ов,
  `<epic> <NN>` — 312, `<epic>:` — 110. Всего commit-ов 2632.
- В Silent mode ветки и PR не несут ни имени Epic-а, ни номера Ticket-а
  (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:63-66`).

### Session-ы и Subagent-ы

- Где: transcript-ы Claude Code. Ручные и launch Binding-и — в `<Project data folder>/bindings.json`
  (`docs/features/workflow.md:571-574`).
- Как находит: Binding по семи сигналам, от броска Node-а на рамку до пути Ticket-а в задаче Subagent-а
  (`docs/features/workflow.md:529-540`).
- Orchestrator, который ведёт Wave, привязан к Epic-у. Его implementer-ы и reviewer-ы — к своим Ticket-ам (`:541-542`).
- Показывает: живые Session-ы — Node-ы с линией к Ticket-у или рамке (`docs/features/workflow.md:545-549`). Архивные —
  «N sessions». Часы — Work track по Epic-ам.
- Transcript-ы живут, пока их держит Claude Code. По умолчанию это 30 дней (`docs/features/flight-recorder.md:256`).

### Run history

- Где: Autopilot journal в папке данных worfy. worfy его не чистит (`docs/features/flight-recorder.md:254`).
- Показывает Run history с фильтром Epic-а из «⋯» рамки.

### Code stories

- Где: `.scratch/<epic>/story.md` — есть у одного Epic-а, `worfy-stuck-agents`.
- `stories/NN-<slug>.md` — у 23 Epic-ов, 290 файлов.
- Story, собранная кнопкой, лежит в `stories.json` папки данных Project-а (`docs/features/workflow.md:216-218`).
- Как находит: по именам файлов (`docs/features/workflow.md:187-190`).
- Показывает Story view на всю основную область окна (`docs/features/workflow.md:197-202`).
- Epic story: Start со ссылкой на spec, глава на каждый PR, «Seams between tickets», Summary, Check
  (`docs/features/code-stories.md:65-70`).

### Feature pages, которые написал Epic

- Где: `docs/features/*.md` (42 английских страницы) и перевод в `docs/features/ru/`.
- Как находит: никак. Spec своего Epic-а называют 4 страницы из 42.
- Пути страниц есть в разделе `## Где в коде` у 246 Ticket-ов. worfy читает этот раздел для Wave, не для показа.
- Ещё страницы находятся через git по commit-ам Ticket-ов. Пример: 6 commit-ов `worfy-memory/NN` на `origin/main` меняли 6
  файлов `docs/features/`, среди них `claude-memory.md`.

### HANDOFF

- Где: один `HANDOFF.md` в корне. Profile `docs.handoff` называет его «снимок, не журнал».
- Файл про весь Project, не про Epic. В шапке — «снимок на 2026-11-08». Последняя правка на `origin/main` — 2026-11-20
  (`bbf82a57f`).
- Показывает HANDOFF Node.

### Wave brief

- Это короткая сводка Epic-а в конце Wave (`CONTEXT.md:99-101`). Её печатает `wave-brief <epic>`
  (`harness/bin/wave-brief:1-28`).
- Сохранённая лежит вне репозитория: `<Harness home>/runs/<project>/<epic>-wave-<time>/wave-brief.txt`.
- На этой Machine — 34 таких файла в 86 папках run-ов.
- worfy берёт из этих папок `decisions.tsv` для меток Wave в Work track (`src/main/work-track/harness-state.ts:11`).
- Вывод `wave-brief` получает Orchestrator после рестарта worfy (`src/shared/agent/continue-plan.ts:1099-1122`).
- Человеку Wave brief не показывается.

### Ручные проверки, Evidence, приёмка

- Где: пункты раздела `## Готово, когда` (1308 Ticket-ов); строки `- evidence:` (631 Ticket); пункты с меткой `вручную`
  (287 Ticket-ов).
- Картинки и клипы — в `.scratch/<epic>/evidence/`: 29 Epic-ов, 1204 файла.
- Ticket-ов приёмки с «Приёмка» в H1 — 50. Есть общий файл `.scratch/owner-acceptance-guides.md`.
- Как находит: разбирает раздел готовности (`docs/features/evidence.md:3-5`).
- Показывает chip `Evidence n/m` на карточке, матрицу в focus mode и вид Acceptance.
- В Acceptance строки идут по Project-у, потом по Epic-у (`docs/features/acceptance.md:183`).

## 4. Размеры

| Что | Значение |
|---|---|
| Папок в `.scratch/` | 64 |
| Epic-ов (`.scratch/*/spec.md`) | 63 |
| Ticket-ов `issues/NN-*.md` во всех папках | 1348; ещё один файл — `worfy-harness/issues/brief-52-plain-session.md` |
| Ticket-ов в 63 Epic-ах | 1337 (на `origin/main` `dd17bcffc` — 1338) |
| Ticket-ов на Epic | медиана 13, p75 21, p90 37, максимум 207 (`worfy-polish`), среднее 21,2 |
| Epic-ов без Ticket-ов | 3: `audit-pr-rereview-2026-11-13`, `worfy-limits-autopilot-rule`, `worfy-plan-lint` |
| Строк в spec-е | медиана 389, p75 519, p90 697, максимум 1202 (`audit-pr-rereview-2026-11-13`), минимум 42 |
| Строк в spec-е, только `worfy-*` | медиана 391, максимум 910 (`worfy-pr-follow`) |
| Байт в spec-е | медиана 44 724, максимум 116 494 |
| Строк в одном Ticket-е | медиана 117, максимум 1009 |
| Строк во всех Ticket-ах одного Epic-а | медиана 1554, максимум 25 768 (`worfy-polish`) |
| Stage по `epic-status` | 36 `closed`, 25 `/implement`, 3 `/to-spec` (64 строки) |

Spec-и посчитаны и по `origin/main` через `git show`: числа те же. Главные команды:

```sh
for d in .scratch/*/; do [ -f "$d/spec.md" ] && echo "$(ls "$d"issues/ 2>/dev/null | grep -cE '^[0-9]+[a-z]?-.*\.md$') $d"; done | sort -n | awk '{a[NR]=$1} END {print "epics=" NR, "median=" a[(NR+1)/2], "max=" a[NR]}'
wc -l .scratch/*/spec.md | grep -v ' total$' | sort -n | awk '{a[NR]=$1} END {print "specs=" NR, "median=" a[(NR+1)/2], "max=" a[NR]}'
```

## 5. Ограничения

### Что запрещено

- ADR-0002 (worfy показывает workflow, но не владеет его состоянием). Источник правды — файлы Ticket-ов, `HANDOFF.md`,
  ADR, `ticket` и `epic-status`, transcript-ы, Gate. worfy их читает. Состояние он меняет только теми же инструментами
  (`docs/adr/0002-worfy-is-a-view-over-the-workflow.md:5`).
- Исключения из ADR-0002 — только ответ и review в PR по щелчку пользователя (`docs/adr/0002-…:12-20`).
- ADR-0005 (собственное состояние worfy). worfy ничего не пишет в репозитории Project-ов
  (`docs/adr/0005-worfy-own-state-inventory.md:7`). Своё состояние он держит в `~/Library/Application Support/worfy/`.
- Оба правила стоят в разделе «Решения, которые нельзя нарушить» правил проекта
  (`~/.claude/worfy-harness/projects/worfy/rules.md:54-61`).
- ADR-0015 (API Card). Card видит workflow только снимком. Файлов она не получает. Запись workflow запрещена
  (`docs/adr/0015-card-api-window-worfy-postmessage.md:7-8`, `:22-23`, `:31`).

### Откуда берутся данные Epic-а

- ADR-0107 (workflow из main-ветки). Список, spec-и, текст Ticket-ов, раздел следа, `HANDOFF.md` и ADR читаются из одного
  commit-а main. Смеси «список из ref, текст с диска» нет (`docs/adr/0107-workflow-read-from-main-branch.md:24-30`).
- Файлов Product Session в этом перечне нет. Mind map читает папки тем через watch документов Project-а
  (`docs/features/product-session.md:450-451`).
- ADR-0042 (Full mode и Silent mode). В Silent mode файлы workflow лежат вне git, в Workflow folder. Ветки и PR там без
  имён Epic-ов. Статуса из ветки нет (`docs/adr/0042-profile-on-machine-full-and-silent-modes.md:53-71`).
- ADR-0101 (папка Product Session). Тема — `docs/product/<topic>/` с `map.md`, `issues/`, `mind-map.json`,
  `drafts/<epic>.md`. Разборы критика — `critic/<epic>-<YYYY-MM-DD>.md`
  (`docs/adr/0101-product-session-folder-and-mind-map.md:12-23`).

### Что задаёт Epic frame

- ADR-0011 (рамки — производные Node-ы). Рамки и Ticket-карточки строятся из модели workflow. Layout хранит только
  смещение и `collapsed` (`docs/adr/0011-epic-frames-derived-nodes.md:9-15`). Tools агента рамки не двигают (`:17-20`).
- ADR-0075 (полоса из K колонок и Done shelf), ADR-0080 (порядок рамок), ADR-0082 (место полки), ADR-0032 (рамки обходят
  Node-ы), ADR-0037 (раскладка ELK), ADR-0038 (Node-ы не перекрываются), ADR-0039 (колонка Done — один блок).
- Раскладка не зависит от размера окна: два экрана видят одни места (`docs/features/epic-frames.md:65-70`;
  `docs/adr/0075-epic-frames-in-columns-and-done-shelf.md:13-24`).
- Каждая кнопка шапки расширяет рамку (`src/renderer/canvas/epic-layout.ts:36-45`).
- ADR-0076 (автоархив Session-ов). История Session-ов живёт у Ticket-а или Epic-а: «N sessions» в шапке рамки
  (`docs/adr/0076-auto-archive-of-finished-sessions.md:55-57`).

### Что задаёт любой новый вид

- ADR-0066 (право Read only у Linked machine) и ADR-0053 (несколько экранов на одном Project-е). Чтение на экране Read
  only работает, запись — нет. Пример: Code story там открывается, сборка кнопкой неактивна
  (`src/renderer/canvas/actions/EpicStory.tsx:12-13`).
- ADR-0116 (budget main thread). На heavy-user fixture p99 блока ≤ 50 ms и ни одного блока > 200 ms. В fixture —
  Workflow folder на 500 Ticket-ов (`docs/adr/0116-main-thread-budget.md:14-25`).
- Квота GitHub API общая на Project. PR tracker уже зовёт `gh pr list` раз в 60 с (`src/main/github/prs.ts:3-8`).
- Сводка возвратов Epic-а по черновику `worfy-ticket-path` стоит до 84 вызовов `gh` на Epic из 28 Ticket-ов
  (`docs/product/affectui/для-orchestrator-а-worfy-ticket-path.md:49-51`).
- Сроки хранения источников: transcript-ы — 30 дней по умолчанию, логи gate — 31 день, journal Autopilot не чистится
  (`docs/features/flight-recorder.md:252-258`).
- ADR-0088: feature page пишется по-английски, перевод — в `docs/features/ru/`. ADR-0106: UI строится на Base UI.
- Дизайн — вариант F (`docs/design/F-SPEC.md`). Названия действий в UI — по-английски
  (`~/.claude/worfy-harness/projects/worfy/rules.md:64-65`).
- Глоссарий запрещает «итог Epic-а» и «сводка Epic-а» как имена Epic story (`CONTEXT.md:275-277`).
- «Короткой сводкой Epic-а» глоссарий описывает Wave brief (`CONTEXT.md:99-100`).

## 6. Ранние идеи и решения владельца

- **Вкладка Epics в панели Project-а убрана.** В прототипе панели вариант A имел вкладки Work, Epics, Context, Pinned
  Card и «+» (`docs/product/claude-projects-parity/map.md:109`).
- Владелец 2026-11-28: «вариант А самый подходящий. Но тем не менее даже он кажется перегруженным» (`map.md:115-116`).
- Облегчённый A (Q19): две вкладки, Work и Context (`map.md:124-125`). Вкладки Epics в нём нет.
- Q25: «Idle, Archived, PR, Acceptance и Epic-и отдельными группами не показываются, на них ведут ссылки в существующие
  виды» (`map.md:140-141`). Q27: строки работы сгруппированы по Epic-ам (`map.md:143-144`).
- Вкладка Epics прототипа показывала блок на Epic: Wave со строками Ticket-ов и пункты Acceptance. Текста spec-а в ней
  не было (`docs/product/claude-projects-parity/prototype-панель-project-а.html:1409-1431`, `:1505-1508`).
- **Code story: свой вид, вход с рамки.** Q21: «свой вид на всю основную область окна, как Run history; Esc — назад на
  Canvas. Входы: «Story» на рамке Epic-а и на карточке Ticket-а…»
  (`docs/product/code-stories/issues/09-где-читают-code-story.md:27-29`). Владелец 2026-11-15: «со всем согласен» (`:21`).
- Там же отклонены две альтернативы: «Card на Canvas-е рядом с рамкой Epic-а (Card не читает файлы, story пришлось бы
  вшивать в HTML; Card живёт на одной машине); только файл на GitHub (нет вопроса к строке)» (`:31-32`).
- **Сводка возвратов Epic-а.** Черновик `worfy-ticket-path` принят 2026-12-04
  (`docs/product/affectui/drafts/worfy-ticket-path.md:5`).
- В нём «Сводка Epic-а» — все возвраты Ticket-ов Epic-а, самые частые первыми. Она открывается действием в шапке Epic
  frame рядом с «N sessions» и «Code story» (`drafts/worfy-ticket-path.md:45-46`, `:136-137`, `:169`). В прототипе это
  кнопка «Returns» (`docs/product/affectui/prototype-ticket-path.html:107`).
- Записка к нему: «Если тот Epic пойдёт раньше, Ticket 6 может встать в обзор, а не в шапку Epic frame. Это решит
  владелец в той теме» (`docs/product/affectui/для-orchestrator-а-worfy-ticket-path.md:52-54`).
- Тот же черновик фиксирует: «Сводки по Epic-у нет нигде» (`drafts/worfy-ticket-path.md:30`).
- **Тема поднята 2026-12-04.** «Обзор Epic-а целиком (текст, связанные файлы, материалы, работа) владелец поднял
  2026-12-04. Это отдельная тема» (`docs/product/affectui/map.md:91-92`).
- **Card «Epic burndown».** В содержании дизайна F есть пример Card-а, которую сделал агент: мини-dashboard остатка Epic-а
  (`docs/design/BRIEF.md:32`).
- **Сводки по Epic-у в отчётах CLI.** `scripts/critical-path.mjs` даёт «Сводку по Epic-у или Wave»: какой шаг дольше всего
  (`.scratch/worfy-reliability/issues/04-отчёт-о-критическом-пути-ticket-ов.md:40`).
- Отчёт о бюджете времени даёт «Сводку Epic-а» с Ticket-ами сверх бюджета
  (`.scratch/worfy-throughput/issues/14-бюджет-времени-от-зелёных-проверок-до-мержа.md:67`). Это текст в Terminal, не UI.
- **Не найдено.** Слов «Epic overview», «Epic page», «Epic view», «обзор Epic», «страница Epic» в картах, черновиках,
  Mind map-ах и Ticket-ах нет, кроме темы `epic-overview` и ссылок на неё (grep). «Epic целиком» в Ticket-ах значит
  другое: перетаскивание всей рамки (`.scratch/worfy-week/issues/06-snapping-при-перетаскивании.md:23`) и клипы всего
  Epic-а (`.scratch/worfy-evidence/issues/09-приёмка-с-владельцем.md:21`).
- Рядом, но не вид: пункт 49 обзора конкурентов — сверка всего, что влила Wave, со spec-ом Epic-а целиком
  (`docs/research/2026-11-13-competitors/README.md:1001-1005`).

## Что не удалось проверить

- Приложение не запускалось. Поведение UI взято из кода и feature pages. Совпадение feature pages с кодом проверено
  только в процитированных местах.
- Какая программа открывает `.md` по ссылке на этом Mac — не проверено.
- Чтение многих Ticket-ов сразу через выделение и focus mode — не проверено в приложении.
- Сколько Code story Epic-ов собрано кнопкой (`stories.json` в папке данных) — не проверено.
- GitHub не опрашивался. Число PR на Epic не посчитано.
- Silent mode описан только по ADR-0042 и feature pages. На Silent Project-е не проверено.
- `cleanupPeriodDays` Claude Code на этой Machine — не проверен. Сколько transcript-ов закрытых Epic-ов уже удалено —
  не проверено.
- Checkout сдвигался во время работы (`bb0930911` → `9a86156d4`), `origin/main` ушёл дальше (`dd17bcffc`). Счёт строк
  Ticket-ов и заголовков сделан по `9a86156d4`.
