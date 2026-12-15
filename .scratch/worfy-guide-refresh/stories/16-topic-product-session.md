# Code story — worfy-guide-refresh 16: Новый Topic Product Session: советник владельца, Mind map, critic

Kind: pr · Epic: worfy-guide-refresh · Ticket: 16 · PR: - · Language: ru

## 1. Что было не так

У страницы `docs/features/product-session.md` не было Topic-а в Guide: Topic `projects` упоминал только прототипы
Product Session. Блок Product Session на Map of worfy (Ticket 25) вёл на Full page на GitHub.

- Требование: [Что происходит](../issues/16-topic-product-session.md#что-происходит)

## 2. Строка реестра перед skeleton

Code: `src/shared/guide/registry.ts:37-38` · key lines: 37

```ts
  { id: 'product-session', title: 'Product Session', keys: ['mind map', 'critic', 'accepted advice'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: подключает папку `topics/product-session/` к Guide, к Command palette («Guide: Product Session») и к
  блоку Map; блок теперь открывает Topic, а не страницу.
- Почему здесь: место строки — в конце, прямо перед `skeleton` — задаёт решение 4 spec-а Epic-а; Ticket называет
  `registry.ts` в «Где в коде». Ключ палитры совпадает с запросом точно и стоит выше любого совпадения в названии или
  detail команды, поэтому `advisor` и `product owner` не взяты: оба слова есть в detail команды New Product Session.
- Без него: test «each registry entry has a folder … and each folder an entry» в `test/unit/guide-content.test.tsx`
  красный (проверено mutant-ом).
- Требование: [Что делаем, п. 2](../issues/16-topic-product-session.md#что-делаем)
- Риски и пробелы test-ов: что ключ не обгоняет команду по её же словам, test не проверяет; проверено `grep` по
  `src/renderer` и чтением `matchScore`.

## 3. Простая схема: владелец, советник, Mind map, critic, черновик

Code: `src/renderer/guide/topics/product-session/spec.ts:56-66` · key lines: 56, 58, 59, 62, 63, 64, 65, 66

```ts
    { from: 'productSession', to: 'critic', label: 'plan' },
    { from: 'critic', to: 'review', label: 'writes' },
    { from: 'mindMap', to: 'share', label: 'adviceNodes' },
    { from: 'review', to: 'share', label: 'ownerDecision' },
    // Down out of the advisor's bottom: into the draft's top, right of the line up to the owner, and into
    // the save signal's top, past the Orchestrator's right.
    { from: 'productSession', to: 'draft', label: 'writesDraft', fromSide: 'bottom', toSide: 'top', fromShift: -60, toShift: 50 },
    { from: 'draft', to: 'owner', label: 'toAccept', fromShift: -20, toShift: -20 },
    { from: 'orchestrator', to: 'draft', label: 'moves' },
    { from: 'productSession', to: 'saveSignal', label: 'productSave', fromSide: 'bottom', toSide: 'top', fromShift: 50, toShift: -20 },
    { from: 'saveSignal', to: 'orchestrator', label: 'asksToSave' },
```

- Что делает: critic получает путь к плану и пишет review. Доля принятых советов (chip, потому что нигде не хранится)
  считается из узлов-советов Mind map и строк `Owner decision` в review. Советник пишет черновик Epic-а, черновик идёт
  владельцу, Orchestrator переносит принятый. `product_save` советника доходит до сигнала сохранения worfy, и уже он
  просит Orchestrator сохранить файлы. Стороны и сдвиги разводят концы связей, чтобы горящие подписи не легли на чужой
  блок.
- Почему здесь: Ticket задаёт состав схемы («owner, Product Session, Mind map, critic, черновик Epic-а → owner»), spec
  Epic-а — группы цветов из `scene-colours.ts` и правило «без декоративных стрелок». У владельца-человека своей группы
  нет; нейтральный `machine` для него — решение этого PR, записанное в «Итог» Ticket-а.
- Без него: связь Product Session → черновик в первом варианте ставила подпись «writes» на блок Orchestrator. Связь
  «asks to save» прямо от советника к Orchestrator-у review round 1 отклонил: сообщение шлёт worfy
  (`product-session.md:176-177`, `:182`).
- Требование: [Что делаем, п. 5](../issues/16-topic-product-session.md#что-делаем)
- Риски и пробелы test-ов: пересечение подписей с блоками и между собой guide test-ы для этого Topic-а не проверяют;
  проверено скриптом вне репозитория (в `test-results/`), в EN и RU, для каждого шага и наведения на каждый блок. Как
  схема выглядит на экране — пункт «вручную».

## 4. Flow: каждый блок под подписью своей области

Code: `src/renderer/guide/topics/product-session/spec.ts:91-107` · key lines: 92, 93, 94, 95, 98, 106

```ts
  regions: [
    { label: 'sessionsArea', x: 16, y: 24 },
    { label: 'mainArea', x: 300, y: 24 },
    { label: 'folderArea', x: 850, y: 184 },
    { label: 'rendererArea', x: 850, y: 344 },
  ],
  blocks: [
    { id: 'claude', x: 16, y: 200, group: 'agents' },
    { id: 'orchestrator', x: 16, y: 360, group: 'harness' },
    { id: 'guard', x: 300, y: 50, group: 'machine' },
    { id: 'server', x: 300, y: 200, group: 'machine' },
    { id: 'saveSignal', x: 300, y: 360, group: 'machine' },
    { id: 'writer', x: 570, y: 200, group: 'machine' },
    { id: 'watch', x: 570, y: 360, group: 'machine' },
    { id: 'files', x: 850, y: 200, group: 'project' },
    { id: 'mindMap', x: 850, y: 360, group: 'project' },
  ],
```

- Что делает: Claude Code Product Session и Orchestrator стоят под SESSIONS, guard, сервер `worfy-mind-map`,
  SaveSignal, MindMapWriter и docs watch — под MAIN PROCESS, папка темы — под PRODUCT SESSION FOLDER, Mind map — под
  RENDERER. Ключи областей (`sessionsArea` и другие) не совпадают ни с id блока, ни с подписью связи.
- Почему здесь: Ticket задаёт Flow «tools Mind map → файлы темы → живая перерисовка»; где что работает, говорят
  таблицы Implementation страницы (`product-session.md:258`, `:261`, `:474-480`).
- Без него: Claude Code без своей области читался бы как часть main.
- Требование: [Что делаем, п. 4 и 5](../issues/16-topic-product-session.md#что-делаем)
- Риски и пробелы test-ов: связи «drag, fold → MindMapWriter» на схеме нет, она пересекала бы связь «папка → watch»;
  об этом говорит текст Under the hood. Test на положение блоков под подписями нет.

## 5. Что сознательно не меняли

`content.ts`, `scene-colours.ts` и папка `map-of-worfy/` не тронуты (решение 5 spec-а Epic-а): блок Map поставил
Ticket 25. Страницы `docs/features/` не правились: Guide их только читает. Новых test-ов нет: у схемы нет своего
поведения (решение 6).

## 6. Как проверено

`node scripts/vitest-electron.mjs` с десятью guide test-файлами, `test/unit/palette-commands.test.tsx`,
`test/unit/palette-groups.test.tsx`, `test/contract/feature-pages-in-build.test.ts` и
`test/unit/feature-pages-line-ends.test.ts` — exit 0. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0,
`node scripts/guide-lag.mjs` — exit 0 без строки `product-session`. Три mutant-а красные: строка реестра убрана,
ключ `asksToSave` убран из `ru.json`, лишний файл в `topic.json`.

## Проверить себя

1. Почему у Topic-а нет ключа палитры `advisor`, хотя Product Session — советник?
   - Ответ: точный ключ стоит выше совпадения в detail команды, а detail New Product Session содержит «advisor»;
     строка Guide обогнала бы саму команду.
   - Строки: `src/shared/guide/registry.ts:37`
2. Почему доля принятых советов нарисована chip-ом, а не блоком?
   - Ответ: доля нигде не хранится, её считают при каждом запросе, а chip на схемах Guide — то, что вычисляется и не
     хранится.
   - Строки: `src/renderer/guide/topics/product-session/spec.ts:38`
3. Откуда Mind map узнаёт, что пора перерисоваться?
   - Ответ: MindMapWriter пишет файл темы, docs watch видит события файлов и шлёт `product.changed` в renderer.
   - Строки: `src/renderer/guide/topics/product-session/spec.ts:115-117`
