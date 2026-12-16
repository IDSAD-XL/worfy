# Code story — worfy-guide-refresh 19: Новый Topic Evidence and Acceptance: доказательства пунктов и очередь проверок владельца

Kind: pr · Epic: worfy-guide-refresh · Ticket: 19 · PR: - · Language: ru

## 1. Что было не так

У страниц `docs/features/evidence.md` и `docs/features/acceptance.md` не было Topic-а в Guide. Блок Evidence на Map of
worfy (Ticket 25) вёл на Full page на GitHub, потому что Topic-а `evidence-and-acceptance` не было в реестре.

- Требование: [Что происходит](../issues/19-topic-evidence-and-acceptance.md#что-происходит)

## 2. Строка реестра включает Topic

Code: `src/shared/guide/registry.ts:36-38` · key lines: 37

```ts
  { id: 'the-window-and-your-data', title: 'The window and your data', keys: ['data folder', 'notifications', 'diagnostics', 'theme'] },
  { id: 'evidence-and-acceptance', title: 'Evidence and Acceptance', keys: ['privacy check', 'evidence-check', 'stable copy', 'evidence matrix', 'scrub'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: добавляет Topic в список Guide и строку «Guide: Evidence and Acceptance» в Command palette. Блок
  Evidence на Map теперь открывает Topic, а не страницу.
- Почему здесь: Ticket называет `registry.ts` в «Где в коде», а spec Epic-а (решение 4) велит ставить строку в конец,
  прямо перед `skeleton`. Ключи не повторяют ключей View-команды Acceptance (`acceptance`, `owner checks`, `manual
  checks`, `pass`, `fail`): урок пилота — ключ палитры не равен слову команды.
- Без него: папка Topic-а без строки реестра — красный `guide-content.test.tsx` («each folder an entry»), и Guide Topic
  не показывает.
- Требование: [Что делаем, п. 2](../issues/19-topic-evidence-and-acceptance.md#что-делаем)
- Риски и пробелы test-ов: что строка Guide в палитре стоит ниже команды Acceptance, держит `yields: true` в
  `src/renderer/palette/commands.ts`; отдельного test-а на эти ключи нет.

## 3. Scene: строка, карточка, Acceptance

Code: `src/renderer/guide/topics/evidence-and-acceptance/spec.ts:42-55` · key lines: 44, 45, 48, 49, 51, 52, 53

```ts
  edges: [
    // Into the Ticket file's right side, apart; out of its bottom, the ref of a picture's line to its file.
    { from: 'implementer', to: 'ticket', label: 'testRun', toShift: -18 },
    { from: 'orchestrator', to: 'ticket', label: 'closeLines', fromShift: -12, toShift: 0 },
    { from: 'ticket', to: 'pictures', label: 'lineRef', fromSide: 'bottom', toSide: 'top', fromShift: 50, toShift: -40 },
    // Out of its left side to the card, and down to the Acceptance view.
    { from: 'ticket', to: 'card', label: 'chip' },
    { from: 'ticket', to: 'acceptance', label: 'waits', fromSide: 'bottom', toSide: 'top', fromShift: -40, toShift: 40 },
    // Your decision, and where it goes: the Orchestrator, apart from its Edge into the Ticket file.
    { from: 'owner', to: 'acceptance', label: 'decision' },
    { from: 'acceptance', to: 'orchestrator', label: 'record', fromShift: -12, toShift: 12 },
    { from: 'stable', to: 'acceptance', label: 'inCopy', toShift: 14 },
    { from: 'pictures', to: 'privacy', label: 'metadata' },
  ],
```

- Что делает: рисует путь пункта. Implementer и Orchestrator пишут строки в файл Ticket-а; файл даёт карточке
  `Evidence n/m` и виду Acceptance ручные пункты; ваше Pass или Fail уходит Orchestrator-у как Record owner check;
  Stable copy говорит виду, есть ли изменение в вашей копии; ref строки screenshot или video ведёт к файлу снимка или клипа, а privacy check читает его метаданные.
- Почему здесь: Ticket задаёт Scene (п. 5) и простой уровень (п. 3). Стрелки начинаются у источника, который называет
  страница: строки пишут агенты (`evidence.md:83-90`), очередь читается из файлов (`acceptance.md:198`), решение
  отправляет вид (`acceptance.md:83-85`). Сдвиги концов и рамка Canvas шириной 364 подобраны так, чтобы горящие подписи
  не касались друг друга, блоков и линии рамки ни на одном шаге и ни при одном hover, в EN и RU.
- Без него: подпись «Evidence n/m» стояла бы на линии рамки Canvas, а подпись «manual items that wait» — на её нижнем
  крае (так было до подбора рамки).
- Требование: [Что делаем, п. 5](../issues/19-topic-evidence-and-acceptance.md#что-делаем)
- Риски и пробелы test-ов: перекрытие подписей проверял одноразовый скрипт по `edgeShape` и ширине `6.2 × символов + 14`
  (оценка, а не измеренная ширина); unit test-а на это нет. Как схема читается на экране — пункт «вручную».

## 4. Flow: Orchestrator в своей области

Code: `src/renderer/guide/topics/evidence-and-acceptance/spec.ts:72-91` · key lines: 76, 89, 90

```ts
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 408, y: 24 },
    { label: 'outside', x: 800, y: 24 },
    { label: 'claude', x: 800, y: 178 },
  ],
  blocks: [
    // The renderer.
    { id: 'matrix', x: 16, y: 40, group: 'workflow' },
    { id: 'view', x: 16, y: 300, group: 'workflow' },
    // The main process.
    { id: 'reader', x: 408, y: 40, group: 'machine' },
    { id: 'queue', x: 408, y: 170, group: 'machine' },
    { id: 'stableLine', x: 408, y: 300, group: 'machine' },
    { id: 'launcher', x: 408, y: 430, group: 'machine' },
    // Outside worfy: the Ticket files. Under them, the Orchestrator's Claude Code and the Harness script it runs.
    { id: 'ticketFile', x: 800, y: 40, group: 'project' },
    { id: 'cli', x: 800, y: 190, group: 'harness' },
    { id: 'orchestrator', x: 800, y: 430, group: 'harness' },
  ],
