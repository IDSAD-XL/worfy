# Code story — worfy-guide-refresh 18: Новый Topic Pull requests: PR inbox, Review mode и вид Changes Ticket-а

Kind: pr · Epic: worfy-guide-refresh · Ticket: 18 · PR: - · Language: ru

## 1. Что было не так

Страницы `docs/features/pr-inbox.md` и `docs/features/changes.md` описывают чтение изменений: PR inbox с Review mode и
вид Changes Ticket-а. Ни один Topic Guide не называл их источником. Блок `pullRequests` на Map of worfy (Ticket 25) вёл
на Full page, потому что Topic-а не было.

- Требование: [Что происходит](../issues/18-topic-pull-requests.md#что-происходит)

## 2. Строка реестра перед skeleton

Code: `src/shared/guide/registry.ts:37-38` · key lines: 37

```ts
  { id: 'pull-requests', title: 'Pull requests', keys: ['review mode', 'submit review', 'draft replies', 'pr-reply', 'review threads', 'comments on lines', 'merge-base'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: подключает папку `topics/pull-requests/` к Guide и к Command palette; `title` равен `title` в `en.json`.
- Почему здесь: Ticket называет `registry.ts` в «Где в коде», а spec Epic-а (решение 4) велит ставить строку в конец,
  прямо перед `skeleton`. Ключи не равны ключам View-команды Pull requests (`src/renderer/shell/views.tsx:246`) и Open
  changes (`src/renderer/palette/commands.ts:395`): так требует урок пилота в spec-е.
- Без него: `test/unit/guide-content.test.tsx` красный (папка без строки реестра), а блок Map вёл бы на Full page.
- Требование: [Что делаем, п. 2](../issues/18-topic-pull-requests.md#что-делаем)
- Риски и пробелы test-ов: что ключ не отнимает первое место у команды, test не проверяет; сверено чтением
  `rankItems` в `src/renderer/find/search-index.ts`: точный ключ — высший уровень, поэтому ключи взяты без совпадений.

## 3. Scene: две записи возвращаются в GitHub только кликом

Code: `src/renderer/guide/topics/pull-requests/spec.ts:38-55` · key lines: 41, 42, 43, 45, 52, 53

```ts
  edges: [
    { from: 'github', to: 'inbox', label: 'reads' },
    // Into Review mode's right side and back out of it, apart.
    { from: 'inbox', to: 'review', label: 'startReview', toShift: 14 },
    { from: 'review', to: 'github', label: 'submit', fromShift: -14 },
    { from: 'inbox', to: 'session', label: 'draftReplies' },
    { from: 'session', to: 'reply', label: 'writes' },
    { from: 'reply', to: 'github', label: 'send' },
    { from: 'ticket', to: 'changes', label: 'changesButton' },
    { from: 'changes', to: 'repo', label: 'readsGit' },
  ],
  steps: [
    { caption: 'step1', blocks: ['github', 'inbox'] },
    { caption: 'step2', blocks: ['inbox', 'groups'] },
    { caption: 'step3', blocks: ['inbox', 'session', 'reply', 'github'], edges: ['inbox->session', 'session->reply', 'reply->github'] },
    { caption: 'step4', blocks: ['inbox', 'review', 'github'], edges: ['inbox->review', 'review->github'] },
    { caption: 'step5', blocks: ['ticket', 'changes', 'repo'] },
  ],
```

- Что делает: GitHub читается в вид Pull requests; из вида выходят две кнопки выбранного PR-а — Start review и Draft
  replies, — и каждая ветка возвращается в GitHub только своим кликом: Submit review и Send. Нижний ряд — Ticket, его вид
  Changes и репозиторий, который тот только читает. Шаги 3 и 4 перечисляют свои стрелки явно: иначе шаг 3 зажёг бы и
  `github->inbox`, ведь GitHub и вид оба в шаге.
- Почему здесь: Ticket, п. 5, задаёт цепочку Scene. Стрелки начинаются у того, кого называет страница: кнопки стоят на
  выбранном PR-е (`pr-inbox.md:93-95`, `:292`), поэтому они выходят из вида, а не из групп. Группы — chip под видом без
  стрелки: main считает их при каждом чтении и нигде не хранит (`pr-inbox.md:431`).
- Без него: Topic без схемы; `test/unit/guide-content.test.tsx` требует подписи каждой стрелки в обоих языках.
- Требование: [Что делаем, п. 5](../issues/18-topic-pull-requests.md#что-делаем)
- Риски и пробелы test-ов: что горящие подписи не ложатся друг на друга, на блоки и на подписи областей, test-ы Guide
  не проверяют. Рамки посчитаны скриптом по `edgeShape` и `6.2 × символов + 14`, EN и RU, для каждого шага и блока под
  курсором: 0 пересечений. Как схема выглядит, проверит пункт «вручную».

## 4. Flow: каждый блок под подписью того, где он работает

Code: `src/renderer/guide/topics/pull-requests/spec.ts:63-69` · key lines: 66, 67, 68

```ts
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 330, y: 24 },
    { label: 'githubRegion', x: 800, y: 24 },
    { label: 'claude', x: 800, y: 184 },
    { label: 'disk', x: 800, y: 374 },
  ],
