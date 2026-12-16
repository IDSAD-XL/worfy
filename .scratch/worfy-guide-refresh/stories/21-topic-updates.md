# Code story — worfy-guide-refresh 21: Новый Topic Updates: обновление Stable copy и откат

Kind: pr · Epic: worfy-guide-refresh · Ticket: 21 · PR: - · Language: ru

## 1. Что было не так

Страница `docs/features/updates.md` (335 строк) описывает Update: worfy заменяет Stable copy новой сборкой `main`
вместе с её Harness. Topic-а у страницы не было. Topic `harness` говорит «Update» только о Harness, а слов «Roll back»
в Guide не было совсем. С Ticket-а 25 на Map of worfy есть блок `update`, но он вёл на Full page на GitHub.

- Требование: [Что происходит](../issues/21-topic-updates.md#что-происходит)

## 2. Строка реестра: Topic появляется в Guide и в палитре

Code: `src/shared/guide/registry.ts:37-38` · key lines: 37

```ts
  { id: 'updates', title: 'Updates', keys: ['stable copy', 'roll back', "what's new", 'update automatically', 'wave boundary'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: добавляет Topic `updates` в `GUIDE_TOPICS`. Guide показывает его в списке, палитра даёт строку
  «Guide: Updates», а блок `update` на Map of worfy теперь открывает Topic, а не страницу.
- Почему здесь: тикет называет `src/shared/guide/registry.ts` в «Где в коде» и велит ставить строку прямо перед
  `skeleton` (spec Epic-а, решение 4). Тикет же требует, чтобы ключ не равнялся слову команды «Update worfy». Поэтому
  среди ключей нет `update`, `upgrade`, `new version`, `check now` и `restart`: это ключи «Update worfy» и «Restart
  now» в `src/renderer/palette/commands.ts:741` и `:752`.
- Без него: `test/unit/guide-content.test.tsx` красный («each registry entry has a folder … and each folder an entry»):
  папка Topic-а есть, а строки нет. Это проверено мутантом.
- Требование: [Что делаем](../issues/21-topic-updates.md#что-делаем)
- Риски и пробелы test-ов: ни один test не проверяет, что ключ Topic-а не отнимает первое место у команды.
  Это сверено по `rankItems` в `src/renderer/find/search-index.ts`: совпадение по ключу у «Update worfy» выше
  совпадения по слову заголовка у «Guide: Updates». Параллельные PR новых Topic-ов правят ту же строку перед
  `skeleton`, и Orchestrator при merge сохраняет все строки.

## 3. Scene: линия Update сверху вниз

Code: `src/renderer/guide/topics/updates/spec.ts:40-55` · key lines: 41, 45, 49, 51, 53, 54

```ts
  edges: [
    { from: 'main', to: 'check', label: 'headCiOk' },
    // Out of main's left side, over the chip's top: What's new reads its comparison.
    { from: 'main', to: 'chip', label: 'whatsNewEdge', fromSide: 'left', toSide: 'top' },
    { from: 'check', to: 'chip', label: 'amberDot' },
    { from: 'check', to: 'build', label: 'availableUpdate' },
    // Into the build's left side, apart from the step it shows on the chip.
    { from: 'settings', to: 'build', label: 'autoUpdateEdge', toShift: 14 },
    { from: 'build', to: 'chip', label: 'buildStep', fromShift: -14, toShift: 14 },
    { from: 'build', to: 'stable', label: 'swap' },
    { from: 'build', to: 'orchestrator', label: 'finishWave' },
    { from: 'stable', to: 'harness', label: 'installsHarness' },
    // There and back between the Stable copy and the previous copy: two level lines, apart.
    { from: 'stable', to: 'previous', label: 'becomesPrevious', fromShift: -12, toShift: -12 },
    { from: 'previous', to: 'stable', label: 'rollBackEdge', fromShift: 12, toShift: 12 },
  ],
```

- Что делает: рисует путь, который тикет просит для Scene: GitHub `main` и `ci-ok` → проверка → сборка → Stable copy, и
  откат назад. Каждая связь — путь данных от того, кто их хранит или читает. Проверка читает GitHub и ставит точку на
  chip. Сборка показывает на chip свой шаг. Stable copy ставит свой Harness. Предыдущая копия возвращается по Roll back.
- Почему здесь: тикет, пункт 5 «Что делаем». Группы цветов взяты из существующих (spec, решение 5). GitHub — `project`,
  как в других Topic-ах. Harness и Orchestrator — `harness` (`scene-colours.ts`). Части worfy — `machine`, как блок
  `update` на Map. Пары связей туда и обратно разведены сдвигами ±12, чтобы их подписи не легли одна на другую.
- Без него: Topic не показал бы, что сборка идёт в своём clone и ждёт нажатия, а предыдущая копия хранится для отката.
- Требование: [Что делаем](../issues/21-topic-updates.md#что-делаем)
- Риски и пробелы test-ов: раскладку схемы не проверяет ни один test Guide. Временный скрипт вне commit-а проверил её
  для каждого шага и наведения на каждый блок, EN и RU: подписи горящих связей не перекрываются и не заходят на блоки
  и заголовки областей, кривые не идут по чужим блокам. Мутант без сдвигов у пары `stable ↔ previous` скрипт поймал.

## 4. Шаг 5: граница Wave и её условие

Code: `src/renderer/guide/topics/updates/en.json:44-44` · key lines: 44

```json
      "step5": "With Install updates at a Wave boundary on (it is off by default), a ready build tells the Orchestrator of each Project with an Epic in work to finish this Wave and start no new one. worfy restarts by itself once nothing works, waiting 3 hours at most, and the Orchestrator then continues its Epic.",
```

- Что делает: говорит про единственный случай, когда worfy перезапускается в Update без нажатия, и сразу называет его
  условие: включённый переключатель, выключенный по умолчанию. Заметка блока Orchestrator тоже называет условие
  («with the Wave boundary switch on»).
- Почему здесь: тикет перечисляет установку на границе Wave (`updates.md:86`) среди пунктов «Что происходит». Источник —
  `updates.md:86-96` и `:107-110`. Ожидание «не больше 3 часов» — слова самой настройки («Waits 3 h at most»).
- Без него: summary «перезапускается, когда вы нажмёте» был бы неправдой для этой настройки.
- Требование: [Что происходит](../issues/21-topic-updates.md#что-происходит)
- Риски и пробелы test-ов: test-ы Guide проверяют только, что строка есть в обоих языках. Смысл сверен со страницей
  руками, таблица источников — в Итоге тикета.

## 5. Flow: где живёт состояние и кто делает замену

Code: `src/renderer/guide/topics/updates/spec.ts:92-108` · key lines: 96, 97, 100, 103, 106, 108

```ts
  edges: [
    { from: 'github', to: 'checks', label: 'headCiOk' },
    { from: 'checks', to: 'service', label: 'availableUpdate' },
    // There and back between the service and state.json: two level lines, apart.
    { from: 'service', to: 'state', label: 'outcome', fromShift: -20, toShift: -20 },
    { from: 'state', to: 'service', label: 'snapshotRead', fromShift: 4, toShift: 4 },
    // Below that pair, out of the service's right side and down into the builder.
    { from: 'service', to: 'builder', label: 'builds', fromSide: 'right', toSide: 'top', fromShift: 24 },
    { from: 'builder', to: 'state', label: 'step', fromShift: -14, toShift: 24 },
    { from: 'builder', to: 'clone', label: 'fetchBuild', fromShift: 14, toShift: 14 },
    // The window: the snapshot comes, a press goes.
    { from: 'service', to: 'store', label: 'changed', fromShift: -12, toShift: -12 },
    { from: 'views', to: 'service', label: 'press', toShift: 12 },
    { from: 'store', to: 'views', label: 'draws' },
    { from: 'service', to: 'restarts', label: 'restartRollBack' },
    // There and back between Restarts and the helper: two level lines, apart.
    { from: 'restarts', to: 'helper', label: 'spawns', fromShift: -12, toShift: -12 },
```

- Что делает: показывает, что состояние Update хранит `state.json` в папке данных. Сервис пишет туда итог проверки,
  сборщик — свой шаг, а snapshot для окон сервис читает оттуда же и шлёт как `update.changed`. Замену копии делает
  отдельный процесс `install-stable.mjs` после выхода worfy, поэтому у него своя область, а не MAIN PROCESS.
- Почему здесь: тикет просит Flow «шаги в main». Источники: `src/main/ipc/update.ts:107-117` (snapshot читается из
  `state.json`), `:292-296` (итог проверки пишется туда), `:480-483` (рассылка каждому окну),
  `src/main/update/build.ts:19-21` (шаг пишется перед каждым процессом), `src/main/update/restart.ts:4-14` (помощник).
- Без него: Under the hood не показывал бы, почему окно видит шаг сборки, не читая log, и почему откат работает после
  выхода worfy.
- Требование: [Что делаем](../issues/21-topic-updates.md#что-делаем)
- Риски и пробелы test-ов: связи «GitHub → clone (git fetch)» нет: она прошла бы сквозь `state.json`. Подпись
  `git, pnpm` у связи `UpdateBuilder → update/repo` говорит то же самое короче.

## 6. Что сознательно не меняли

- `content.ts`, `scene-colours.ts`, папка `topics/map-of-worfy/` — общие файлы. Их правят Ticket-ы 23 и 25 (spec,
  решение 5). Новых групп цветов нет.
- Таблица toast-ов (13 строк) и строка Health остаются на Full page: Topic сжимает страницу.
- Ссылка с блока ведёт только на Topic `harness`, который есть на origin/main (тикет, пункт 7).

## 7. Как проверено

- `node scripts/vitest-electron.mjs` на десяти guide test-файлах — exit 0, 203 test-а. На
  `test/unit/palette-commands.test.tsx`, `test/contract/feature-pages-in-build.test.ts`,
  `test/unit/feature-pages-line-ends.test.ts` — exit 0, 76 test-ов. На `test/contract/worfy-app-tools.test.ts` —
  exit 0, 60 test-ов.
- `node scripts/guide-lag.mjs` — exit 0, строки `updates` нет.
- `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты. Без строки реестра красный `test/unit/guide-content.test.tsx`. Без `rollBackEdge` в `ru.json` он же
  красный («missing in ru»). Без сдвигов у пары `stable ↔ previous` красный скрипт подписей. После возврата всё
  зелёное.

## Проверить себя

1. Почему среди ключей палитры Topic-а нет слова `update`?
   Ответ: это ключ команды «Update worfy»; совпадение по ключу ранжируется выше всего, и строка Guide отняла бы у команды первое место.
   Строки: `src/shared/guide/registry.ts:37-38`
2. Откуда окно берёт шаг сборки, если оно не читает `build.log`?
   Ответ: UpdateBuilder пишет шаг в `state.json`, сервис читает оттуда snapshot и шлёт его каждому окну как `update.changed`.
   Строки: `src/renderer/guide/topics/updates/spec.ts:97-103`
3. Почему помощник замены нарисован в своей области, а не в MAIN PROCESS?
   Ответ: файлы работающего приложения заменить нельзя, поэтому замену делает отдельный процесс системного node уже после выхода worfy.
   Строки: `src/renderer/guide/topics/updates/spec.ts:106-108`
