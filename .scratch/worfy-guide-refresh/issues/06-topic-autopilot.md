# 06 — Topic Autopilot: рестарт, отсчёт, Run mode, Orchestrator modes и Auto-approval

Type: task
Status: done 2026-12-15T19:41Z
PR: #3100
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секции `canvas` (Topic `autopilot`) и `projects-uncovered`; находки `autopilot-*`, `page-run-planning`, `page-orchestrator-modes`, `page-auto-approval` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `autopilot` (`src/renderer/guide/topics/autopilot/`) сверен с `autopilot.md`, `autopilot-faults.md` и
`autopilot-chat.md` на `cb75f5a9`. С тех пор у них 17, 16 и 2 commit-а. Слов restart, quit и resume в `en.json` нет
вообще.

**Что Topic говорит неверно.**

- `autopilot-S1`. Шаг 2 схемы: «its permission requests and questions are refused». Отказ остаётся
  (`autopilot.md:188-189`), но режим Auto-approval Project-а (Off, Shadow, On) меняет судьбу запроса на разрешение
  (`autopilot.md:191`).

**Чего в Topic-е нет (high).**

- `autopilot-H1`. Рестарт приложения: выход ставит run на паузу, а не останавливает; при старте run продолжается сам в
  том же журнале. Если разрыв был больше часа назад или run уже продолжался дважды за час — строка
  `cut off by restart · 14:05` с Resume и Discard (`autopilot-faults.md:163-198`).
- `autopilot-H2`. Отсчёт над полем чата после ошибки API: `API error 529 (overloaded) · retry 2 of 5 in 4:12` с
  Retry now и Cancel (`autopilot-faults.md:37-70`); ожидание Limits (`autopilot-faults.md:10`).

**Чего нет (med).**

- `autopilot-M1`. Очередь Epic-ов во время run: Add to queue в меню ⋯ рамки Epic-а (`autopilot.md:152`); Epic
  пропускается с `waits-owner`, строка `Epic 3/3: billing · stopped: waits for owner` (`:135-142`); Start anyway при
  «Runs elsewhere» (`:54-57`).
- `autopilot-M2`. Строка статуса и чипы run: `Wave 2 · running`, `waiting for limits · resumes 14:20`,
  `outside start window · resumes 23:00` (`autopilot.md:110-121`).
- `autopilot-M3`. Что run оставляет владельцу: Resume Ask в Needs you панели Project-а с Resume или Discard,
  «Start again…», Dismiss, «Checked, include» для Ticket-а с unknown side effects (`autopilot.md:125-128`,
  `autopilot-faults.md:207`).
- `autopilot-M4`. Run mode (Fastest, Budget-aware, Start window) есть только в limits и files, в summary его нет
  (`autopilot.md:28`, `:252-254`).

**Страницы без Topic-а, которые идут сюда.**

- `page-run-planning`. Три Run mode (`run-planning.md:11-22`); окно Start Autopilot с выбором режима
  (`run-planning.md:27`); Start window (`:50-56`); Epic forecast перед run (`:118-128`).
- `page-orchestrator-modes`. Кнопка «Modes» под полем Orchestrator-а: Eco mode, Auto-approval, Auto-continue
  (`orchestrator-modes.md:1-8`, `:14`, `:28`, `:40`, `:57`); отсчёт в чате после ошибки API или Limits (`:107`).
- `page-auto-approval`. Off отказывает, как Session без человека; Shadow только пишет в журнал, что сделал бы; On
  следует policy: разрешить, отказать с подсказкой, отложить для владельца; решения — в журнале
  (`auto-approval.md:1-5`, `:11`, `:55`).

**Схема.** Схема не показывает run, который переживает рестарт. Блок или стрелка «Journal → checkpoint» —
по желанию автора.

## Что делаем

1. **Простой уровень.** Summary: Run mode и очередь Epic-ов. Шаги: окно Start Autopilot (Run mode, очередь, Epic
   forecast); Modes (Eco mode, Auto-approval, Auto-continue); рестарт и `cut off by restart`; отсчёт после ошибки API
   и Limits; что run оставляет в Needs you.
