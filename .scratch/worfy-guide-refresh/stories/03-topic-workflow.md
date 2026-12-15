# Code story — worfy-guide-refresh 03: Topic Workflow: Needs attention, правила Wave, строка агента и действия карточки

Kind: pr · Epic: worfy-guide-refresh · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Topic Workflow сверен со страницей `workflow.md` 46 commit-ов назад. Он говорил, что готовую Wave решают только
сделанные блокеры и свободные файлы, что Binding берётся из четырёх сигналов, и ничего не знал о колонке
`Needs attention`, строке агента на карточке и действиях карточки (Changes, Resolve conflicts, Fix checks, Address
comments).

- Требование: [Что происходит](../issues/03-topic-workflow.md#что-происходит)

## 2. Шаги простого уровня говорят то, что говорит страница

Code: `src/renderer/guide/topics/workflow/en.json:45-50` · key lines: 46, 49, 50

```json
      "step1": "worfy reads the Ticket files and draws each Epic as a frame with a card per Ticket. Done Tickets fold into the Done column; the others stand in levels by dependency, and a Ticket whose blocking cannot be read stands in Needs attention.",
      "step2": "An open Ticket is in the ready Wave when its Blocked by line reads, every blocker is done in the checkout, no other Ticket holds its files, and its worktree branch, if it has one, was read.",
      "step3": "Ship ticket starts a Session for one Ticket; Run wave sends the Wave to the Orchestrator. The agent marks its Ticket claimed itself, with ticket claim.",
      "step4": "The Pipeline puts each Ticket on a Stage by its status, its PR, CI checks and marks. The card shows the Stage as a stepper, the Pipeline board as columns.",
      "step5": "A Binding ties each agent to one Ticket or Epic by the strongest of seven signals: your drop of its Node, a launch by worfy, its last ticket claim, /epic-wave, its branch or worktree, /ship-ticket, and for a Subagent the Ticket in its task. A dashed line shows it.",
      "step6": "While its bound agent works, the card shows what the agent does now and how long the step has taken. Below come the chips, Evidence n/m among them, and the actions: Changes opens the Ticket's changes over the whole window, and Resolve conflicts, Fix checks or Address comments shows when its PR needs it."
```

- Что делает: шаг 1 называет колонку `Needs attention`, шаг 2 — четыре условия готовой Wave, шаг 5 — семь сигналов
  Binding-а от сильного к слабому, новый шаг 6 — карточку Ticket-а. `ru.json` несёт те же ключи по-русски.
- Почему здесь: Ticket называет папку Topic-а в «Где в коде»; шаги 1, 2, 5 и новый шаг — его пункт 1 «Что делаем».
- Без него: Guide обещал бы, что Ticket с пустым «Blocked by» или с блокером, сделанным только в ветке, войдёт в
  Wave, а страница (`workflow.md:116-125`) и код (`waves.ts`) говорят обратное.
- Требование: [Что делаем, п. 1](../issues/03-topic-workflow.md#что-делаем)
- Риски и пробелы test-ов: test-ы проверяют, что у каждой строки есть обе версии, но не смысл строки: сверку
  утверждений со страницей делает reviewer по таблице «Итог» Ticket-а.

## 3. Строка агента и Changes — части карточки на схеме

Code: `src/renderer/guide/topics/workflow/spec.ts:36-46` · key lines: 38, 39, 42, 46

```ts
    // Right under the open Ticket's card, as parts of it: the bound agent's line (computed from its events, stored
    // nowhere) and the Changes button, whose view reads git and keeps nothing.
    { id: 'agentLine', x: 436, y: 232, group: 'agents', shape: 'chip', width: 160 },
    { id: 'changes', x: 436, y: 264, group: 'workflow', page: page('changes'), shape: 'chip', width: 92 },
    { id: 'orchestrator', x: 60, y: 392, group: 'harness', topic: 'sessions', page: page('sessions') },
    // Left of the card's column, so its Edges to the card come in by the card's left side, clear of the two chips.
    { id: 'session', x: 256, y: 392, group: 'agents', topic: 'sessions', page: page('sessions') },
    // Not Nodes: GitHub, the Pipeline, and the files the workflow is read from, next to the Session that claims in them.
    { id: 'github', x: 776, y: 44, group: 'project', topic: 'gate-and-github', page: page('gate-and-github') },
    { id: 'pipeline', x: 776, y: 236, group: 'workflow' },
    { id: 'files', x: 776, y: 420, group: 'project' },
```

- Что делает: два чипа стоят прямо под карточкой Ticket 02 внутри рамки Epic-а — положение означает принадлежность
  карточке. Session уходит влево, файлы Ticket-ов — вниз колонки NOT NODES.
- Почему здесь: находка `workflow-SC` предлагает подпись строки агента и кнопку Changes на карточке; правило Epic-а —
  положение означает принадлежность, декоративных стрелок нет.
- Без него: связи Session с карточкой шли бы сквозь новые чипы, а ticket claim от Session к файлам — через карточку.
- Требование: [Что делаем, п. 3](../issues/03-topic-workflow.md#что-делаем)
- Риски и пробелы test-ов: ширину чипа `Running pnpm test · 12 s` (160) никакой test не меряет; оценка по ширине
  глифов — около 150. Это видно только на снимке, пункт `(вручную)`.

## 4. Связи обходят чипы и не встречаются подписями

Code: `src/renderer/guide/topics/workflow/spec.ts:57-60` · key lines: 57, 58, 59

```ts
    { from: 'ticketReady', to: 'session', label: 'shipTicket', fromSide: 'left', toSide: 'top', fromShift: 20, toShift: 40 },
    { from: 'session', to: 'ticketReady', label: 'binding', fromSide: 'top', toSide: 'left', fromShift: -64, toShift: 6 },
    { from: 'session', to: 'agentLine', label: 'stepLine', fromSide: 'right', toSide: 'bottom', fromShift: -14, toShift: 60 },
    { from: 'session', to: 'files', label: 'ticketClaim', fromSide: 'right', toSide: 'left', fromShift: 14, toShift: 14 },
```

- Что делает: Ship ticket и Binding входят в карточку слева, на разной высоте, связь «its step on the card» идёт
  от Session к чипу строки снизу, справа от чипа Changes.
- Почему здесь: не записано
- Без него: подписи Ship ticket и Binding, видимые при подсветке Session, налезали бы друг на друга.
- Требование: [Что делаем, п. 3](../issues/03-topic-workflow.md#что-делаем)
- Риски и пробелы test-ов: пересечения связей и блоков проверил временный скрипт по `edgeShape` (не в PR-е);
  постоянного test-а на это у схем Guide нет.

## 5. Источники Topic-а — на базе PR-а

Code: `src/renderer/guide/topics/workflow/topic.json:2-5` · key lines: 3, 4

```json
  "sources": [
    { "page": "docs/features/workflow.md", "sha": "0ca05c7a" },
    { "page": "docs/features/epic-overview.md", "sha": "0ca05c7a" }
  ],
```

- Что делает: говорит `scripts/guide-lag.mjs`, на каком commit-е Topic сверен с обеими страницами.
- Почему здесь: пункт 4 «Что делаем» и решение 1 Orchestrator-а в spec Epic-а: sha — база PR-а.
- Без него: `guide-lag` по-прежнему называл бы `workflow` отставшим на 46 и 1 commit.
- Требование: [Готово, когда](../issues/03-topic-workflow.md#готово-когда)
- Риски и пробелы test-ов: `guide-content.test.tsx` проверяет только форму sha и что страница есть; отставание
  считает `guide-lag`, он не входит в `pnpm lint`.

## 6. Как проверено

Десять guide unit test-ов, `node scripts/vitest-electron.mjs <файлы>` — exit 0, 196 test-ов. Мутанты: без
`changesNote` в `ru.json` и без `Changes.tsx` в `topic.json` — оба красные в `guide-content.test.tsx`.
`node scripts/guide-lag.mjs` — exit 0, строки `workflow` нет. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему Session на схеме стоит левее карточки Ticket 02, а не под ней, как раньше?
   - Ответ: под карточкой теперь два чипа; связи Session с карточкой шли бы сквозь них, поэтому они входят в
     карточку слева.
   - Строки: `src/renderer/guide/topics/workflow/spec.ts:42`, `src/renderer/guide/topics/workflow/spec.ts:57`
2. Ticket открыт, все его блокеры сделаны, но один — только в невлитой ветке worktree. Войдёт ли он в готовую Wave
   по шагу 2?
   - Ответ: нет: блокер должен быть сделан в checkout-е.
   - Строки: `src/renderer/guide/topics/workflow/en.json:46`
