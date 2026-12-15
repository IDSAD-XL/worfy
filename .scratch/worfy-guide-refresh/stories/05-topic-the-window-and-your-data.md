# Code story — worfy-guide-refresh 05: Topic The window and your data: sidebar, footer, Settings, Diagnostics, утренняя сводка

Kind: pr · Epic: worfy-guide-refresh · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Topic сверен с тремя страницами на старых commit-ах: `app-shell.md` на `8c6fc399`, `notifications.md` на `9d967195`,
`storage-and-diagnostics.md` на `fc627df0`. С тех пор у окна появились sidebar с rail-ом, footer с version chip, семь
View buttons в трёх зонах, Settings в четырёх группах, «Open worfy on», кнопка Health check, новые источники
уведомлений, утренняя сводка PR inbox, новые файлы папки данных и Settings → Diagnostics. Topic говорил «Command
palette, меню, Settings» и знал только уведомления Session и Ticket-а.

- Требование: [Что происходит](../issues/05-topic-the-window-and-your-data.md#что-происходит)

## 2. Схема: окно таким, как оно устроено

Code: `src/renderer/guide/topics/the-window-and-your-data/Scene.tsx:30-46` · key lines: 31, 32, 33, 37, 41, 46

```tsx
    // The window: the sidebar's column on the left, the toolbar's on the right of it.
    { id: 'sidebar', x: 232, y: 34, group: 'machine' },
    { id: 'toolbar', x: 456, y: 34, group: 'machine' },
    { id: 'healthCheck', x: 232, y: 134, group: 'machine' },
    { id: 'settings', x: 456, y: 134, group: 'machine' },
    { id: 'toast', x: 456, y: 234, group: 'machine' },
    // The main area, showing the Canvas: its tab at the right of the frame's top edge, under the toast.
    { id: 'canvas', x: 520, y: 340, group: 'project', topic: 'canvas', page: page('canvas'), shape: 'tab', width: 92 },
    { id: 'ticket', x: 336, y: 404, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'session', x: 336, y: 494, group: 'agents', topic: 'sessions', page: page('sessions') },
    // The footer, across the bottom of the window.
    { id: 'footer', x: 232, y: 580, group: 'machine' },
    // Outside the window.
    { id: 'diagnostics', x: 800, y: 34, group: 'machine' },
    { id: 'dataFolder', x: 800, y: 150, group: 'machine' },
    { id: 'notification', x: 800, y: 354, group: 'machine' },
    { id: 'pullRequests', x: 800, y: 494, group: 'project' },
```

- Что делает: раскладывает блоки так, как стоят части окна (`app-shell.md:7-11`): sidebar и Health check слева,
  toolbar сверху, рамка основной области с Canvas, footer внизу; вне окна — диагностика, папка данных, системное
  уведомление и pull request-ы на GitHub. Блоки Command palette и Menu убраны: palette — поле toolbar-а.
- Почему здесь: Ticket называет папку Topic-а в «Где в коде» и требует перестроить Scene по `window-SC`; положение
  вместо линии — урок пилота из spec Epic-а («положение означает принадлежность»).
- Без него: схема показывала бы старое окно без sidebar, footer и version chip.
- Требование: [Что делаем](../issues/05-topic-the-window-and-your-data.md#что-делаем), пункт 3
- Риски и пробелы test-ов: ни один test не сверяет id блоков схемы с ключами `scene.labels`: mutant с переименованным
  блоком `pullRequests` прошёл `guide-content`, `guide-scene`, `guide-window` и `guide-map` зелёным. Пересечения линий
  и блоков проверены расчётом по `edgeShape`, не глазами: снимки — пункт «вручную».

## 3. Связи: три пути в Settings и три источника уведомления

Code: `src/renderer/guide/topics/the-window-and-your-data/Scene.tsx:49-62` · key lines: 50, 51, 52, 61, 62

```tsx
    // Three ways into Settings: the rail's button, Health check, and the palette of the toolbar's field.
    { from: 'sidebar', to: 'settings', label: 'railSettings', toShift: -12 },
    { from: 'healthCheck', to: 'settings', label: 'opensHealth', toShift: 12 },
    { from: 'toolbar', to: 'settings', label: 'paletteSettings' },
    { from: 'settings', to: 'dataFolder', label: 'savesSettings', toShift: -12 },
    { from: 'canvas', to: 'dataFolder', label: 'savesLayout', toShift: 12 },
    // Straight up from the tab into the toast above it.
    { from: 'canvas', to: 'toast', label: 'archived', fromSide: 'top', toSide: 'bottom' },
    { from: 'diagnostics', to: 'dataFolder', label: 'logs' },
    { from: 'workflowFiles', to: 'ticket', label: 'readsFiles' },
    { from: 'claudeHome', to: 'session', label: 'readsTranscripts' },
    { from: 'ticket', to: 'notification', label: 'waits', toShift: -12 },
    { from: 'session', to: 'notification', label: 'needsYou', toShift: 12 },
    { from: 'pullRequests', to: 'notification', label: 'reviewOrReply' },
```

- Что делает: каждая связь — настоящий поток: rail, Health check и palette открывают Settings
  (`app-shell.md:36`, `:86-87`, `:415`), Settings и Layout пишутся в папку данных, Session, Ticket и PR inbox поднимают
  системное уведомление (`notifications.md:15-23`). Отложенный Autopilot-ом запрос — подпись «parked» на связи
  Session: по странице это уведомление Session, и клик открывает её.
- Почему здесь: decorative стрелки запрещены решением владельца (spec Epic-а, «Решения владельца»); поэтому View
  buttons названы в заметках sidebar, toolbar и footer, а не стрелками к Canvas.
- Без него: шаг 3 называл бы источники уведомлений, которых нет на схеме.
- Требование: [Что происходит](../issues/05-topic-the-window-and-your-data.md#что-происходит), `window-S5`, `window-SC`
- Риски и пробелы test-ов: подписи связей проверяет только test наличия строк в обоих языках; смысл подписи
  сверяет ревью.

## 4. Under the hood: новые части папки, логи диагностики, Health check

Code: `src/renderer/guide/topics/the-window-and-your-data/en.json:108-111` · key lines: 109, 110, 111

```json
      "A pull request with the cross-machine gate's label that waited over an hour notifies once per last commit; its click only raises the window. A Ticket's click opens it in Acceptance when its queue holds it, else on the Pipeline board.",
      "Other parts of the folder: usage-index/, the transcript index of the Limits ledger and Work track; guard-log/, the guard hook's refusals of each Session worfy started; session-states/, each Session's state changes, with no text; diagnostics/, the logs of slow moments and the CPU profiles. A Project's subfolder adds pr-inbox.json, what you have seen of each PR; live-sessions.json, the Sessions with a turn running or a queue, so a quit or a crash still names them; and pause.json, whose presence pauses the Project.",
      "diagnostics/main-thread.log gets one line per block of the main process over 200 ms, with the label of the task that held it; renderer-frames.log one per window frame of 100 ms or more. Nothing is ever sent anywhere. Settings → Diagnostics shows the last 14 days and the newest lines, and records CPU profiles of main and the window.",
      "Some failures change a Health check row at once, without a network check: a Codex Session started without the Project's GH_TOKEN, a Browser page that lands on a sign-in page, a Linked machine that answers with another certificate."
```

- Что делает: закрывает `window-M2`, `window-M3`, `window-M4` и остаток `window-S5` (клик Ticket-а, PR очереди gate).
  Каждое утверждение — со строки страницы: `storage-and-diagnostics.md:183-185`, `:191`, `:201`, `:205-206`,
  `:351-364`, `:372`, `:383-392`, `:60-67`; `notifications.md:20-21`, `:37-38`.
- Почему здесь: Ticket, пункт 2 «Что делаем», называет эти три темы для Under the hood.
- Без него: Under the hood знал бы только `logs/` и не объяснял, что пишется в `diagnostics/`.
- Требование: [Что делаем](../issues/05-topic-the-window-and-your-data.md#что-делаем), пункт 2
- Риски и пробелы test-ов: соответствие текста страницам проверяет только ревью; `guide-content` проверяет, что у
  каждой строки есть русская пара.

## 5. Источники и sha

Code: `src/renderer/guide/topics/the-window-and-your-data/topic.json:2-6` · key lines: 3, 4, 5

```json
  "sources": [
    { "page": "docs/features/app-shell.md", "sha": "0ca05c7a" },
    { "page": "docs/features/notifications.md", "sha": "0ca05c7a" },
    { "page": "docs/features/storage-and-diagnostics.md", "sha": "0ca05c7a" }
  ],
```

- Что делает: три страницы названы с commit-ом базы PR-а, на котором Topic сверен; `guide-lag` больше не называет
  Topic.
- Почему здесь: решение 1 spec-а Epic-а — sha базы PR-а.
- Без него: `node scripts/guide-lag.mjs` продолжал бы показывать отставание на 50, 8 и 23 commit-а.
- Требование: [Готово, когда](../issues/05-topic-the-window-and-your-data.md#готово-когда), пункт 3
- Риски и пробелы test-ов: правка страницы после этой базы снова покажет отставание — так и задумано.

## 6. Как проверено

- Десять guide test-файлов (`guide-content`, `guide`, `guide-window`, `guide-scene`, `guide-scene-model`,
  `guide-scene-colours`, `guide-map`, `guide-lag`, `guide-autopilot`, `guide-canvas`) — 196 test-ов, exit 0;
  `map-of-worfy-svg` и `palette-commands` — exit 0.
- `pnpm typecheck` exit 0, `pnpm lint` exit 0 (в нём `evidence-check --changed`), `node scripts/guide-lag.mjs` exit 0.
- Mutant-ы: нет строки `reviewOrReply` в `ru.json` — красный; файл в Under the hood, которого нет в `topic.json`, —
  красный; переименованный блок схемы — зелёный (пробел test-ов выше).

## Проверить себя

1. Почему View buttons на схеме — заметки трёх блоков, а не стрелки к Canvas?
   - Ответ: стрелка «кнопка → Canvas» сказала бы, что каждая кнопка открывает Canvas; кнопки стоят в трёх местах окна,
     и это говорит их положение и заметки.
   - Строки: `src/renderer/guide/topics/the-window-and-your-data/Scene.tsx:31`, `src/renderer/guide/topics/the-window-and-your-data/Scene.tsx:41`
2. Почему у отложенного Autopilot-ом запроса нет своего блока?
   - Ответ: это уведомление Session, его клик открывает Session; блок Autopilot внутри рамки Canvas сказал бы, что Run —
     Node на Canvas.
   - Строки: `src/renderer/guide/topics/the-window-and-your-data/Scene.tsx:61`
3. Куда ведёт клик по уведомлению о PR очереди gate?
   - Ответ: никуда — он только поднимает окно; клик Ticket-а открывает Acceptance или Pipeline board.
   - Строки: `src/renderer/guide/topics/the-window-and-your-data/en.json:108`
