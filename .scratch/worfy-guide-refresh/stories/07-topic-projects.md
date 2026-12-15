# Code story — worfy-guide-refresh 07: Topic Projects — пауза, перенос между режимами, Project settings, Edit profile, Remove project, Team reviewer

Kind: pr · Epic: worfy-guide-refresh · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Topic `projects` был сверен с `projects.md` на `59164fed`, а страница с тех пор получила 52 commit-а. Topic говорил, что
список Projects — список боковой панели и что Silent mode «лежит снаружи» без слова о выборе заранее. Он не знал о паузе
Project-а, о переносе между Full и Silent mode, о «Project settings…», «Edit profile…», «Remove project…» и о Team
reviewer.

- Требование: [Что происходит](../issues/07-topic-projects.md#что-происходит)

## 2. Источники Topic-а сверены на базе PR-а

Code: `src/renderer/guide/topics/projects/topic.json:2-6` · key lines: 3, 5

```json
  "sources": [
    { "page": "docs/features/projects.md", "sha": "541566f1" },
    { "page": "docs/features/results.md", "sha": "541566f1" },
    { "page": "docs/features/human-review.md", "sha": "541566f1" }
  ],
```

- Что делает: называет три страницы, с которыми сверен текст, и commit сверки. `scripts/guide-lag.mjs` считает commit-ы
  страницы после него.
- Почему здесь: Ticket требует, чтобы `topic.json` называл три страницы с sha базы PR-а (раздел «Готово, когда», п. 3);
  `human-review.md` добавлена, потому что у неё не было Topic-а.
- Без него: `guide-lag` продолжал бы называть `projects`, а страница Team reviewer осталась бы без Topic-а.
- Требование: [Что делаем, п. 4](../issues/07-topic-projects.md#что-делаем)
- Риски и пробелы test-ов: test проверяет только форму sha и то, что страница есть в репозитории; отставание видит лишь
  `guide-lag`, вне `pnpm lint`.

## 3. Пауза на схеме Under the hood

Code: `src/renderer/guide/topics/projects/spec.ts:137-140` · key lines: 138, 139, 140

```ts
    // The pause.
    { from: 'pauseButton', to: 'store', label: 'pauseCall', toShift: 24 },
    { from: 'store', to: 'dataFolder', label: 'pauseFile' },
    { from: 'starters', to: 'dataFolder', label: 'asksPause' },
```

- Что делает: кнопка в toolbar вызывает `projects.pause`, ProjectStore пишет `pause.json` в папку данных Project-а, а
  автозапуски спрашивают эту папку перед стартом.
- Почему здесь: схема — `projects-SC` Ticket-а, где на Flow назван `pause.json`; что пауза читается в момент запуска,
  сказано в `projects.md:383`.
- Без него: Flow не показывал бы, что пауза — файл, а не состояние в памяти, и что её читает запуск, а не таймер.
- Требование: [Схема](../issues/07-topic-projects.md#что-происходит)
- Риски и пробелы test-ов: геометрию схемы (перекрытия, подписи поверх блоков) test-ы Guide не проверяют; её проверил
  временный скрипт, которого нет в репозитории.

## 4. Edit profile пишет Profile и переносит Workflow folder

Code: `src/renderer/guide/topics/projects/spec.ts:62-70` · key lines: 63, 64, 69

```ts
    { from: 'settings', to: 'editProfile', label: 'generalTab' },
    { from: 'editProfile', to: 'profile', label: 'save', toShift: -12 },
    { from: 'editProfile', to: 'workflowFolder', label: 'moveFiles' },
    { from: 'settings', to: 'teamReviewer', label: 'buildUpdate' },
    { from: 'projects', to: 'remove', label: 'removeItem' },
    { from: 'remove', to: 'harness', label: 'unregisters', toShift: -12 },
    // The documents: up the gap between the columns, into the HANDOFF Node's left side.
    { from: 'workflowFolder', to: 'handoff', label: 'handoffFile', fromSide: 'right', toSide: 'left', fromShift: -12 },
    { from: 'workflowFolder', to: 'adrs', label: 'adrFiles', fromShift: 12 },
```

- Что делает: из «Project settings…» вкладка General ведёт в «Edit profile…», который сохраняет Profile (Save) и
  переносит Workflow folder (Move files); меню строки ведёт в «Remove project…», а тот — в Harness (`--remove`). Связь
  к HANDOFF идёт справа, по промежутку между колонками, мимо блока Team reviewer.
- Почему здесь: блоки Move, Project settings и Remove project названы в `projects-SC`; режим подключённого Project-а
  меняет только перенос в «Edit profile» (`projects.md:33-35`).
- Без него: схема не показывала бы, где меняется режим после подключения, и шаг 2 противоречил бы странице.
- Требование: [Что делаем, п. 3](../issues/07-topic-projects.md#что-делаем)
- Риски и пробелы test-ов: не записано

## 5. Как проверено

`node scripts/vitest-electron.mjs` по всем 11 guide test-файлам — exit 0, 207 test-ов (и после раунда 2 review). `node scripts/guide-lag.mjs` —
exit 0, строки `projects` нет. `pnpm typecheck` и `pnpm lint` — exit 0. Два мутанта: без `step8` в `ru.json` и без
`pause.ts` в `topic.json` — оба красные в `test/unit/guide-content.test.tsx`.

## Проверить себя

1. Почему связь Workflow folder → HANDOFF выходит из правой стороны блока, а не сверху?
   Ответ: сверху она прошла бы через блоки Edit profile и Team reviewer; справа она идёт по пустому промежутку между
   третьей и четвёртой колонкой.
   Строки: `src/renderer/guide/topics/projects/spec.ts:69`
2. Что на Flow говорит, что пауза переживает перезапуск worfy?
   Ответ: ProjectStore пишет её файлом `pause.json` в папку данных, а автозапуски спрашивают этот файл перед стартом.
   Строки: `src/renderer/guide/topics/projects/spec.ts:139-140`
