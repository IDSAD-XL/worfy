# 20 — Новый Topic Run history: один run Autopilot на одной оси времени

Type: task
Status: done 2026-12-15T22:03Z
PR: #3126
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
  - evidence: commit pass · worfy-guide-refresh/20: result of the Topic Run history, claims and their sources · - - · 25aa39b68
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `run-history`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line names run-history · mac - · a742b0644c8332698586d317021a8ef779ac91e5
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · a742b0644c8332698586d317021a8ef779ac91e5
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx` exit 0 · mac - · a742b0644c8332698586d317021a8ef779ac91e5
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

## Итог

Topic `run-history` (`src/renderer/guide/topics/run-history/`): `Scene.tsx` (простой уровень, `viewBox` 900×450,
11 блоков, 11 связей, 6 шагов проигрывателя) и `Flow.tsx` (Under the hood: как main собирает ось времени, 976×520,
9 блоков, 12 связей, области RENDERER, MAIN PROCESS, WORKER THREAD, SOURCES), обе схемы в `spec.ts`, как у `terminal/`;
`en.json`, `ru.json`, `topic.json` и одна строка `registry.ts` перед `skeleton`. `topic.json` сверен с
`docs/features/flight-recorder.md` на `819c02e65` и `docs/features/limits-ledger.md` на `7607fb479` — последние
commit-ы страниц на origin/main; `node scripts/guide-lag.mjs` (exit 0) `run-history` не называет. Ветка начата от
ветки Ticket-а 25 (PR #3103) и после его merge перенесена на origin/main: блок Run history на Map of worfy теперь
открывает этот Topic.

Решено без владельца:

- Цвета — существующие группы `scene-colours.ts`: Autopilot, экран Run history и его части — `workflow`, как на Map;
  журнал Autopilot и Limits ledger — `machine` (журнал так же в Topic-е `autopilot`, Limits — на Map);
  transcript-ы и GitHub — `project`, как в Topic-ах `sessions` и `gate-and-github`; логи gate — `harness`, как gate.
  Новой группы не понадобилось.
- Ссылки: блок Autopilot ведёт в Topic `autopilot`, Transcript-ы — в `sessions`; Limits ledger — на Full page
  `limits-ledger.md` (Topic `sessions` на origin/main ledger ещё не описывает); остальные блоки только подсвечиваются.
- Ключи палитры `where the limits went`, `problems only`, `guard refused`, `run journal`: не равны словам команды
  «Open Run history» (`run history`, `autopilot runs`, `flight recorder`, `timeline`) и ничьим другим. Проверено
  временным test-ом через `rankItems(buildCommands(…))` (вне репозитория, в `test-results/`): каждый ключ находит
  первым Guide: Run history; по каждому слову и названию каждой команды первой остаётся команда, по всем пяти словам
  «Open Run history» — она сама.
- Подписи связей не перекрываются: для каждого шага и наведения на каждый блок обеих схем, в EN и RU, коробка
  каждой горящей подписи посчитана из `edgeShape` (`src/renderer/guide/scene/model.ts`) шириной 6.2 × символов + 14 и
  высотой 19 (`LivingScene.tsx:55`, `:316`). Проверено: подпись не пересекает другую горящую подпись, ни один блок,
  ни заголовок области и не выходит за `viewBox`; линии связей не проходят через чужие блоки; 110 коробок, 0
  пересечений.

Пункты «Что происходит»: все взяты. Открытие экрана — шаг 1; шапка — шаг 3 (run, его Wave-ы, как остановился,
Ticket-ы done) и `Guard · N refused` в шаге 6; сводка — шаг 3; Where the Limits went — шаг 5 и Under the hood; ось,
отметки `i` и строки `auto-approval` — шаги 3 и 6; фильтр и Problems only, панель деталей — шаг 4; блоки
Auto-approval и Guard — шаг 6 и Under the hood; живой run, GitHub — Under the hood и схема Flow; что хранится —
ограничения; Linked machine — ограничения. Не вошли подробности шапки (picker run-ов, `Epic filter`, Run mode и
прогноз, `Started by`, `Retries`) и вкладки Rounds со строкой Stage-ей: это уровень Full page, Topic называет экран
и его части.

Находки map.md: `page-flight-recorder` и `page-limits-ledger` («Where the Limits went») закрыты этим Topic-ом;
`autopilot-L2` (блок Guard в Run history) — шаг 6.

**Утверждения и их источники.** `f.md` = `docs/features/flight-recorder.md` на `819c02e65`, `l.md` =
`docs/features/limits-ledger.md` на `7607fb479`. «UTH» — Under the hood.

| Что на схеме или в тексте | Источник |
|---|---|
| Summary: один run Autopilot на одной оси; Wave-ы, Ticket-ы, Stage-и, агенты, CI run-ы, gate run-ы, повторы, ожидания, блоки; читает журнал и источники, своего не хранит | `f.md:3-5` |
| «Run history: in the Runs view; keeps no copy» | `f.md:6`, `:18`, `:276` |
| Шаг 1: встаёт на место Canvas; пять мест открытия, History — у строки статуса Epic-а, чей run остановлен; ⋯ справа от кнопки Autopilot | `f.md:15-34` |
| Связь «Open history» из Autopilot в Run history | `f.md:23-30`, `:446` |
| Журнал «the frame of every run», связи «writes», «the frame» | `f.md:280`, `:314` |
| Transcript-ы «agents and Orchestrator turns», связь «agents, turns» | `f.md:308-309` |
| GitHub «PRs, CI runs, merges»; только у Project-а, чьи Ticket-ы заканчиваются PR; иначе файл отметок и git | `f.md:269-272`, `:310`, `:312` |
| Логи gate «each gate run, 31 days» | `f.md:283`, `:311` |
| Шаг 2: шага, о котором молчат источники, на оси нет | `f.md:169` |
| Шаг 3: шапка — run, Wave-ы, как остановился, Ticket-ы done; сводка — по Stage-ам, работе, ожиданиям | `f.md:49-66`, `:79-87` |
| Шаг 3: дорожки Waits и Orchestrator, отметка `i` — отказанный диалог или вмешательство человека; дерево Run → Wave → Ticket → Stage → работа | `f.md:127-146` |
| Шаг 4: фильтр (Ticket, агент, PR, слово причины), Problems only (сбои, повторы, блоки, ожидания); клик открывает панель Overview, Links, Source | `f.md:175-183`, `:190-218` |
| Шаг 5: доля 7-дневного окна, оценка по tokens с `≈` рядом с фактической долей журнала; вкладки; связь «≈ share of the week»; Limits ledger «tokens of this Machine» | `f.md:91-111`, `l.md:3-5`, `:18`, `:28` |
| Шаг 6: блок Auto-approval у run-а с решениями; `Guard · N refused` в шапке и блок Guard, когда guard hook отказал; ответ политики — строка `auto-approval`, не отказанный диалог, без отметки; связь «journal lines» | `f.md:143-145`, `:222-240` |
| UTH-текст 1: вид, а не хранилище; нет индекса span-ов; id run-а связывает источники; PR и commit-ы по ветке и sha; Stage считается на каждом событии по правилам доски Pipeline | `f.md:298-301`, `:350-353`, `docs/features/workflow.md:363` |
| UTH-текст 2: живой run — проверка каждые 5 с, пересчёт только при росте; GitHub не чаще раза в минуту; экран получает изменения `runs.patched` | `f.md:258-260`, `:364-366`, `:377`, `src/main/flight-recorder/service.ts:68` |
| UTH-текст 3: строки `auto-approval` и `guard-deny` журнала; run копирует отказы из лога guard-а своей Session, у чужой Session лога нет; ledger — tokens по ценам API, доля по текущему 7-дневному окну, ничего не хранит | `f.md:230-232`, `:240`, `:250-254`, `l.md:99-101`, `:110-121` |
| UTH-схема: RunHistoryView, `runs.open`, `runs.patched` | `f.md:414`, `:435`, `:443-444`, `src/shared/ipc/runs.ts:279`, `:291` |
| UTH-схема: FlightRecorder «runs, live recompute, Retry»; журнал «in the data folder», «reads, then tails»; логи gate «under the Harness home», «each record once»; GitHub «the Profile's account», «gh, once a minute» | `f.md:399`, `:372`, `:407-408`, `:437-438`, `:269`, `src/main/flight-recorder/service.ts:1-5`, `:22-26` |
| UTH-схема: worker индекса transcript-ов строит ось и сводку из фактов сервиса, читает только новые строки живого run-а; связи «the facts», «timeline», «new lines»; Codex — в main process | `f.md:368-381`, `:401`, `src/main/flight-recorder/run-timelines.ts:1-4` |
| UTH-схема: LimitsBlock → `ledger.read` → LedgerService «what only main reads» → вопрос worker-у, обратно вид | `f.md:424`, `:441-442`, `l.md:163`, `:178`, `:190-196`, `src/shared/ipc/ledger.ts:132` |
| Ограничение 1: transcript-ы 30 дней по умолчанию, записи gate — 31 день, журнал не чистится | `f.md:280-283` |
| Ограничение 2: нет оценки при неделе меньше 5 %; run на Codex — tokens без доли | `l.md:33-35`, `:73-76`, `f.md:101-104` |
| Ограничение 3: оценка не видит другие Machine, claude.ai, Live summary, Terminal AI; Not counted — разность, видна, только когда учтена каждая Wave | `f.md:98-100`, `l.md:81-89` |
| Ограничение 4: Linked machine при включённом «Linked machines can work with my Projects», хватает чтения, Open in Sequence без хода | `f.md:291-294` |

Проверки: все guide unit test-ы и test-ы модулей, которые импортируют реестр (14 файлов, 290 test-ов) — exit 0;
`pnpm typecheck`, `pnpm lint` — exit 0. Мутанты (каждый — красный): строка реестра убрана → `guide-content.test.tsx`
«each registry entry has a folder…»; ключ `step6` в `ru.json` переименован → «every string has its English and its
Russian version»; путь файла в `underTheHood.files` изменён → «Under the hood describes exactly the files topic.json
names». Снимки — пункт вручную, агент их не снимал. Tokens автора не известны.