2. **Under the hood.** Auto-approval: Off, Shadow, On, policy и журнал; строка статуса и её чипы; журнал как
   checkpoint run-а; правила продолжения после рестарта.
3. **Scene** — шаг 2 по `autopilot-S1`; блок рестарта — по желанию. Flow — если меняется поток.
   `test/unit/guide-autopilot.test.tsx` требует одну группу цвета для блока с одним названием на обеих схемах.
4. **`topic.json`.** Источники `autopilot.md`, `autopilot-faults.md`, `autopilot-chat.md`, `run-planning.md`,
   `orchestrator-modes.md`, `auto-approval.md` — sha базы PR-а.
5. Ссылку на будущий Topic `run-history` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med` и `page` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/06: Topic Autopilot covers restart, countdown, Run mode, Modes and Auto-approval · - - · efe41f06e75f28af12b0cf78141bc6f319ce2032
- [ ] `topic.json` называет шесть страниц с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `autopilot`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no autopilot line · mac - · efe41f06e75f28af12b0cf78141bc6f319ce2032
  - evidence: test-run pass · round 2: `node scripts/guide-lag.mjs` exit 0, no autopilot line · mac - · c71c0617160a024aea6be01fb48313bc75f65b47
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx test/unit/guide.test.tsx` exit 0 · mac - · efe41f06e75f28af12b0cf78141bc6f319ce2032
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-*.test.ts* test/unit/map-of-worfy-svg.test.tsx` exit 0 (11 files, 207 tests), `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · efe41f06e75f28af12b0cf78141bc6f319ce2032
  - evidence: test-run pass · round 2: `node scripts/vitest-electron.mjs test/unit/guide-*.test.ts* test/unit/map-of-worfy-svg.test.tsx` exit 0 (11 files, 211 tests), `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · c71c0617160a024aea6be01fb48313bc75f65b47
- [ ] (вручную) Снимки Topic-а Autopilot: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Autopilot.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/autopilot/`

## Итог

Topic `autopilot` (`src/renderer/guide/topics/autopilot/`) сверен с шестью страницами. `topic.json` называет каждую с
последним commit-ом страницы на origin/main: `autopilot.md` 36c5b5da, `autopilot-faults.md` 139c3eab,
`autopilot-chat.md` 005b7d52, `run-planning.md` 6ae7deb2, `orchestrator-modes.md` 2d76c3e5, `auto-approval.md`
196d903b. `node scripts/guide-lag.mjs` — exit 0, строки `autopilot` нет (22 behind, все — других Topic-ов).

Схема (`Scene.tsx`, `spec.ts`): `viewBox` 1056×520, 11 блоков, 10 связей, 7 шагов (было 5). Новое (в виде после
раунда 2):
- блок Modes прямо под Node Orchestrator-а, без связи: кнопка стоит под его полем ввода, положение означает
  принадлежность; группа `harness`, как у Orchestrator-а; ведёт на Full page `orchestrator-modes.md` (Topic-а нет);
- блок Needs you справа вверху от Autopilot, группа `project` (панель Project-а), связь «leaves to you»; ведёт на
  Full page `project-panel.md`;
- обратная связь Journal → Autopilot «read back at start» — по желанию автора из «Схема»: журнал как checkpoint.

Поток (`Flow.tsx`, 1040×510): блок Approval policy (`policy.ts`, группа `workflow` — код worfy в Run-е, как run,
cycle и launcher) под Session, связи «permission request» и «decision»; связь Journal → Run «read back»; шаги 5 и 6. Новой группы цвета нет; `scene-colours.ts`, `content.ts`, `registry.ts` не тронуты (ключи
палитры прежние).

**Находки map.md.** Покрыты все `stale`, `high`, `med` и `page`:

