# Code story — worfy-guide-refresh 10: Topic Cards: Pinned Card, картинка Card, инструменты Codex по HTTP

Kind: pr · Epic: worfy-guide-refresh · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Topic `cards` был сверен со страницей `docs/features/cards.md` на `ee30655f`. С тех пор у страницы 8 commit-ов, и
Topic молчал о трёх функциях: вкладка Pinned Card в панели Project-а, картинка Card в плитке Results и Library, и
путь Codex до инструментов Canvas MCP по HTTP. Схема Under the hood знала только Claude Code.

- Требование: [Что происходит](../issues/10-topic-cards.md#что-происходит)

## 2. Scene: вкладка Pinned Card вне Canvas

Code: `src/renderer/guide/topics/cards/spec.ts:58-60` · key lines: 60

```ts
    { from: 'card', to: 'orchestrator', label: 'orAsk', fromShift: 12 },
    // Pin: down out of the Card's bottom, right of worfy.data, into the tab's left side.
    { from: 'card', to: 'pinned', label: 'pin', fromSide: 'bottom', toSide: 'left', fromShift: 40 },
```

- Что делает: стрелка «Pin: the same Card, live» от Card к блоку `pinned`. Блок стоит справа внизу под подписью
  «PROJECT PANEL» (`spec.ts:31`, `spec.ts:44`), вне рамки Canvas: вкладка — часть панели, а не Node. Пятый шаг плеера
  (`spec.ts:67`) зажигает Card и вкладку и говорит, где Pin и что окно Linked machine ничего не закрепляет.
- Почему здесь: Ticket называет папку `src/renderer/guide/topics/cards/`; пункт 1 «Что делаем» — шаг о Pinned Card.
  Группа Tools — как у самой Card: spec Epic-а велит брать существующую группу (решение 5).
- Без него: простой уровень Topic-а не говорил бы, что Card можно держать вкладкой панели (`cards-M1`).
- Требование: [Что делаем](../issues/10-topic-cards.md#что-делаем), пункт 1
- Риски и пробелы test-ов: раскладку (стрелка мимо блока `data`, подписи шагов не перекрываются) проверил скрипт вне
  репозитория по `edgeShape`; unit test-а на геометрию схемы нет, снимки — ручной пункт.

## 3. Flow: второй путь до Canvas MCP — Codex по HTTP

Code: `src/renderer/guide/topics/cards/spec.ts:88-103` · key lines: 89, 95, 102, 103

```ts
    // The main process: the HTTP endpoint for Codex above the Canvas MCP server it serves.
    { id: 'http', x: 516, y: 44, group: 'machine' },
    { id: 'server', x: 516, y: 170, group: 'agents' },
    { id: 'store', x: 516, y: 296, group: 'machine' },
    { id: 'protocol', x: 516, y: 422, group: 'machine' },
    { id: 'api', x: 516, y: 548, group: 'machine' },
    // Codex, Claude Code, and the Project data folder under them.
    { id: 'codex', x: 766, y: 44, group: 'agents' },
    { id: 'session', x: 766, y: 170, group: 'agents' },
    { id: 'files', x: 766, y: 296, group: 'machine' },
    { id: 'data', x: 766, y: 548, group: 'machine' },
  ],
  edges: [
    // Codex reaches the same tools over HTTP, with the token of its process.
    { from: 'codex', to: 'http', label: 'overHttp' },
    { from: 'http', to: 'server', label: 'sameTools' },
```

- Что делает: новый верхний ряд — Codex и `http-server.ts`; Codex → `http-server.ts` «HTTP, token»,
  `http-server.ts` → `canvas-server.ts` «the same tools». Остальная схема сдвинута на ряд вниз (высота 496 → 622), и
  стрелки между старыми блоками остались прежними. Новый шаг 2 рассказывает путь Codex: 127.0.0.1, свой token на
  процесс из `WORFY_MCP_TOKEN`, отказ запросу без token-а и запросу web-страницы (`cards.md:275-278`).
- Почему здесь: пункт 3 «Что делаем» требует второй путь до `worfy-canvas` на Flow.
- Без него: схема говорила бы, что инструменты Canvas MCP есть только у Claude Code (`cards-M3`).
- Требование: [Что делаем](../issues/10-topic-cards.md#что-делаем), пункт 3
- Риски и пробелы test-ов: стрелки Codex → `cards/<id>/` нет — петля справа вышла бы за viewBox; то, что Codex тоже
  пишет файлы и становится последним автором, говорит только текст Under the hood.

## 4. Under the hood: Codex и картинка Card

Code: `src/renderer/guide/topics/cards/en.json:101-103` · key lines: 101, 102, 103

```json
      "A Session becomes a Card's last editor, the first choice for worfy.ask, by writing a file into the Card's folder: a Write, Edit, MultiEdit or NotebookEdit call of Claude Code, or a file change of Codex. A write through a shell command, by either agent, does not count, and neither does what the agent says about itself.",
      "worfy adds 127.0.0.1 and localhost to the NO_PROXY of a Codex process, so a proxy the user set does not catch its calls.",
      "A Card is a Result of its Project: its tile in the Project panel and in the Library shows a picture of it. worfy takes the picture from a temporary page of the Card at the size of its Node, and again when the Card's files or data, or worfy's theme, change. That page has no network, data.set writes nothing there, and ask answers \"canceled\". The pictures are kept in the Project's data folder."
```

- Что делает: три абзаца Under the hood, тот же текст — в `ru.json`. Последний автор назван, как на странице: вызовы
  Write, Edit, MultiEdit, NotebookEdit у Claude Code (`cards.md:221-222`) и событие `fileChange` у Codex
  (`src/main/vendors/codex/mcp.ts:16`, `:385`). Путь Codex по HTTP с token-ом рассказывают шаг 2 схемы и подпись
  `http-server.ts`, поэтому в тексте осталась только фраза о NO_PROXY. Каждое утверждение сверено со строками
  `cards.md:63-67` и `cards.md:275-281`; таблица «утверждение — источник» — в «Итог» Ticket-а. Таблица файлов Topic-а
  и `topic.json` получили `http-server.ts`, `card-pictures.ts` и `PinnedCardTab.tsx`; `topic.json` называет страницу
  с sha базы PR-а `0ca05c7a`.
- Почему здесь: пункт 2 «Что делаем» — картинка Card и MCP-инструменты Codex в Under the hood.
- Без него: находки `cards-M2` и `cards-M3` остались бы без текста, а `guide-lag` продолжал бы называть `cards`.
- Требование: [Что делаем](../issues/10-topic-cards.md#что-делаем), пункты 2 и 4
- Риски и пробелы test-ов: test-ы проверяют, что строки есть в обоих языках и файлы таблицы существуют; что текст
  совпадает со страницей, проверяет только reviewer.

## 5. Как проверено

- `node scripts/vitest-electron.mjs` на 10 файлах `test/unit/guide-*.test.ts(x)` — exit 0, 196 test-ов.
- `node scripts/guide-lag.mjs` — exit 0, строки `cards` нет.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
- Два mutant-а: без `pinnedNote` в `ru.json` и без `http-server.ts` в `topic.json` — оба красные в
  `test/unit/guide-content.test.tsx`.

## Проверить себя

1. Почему блок Pinned Card стоит вне рамки Canvas, а не рядом с Card внутри неё?
   - Ответ: вкладка Pinned Card — часть панели Project-а, а не Node; на схемах Guide положение означает
     принадлежность, поэтому блок стоит под подписью PROJECT PANEL.
   - Строки: `src/renderer/guide/topics/cards/spec.ts:58-60`
2. Через какой блок main Codex доходит до тех же инструментов, что Claude Code, и чем этот путь отличается?
   - Ответ: через `http-server.ts`: Codex идёт по HTTP на 127.0.0.1 с token-ом своего процесса, а Claude Code вызывает
     `canvas-server.ts` прямо в процессе приложения.
   - Строки: `src/renderer/guide/topics/cards/spec.ts:88-103`
3. Чего не может страница, с которой снимают картинку Card, по сравнению с Card на Canvas?
   - Ответ: у неё нет сети, `data.set` ничего не пишет, `ask` сразу отвечает «canceled».
   - Строки: `src/renderer/guide/topics/cards/en.json:101-103`
