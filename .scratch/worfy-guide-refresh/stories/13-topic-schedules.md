# Code story — worfy-guide-refresh 13: Новый Topic Schedules: правило запуска и scheduled run

Kind: pr · Epic: worfy-guide-refresh · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

У страницы `docs/features/schedules.md` не было Topic-а в Guide. Topic `sessions` называл Schedules один раз, как
источник Asks. Человек не мог узнать из Guide, что Schedule запускается только после его Accept и только при открытом
worfy и бодрствующей Machine.

- Требование: [Что происходит](../issues/13-topic-schedules.md#что-происходит)

## 2. Строка реестра подключает Topic

Code: `src/shared/guide/registry.ts:36-38` · key lines: 37

```ts
  { id: 'the-window-and-your-data', title: 'The window and your data', keys: ['data folder', 'notifications', 'diagnostics', 'theme'] },
  { id: 'schedules', title: 'Schedules', keys: ['needs accept', 'rrule', 'catch-up', 'recurring prompt'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: добавляет Topic в список Guide и строку «Guide: Schedules» в Command palette. Блок Schedule на Map of
  worfy теперь открывает Topic, а не Full page.
- Почему здесь: Ticket и решение 4 spec-а Epic-а требуют строку в конце списка, прямо перед `skeleton`. Ключи не равны
  словам вида Schedules (`schedules`, `scheduled sessions`, `scheduled runs`, `cron`, `timer`): так требует урок пилота
  из spec-а.
- Без него: `test/unit/guide-content.test.tsx` покраснел бы на папке без строки реестра.
- Требование: [Что делаем, п. 2](../issues/13-topic-schedules.md#что-делаем)
- Риски и пробелы test-ов: что ключи не отнимают первое место у команд палитры, проверил временный test в «Итог»; в
  репозитории такого test-а нет.

## 3. Схема простого уровня: Session run-а внутри Canvas

Code: `src/renderer/guide/topics/schedules/spec.ts:12-29` · key lines: 14, 20, 21, 24, 28

```ts
  // The Session of a run is a Node on the Project's Canvas (schedules.md:4-5): it lies inside the Canvas frame. The
  // frame is as narrow as the run allows, so the labels of the Edges that leave it stand off its lines.
  frames: [{ block: 'canvas', kind: 'canvas', x: 535, y: 40, width: 190, height: 200 }],
  blocks: [
    // Where a Schedule is made: the Schedules view with its editor, and the Assistant's chat.
    { id: 'view', x: 16, y: 60, group: 'machine' },
    { id: 'assistant', x: 16, y: 250, group: 'agents' },
    // The Schedule, and the Needs you of the Project panel under it.
    { id: 'schedule', x: 230, y: 155, group: 'agents' },
    { id: 'needsYou', x: 230, y: 330, group: 'project', topic: 'sessions', page: 'docs/features/project-panel.md' },
    // On the Canvas: the Session of a run.
    { id: 'canvas', x: 547, y: 24, group: 'project', topic: 'canvas', page: 'docs/features/canvas.md', shape: 'tab', width: 92 },
    { id: 'run', x: 555, y: 115, group: 'agents' },
    // Outside the Canvas: the run's History beside it; the Limits checked before it and its worktree below.
    { id: 'history', x: 800, y: 115, group: 'machine' },
    { id: 'limits', x: 555, y: 340, group: 'machine', topic: 'sessions', page: 'docs/features/transcripts-and-usage.md' },
    { id: 'worktree', x: 800, y: 340, group: 'project' },
  ],
```

- Что делает: ставит блоки схемы. Session run-а стоит внутри рамки Canvas, потому что run — это Session Node на Canvas
  Project-а. Worktree, Limits и History стоят снаружи. Schedule и run окрашены группой `agents`, как блок Schedule на Map.
- Почему здесь: Ticket называет состав Scene (Schedule, Accept, run, worktree, Needs you), а spec Epic-а — правило
  «положение означает принадлежность» и группы цветов `scene-colours.ts`. Координаты подобраны так, чтобы горящая подпись
  связи не касалась ни другой подписи, ни любого блока (включая свои два), ни линии рамки (бриф, ревью раунда 1).
- Без него: у Topic-а не было бы схемы, а Session run-а вне рамки читалась бы как вещь вне Canvas.
- Требование: [Что делаем, п. 5](../issues/13-topic-schedules.md#что-делаем)
- Риски и пробелы test-ов: как схема выглядит, test-ы не проверяют: это пункт «вручную» со снимками. Перекрытие подписей
  посчитано помощником вне репозитория, test-а на это нет.

## 4. Шаги проигрывателя идут по пути Schedule

Code: `src/renderer/guide/topics/schedules/spec.ts:43-49` · key lines: 45, 48

```ts
  steps: [
    { caption: 'step1', blocks: ['view', 'assistant', 'schedule'] },
    { caption: 'step2', blocks: ['view', 'schedule', 'needsYou'], edges: ['view->schedule', 'schedule->needsYou'] },
    { caption: 'step3', blocks: ['schedule', 'canvas', 'run', 'worktree', 'limits'], edges: ['schedule->run', 'run->worktree', 'limits->run'] },
    { caption: 'step4', blocks: ['run', 'worktree', 'history'], edges: ['run->history'] },
    { caption: 'step5', blocks: ['run', 'schedule', 'needsYou'], edges: ['run->schedule', 'schedule->needsYou'] },
  ],
```

- Что делает: пять шагов — создать, Accept, run, где run виден, пауза после трёх неудач. Шаги 2 и 5 зажигают одну и ту же
  связь в Needs you: там Review для Schedule без Accept и Resume для Schedule на паузе.
- Почему здесь: Ticket, п. 3, перечисляет эти шаги простого уровня.
- Без него: схема была бы без проигрывателя, и текст шагов из `en.json` и `ru.json` негде было бы показать.
- Требование: [Что делаем, п. 3](../issues/13-topic-schedules.md#что-делаем)
- Риски и пробелы test-ов: что текст шагов верен странице, проверяет reviewer по таблице «Итог», не test.

## 5. Что сознательно не меняли

`content.ts`, `scene-colours.ts` и папку `map-of-worfy/` Ticket не трогает: решение 5 spec-а Epic-а. Блок чата
Assistant-а без ссылки: её ставит Ticket 23. Страница `schedules.md` не менялась: Guide её только читает.

## 6. Как проверено

`node scripts/vitest-electron.mjs` с десятью guide test-файлами, `test/unit/palette-commands.test.tsx`,
`test/unit/feature-pages-line-ends.test.ts` и `test/contract/feature-pages-in-build.test.ts` — exit 0 (279 test-ов).
`pnpm typecheck` — exit 0, `pnpm lint` — exit 0, `node scripts/guide-lag.mjs` — exit 0 без строки `schedules`. Три
mutant-а красные: чужой заголовок в реестре, несуществующий файл в Under the hood, строка без перевода.

## Проверить себя

1. Почему блок Needs you зажигается и на шаге Accept, и на шаге паузы?
   - Ответ: Needs you панели Project-а показывает и Schedule без Accept (Review), и Schedule на паузе после трёх неудач
     (Resume).
   - Строки: `src/renderer/guide/topics/schedules/spec.ts:45`, `src/renderer/guide/topics/schedules/spec.ts:48`
2. Почему блок run стоит внутри рамки Canvas, а worktree — снаружи?
   - Ответ: run — это Session Node на Canvas Project-а, а worktree — папка в репозитории, не Node.
   - Строки: `src/renderer/guide/topics/schedules/spec.ts:14`, `src/renderer/guide/topics/schedules/spec.ts:24`, `src/renderer/guide/topics/schedules/spec.ts:28`
