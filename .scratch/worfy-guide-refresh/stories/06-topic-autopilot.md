# Code story — worfy-guide-refresh 06: Topic Autopilot: рестарт, отсчёт, Run mode, Orchestrator modes и Auto-approval

Kind: pr · Epic: worfy-guide-refresh · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Topic `autopilot` был сверен со страницами на `cb75f5a9`, и с тех пор страницы ушли на 17, 16 и 2 commit-а. Шаг 2
схемы говорил, что запросы разрешений Orchestrator-а всегда отклоняются, хотя режим Auto-approval Project-а меняет их
судьбу. О рестарте приложения, отсчёте после ошибки API, Run mode, кнопке Modes и Needs you Topic не говорил ничего, а
страниц `run-planning.md`, `orchestrator-modes.md` и `auto-approval.md` не называл вовсе.

- Требование: [Что происходит](../issues/06-topic-autopilot.md#что-происходит)

## 2. Шаг 2 больше не говорит, что каждый запрос отклоняется

Code: `src/renderer/guide/topics/autopilot/en.json:43-43` · key lines: 43

```json
      "step2": "It sends the Project's Run wave text, which names those Tickets, to the Orchestrator, which runs unattended: its questions are refused. Auto-approval in the Modes button under its input field decides a permission request: Off refuses it, Shadow refuses it and records what the approval policy would have done, On answers by the policy.",
```

- Что делает: вопросы по-прежнему отклоняются, а запрос разрешения решает Auto-approval: Off и Shadow отказывают,
  Shadow ещё пишет, что сделала бы policy, On отвечает по policy. Тот же шаг подсвечивает chip Modes.
- Почему здесь: Ticket называет находку `autopilot-S1` и шаг 2 схемы; текст сверен с `orchestrator-modes.md:54-55` и
  `autopilot.md:188-193`.
- Без него: Guide утверждал бы то, чему противоречат две страницы, и владелец не узнал бы, что Shadow и On меняют ответ.
- Требование: [Что делаем, п. 3](../issues/06-topic-autopilot.md#что-делаем)
- Риски и пробелы test-ов: соответствие текста страницам проверяет только reviewer; test-ы видят лишь, что строка есть
  на обоих языках.

## 3. Modes под Orchestrator-ом и Needs you вне Canvas

Code: `src/renderer/guide/topics/autopilot/spec.ts:33-41` · key lines: 36, 41

```ts
    { id: 'orchestrator', x: 392, y: 300, group: 'harness', topic: 'sessions', page: page('sessions') },
    // The Modes button under the Orchestrator's input field, whose settings the Project keeps: the
    // Orchestrator's own, so in its group and right under it.
    { id: 'modes', x: 392, y: 380, group: 'harness', page: page('orchestrator-modes') },
    // Not Nodes: the run, the Limits it waits for, its journal, and Needs you of the Project panel.
    { id: 'limits', x: 680, y: 80, group: 'machine', topic: 'sessions', page: page('transcripts-and-usage') },
    { id: 'autopilot', x: 680, y: 300, group: 'workflow' },
    { id: 'journal', x: 680, y: 444, group: 'machine' },
    { id: 'needsYou', x: 880, y: 190, group: 'project', page: page('project-panel') },
```

- Что делает: блок Modes стоит прямо под Node Orchestrator-а в его группе цвета, без связи; Needs you — блок справа от
  Autopilot в группе Project-а. Оба ведут на Full page, потому что своих Topic-ов у них нет.
- Почему здесь: правило Epic-а «положение означает принадлежность, декоративных стрелок нет» и группы
  `scene-colours.ts` — в spec Epic-а, раздел «Решения владельца». Modes — блок, а не chip: chip у схемы — для того, что
  нигде не хранится (`src/renderer/guide/scene/model.ts:12-13`), а настройки Modes Project хранит (review, раунд 1).
  Почему Needs you именно в группе `project` — не записано, выбор автора по `scene-colours.ts`.
- Без него: шаги 2, 5 и 7 говорили бы о кнопке и панели, которых на схеме нет.
- Требование: [Что делаем, п. 1](../issues/06-topic-autopilot.md#что-делаем)
- Риски и пробелы test-ов: пересечение блоков друг с другом test не проверяет; подписи против блоков проверяет шаг 5.

## 4. Журнал перечитывается при старте

Code: `src/renderer/guide/topics/autopilot/spec.ts:53-58` · key lines: 55, 56, 58

```ts
    // Down to the journal and back up after a restart: two upright lines far enough apart for both
    // labels side by side.
    { from: 'autopilot', to: 'journal', label: 'records', fromShift: 70, toShift: 70 },
    { from: 'journal', to: 'autopilot', label: 'readBack', fromShift: -70, toShift: -70 },
    // Up and right, so the label stands clear of both blocks.
    { from: 'autopilot', to: 'needsYou', label: 'leavesToYou', fromSide: 'right', toSide: 'bottom' },
```

- Что делает: вторая связь Journal → Autopilot показывает, что после перезапуска worfy Run восстанавливается по строкам
  журнала; связь в Needs you — что Run оставляет владельцу. Две линии к журналу стоят в 140 единицах друг от друга, и
  подписи шага 6 встают рядом, а не одна на другую.
- Почему здесь: раздел «Схема» Ticket-а разрешает блок или стрелку «Journal → checkpoint» по желанию автора; факт —
  `autopilot-faults.md:134-135`, `:165`. Расстояние — находка review раунда 1: при ±20 подписи накладывались.
- Без него: шаг 6 о рестарте подсвечивал бы только запись в журнал, а не чтение из него.
- Требование: [Что происходит](../issues/06-topic-autopilot.md#что-происходит)
- Риски и пробелы test-ов: ширина подписи в test-е — оценка, как у LivingScene до замера текста; настоящий шрифт может
  дать другую ширину, это видно только на снимке.

## 5. Ни одна горящая подпись не ложится на другую

Code: `test/unit/guide-autopilot.test.tsx:52-70` · key lines: 63, 64, 66

```ts
    const pill = new Map(
      spec.edges.map((edge) => {
        const middle = edgeShape(byId.get(edge.from)!, byId.get(edge.to)!, edge).middle
        const width = (labels[edge.label ?? ''] ?? '').length * CHAR + PADDING
        return [edgeId(edge), { x: middle.x - width / 2, y: middle.y - HEIGHT / 2, width, height: HEIGHT }]
      }),
    )
    const found = new Set<string>()
    for (const [state, edges] of states(spec)) {
      const lit = [...edges]
      for (const [i, id] of lit.entries()) {
        for (const other of lit.slice(i + 1)) if (overlap(pill.get(id)!, pill.get(other)!)) found.add(`${state}: ${id} × ${other}`)
        for (const block of spec.blocks) if (overlap(pill.get(id)!, boxOf(block))) found.add(`${state}: ${id} × block ${block.id}`)
        const { x, y, width, height } = pill.get(id)!
        if (x < 0 || y < 0 || x + width > spec.width || y + height > spec.height) found.add(`${state}: ${id} off the diagram`)
      }
    }
    return [...found]
  }
```

- Что делает: для каждого шага и каждого блока под указателем, на обоих языках и на обеих схемах, строит рамки
  горящих подписей так, как их рисует LivingScene, и ищет подпись поверх другой подписи, поверх блока или за краем схемы.
- Почему здесь: review раунда 1 попросил проверить каждый шаг и hover расчётом рамок; test-файл — собственный test
  Topic-а Autopilot.
- Без него: наложение подписей (шаг 6, а в потоке ещё пять пар, которые были и до этого PR) не ловил ни один test.
- Требование: [Готово, когда](../issues/06-topic-autopilot.md#готово-когда)
- Риски и пробелы test-ов: высота и ширина рамки — те же константы, что в LivingScene.tsx, но переписанные в test;
  если LivingScene их поменяет, test этого не заметит.

## 6. Источники Topic-а на базе PR-а

Code: `src/renderer/guide/topics/autopilot/topic.json:1-9` · key lines: 6, 7, 8

```json
{
  "sources": [
    { "page": "docs/features/autopilot.md", "sha": "36c5b5da" },
    { "page": "docs/features/autopilot-faults.md", "sha": "139c3eab" },
    { "page": "docs/features/autopilot-chat.md", "sha": "005b7d52" },
    { "page": "docs/features/run-planning.md", "sha": "6ae7deb2" },
    { "page": "docs/features/orchestrator-modes.md", "sha": "2d76c3e5" },
    { "page": "docs/features/auto-approval.md", "sha": "196d903b" }
  ],
```

- Что делает: Topic называет шесть страниц, каждую с её последним commit-ом на origin/main, так что
  `scripts/guide-lag.mjs` не видит у него отставания.
- Почему здесь: п. 4 «Что делаем» Ticket-а и решение 1 Orchestrator-а в spec Epic-а.
- Без него: `guide-lag` назвал бы `autopilot` снова, а три новые страницы остались бы ни в одном Topic-е.
- Требование: [Готово, когда](../issues/06-topic-autopilot.md#готово-когда)
- Риски и пробелы test-ов: test проверяет только форму sha и что страница есть в репозитории; что commit в истории,
  говорит `guide-lag`, его запуск — exit 0 без строки `autopilot`.

## 7. Как проверено

`node scripts/vitest-electron.mjs` по всем guide test-ам и `test/unit/map-of-worfy-svg.test.tsx` — exit 0, 11 файлов,
211 test-ов. Мутанты первого раунда красные: без `needsYouNote` в `ru.json` (`guide-content.test.tsx`), Journal потока в
группе `workflow` (`guide-autopilot.test.tsx`), без `checkpoint.ts` в `topic.json` (`guide-content.test.tsx`). Мутанты
второго раунда красные в `guide-autopilot.test.tsx`: связь «read back at start» снова в 40 единицах от «records the run»
(шаг 6) и связь «JSON lines» потока рядом с «read back». `node scripts/guide-lag.mjs` — exit 0, строки `autopilot`
нет. `pnpm lint` и `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему у блока Modes нет связи с Orchestrator-ом, а у Needs you связь с Autopilot есть?
   Ответ: Modes — настройки самого Orchestrator-а, и принадлежность показывает положение под его Node; Needs you —
   отдельная панель, куда Run передаёт оставленное, это поток.
   Строки: `src/renderer/guide/topics/autopilot/spec.ts:34-36`, `src/renderer/guide/topics/autopilot/spec.ts:58`
2. Почему test подписей перебирает не только шаги, но и каждый блок под указателем?
   Ответ: блок под указателем зажигает все свои связи сразу, и у Run-а потока их десять; наложение может появиться в
   таком состоянии, даже когда ни один шаг его не даёт.
   Строки: `test/unit/guide-autopilot.test.tsx:52-70`
3. Что агент получает на запрос разрешения в Shadow?
   Ответ: тот же отказ, что в Off; policy только записывает, что сделала бы.
   Строки: `src/renderer/guide/topics/autopilot/en.json:43`