```

- Что делает: делит правую колонку на три области — GITHUB, CLAUDE CODE и ON DISK, — чтобы Session skill-а pr-reply
  стояла под своим процессом Claude Code, а не под MAIN PROCESS или рядом с GitHub.
- Почему здесь: Draft replies запускает Session на Claude Code (`pr-inbox.md:292`), а Changes читает git на Machine
  Project-а (`changes.md:3-4`). Положение на схеме означает принадлежность — урок пилота в spec-е Epic-а.
- Без него: Session и репозиторий стояли бы под одной подписью с GitHub, и схема говорила бы, что они там работают.
- Требование: [Что делаем, п. 5](../issues/18-topic-pull-requests.md#что-делаем)
- Риски и пробелы test-ов: подписи областей сверены с горящими подписями стрелок только скриптом (ширина `8.5 ×
  символов`, оценка), не test-ом.

## 5. Flow: две записи по одному POST

Code: `src/renderer/guide/topics/pull-requests/spec.ts:89-93` · key lines: 91, 93

```ts
    { from: 'view', to: 'send', label: 'sendChannel', fromShift: 14 },
    { from: 'session', to: 'send', label: 'draftFile', toShift: 14 },
    { from: 'send', to: 'github', label: 'post', fromShift: -10, toShift: 6 },
    { from: 'reviewMode', to: 'submit', label: 'submitChannel' },
    { from: 'submit', to: 'github', label: 'post', toShift: 22 },
```

- Что делает: показывает, что в GitHub пишут ровно два модуля main — `pr-reply-send` и `pr-review-submit`, — каждый
  одним POST; Session пишет только файл черновиков, который `pr-reply-send` перечитывает перед отправкой.
- Почему здесь: Ticket, п. 4: «Только два действия пишут в GitHub и только по клику (ADR-0105, ADR-0112)». Связи — из
  «How it works» страницы (`pr-inbox.md:439-445`, `:462-475`).
- Без него: Under the hood без диаграммы; test «Flow.tsx exactly when both texts have underTheHood.flow» требует их
  вместе.
- Требование: [Что делаем, п. 4 и 5](../issues/18-topic-pull-requests.md#что-делаем)
- Риски и пробелы test-ов: соответствие подписей странице проверяет только reviewer, по таблице в «Итог». Обе стрелки
  в GitHub делят ключ подписи `post` нарочно: подпись одна и та же.

## 6. Что сознательно не меняли

`content.ts`, `scene-colours.ts` и папку `map-of-worfy/` Topic не трогает (spec, решение 5). Своей группы цвета для
GitHub нет: он `project`, как в Topic-е `gate-and-github`. Входы из уведомлений и morning digest, подробности chip-а
approvals и кнопки Fix checks, Resolve conflicts, Address comments в Topic не вошли: их нет в «Что происходит».

## 7. Как проверено

`node scripts/vitest-electron.mjs` с десятью guide test-файлами и `test/unit/palette-commands.test.tsx` — exit 0, 267
test-ов. `test/contract/feature-pages-in-build.test.ts` и `test/unit/feature-pages-line-ends.test.ts` (импортируют
реестр через `src/main/assistant/help/feature-pages.ts`) — exit 0. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0,
`node scripts/guide-lag.mjs` — exit 0 без строки `pull-requests`. Три mutant-а, все красные в
`test/unit/guide-content.test.tsx`: `title` реестра не равен `en.json`; в `topic.json` лишний файл; строки `readsGit`
нет в `ru.json`.

## Проверить себя

1. Почему стрелки Start review и Draft replies выходят из вида Pull requests, а не из chip-а групп?
   - Ответ: обе кнопки стоят на выбранном PR-е в правой панели вида; группы только сортируют список и ничего не
     запускают.
   - Строки: `src/renderer/guide/topics/pull-requests/spec.ts:41`, `:43`
2. Что увидел бы человек в шаге 3, если убрать из него список стрелок?
   - Ответ: зажглись бы все стрелки между блоками шага, в том числе чтение `github->inbox`, и шаг про ответ
     говорил бы ещё и о чтении.
   - Строки: `src/renderer/guide/topics/pull-requests/spec.ts:52`