| Находка | Где в Topic-е |
|---|---|
| `autopilot-S1` | шаг 2, summary, Under the hood (Auto-approval), поток, шаг 5 |
| `autopilot-H1` | шаг 6, Under the hood (checkpoint), limits (правило часа, 60 секунд выхода), summary |
| `autopilot-H2` | шаг 5 (строка отсчёта), Under the hood (Modes), limits (5 повторов, Cancel) |
| `autopilot-M1` | summary (Add to queue), шаг 4 (Epic только с Ticket-ами владельца), строка статуса и плашки в Under the hood, limits (Start anyway, Add to queue в конце Wave) |
| `autopilot-M2` | Under the hood, абзац строки статуса |
| `autopilot-M3` | шаг 7, блок Needs you |
| `autopilot-M4` | summary, шаг 1 |
| `page-run-planning` | summary, шаг 1, шаг 5, Under the hood (Run mode, Start window 23:00–07:00, Epic forecast) |
| `page-orchestrator-modes` | блок Modes, шаги 2 и 5, Under the hood (Modes, Auto-continue) |
| `page-auto-approval` | шаг 2, Under the hood (Off, Shadow, On, policy, park, журнал, строка в чате), поток, limits |

Low не взяты: `autopilot-L1` (проверка hooks на Codex), `autopilot-L2` (блок Guard в Run history — Topic `run-history`,
Ticket 20), `autopilot-L3` (Ticket-ы после Force stop). Ссылку на Topic `run-history` ставит Ticket 23.

**Утверждения и их источники.** a = `autopilot.md`, f = `autopilot-faults.md`, c = `autopilot-chat.md`,
rp = `run-planning.md`, om = `orchestrator-modes.md`, aa = `auto-approval.md`, pp = `project-panel.md` (все в
`docs/features/`). UTH — Under the hood.

| Что в тексте или на схеме | Источник |
|---|---|
| Summary: окно Start Autopilot с Epic forecast и Run mode Fastest, Budget-aware, Start window | a:23-30, rp:24-28, rp:120-122 |
| Summary: Run all accepted — то же окно над очередью принятых Epic-ов | a:34-38 |
| Summary: Add to queue в ⋯ ставит Epic в конец очереди во время Run-а | a:152-153 |
| Summary: старт из чата командой и просьбой словами | c:12-14, c:47-55 |
| Summary: Start now не ждёт; вопросы отклоняются; Auto-approval решает запрос разрешения | a:74-76, a:188-193 |
| Summary: выход приостанавливает Run, при старте он обычно продолжается; новый Run сам не начинается | f:109, f:165, f:186-188, a:91 |
| Шаг 1: окно — Ticket-ы и Wave-ы, forecast против бюджета, Run mode | a:24-30 |
| Шаг 2, блок Modes: Off отклоняет, Shadow отклоняет и пишет, On — по policy; кнопка под полем ввода | om:3-4, om:16, om:54-55, aa:18-22 |
| Шаг 4: Epic со всеми done или только с Ticket-ами владельца уступает следующему; иначе остановка | a:131-138 |
| Шаг 5: Run mode перед Wave; сброс плюс 2 минуты; 5 повторов; строка отсчёта с Retry now и Cancel | a:254-256, f:12-13, f:39-42, f:54-56, f:67-70, om:109-112 |
| Шаг 6, связь «read back at start»: журнал — checkpoint; выход приостанавливает; продолжение в том же журнале; `cut off by restart · 14:05` с Resume и Discard | f:109, f:134-135, f:165, f:186-190, a:121 |
| Шаг 7, блок Needs you: Resume и Discard; сбой с причиной, Start again…, Dismiss; Checked, include; остановленный человеком Run Ask не даёт | a:125-128, pp:151-156 |
| UTH: Run mode задан при старте, только перед Wave; Fastest, Budget-aware, Start window 23:00–07:00; forecast ничего не останавливает | rp:13-22, rp:40-41, rp:120-122 |
| UTH: строки статуса и плашки очереди | a:104-123, a:145-149 |
| UTH: Eco mode — Sonnet с effort medium в Profile; Auto-continue: 500–504, 529, соединение; 1, 5, 15, 30, 60 минут; ручной ход ждёт Limits; в Run-е — ожидание дольше 24 часов; не шлёт сообщение и команду Wave повторно | om:30, om:59-62, om:66-69, om:73-80, f:17-18 |
| UTH: Auto-approval в `app-settings.json`, читается при каждом запросе; Off, Shadow, On; корни allow; deny с подсказкой; park; hard deny; push никогда; Run history и строка в чате | aa:13-22, aa:26-48, aa:50-53, aa:59-71 |
| UTH: checkpoint по строкам журнала; run-suspended при выходе, Restart now, выключении; падение — тоже прерван; run-continued; ожидание до срока; номер Wave после прерванной; unknown side effects, только транскрипты Claude Code | f:109, f:134-143, f:165-182 |
| Поток: approval policy — чистая функция запроса и контекста, четыре ответа | `src/main/agent/auto-approve/policy.ts:1-5`, aa:24-48 |
| Поток: checkpoint читает Run по строкам | `src/shared/autopilot/checkpoint.ts:1-4`, f:124, f:167 |
| Limits: 10 Epic-ов; Add to queue в конце Wave; порядок не меняется; Start anyway | a:36, a:153-156, a:61-63 |
| Limits: не больше 5 повторов; не временная ошибка и вызов без результата — turn-error; Cancel | f:54-57, f:71-73 |
| Limits: park ждёт 60 минут; debugging port — Off | aa:68-69, aa:15-16, om:46-49 |
| Limits: выход ждёт 60 секунд, Quit now; правило часа; пока нет Resume или Discard, Run-ы Project-а не начинаются | f:114-119, f:186-190 |

