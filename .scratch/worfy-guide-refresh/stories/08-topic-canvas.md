# Code story — worfy-guide-refresh 08: Topic Canvas: двойной клик по рамке, строка агента, Returns, Archive одной Node

Kind: pr · Epic: worfy-guide-refresh · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Topic `canvas` был сверен со своими тремя страницами на `e3c54550`. С тех пор `epic-frames.md` описала двойной клик
по рамке Epic-а (Epic overview), строку статуса агента на карточке Ticket-а и действие Returns, а `canvas.md` —
Archive одной Session Node и Node Product Session, который сам в архив не уходит. Ничего из этого Topic не говорил, и
`node scripts/guide-lag.mjs` называл `canvas` трижды.

- Требование: [Что происходит](../issues/08-topic-canvas.md#что-происходит)

## 2. Простой уровень: строка агента и двойной клик по рамке

Code: `src/renderer/guide/topics/canvas/en.json:5-5` · key lines: 5

```json
    "worfy draws each Epic as a frame of its Tickets, in columns by what blocks what. While an agent works on a Ticket, its card shows what the agent does now, such as \"Running pnpm test · 12 s\". Double-click the frame anywhere but on its buttons and Tickets: the Epic overview opens over the main area, and Esc or Back returns to the Canvas. Once every Ticket is done and the frame is folded, the Epic becomes a chip on the Done shelf.",
```

- Что делает: второй абзац простого уровня называет строку агента на карточке (`epic-frames.md:34-36`) и двойной
  клик по рамке, который открывает Epic overview, с исключением кнопок и Ticket-ов и возвратом по Esc или Back
  (`epic-frames.md:27-30`). Focus mode вынесен в третий абзац. В `ru.json` — тот же текст по-русски.
- Почему здесь: Ticket, «Что делаем», пункт 1: простой уровень и шаг 2.
- Без него: человек, который читает только простой уровень, не узнаёт про Epic overview с Canvas — находка `canvas-H1`
  уровня high.
- Требование: [Что делаем](../issues/08-topic-canvas.md#что-делаем)
- Риски и пробелы test-ов: test-ы проверяют, что строка есть в обоих языках, но не её смысл; соответствие страницам —
  дело reviewer-а (пункт 1 «Готово, когда»).

## 3. Схема: Epic overview в слое над Canvas

Code: `src/renderer/guide/topics/canvas/spec.ts:46-63` · key lines: 46, 53, 61

```ts
    { id: 'overview', x: 764, y: 27, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'focus', x: 764, y: 170, group: 'machine' },
  ],
  edges: [
    { from: 'ticket1', to: 'ticket2', label: 'blocks' },
    { from: 'ticket1', to: 'wave', label: 'readyNow', fromSide: 'top', toSide: 'bottom' },
    // From the top of the tab's right side to the overview's left side, above the Session's top edge.
    { from: 'epic', to: 'overview', label: 'doubleClick', fromSide: 'right', toSide: 'left', fromShift: -14 },
    { from: 'session', to: 'focus', label: 'focusKey', toShift: -16 },
    { from: 'card', to: 'focus', label: 'focusKey' },
    { from: 'terminal', to: 'focus', label: 'focusKey', toShift: 16 },
  ],
  steps: [
    { caption: 'step1', blocks: ['canvas', 'session', 'card', 'terminal', 'browser', 'note', 'image'] },
    { caption: 'step2', blocks: ['epic', 'ticket1', 'ticket2', 'wave', 'shelf'] },
    { caption: 'step3', blocks: ['epic', 'overview'] },
    { caption: 'step4', blocks: ['session', 'card', 'terminal', 'focus'] },
  ],
```

- Что делает: блок Epic overview (группа `workflow`, клик ведёт в Topic `workflow`) стоит вне рамки Canvas, под
  подписью «A LAYER OVER IT», рядом с focus mode: Epic overview тоже занимает всю основную область. Связь
  «double-click» идёт от вкладки рамки Epic-а, а не от Ticket-а: двойной клик по Ticket-у открывает focus mode
  (`epic-frames.md:27-28`). Сдвиг `-14` поднимает её начало к верху вкладки, и кривая проходит над Session, не
  пересекая блоков. Новый шаг 3 подсвечивает рамку и overview; focus mode стал шагом 4.
- Почему здесь: Ticket, «Что делаем», пункт 3 — схема; правило Epic-а «положение означает принадлежность,
  декоративных стрелок нет» (spec, «Решения владельца»). Связь несёт смысл: она называет жест.
- Без него: схема показывает рамку Epic-а, но не то, что из неё открывается.
- Требование: [Что делаем](../issues/08-topic-canvas.md#что-делаем)
- Риски и пробелы test-ов: отсутствие пересечений проверено расчётом кривой (`edgeShape`: у края Session она на высоте
  около 62 при верхней грани Session 74), не test-ом. Вид схемы в обеих темах и с reduced motion — ручной пункт 6.
  `test/unit/guide-canvas.test.tsx` по-прежнему проверяет плашку Ready wave и отсутствие связи к Done shelf.

## 4. Under the hood: Archive одной Node и Product Session

Code: `src/renderer/guide/topics/canvas/en.json:114-115` · key lines: 114

```json
      "Archive on a Session Node archives that Node alone, at once, as one step of ⌘Z; it is inactive while the Session runs. A Product Session's Node is never archived by itself: it stays on the Canvas until the user presses its Archive.",
      "A Ticket card with the agent's status line is 20 taller, so the frame lays out its cards again only when a line appears or goes."
```

- Что делает: limits получают Archive одной Session Node и исключение Product Session рядом с правилом 24 h
  (`canvas.md:142-146`), и высоту карточки со строкой агента (`epic-frames.md:39-40`). Returns и источник строки
  агента с `+1` — в `underTheHood.text` того же файла.
- Почему здесь: Ticket, «Что делаем», пункт 2: «Archive одной Node и исключение Product Session — в limits рядом с
  24 h».
- Без него: limits говорят только «archived after 24 h», и Topic молчит о том, что Node Product Session так не уходит.
- Требование: [Что делаем](../issues/08-topic-canvas.md#что-делаем)
- Риски и пробелы test-ов: соответствие коду сверено вручную: `src/main/layout/archive.ts:159` пропускает Node Product
  Session; test этого не держит.

## 5. Источники Topic-а на базе PR-а

Code: `src/renderer/guide/topics/canvas/topic.json:1-6` · key lines: 3, 4, 5

```json
{
  "sources": [
    { "page": "docs/features/canvas.md", "sha": "541566f1" },
    { "page": "docs/features/epic-frames.md", "sha": "541566f1" },
    { "page": "docs/features/focus-mode.md", "sha": "541566f1" }
  ],
```

- Что делает: три страницы названы с sha базы PR-а, на которой Topic сверен; `files` получает ещё четыре файла
  Under the hood, которые таблица `en.json` и `ru.json` описывает.
- Почему здесь: Ticket, «Что делаем», пункт 4, и решение 1 Epic-а: после merge `guide-lag` не называет Topic.
- Без него: `node scripts/guide-lag.mjs` по-прежнему печатает три строки `canvas`.
- Требование: [Готово, когда](../issues/08-topic-canvas.md#готово-когда)
- Риски и пробелы test-ов: `guide-content.test.tsx` проверяет только форму sha и что страница есть; отставание
  проверяет сам `guide-lag`.

## 6. Что сознательно не меняли

`Scene.tsx`, `Flow.tsx` и общие файлы (`content.ts`, `scene-colours.ts`, `registry.ts`) не тронуты. Ключи поиска
«returns» и «epic overview» в палитру не добавлены: `registry.ts` — не в «Где в коде». Строку агента на схеме не
рисовал: Ticket 01 на схеме «ready now», и подпись работающего агента спорила бы с плашкой Ready wave. Low-находки
`canvas-L1`–`L3` не взяты.

## 7. Как проверено

- `node scripts/vitest-electron.mjs` на десяти файлах `test/unit/guide*.test.ts*` — exit 0, 196 test-ов.
- Mutant «нет `overviewNote` в `ru.json`» и mutant «в `topic.json` файл `ticket-agent-lines.ts`, которого нет» —
  `test/unit/guide-content.test.tsx` красный, exit 1 (три падения).
- Mutant «у `epic-frames.md` старая sha `e3c54550`» — `node scripts/guide-lag.mjs` печатает строку `canvas`;
  с sha базы — ни одной, exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему связь «double-click» начинается у вкладки рамки, а не у Ticket 01?
   Ответ: двойной клик по Ticket-у открывает focus mode; Epic overview открывает двойной клик по самой рамке.
   Строки: `src/renderer/guide/topics/canvas/spec.ts:52-53`
2. Почему Node Product Session остаётся на Canvas после 24 h, а обычная законченная Session Node — нет?
   Ответ: правило архива пропускает Node Product Session; в архив он уходит, только когда пользователь нажмёт его Archive.
   Строки: `src/renderer/guide/topics/canvas/en.json:114`
