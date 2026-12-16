# Code story — worfy-guide-refresh 22: Новый Topic Getting started: First run, Welcome, панель шести шагов, Demo project

Kind: pr · Epic: worfy-guide-refresh · Ticket: 22 · PR: - · Language: ru

## 1. Что было не так

Страница `docs/features/onboarding.md` описывает путь нового пользователя: проверки First run, панель Getting started из
шести шагов и Demo project. Ни один Topic Guide её не называл. Topic `skeleton` ссылается на Getting started и First run,
но сам путь в Guide не описан, а блок `gettingStarted` на Map of worfy вёл на Full page.

- Требование: [Что происходит](../issues/22-topic-getting-started.md#что-происходит)

## 2. Строка реестра подключает Topic к Guide и к палитре

Code: `src/shared/guide/registry.ts:36-38` · key lines: 37

```ts
  { id: 'the-window-and-your-data', title: 'The window and your data', keys: ['data folder', 'notifications', 'diagnostics', 'theme'] },
  { id: 'getting-started', title: 'Getting started', keys: ['onboarding', 'welcome', 'demo project'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: добавляет Topic `getting-started` в список Guide и строку «Guide: Getting started» в Command palette. Ключи —
  `onboarding`, `welcome`, `demo project`. Ни один не равен ключу команд «First-run checks» (`first run`, `setup`, `checks`)
  и «Getting started» (`getting started`, `demo`, `tour`): точный ключ ставит строку на первое место
  (`src/renderer/find/search-index.ts:65`), и Topic отнял бы его у команды.
- Почему здесь: Ticket называет `registry.ts` в «Где в коде», а spec Epic-а (решение 4) велит ставить строку в конец, прямо
  перед `skeleton`.
- Без него: папка Topic-а без строки реестра — красный test `each registry entry has a folder … and each folder an entry`
  (проверено mutant-ом), а блок Map ведёт на Full page.
- Требование: [Что делаем, п. 2](../issues/22-topic-getting-started.md#что-делаем)
- Риски и пробелы test-ов: что ключ не отнимает первое место у команды, проверено чтением
  `src/renderer/palette/commands.ts`; отдельного test-а на эти слова нет.

## 3. Схема: путь от First run до Ticket-а, положение — принадлежность

Code: `src/renderer/guide/topics/getting-started/spec.ts:33-43` · key lines: 36, 38, 41, 42

```ts
  edges: [
    // Down the column: the welcome page to the checks, a passing report to step 1.
    { from: 'welcome', to: 'firstRun', label: 'next' },
    { from: 'firstRun', to: 'panel', label: 'marksStep1' },
    // Level into the Canvas: the buttons of steps 3 and 4 put a text into the Orchestrator's field.
    { from: 'panel', to: 'orchestrator', label: 'readyText' },
    { from: 'orchestrator', to: 'reviewer', label: 'starts' },
    // Up into the Ticket's bottom, apart: the Orchestrator ships it, the reviewer reviews it.
    { from: 'orchestrator', to: 'ticket', label: 'shipsIt', fromSide: 'top', toSide: 'bottom', toShift: -30 },
    { from: 'reviewer', to: 'ticket', label: 'reviewsIt', fromSide: 'top', toSide: 'bottom', toShift: 30 },
  ],
```

- Что делает: каждая стрелка — связь, которую называет страница. «Next» ведёт со страницы Welcome к проверкам
  (`onboarding.md:40`); отчёт без упавших нужных строк отмечает шаг 1 (`:232`); кнопки шагов 3 и 4 кладут готовый текст в
  поле Orchestrator-а (`:243`); Orchestrator работает сам и запускает reviewer-а (`:449-450`). First run и панель стоят в
  своём столбце под заголовком ABOVE THE CANVAS, Orchestrator, Reviewer, Epic и Ticket — на Canvas Demo project. Создание
  демо (шаг 5) стрелки не имеет: стрелка от панели к вкладке рамки прошла бы через блоки; шаг подсвечивает панель и рамку.
- Почему здесь: Ticket (п. 5) просит Scene с First run, панелью, Demo project и Ticket-ом `01`; spec Epic-а запрещает
  декоративные стрелки, группы цветов — из `scene-colours.ts`.
- Без него: схема не показала бы, откуда берётся отметка шага и кто отправляет текст Orchestrator-у.
- Требование: [Что делаем, п. 5](../issues/22-topic-getting-started.md#что-делаем)
- Риски и пробелы test-ов: подписи стрелок проверены разовым скриптом по `edgeShape` для каждого шага и наведения на каждый
  блок, на EN и RU, против подписей, блоков, заголовков областей, линий рамок и подписи вкладки, с допуском 0 px; в PR его
  нет. Как схема выглядит на экране — пункт «вручную» со снимками.

## 4. Поток: факты отмечают шаги, окно — нет

Code: `src/renderer/guide/topics/getting-started/spec.ts:82-97` · key lines: 84, 86, 87, 88, 90, 93

```ts
  edges: [
    // A report of the checks marks step 1 in the state itself (noteFirstRunReport), not through the progress.
    { from: 'checks', to: 'state', label: 'reportMarks' },
    // Three facts into the progress: the list from above, a turn from the left, the Stages from below.
    { from: 'projects', to: 'progress', label: 'theList' },
    { from: 'orchestrator', to: 'progress', label: 'turnEnds' },
    { from: 'stages', to: 'progress', label: 'stagesIn' },
    // The Orchestrator writes the marks with the Harness's script; the Stages read them and the Ticket's Status, apart.
    { from: 'orchestrator', to: 'marks', label: 'ticketMark', fromShift: 40, toShift: 40 },
    { from: 'marks', to: 'stages', label: 'markRows', toShift: -12 },
    { from: 'ticketFile', to: 'stages', label: 'statusLine', toShift: 12 },
    { from: 'progress', to: 'state', label: 'marksStep' },
    // There and back between the state and the panel: two level lines, apart.
    { from: 'state', to: 'panel', label: 'changed', fromShift: -12, toShift: -12 },
    { from: 'panel', to: 'state', label: 'showHide', fromShift: 12, toShift: 12 },
  ],
```

- Что делает: прошедший отчёт проверок сам отмечает шаг 1 в файле состояния: `src/main/ipc/first-run.ts:371` вызывает
  `noteFirstRunReport` (`src/main/getting-started/progress.ts:38-40`), GettingStartedProgress его не слушает. Три остальных
  факта идут в Progress (`GettingStartedProgress`): список Project-ов, конец хода Orchestrator-а, Stages и Status Ticket-а демо
  (`onboarding.md:315-317`). Отметки пишет Orchestrator через `bin/ticket mark` в файл Harness home (`:443-447`); reviewer их
  не пишет. Progress отмечает шаги 2–6 в `getting-started.json`, тот шлёт изменение в панель; панель шагов не отмечает
  (`:324-326`). Orchestrator — процесс Claude Code в своей колонке CLAUDE CODE, а не под MAIN PROCESS.
- Почему здесь: Ticket (п. 5) — «Flow — факты → шаги панели»; урок ревью первых Topic-ов — процесс Claude Code в своей области.
- Без него: Under the hood не показал бы, почему шаг, сделанный другим путём, тоже засчитывается.
- Требование: [Что делаем, п. 4 и 5](../issues/22-topic-getting-started.md#что-делаем)
- Риски и пробелы test-ов: путь отчёта и автор отметок сверены с кодом вручную (ревью раунда 1 нашло обе ошибки); test-а,
  который сверял бы стрелки схемы с кодом, нет.

## 5. Что сознательно не меняли

`content.ts`, `scene-colours.ts` и папку `map-of-worfy/` не трогали: это общие файлы Ticket-ов 23 и 25 (решение 5 spec-а).
Новых test-ов нет: у схемы нет своего поведения (решение 6), реестр подключает Topic ко всем guide test-ам. Страницы
`docs/features/` не правились: поведение приложения не меняется.

## 6. Как проверено

`node scripts/vitest-electron.mjs` с каждым guide test-файлом, `test/unit/map-of-worfy-svg.test.tsx`,
`test/unit/palette-commands.test.tsx`, `test/unit/feature-pages-line-ends.test.ts` и
`test/contract/feature-pages-in-build.test.ts` — exit 0 (290 test-ов). `pnpm typecheck` — exit 0, `pnpm lint` — exit 0,
`node scripts/guide-lag.mjs` — exit 0 без строки `getting-started`. Два mutant-а красные: без строки реестра — красный
`guide-content.test.tsx`; ключ `showHide`, переименованный в `ru.json`, — красный тот же файл.

## Проверить себя

1. Почему ключа `first run` нет среди ключей Topic-а, хотя Topic о First run?
   - Ответ: это точный ключ команды «First-run checks»; точное совпадение ключа даёт высший ранг, и Topic поравнялся бы с
     командой на её же словах.
   - Строки: `src/shared/guide/registry.ts:37`
2. Почему шаг, сделанный без кнопки панели, всё равно отмечается?
   - Ответ: шаги отмечает main по фактам: шаг 1 — прошедший отчёт проверок прямо в состоянии, шаги 2–6 — Progress по
     списку Project-ов, ходу Orchestrator-а, Stages и Status; панель только рисует снимок.
   - Строки: `src/renderer/guide/topics/getting-started/spec.ts:84-93`
