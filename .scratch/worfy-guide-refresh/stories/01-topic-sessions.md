# Code story — worfy-guide-refresh 01: Topic Sessions: Vendor, рестарт, тихий ход, инструменты сообщений, MCP и Claude memory

Kind: pr · Epic: worfy-guide-refresh · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Topic `sessions` Guide-а был сверен со страницами `docs/features/` на старых commit-ах. С тех пор у `sessions.md` 109
commit-ов. Topic говорил, что Session — разговор с Claude Code и что worfy только читает транскрипты. О Codex,
продолжении после рестарта, тихом ходе, выходе из worfy, инструментах сообщения, чипе MCP и Claude memory он
молчал. Схема знала только процесс Claude Code и Limits Claude.

- Требование: [Что происходит](../issues/01-topic-sessions.md#что-происходит)

## 2. Схема: процесс Vendor-а и источник Codex только для чтения

Code: `src/renderer/guide/topics/sessions/Scene.tsx:26-31` · key lines: 26, 31

```tsx
    { id: 'vendor', x: 520, y: 200, group: 'agents' },
    { id: 'claudeHome', x: 520, y: 380, group: 'machine' },
    { id: 'limits', x: 800, y: 80, group: 'machine' },
    { id: 'transcript', x: 800, y: 200, group: 'project' },
    { id: 'outside', x: 800, y: 380, group: 'tools' },
    { id: 'codexThreads', x: 800, y: 490, group: 'machine' },
```

- Что делает: блок `claudeCode` стал `vendor` («Claude Code | Codex»), а под «Outside worfy» встал новый блок
  `codexThreads` — Codex threads, которые worfy спрашивает у Codex. Подписи блоков берутся из `scene.labels` обоих
  языков по `id`.
- Почему здесь: Ticket называет папку Topic-а в «Где в коде». Находка `sessions-SC` требует выбор Vendor на блоке
  процесса, «Limits per Vendor» и источник Codex рядом с «Outside worfy». Группы цветов — существующие:
  процесс в `agents`, Limits в `machine`, как велит Ticket.
- Без него: схема по-прежнему показывала бы один Claude Code, а read-only Node Codex-а — ниоткуда.
- Требование: [Что делаем](../issues/01-topic-sessions.md#что-делаем), пункт 3
- Риски и пробелы test-ов: положение блоков и пересечения связей test не проверяет; это пункт «вручную» (снимки).
  Что у каждого `id`, `label` и `caption` есть подпись в обоих языках, проверил временный скрипт, не test.

## 3. Связи к read-only Node

Code: `src/renderer/guide/topics/sessions/Scene.tsx:43-47` · key lines: 44, 46, 47

```tsx
    { from: 'outside', to: 'claudeHome', label: 'writesToo' },
    { from: 'outside', to: 'codexThreads', label: 'codexWrites' },
    // Both sources of read-only Nodes enter its right side, apart.
    { from: 'claudeHome', to: 'readOnly', label: 'readOnlyNode', toShift: -12 },
    { from: 'codexThreads', to: 'readOnly', label: 'codexNode', toShift: 12 },
```

- Что делает: терминал пишет и в Claude home, и в threads Codex; оба источника дают Node только для чтения, их связи
  входят в правую сторону Node-а со сдвигом, чтобы не слиться.
- Почему здесь: `sessions.md:292-299` — Codex thread, изменённый за последние 10 минут, получает read-only Node с badge
  Codex, его транскрипт читают из Codex. Почему связи разведены именно на 12 — не записано.
- Без него: блок Codex висел бы без связи, и шаг 4 не показал бы путь от thread к Node-у.
- Требование: [Что происходит](../issues/01-topic-sessions.md#что-происходит), `sessions-SC`
- Риски и пробелы test-ов: связи существуют только если `from` и `to` — блоки схемы; это проверяет отрисовка в
  `test/unit/guide-scene.test.tsx` для общей модели, а не для этой схемы.

## 4. Flow: история Codex thread

Code: `src/renderer/guide/topics/sessions/Flow.tsx:46-48` · key lines: 48

```tsx
    { from: 'process', to: 'home', label: 'writes' },
    // A Codex thread's history, under the live messages and over the lines of Claude home.
    { from: 'process', to: 'reader', label: 'codexHistory', fromShift: 24, toShift: -14 },
```

- Что делает: Transcript reader получает вторую дорогу — историю Codex thread, которую worfy спрашивает у Codex; связь
  в Claude home подписана «Claude Code writes».
- Почему здесь: Ticket: «На Flow то же: блок „Claude Code“ и читатель». Отдельный блок Codex home в колонке агента
  дал бы пересечение связей с Claude home, поэтому история идёт связью от процесса; это записано в «Итог».
- Без него: Flow говорил бы, что транскрипт есть только в Claude home.
- Требование: [Что происходит](../issues/01-topic-sessions.md#что-происходит), `sessions-SC`
- Риски и пробелы test-ов: история Codex читается коротким `codex app-server`, а не процессом Session; блок процесса
  на схеме стоит за агента Vendor-а вообще. Test этого не различает.

## 5. Источники Topic-а

Code: `src/renderer/guide/topics/sessions/topic.json:2-10` · key lines: 6, 7, 8, 9

```json
  "sources": [
    { "page": "docs/features/sessions.md", "sha": "0ca05c7a" },
    { "page": "docs/features/transcripts-and-usage.md", "sha": "0ca05c7a" },
    { "page": "docs/features/work-track.md", "sha": "0ca05c7a" },
    { "page": "docs/features/mcp-servers.md", "sha": "0ca05c7a" },
    { "page": "docs/features/claude-memory.md", "sha": "0ca05c7a" },
    { "page": "docs/features/limits-ledger.md", "sha": "0ca05c7a" },
    { "page": "docs/features/project-panel.md", "sha": "0ca05c7a" }
  ],
```

- Что делает: семь страниц, каждая с sha базы PR-а; `node scripts/guide-lag.mjs` больше не называет `sessions`.
- Почему здесь: решение 1 Orchestrator-а в spec Epic-а — Topic называет каждую страницу-источник с commit-ом, на
  котором сверен.
- Без него: страницы `mcp-servers.md`, `claude-memory.md`, `limits-ledger.md` и `project-panel.md` остались бы без
  Topic-а, а отставание Topic-а — видным в `guide-lag`.
- Требование: [Решения Orchestrator-а](../spec.md#решения-orchestrator-а), пункт 1
- Риски и пробелы test-ов: `test/unit/guide-content.test.tsx` проверяет, что страница есть и sha похож на sha;
  что текст правда сверен на этом commit-е, проверяет только reviewer.

## 6. Что сознательно не меняли

- `src/shared/guide/registry.ts` и ключи палитры: их смотрит Ticket 23.
- `scene-colours.ts`, `content.ts`, `topics/map-of-worfy/`: общие файлы Epic-а.
- Лист проверки длинной вставки и подробности Masking — Topic `masking` (Ticket 15); «Where the Limits went» —
  Topic `run-history` (Ticket 20).

## 7. Как проверено

- Все десять guide test-файлов (`node scripts/vitest-electron.mjs …`), `pnpm typecheck`, `pnpm lint` — exit 0;
  `node scripts/guide-lag.mjs` — exit 0, строки `sessions` нет.
- Мутанты, оба красные в `test/unit/guide-content.test.tsx`: без `codexNode` в `ru.json` и без
  `src/main/quit-grace.ts` в `files` у `topic.json`.

## Проверить себя

1. Почему у связи из процесса в Claude home подпись «Claude Code writes the file», а не просто «writes the file»?
   - Ответ: блок процесса теперь стоит за обоих Vendor-ов, а Codex хранит threads не в Claude home.
   - Строки: `src/renderer/guide/topics/sessions/Scene.tsx:41`
2. Откуда схема берёт read-only Node для Codex thread, начатого в терминале?
   - Ответ: из блока Codex threads, которые worfy спрашивает у Codex; терминал пишет туда, блок ведёт в Node.
   - Строки: `src/renderer/guide/topics/sessions/Scene.tsx:44-47`
