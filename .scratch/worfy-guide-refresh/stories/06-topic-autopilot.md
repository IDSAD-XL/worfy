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

Code: `src/renderer/guide/topics/autopilot/spec.ts:30-37` · key lines: 32, 37

```ts
    { id: 'orchestrator', x: 372, y: 300, group: 'harness', topic: 'sessions', page: page('sessions') },
    // The button under the Orchestrator's input field: the Orchestrator's own, so in its group.
    { id: 'modes', x: 372, y: 370, group: 'harness', page: page('orchestrator-modes'), shape: 'chip', width: 160 },
    // Not Nodes: the run, the Limits it waits for, its journal, and Needs you of the Project panel.
    { id: 'limits', x: 630, y: 80, group: 'machine', topic: 'sessions', page: page('transcripts-and-usage') },
    { id: 'autopilot', x: 630, y: 300, group: 'workflow' },
    { id: 'journal', x: 630, y: 444, group: 'machine' },
    { id: 'needsYou', x: 870, y: 300, group: 'project', page: page('project-panel') },
```

- Что делает: chip Modes стоит прямо под Node Orchestrator-а в его группе цвета, без связи; Needs you — блок в области
  «NOT NODES» в группе Project-а. Оба ведут на Full page, потому что своих Topic-ов у них нет.
- Почему здесь: правило Epic-а «положение означает принадлежность, декоративных стрелок нет» и группы
  `scene-colours.ts` — в spec Epic-а, раздел «Решения владельца»; почему Needs you именно в группе `project` — не
  записано, выбор автора по `scene-colours.ts` («A Project: its repository, its profile»).
- Без него: шаги 2, 5 и 7 говорили бы о кнопке и панели, которых на схеме нет.
- Требование: [Что делаем, п. 1](../issues/06-topic-autopilot.md#что-делаем)
- Риски и пробелы test-ов: взаимное расположение блоков не проверяет ни один test; пересечения проверены только
  расчётом координат, снимок схемы — ручной пункт.

## 4. Журнал перечитывается при старте

Code: `src/renderer/guide/topics/autopilot/spec.ts:49-52` · key lines: 51

```ts
    // Down to the journal and back up after a restart: two upright lines, apart.
    { from: 'autopilot', to: 'journal', label: 'records', fromShift: 20, toShift: 20 },
    { from: 'journal', to: 'autopilot', label: 'readBack', fromShift: -20, toShift: -20 },
    { from: 'autopilot', to: 'needsYou', label: 'leavesToYou' },
```

- Что делает: вторая связь Journal → Autopilot показывает, что после перезапуска worfy Run восстанавливается по строкам
  журнала; связь в Needs you — что Run оставляет владельцу.
- Почему здесь: раздел «Схема» Ticket-а разрешает блок или стрелку «Journal → checkpoint» по желанию автора; факт —
  `autopilot-faults.md:134-135`, `:165`.
- Без него: шаг 6 о рестарте подсвечивал бы только запись в журнал, а не чтение из него.
- Требование: [Что происходит](../issues/06-topic-autopilot.md#что-происходит)
- Риски и пробелы test-ов: не записано

## 5. Источники Topic-а на базе PR-а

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

## 6. Как проверено

`node scripts/vitest-electron.mjs` по всем guide test-ам и `test/unit/map-of-worfy-svg.test.tsx` — exit 0, 11 файлов,
207 test-ов. Три мутанта красные: без `needsYouNote` в `ru.json` (`guide-content.test.tsx`, оба языка), Journal потока в
группе `workflow` (`guide-autopilot.test.tsx`, одна группа на обеих схемах), без `checkpoint.ts` в `topic.json`
(`guide-content.test.tsx`, файлы Under the hood). `node scripts/guide-lag.mjs` — exit 0, строки `autopilot` нет.
`pnpm lint` и `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему у chip Modes нет связи с Orchestrator-ом, а у Needs you связь с Autopilot есть?
   Ответ: Modes — часть Orchestrator-а, и принадлежность показывает положение под его Node; Needs you — отдельная панель,
   куда Run передаёт оставленное, это поток.
   Строки: `src/renderer/guide/topics/autopilot/spec.ts:31-32`, `src/renderer/guide/topics/autopilot/spec.ts:52`
2. Что агент получает на запрос разрешения в Shadow?
   Ответ: тот же отказ, что в Off; policy только записывает, что сделала бы.
   Строки: `src/renderer/guide/topics/autopilot/en.json:43`
