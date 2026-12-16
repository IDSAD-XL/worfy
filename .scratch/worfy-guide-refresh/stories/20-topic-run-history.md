# Code story — worfy-guide-refresh 20: Новый Topic Run history: один run Autopilot на одной оси времени

Kind: pr · Epic: worfy-guide-refresh · Ticket: 20 · PR: - · Language: ru

## 1. Что было не так

Страница `docs/features/flight-recorder.md` описывает экран Run history, а в Guide его Topic-а не было: только Under
the hood Topic-а `workflow` называл Flight Recorder. Блок Run history на Map of worfy (Ticket 25) вёл на Full page.

- Требование: [Что происходит](../issues/20-topic-run-history.md#что-происходит)

## 2. Строка реестра подключает Topic к палитре и ко всем guide test-ам

Code: `src/shared/guide/registry.ts:36-38` · key lines: 37

```ts
  { id: 'the-window-and-your-data', title: 'The window and your data', keys: ['data folder', 'notifications', 'diagnostics', 'theme'] },
  { id: 'run-history', title: 'Run history', keys: ['where the limits went', 'problems only', 'guard refused', 'run journal'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: Topic `run-history` встаёт в конец списка, прямо перед `skeleton`; палитра строит из строки ряд
  «Guide: Run history», а блок Run history на Map начинает открывать Topic вместо Full page.
- Почему здесь: место строки задают Ticket (п. 2 «Что делаем») и решение 4 spec-а Epic-а — параллельные PR новых
  Topic-ов сталкиваются только на этой строке.
- Без него: `test/unit/guide-content.test.tsx` «each registry entry has a folder…, and each folder an entry» красный:
  папка есть, строки нет (проверено mutant-ом).
- Требование: [Что делаем, п. 2](../issues/20-topic-run-history.md#что-делаем)
- Риски и пробелы test-ов: ключи не равны словам команды «Open Run history» (`run history`, `autopilot runs`,
  `flight recorder`, `timeline`). Что ни один ключ не отнимает первое место у команды, проверил временный test вне
  репозитория; постоянного test-а на это нет.

## 3. Схема: источники слева, экран в центре, его части справа

Code: `src/renderer/guide/topics/run-history/spec.ts:15-30` · key lines: 17, 22, 23, 24

```ts
  blocks: [
    // Left: the sources the screen reads, the journal on top as the frame of the timeline.
    { id: 'journal', x: 16, y: 40, group: 'machine' },
    { id: 'transcripts', x: 16, y: 150, group: 'project', topic: 'sessions', page: page('transcripts-and-usage') },
    { id: 'github', x: 16, y: 260, group: 'project' },
    { id: 'gateLogs', x: 16, y: 370, group: 'harness' },
    // The middle: the run that writes the journal, the screen, and the Limits ledger under it.
    { id: 'autopilot', x: 360, y: 40, group: 'workflow', topic: 'autopilot', page: page('autopilot') },
    { id: 'runHistory', x: 360, y: 205, group: 'workflow' },
    { id: 'ledger', x: 360, y: 370, group: 'machine', page: page('limits-ledger') },
    // Right: what the screen shows, top to bottom as on screen.
    { id: 'summary', x: 724, y: 40, group: 'workflow' },
    { id: 'timeline', x: 724, y: 150, group: 'workflow' },
    { id: 'detail', x: 724, y: 260, group: 'workflow' },
    { id: 'blocks', x: 724, y: 370, group: 'workflow' },
  ],
```

- Что делает: рисует то, что Ticket называет для Scene: журнал и источники → Run history → ось, блоки, панель
  деталей. Autopilot и экран — группа `workflow`, как на Map; журнал и Limits ledger — `machine`; transcript-ы и
  GitHub — `project`, логи gate — `harness`, как в Topic-ах `sessions`, `gate-and-github` и `autopilot`.
- Почему здесь: Ticket (п. 5) задаёт содержание Scene и группу `workflow` для Autopilot; почему остальные группы именно
  такие — not recorded, кроме правила spec-а «группы цветов — по `scene-colours.ts`».
- Без него: у Topic-а не было бы схемы; `content.ts` подхватывает папку сам, и Topic без `Scene.tsx` показался бы без
  схемы.
- Требование: [Что делаем, п. 5](../issues/20-topic-run-history.md#что-делаем)
- Риски и пробелы test-ов: Limits ledger ведёт на Full page, а не в Topic `sessions`: на origin/main тот ещё не
  описывает ledger. Вид схемы на экране test не проверяет — это пункт «вручную» со снимками.

## 4. Две связи worker-а разведены, чтобы подписи не легли друг на друга

Code: `src/renderer/guide/topics/run-history/spec.ts:93-96` · key lines: 95, 96

```ts
    // The facts go down from the service's bottom into the worker's top; the timeline comes back up into the
    // service's right side, so neither line nor label runs over LedgerService or the other.
    { from: 'service', to: 'worker', label: 'facts', fromSide: 'bottom', toSide: 'top', fromShift: 40, toShift: -40 },
    { from: 'worker', to: 'service', label: 'timeline', fromSide: 'top', toSide: 'right', fromShift: 40, toShift: 14 },
```

- Что делает: факты сервиса идут в worker индекса transcript-ов, ось времени возвращается в сервис по другой стороне.
- Почему здесь: бриф требует проверить, что горящие подписи не пересекаются и не ложатся на чужие блоки. Первый
  вариант (оба конца сверху и снизу) давал пересечение подписей «the facts» и «timeline», второй — линию через
  LedgerService.
- Без него: при наведении на FlightRecorder или Transcript index подписи двух связей легли бы одна на другую.
- Требование: [Что делаем, п. 5](../issues/20-topic-run-history.md#что-делаем)
- Риски и пробелы test-ов: проверка — временный скрипт вне репозитория по `edgeShape` и ширине 6.2 × символов + 14:
  110 коробок подписей в EN и RU, 0 пересечений. Постоянного test-а на пересечение подписей нет; ширина — оценка по
  числу символов, а не измеренная.

## 5. Что сознательно не меняли

`content.ts`, `scene-colours.ts` и папку `map-of-worfy/` не трогали (решение 5 spec-а): новая группа цветов не
понадобилась, а блок Map поставил Ticket 25. Ссылки на новые Topic-и не ставились — это Ticket 23.

## 6. Как проверено

`node scripts/vitest-electron.mjs` с девятью guide test-файлами, `test/unit/guide.test.tsx`,
`test/unit/map-of-worfy-svg.test.tsx`, `test/unit/palette-commands.test.tsx`, `test/unit/feature-pages-line-ends.test.ts`
и `test/contract/feature-pages-in-build.test.ts` — exit 0 (290 test-ов). `pnpm typecheck` и `pnpm lint` — exit 0.
`node scripts/guide-lag.mjs` — exit 0, строки `run-history` нет. Три mutant-а красные: без строки реестра, ключ RU
переименован, путь файла Under the hood изменён.

## Проверить себя

1. Почему блок Limits ledger открывает страницу на GitHub, а не Topic?
   - Ответ: у блока есть только `page`, без `topic`: Topic `sessions` на origin/main ledger ещё не описывает.
   - Строки: `src/renderer/guide/topics/run-history/spec.ts:24`
2. Почему связь «timeline» входит в правую сторону FlightRecorder, а не в нижнюю?
   - Ответ: снизу её подпись легла бы на подпись «the facts»; через правую сторону линии и подписи расходятся.
   - Строки: `src/renderer/guide/topics/run-history/spec.ts:93-96`