```

- Что делает: делит схему на RENDERER, MAIN PROCESS, OUTSIDE WORFY и CLAUDE CODE. Orchestrator и `ticket evidence`,
  который запускает его skill `owner-check`, стоят под CLAUDE CODE, а не под MAIN PROCESS.
- Почему здесь: Ticket задаёт Flow «чтение done-раздела → очередь в main → вид» (п. 5). Своя область для процесса
  Claude Code — урок ревью первых новых Topic-ов: положение означает принадлежность.
- Без него: Orchestrator читался бы как часть worfy, а `ticket evidence` — как его код; страница говорит, что worfy
  строк не пишет (`evidence.md:143-144`).
- Требование: [Что делаем, п. 4 и 5](../issues/19-topic-evidence-and-acceptance.md#что-делаем)
- Риски и пробелы test-ов: те же, что у Scene: раскладку проверял скрипт, не unit test.

## 5. Что сознательно не меняли

`content.ts`, `scene-colours.ts` и папку `map-of-worfy/` не трогали (решение 5 spec-а): новой группы цветов не
понадобилось. «You» и Stable copy взяли группу `machine`, потому что решение несёт платформу и копию, в которой вы
проверяли. Новых test-ов нет: у схемы нет своего поведения (решение 6 spec-а).

## 6. Как проверено

`node scripts/vitest-electron.mjs` с десятью guide test-файлами и `palette-commands`, `feature-pages-line-ends`,
`feature-pages-in-build`, `worfy-app-tools` — exit 0 (14 файлов, 339 test-ов). `pnpm typecheck` — exit 0, `pnpm lint` —
exit 0, `node scripts/guide-lag.mjs` — exit 0 без строки `evidence-and-acceptance`. Два mutant-а красные в
`guide-content.test.tsx`: другой `title` в реестре и пропавший ключ `metadata` в `ru.json`.

## Проверить себя

1. Почему стрелка от Pass или Fail идёт к Orchestrator-у, а не прямо в файл Ticket-а?
   - Ответ: worfy сам ничего не пишет в Ticket; строку owner-check пишет skill Orchestrator-а через `ticket evidence`.
   - Строки: `src/renderer/guide/topics/evidence-and-acceptance/spec.ts:52`, `src/renderer/guide/topics/evidence-and-acceptance/spec.ts:102-103`
2. Почему рамка Canvas в Scene шире карточки почти на 200 единиц?
   - Ответ: иначе подпись «Evidence n/m» стрелки от файла Ticket-а к карточке легла бы на линию рамки.
   - Строки: `src/renderer/guide/topics/evidence-and-acceptance/spec.ts:26`, `src/renderer/guide/topics/evidence-and-acceptance/spec.ts:48`