Tokens автора: не известны (счётчик агенту не виден).

### Раунд 2

Review раунда 1 — REJECTED: на шаге 6 схемы подписи «records the run» и «read back at start» ложились одна на другую
(связи в 40 единицах). Что сделано:

- Связи к журналу на схеме разведены на ±70 от середины блока (140 единиц), в потоке — на −70 и +30; подписи стоят
  рядом.
- Новый test в `test/unit/guide-autopilot.test.tsx`. Он зажигает каждый шаг и каждый блок под указателем, на обеих
  схемах и обоих языках. Рамку подписи он строит, как LivingScene: 6.2 на знак плюс 14, высота 19, центр в середине
  кривой. Красный, если горящая подпись лежит на другой горящей подписи, на блоке или за краем схемы. До правки он
  нашёл 54 наложения. Кроме шага 6, это пары подписей в потоке, которые были и до этого PR: кнопка ↔ IPC, Run ↔ Cycle,
  Run → Journal и Keep-awake, «текст Run wave» поверх Launcher-а. Ещё он нашёл свои: «sends Run wave» и «starts in the
  background» на суженном Canvas, «leaves to you» в промежутке 80 единиц. Сейчас наложений 0. Мутанты: «read back at
  start» снова в 40 единицах — красный; «JSON lines» потока рядом с «read back» — красный.
- Схема: Canvas снова 600 в ширину (Orchestrator на x 392), колонка «NOT NODES» на x 680. Modes — блок, а не chip:
  chip у схемы — то, что нигде не хранится (`model.ts:12-13`), а настройки Modes хранятся (`orchestrator-modes.md:30`,
  `:42-43`). Needs you — на (880, 190), связь идёт вверх-вправо.
- Поток сдвинут на 20 вправо, нижний ряд опущен на 30. Пары кнопка ↔ IPC и Run ↔ Cycle разведены на ±60 и ±70,
  Session ↔ Approval policy — на ±50. Keep-awake получает связь снизу Run-а. Короче стали подписи: «JSON lines» /
  «строки JSON», «read back» / «перечитывается», «decision» / «решение», RU «Run wave».
- Абзац строки статуса в Under the hood короче. Он теперь говорит, что у Epic-а, который done, и у Epic-а, на котором
  идёт Run, плашки нет (`autopilot.md:149`). Summary EN сокращён примерно с 220 до 166 слов. Из него ушло ожидание
  занятого Orchestrator-а и Start now: это остаётся на странице.
- Ветка перенесена на origin/main 541566f1e. `guide-lag` по-прежнему не называет `autopilot`: страницы Topic-а с тех пор
  не менялись.
