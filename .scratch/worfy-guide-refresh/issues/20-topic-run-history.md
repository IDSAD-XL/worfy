# 20 — Новый Topic Run history: один run Autopilot на одной оси времени

Type: task
Status: claimed 2026-12-15T19:25Z
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `window` («uncovered: flight-recorder.md»); находки `page-flight-recorder`, `page-limits-ledger` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`flight-recorder.md` (486 строк) — экран Run history вида Runs: что произошло за один run Autopilot на одной оси
времени — Wave-ы, Ticket-ы, Stage-и, агенты, CI run-ы, gate run-ы, повторы, ожидания и блоки, а над ними — куда ушло
больше всего времени. Читает журнал run-а и источники, которые уже держат детали, своего не хранит
(`flight-recorder.md:3-8`). Только Under the hood Topic-а `workflow` называет Flight Recorder; `autopilot` — нет.

Что на странице (строки на базовом commit-е):

- Открытие экрана (`flight-recorder.md:13`), шапка (`:47`), сводка (`:77`).
- «Where the Limits went» (`flight-recorder.md:89`; `limits-ledger.md:18`): оценка run-а рядом с долей из журнала,
  «Not counted», вкладки Tickets, Roles, Rounds, Models, Cache losses.
- Ось времени (`flight-recorder.md:117`): отметки отказов и вмешательств человека, строки `auto-approval`
  (`:143-144`).
- Фильтр и «Problems only» (`flight-recorder.md:173`), панель деталей (`:188`), блок Auto-approval (`:220`), блок Guard
  `Guard · N refused` (`:236-238`), живой run (`:256`), GitHub (`:267`), что хранится и сколько (`:274`), Linked machine
  (`:289`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/run-history/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'run-history', title: 'Run history', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`). Есть команда палитры «Open Run history»: ключ не равен слову команды и не
   отнимает у неё первое место.
3. **Простой уровень.** Где открыть (вид Runs, меню ⋯ кнопки Autopilot); ось времени; фильтр и «Problems only»; панель
   деталей; «Where the Limits went».
4. **Under the hood.** Своих данных нет — только журнал и существующие источники; блоки Auto-approval и Guard; живой
   run; что хранится и сколько; оценка Limits из токенов (Limits ledger).
5. **Scene** — журнал и источники → Run history → ось, блоки, панель деталей. **Flow** — сборка оси в main. Цвета —
   существующие группы; Autopilot — группа `workflow`, как на Map.
6. **`topic.json`.** Источники `flight-recorder.md`, `limits-ledger.md` — sha базы PR-а; `files` — из раздела
   «Modules» (`flight-recorder.md:387`).
7. Блок Map от Ticket-а 25 уже называет `run-history`. Ссылки — только на Topic-и с origin/main (`autopilot`,
   `workflow`, `sessions`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат `flight-recorder.md` и `limits-ledger.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `run-history`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Run history: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Run history.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/run-history/`
- `src/shared/guide/registry.ts`
