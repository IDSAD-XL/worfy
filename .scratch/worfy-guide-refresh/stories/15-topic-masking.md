# Code story — worfy-guide-refresh 15: Новый Topic Masking: плейсхолдеры вместо секретов и личных данных

Kind: pr · Epic: worfy-guide-refresh · Ticket: 15 · PR: - · Language: ru

## 1. Что было не так

Страница `docs/features/masking.md` (130 строк) описывает Masking: worfy заменяет конфиденциальные значения в тексте
для агента placeholder-ами вроде `‹API_KEY_1›`, а настоящее значение остаётся на этой Machine. Topic-а у страницы не
было. В Guide Masking упоминался одной строкой в Topic-е `projects`, а с Ticket-а 25 ещё и блоком на Map of worfy. Этот
блок вёл на Full page на GitHub.

- Требование: [Что происходит](../issues/15-topic-masking.md#что-происходит)

## 2. Строка реестра: Topic появляется в Guide и в палитре

Code: `src/shared/guide/registry.ts:37-38` · key lines: 37

```ts
  { id: 'masking', title: 'Masking', keys: ['placeholders', 'secrets', 'masked values', 'send as is', 'detect only'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: добавляет Topic `masking` в `GUIDE_TOPICS`. Guide показывает его в списке, палитра даёт строку
  «Guide: Masking», а блок `masking` на Map of worfy теперь открывает Topic вместо страницы.
- Почему здесь: тикет называет `src/shared/guide/registry.ts` в «Где в коде». Spec Epic-а (решение 4) велит ставить
  строку в конец, прямо перед `skeleton`. Ключи палитры не равны ни одному слову команды палитры: это урок пилота из
  spec-а.
- Без него: `test/unit/guide-content.test.tsx` красный («each registry entry has a folder … and each folder an entry»),
  потому что папка Topic-а есть, а строки нет.
- Требование: [Что делаем](../issues/15-topic-masking.md#что-делаем)
- Риски и пробелы test-ов: параллельные PR новых Topic-ов правят ту же строку перед `skeleton`. При merge в пакет
  Orchestrator сохраняет все строки (spec, решение 4).

## 3. Scene: где маскирует и что видит модель

Code: `src/renderer/guide/topics/masking/spec.ts:27-40` · key lines: 29, 34, 37, 39

```ts
  edges: [
    // Into Masking from the left: the field from above, the settings level; from above: the senders.
    { from: 'field', to: 'masking', label: 'yourText', toShift: -14 },
    { from: 'settings', to: 'masking', label: 'rules', toShift: 8 },
    { from: 'senders', to: 'masking', label: 'theirText' },
    // From the right: a Linked machine from above; out to the model, level.
    { from: 'linked', to: 'masking', label: 'linkedText', toShift: -14 },
    { from: 'masking', to: 'model', label: 'toModel', fromShift: 8, toShift: 8 },
    // Down to the table, and from the table to the chat.
    { from: 'masking', to: 'table', label: 'keeps' },
    { from: 'table', to: 'chat', label: 'realValues' },
    // Up into the model, past Masking: what the agent reads itself.
    { from: 'agentReads', to: 'model', label: 'unmasked' },
  ],
```

- Что делает: все входы (поле ввода, другие отправители, Linked machine) сходятся в Masking. К модели уходит только
  placeholder, значение хранит таблица, а чат берёт настоящие значения из неё. Отдельная связь «not masked» идёт от
  того, что агент читает сам, прямо в модель, мимо Masking.
- Почему здесь: тикет просит Scene «человек, поле ввода, Masking на Machine, модель видит плейсхолдер». Связь мимо
  Masking — честная граница со страницы (`masking.md:86-87`). Сдвиги концов (`toShift`, `fromShift`) разводят связи,
  которые входят в одну сторону блока Masking.
- Без него: схема обещала бы, что Masking закрывает всё, что видит модель.
- Требование: [Что делаем](../issues/15-topic-masking.md#что-делаем)
- Риски и пробелы test-ов: раскладку схемы не проверяет ни один test Guide. Временный скрипт вне commit-а проверил её
  для каждого шага и наведения на каждый блок, EN и RU: подписи горящих связей не перекрываются и не заходят на блоки.

## 4. Шаг 6 и limits: чего Masking не покрывает

Code: `src/renderer/guide/topics/masking/en.json:91-93` · key lines: 92, 93

```json
    "limits": [
      "Masking does not cover what the agent reads itself: a file it opens with a tool or that the prompt names with @, a database it queries, the output of a command it runs.",
      "Text on an image is not read, and what you type into a Terminal goes to the shell as it is. While the message's Masking turns a category on, a line under the attachments says «Images are not checked» when an image is attached, and «The agent reads @… itself, without Masking» for a file the text names with @.",
```

- Что делает: перечисляет, что идёт к модели без Masking, и называет две строки-подсказки границ в поле ввода, каждую
  со своей причиной: приложенное изображение и файл, названный через @ (`Masking.tsx:125-132`). Без причины строки нет. Дальше
  в limits — пропуски детекторов, «Send as is» и файл больше 4 MB. В `ru.json` те же строки.
- Почему здесь: тикет просит сказать, чего Masking не покрывает, «честно, отдельным пунктом limits». Источник —
  `masking.md:67-70` и `:84-93`.
- Без него: Topic создавал бы ложное чувство защиты.
- Требование: [Что делаем](../issues/15-topic-masking.md#что-делаем)
- Риски и пробелы test-ов: test-ы Guide проверяют только, что строка есть в обоих языках. Смысл сверен со страницей
  руками, таблица источников — в Итоге тикета.

## 5. Flow: путь текста через main

Code: `src/renderer/guide/topics/masking/spec.ts:72-81` · key lines: 74, 75, 78, 80

```ts
  edges: [
    // The field and the SessionMasker: there and back, two level lines apart.
    { from: 'field', to: 'masker', label: 'pasteSend', fromShift: -12, toShift: -12 },
    { from: 'masker', to: 'field', label: 'placeholders', fromShift: 12, toShift: 12 },
    { from: 'senders', to: 'masker', label: 'sendLabel' },
    { from: 'masker', to: 'engine', label: 'detect', fromSide: 'right', toSide: 'bottom', fromShift: -16 },
    { from: 'settings', to: 'masker', label: 'level', fromSide: 'top', toSide: 'right', toShift: 16 },
    { from: 'masker', to: 'store', label: 'table' },
    { from: 'store', to: 'transcript', label: 'values' },
    { from: 'masker', to: 'driver', label: 'masked' },
```

- Что делает: поле ввода шлёт вставку и сообщение в `SessionMasker` и получает обратно placeholder-ы. Другие
  отправители проходят его через `Session.send`. `SessionMasker` берёт уровень и режим из Project settings, находит
  значения движком, кладёт таблицу в хранилище Masking и отдаёт агенту замаскированный текст. Хранилище отдаёт
  Transcript настоящие значения.
- Почему здесь: тикет просит Flow «путь текста через main». `SessionMasker` и его `paste` — это
  `src/main/agent/session/masking.ts:412` и `:490`. Канал таблицы `agent.maskingTable` — `local`
  (`src/shared/ipc/agent.ts:302-307`).
- Без него: Under the hood не показывает, что вставка маскируется в ту же таблицу, что и сообщение.
- Требование: [Что делаем](../issues/15-topic-masking.md#что-делаем)
- Риски и пробелы test-ов: связи «own words» от хранилища к `SessionMasker` нет. Две вертикальные подписи на одном
  отрезке легли бы одна на другую. То, что список слов лежит в хранилище, говорит его подпись `masking/store.json`, а
  `projects.md:487-489` — подробно.

## 6. Что сознательно не меняли

- `sessions-M3` (Masking в поле ввода внутри Topic-а `sessions`) — это находка Ticket-а 01.
- `content.ts`, `scene-colours.ts`, папка `topics/map-of-worfy/` — общие файлы, их правят Ticket-ы 23 и 25 (spec,
  решение 5). Новых групп цветов нет.
- Отдельного блока «человек» на Scene нет. Его роль играют поле ввода и чат.

## 7. Как проверено

- Раунд 2: после ревью раунда 1 исправлены `limits[1]`, `fieldNote` и шаг 3. Исправлены и находки low: исключение для
  имени slash command, «every» там, где у страницы есть границы, группы `harness` и `project`, `limits[2]`, уровни в
  шаге 2. Подробно — в разделе «Раунд 2» Итога тикета.

- `node scripts/vitest-electron.mjs` на десяти guide test-файлах, `test/unit/map-of-worfy-svg.test.tsx` и
  `test/unit/palette-commands.test.tsx` — exit 0, 278 test-ов.
- `node scripts/guide-lag.mjs` — exit 0, строки `masking` нет.
- `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты. Без строки реестра `test/unit/guide-content.test.tsx` красный. Без `unmasked` в `ru.json` он же красный.
  С sha `a508fb1a` (родитель commit-а страницы) в `topic.json` `guide-lag` называет `masking`. После возврата всё
  зелёное.

## Проверить себя

1. Почему на Scene есть связь в модель, которая не проходит через Masking?
   Ответ: то, что агент читает сам (файл, @файл, вывод команды), Masking не видит; без этой связи схема обещала бы больше, чем есть.
   Строки: `src/renderer/guide/topics/masking/spec.ts:38-39`
2. Откуда чат берёт настоящие значения, если события Session-а несут placeholder-ы?
   Ответ: из таблицы Session-а в хранилище Masking на этой Machine, по `local`-каналу.
   Строки: `src/renderer/guide/topics/masking/spec.ts:79-80`
3. Почему строка реестра стоит прямо перед `skeleton`, а не в алфавитном порядке?
   Ответ: так решил spec Epic-а: новые Topic-и добавляются в конец перед `skeleton`, и Orchestrator при merge сохраняет все строки.
   Строки: `src/shared/guide/registry.ts:37-38`
