# Code story — worfy-guide-refresh 14: Новый Topic Assistant: агент Machine над всеми Project-ами

Kind: pr · Epic: worfy-guide-refresh · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

У страницы `docs/features/assistant.md` (608 строк) не было Topic-а в Guide. Assistant — собственный агент worfy, один на
Machine, над всеми её Project-ами; Guide упоминал его только мимоходом, в Topic-ах `projects`, `browser` и на Map of worfy.
Блок Map уже вёл на Full page страницы (Ticket 25), потому что Topic-а не было.

- Требование: [Что происходит](../issues/14-topic-assistant.md#что-происходит)

## 2. Строка реестра перед `skeleton`

Code: `src/shared/guide/registry.ts:37-38` · key lines: 37

```ts
  { id: 'assistant', title: 'Assistant', keys: ['duties', 'action modes', 'attention items', 'morning summary', 'speech card'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: подключает папку `topics/assistant/` к Guide и к Command palette: строка «Guide: Assistant» и поиск по пяти
  ключам. Блок `assistant` на Map of worfy теперь открывает Topic, а не страницу на GitHub.
- Почему здесь: ticket называет файл в «Где в коде» и место — в конец, прямо перед `skeleton` (решение 4 spec-а Epic-а:
  параллельные PR новых Topic-ов сталкиваются только на этой строке).
- Без него: `test/unit/guide-content.test.tsx` красный — у папки нет строки реестра; Topic не виден ни в Guide, ни в палитре.
- Требование: [Что делаем, п. 2](../issues/14-topic-assistant.md#что-делаем)
- Риски и пробелы test-ов: что ключ не равен слову команды палитры, проверено глазами по `src/renderer/palette/commands.ts`
  и `src/renderer/shell/views.tsx`; test-а на это нет. `title` равен `title` в `en.json` — это ловит `guide-content`.

## 3. Схема: откуда пункты, кто будит, кому предложение

Code: `src/renderer/guide/topics/assistant/spec.ts:34-48` · key lines: 38, 40, 43, 45, 47

```ts
  edges: [
    // Into the core's left side, apart: Slack and Jira level, the Projects from below.
    { from: 'sources', to: 'core', label: 'asData', fromShift: -12, toShift: -12 },
    { from: 'projects', to: 'core', label: 'events', toShift: 14 },
    { from: 'core', to: 'assistant', label: 'wakes' },
    { from: 'limits', to: 'assistant', label: 'mayHold' },
    { from: 'assistant', to: 'closedList', label: 'asksStep' },
    { from: 'closedList', to: 'projects', label: 'fixedText' },
    // Out of the core's right side, apart: the speech card level, the section's items down.
    { from: 'core', to: 'speech', label: 'notInFront', fromShift: -12, toShift: -12 },
    { from: 'core', to: 'section', label: 'items', fromShift: 12, toShift: -14 },
    { from: 'assistant', to: 'section', label: 'proposes', fromShift: 12, toShift: 12 },
    // Up into the section's bottom, right of the OTHER MACHINE title.
    { from: 'linked', to: 'section', label: 'readOnly', fromShift: 50, toShift: 50 },
  ],
```

- Что делает: рисует путь «Project-ы и проверки Slack/Jira → ядро внимания → ждущие пункты → Assistant», то, что
  Assistant сам делает только через закрытый список, и что всё остальное он предлагает пользователю в разделе. Речевая
  карточка получает пункты от ядра (раунд 2: раньше связь шла от раздела). Пункты Linked machine, которая стоит под своим
  заголовком OTHER MACHINE, входят в раздел только для чтения и не идут в речевую карточку.
- Почему здесь: «Что делаем», п. 5 ticket-а: Scene — Machine, Project-ы, Assistant над ними, предложение → пользователь.
  Группы цветов — существующие (решение 5 spec-а Epic-а): Assistant `agents`, как на Map of worfy. Источник связи речевой
  карточки — ревью раунда 1: карточку строит окно из вида main (`assistant.md:550`), раздел только решает, видна ли она.
- Без него: Topic не показывал бы главного различия — что Assistant делает сам, а что только предлагает.
- Требование: [Что делаем, п. 5](../issues/14-topic-assistant.md#что-делаем)
- Риски и пробелы test-ов: что горящие подписи не пересекаются и не лежат на чужих блоках, проверено разовым скриптом вне
  PR для каждого шага и наведения на каждый блок, на EN и RU; в репозитории такой test есть только у Map of worfy.

## 4. Поток: Session Assistant-а — в своей колонке CLAUDE CODE

Code: `src/renderer/guide/topics/assistant/spec.ts:62-67` · key lines: 65

```ts
  regions: [
    { label: 'outside', x: 16, y: 24 },
    { label: 'main', x: 290, y: 24 },
    { label: 'claude', x: 838, y: 24 },
    { label: 'window', x: 16, y: 344 },
  ],
```

- Что делает: даёт колонке Session Assistant-а заголовок CLAUDE CODE, чтобы она не читалась как часть MAIN PROCESS.
- Почему здесь: ревью раунда 1 (находка med): по правилу Epic-а «положение означает принадлежность» блок без заголовка
  области читался как код main. Страница говорит, что это отдельная Session Claude Code с единственными tools `worfy-app`
  (`assistant.md:460-466`, `:582`). Ключ `claude` — как в Topic-е Harness.
- Без него: поток рисовал бы Session внутри main process, а это граница, которую держит код.
- Требование: [Что делаем, п. 5](../issues/14-topic-assistant.md#что-делаем)
- Риски и пробелы test-ов: что заголовок не задевает подписи, блоки и кривые, проверено разовым скриптом; test-а нет.

## 5. Поток: решение о пробуждении берёт пункты прямо из ядра

Code: `src/renderer/guide/topics/assistant/spec.ts:83-89` · key lines: 87, 88, 89

```ts
  edges: [
    // Into the core's left side, apart: the connectors from above, the events level.
    { from: 'connectors', to: 'core', label: 'asData', toShift: -14 },
    { from: 'events', to: 'core', label: 'eventsIn', fromShift: 12, toShift: 12 },
    { from: 'core', to: 'wake', label: 'waiting' },
    { from: 'limits', to: 'wake', label: 'mayHold' },
    { from: 'wake', to: 'session', label: 'newSession' },
```

- Что делает: связь ядро → решение о пробуждении идёт напрямую, Limits могут задержать пробуждение, и только потом
  начинается Session. Подпись стрелки событий — под своим ключом `eventsIn`, чтобы не затереть заголовок блока «События» в RU.
- Почему здесь: страница не говорит, через что решение о пробуждении получает пункты; код говорит —
  `src/main/assistant/wake/app.ts:32` берёт `core.items(scope)` без Duty. Первый вариант схемы вёл пункты через блок
  Duties и был неверен.
- Без него: Under the hood утверждал бы, что Duty решает, будить ли Assistant-а.
- Требование: [Что делаем, п. 5](../issues/14-topic-assistant.md#что-делаем)
- Риски и пробелы test-ов: соответствие схемы коду проверено чтением; test-а, который сверяет схему с кодом, нет.

## 6. Что сознательно не меняли

Общие файлы Guide (`content.ts`, `scene-colours.ts`, `topics/map-of-worfy/`) не тронуты: решение 5 spec-а Epic-а. Ссылки
на будущий Topic `schedules` нет — её ставит Ticket 23. Новых test-ов нет: у схемы нет своего поведения (решение 6).

## 7. Как проверено

Раунд 2: `node scripts/vitest-electron.mjs` на десяти файлах `test/unit/guide-*.test.ts(x)`, `map-of-worfy-svg.test.tsx` и
`palette-commands.test.tsx` — exit 0 (278 test-ов). `pnpm lint` — exit 0, `pnpm typecheck` — exit 0,
`node scripts/guide-lag.mjs` — exit 0, `assistant` в выводе нет. Раунд 1: test-ы, которые импортируют реестр, палитру или
feature pages, — exit 0 (394 test-а). Мутации: `title` реестра «The Assistant» и удалённая строка RU `readOnly` — обе
красные в `test/unit/guide-content.test.tsx`.

## Проверить себя

1. Почему у пунктов Linked machine на схеме нет связи с речевой карточкой?
   - Ответ: пункты Linked machine видны в Waits только для чтения и никогда не уведомляют, поэтому связь идёт только в раздел.
   - Строки: `src/renderer/guide/topics/assistant/spec.ts:46-47`
2. Что может задержать пробуждение и почему на потоке это связь в решение о пробуждении, а не в Session?
   - Ответ: Limits и дневной предел проверяются до пробуждения; задержанное пробуждение ещё не стало Session.
   - Строки: `src/renderer/guide/topics/assistant/spec.ts:87-89`
