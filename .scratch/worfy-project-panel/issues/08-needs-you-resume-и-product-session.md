# 08: Needs you — Resume и Product Session: Run, Session, side effects, Schedule

Type: task
Status: done 2026-12-05T16:39Z
PR: #2678
Branch: worfy-project-panel/08
Blocked by: 07
Source: [spec.md](../spec.md), «Ticket-ы», 08 и строка под списком («Старт ждёт Ticket 8»); «Решено советником»
(«Просьбы» — строки Resume, Review от Schedule, Answer от Product Session; «Какие остановки Run-а дают Resume»; «Product
Session ждёт»; «Schedule»); решения владельца Q44, Q51, Q52; истории 19–23, 25, 26, 27; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Resume и Discard прерванного перезапуском Run-а есть только на Canvas, в строке Autopilot-а
  (`src/renderer/canvas/actions/AutopilotAction.tsx:525-536`). Если окно откроется на разговоре раньше этого Ticket-а,
  владелец их не увидит — поэтому старт окна (Ticket 11) ждёт этот Ticket.
- Снимок остановки Run-а в памяти не переживает перезапуск worfy (`src/main/autopilot/run.ts:1235`); причина берётся из
  journal-а Run-а.
- Ticket с «unknown side effects» Run оставляет владельцу (`src/main/autopilot/held-tickets.ts`).
- Session, прерванная перезапуском, — `src/main/agent/continuity.ts`.

## Что строить

Просьбы раздела Needs you по таблице spec-а:

1. **Resume — Run, прерванный перезапуском**: чем прерван и когда, Resume, Discard; ответ — существующие
   `autopilot.resume` и `autopilot.discard`.
2. **Resume — Run кончился сбоем** (исход `failed`, Ticket 02): причина словами из journal-а, «Start again…» (окно Start
   Autopilot), Dismiss (запись hub-а, Ticket 04). Остановленный владельцем Run просьбы не даёт.
3. **Resume — Session в `error`**: текст ошибки, поле «продолжить»; следующее сообщение продолжает разговор.
4. **Resume — Session, прерванная перезапуском**: почему worfy не продолжил сам, Continue.
5. **Resume — Ticket с «unknown side effects»**: вызовы без результата, «Checked, include» — существующий include
   Autopilot-а.
6. **Resume — Schedule на паузе после трёх ошибок**: последняя ошибка, Resume, ведёт в вид Schedules. **Review —
   Schedule ждёт Accept**: что поменялось, Review and Accept. До item-ов `schedule` ядра внимания (`worfy-schedules` 05,
   06) — из списка Schedules.
7. **Answer — Product Session кончила ход и ждёт** (правило Ticket-а 02): тема, первые строки её последнего сообщения,
   Open Session; уходит с сообщением владельца или архивом Node-а.

## Где в коде

- `src/renderer/project-panel/` (новая папка Ticket-а 03) — строки Resume и Product Session в Needs you
- `src/renderer/canvas/actions/AutopilotAction.tsx` — нынешние Resume и Discard
- `src/main/ipc/autopilot.ts`, `src/main/autopilot/run.ts`, `src/main/autopilot/journal.ts`,
  `src/main/autopilot/held-tickets.ts`
- `src/shared/flight-recorder/from-journal.ts` — причина остановки словами
- `src/main/agent/continuity.ts` — Session, прерванная перезапуском
- `src/main/schedules/store.ts`, `src/renderer/schedules/SchedulesView.tsx`
- `src/renderer/session/product-session.ts`, `src/main/product/topic.ts`
- `test/unit/project-panel-resume.test.tsx` (новый)

## Готово, когда

- [ ] Component test: прерванный перезапуском Run — Resume и Discard из панели вызывают те же каналы, что строка на
      Canvas.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-resume.test.tsx` exit 0 · mac - · faa60a9efe5c1bf91e3eec904aaf66f4926b3be7
  - evidence: review pass · PR #2678 · - - · 0af2f074fc9e64f4cebe774263d6b36a22db7219
- [ ] Component test: Run со сбоем — причина словами, «Start again…» открывает окно Start Autopilot, Dismiss убирает
      просьбу и переживает перезапуск; Stop владельцем просьбы не даёт.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-resume.test.tsx test/contract/asks-hub.test.ts` exit 0 · mac - · faa60a9efe5c1bf91e3eec904aaf66f4926b3be7
  - evidence: review pass · PR #2678 · - - · 0af2f074fc9e64f4cebe774263d6b36a22db7219
- [ ] Component test: Session в `error` и Session, прерванная перезапуском, — сообщение или Continue уходят в эту
      Session.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-resume.test.tsx test/contract/asks-hub.test.ts` exit 0 · mac - · faa60a9efe5c1bf91e3eec904aaf66f4926b3be7
  - evidence: review pass · PR #2678 · - - · 0af2f074fc9e64f4cebe774263d6b36a22db7219
- [ ] Component test: «Checked, include» у Ticket-а с «unknown side effects» возвращает его в Run.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-resume.test.tsx` exit 0 · mac - · faa60a9efe5c1bf91e3eec904aaf66f4926b3be7
  - evidence: review pass · PR #2678 · - - · 0af2f074fc9e64f4cebe774263d6b36a22db7219
- [ ] Component test: Schedule на паузе после трёх ошибок и Schedule, ждущий Accept, ведут в вид Schedules.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-resume.test.tsx` exit 0 · mac - · faa60a9efe5c1bf91e3eec904aaf66f4926b3be7
  - evidence: review pass · PR #2678 · - - · 0af2f074fc9e64f4cebe774263d6b36a22db7219
- [ ] Component test: Product Session, которая ждёт владельца, — просьба Answer; пока работает её Subagent — просьбы
      нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-resume.test.tsx test/contract/asks-hub.test.ts` exit 0 · mac - · faa60a9efe5c1bf91e3eec904aaf66f4926b3be7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts test/unit/project-panel-resume.test.tsx` exit 0 · mac - · 8eed9ee0a803d8b09ec0b7c455df339895d4c66f
  - evidence: review pass · PR #2678 · - - · 0af2f074fc9e64f4cebe774263d6b36a22db7219
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47535793209/job/145727089843 · ci - · 0af2f074fc9e64f4cebe774263d6b36a22db7219

## Итог

Красные test-ы первыми: новый `test/unit/project-panel-resume.test.tsx` против `NeedsYou.tsx` из origin/main — 11 из 15
красные (у просьб Resume не было своих действий); четыре зелёных и до правки (Stop владельцем, строка Review у Schedule,
строка Answer у Product Session и её отсутствие при работающем Subagent-е — это правила Ticket-а 02 и строки Ticket-а 07).
Три новых case-а в `test/contract/asks-hub.test.ts` против `sources.ts` и обоих `asks.ts` из origin/main — красные
(канала `asks.dismissRun` нет, Session, прерванная перезапуском, и Product Session просьб не дают); потом 24 из 24 и 15 из
15 зелёные. Локально `pnpm typecheck` и eslint изменённых файлов — exit 0, test-ы 25 файлов затронутых модулей (панель,
hub просьб, `app-node-sessions`, `link-access`, Unknown side effects, бюджет main-потока) — exit 0 (794 test-а); весь
`pnpm test` и gate fast не запускались — по брифу их гоняет CI.

- **Просьбы Resume** — новый `src/renderer/project-panel/ResumeAsk.tsx`, раскрывается на месте, как ответ на Ticket.
  Прерванный перезапуском Run: чем прерван и время (`14:05`, как строка Autopilot-а на Canvas), Resume и Discard —
  `autopilot.resume` и `autopilot.discard` с тем же `{ projectId }`, что `decideCutOff` на Canvas; отказ main — словами
  под кнопками. Run со сбоем: причина словами из journal-а (текст просьбы hub-а), «Start again…» открывает окно Start
  Autopilot над его Epic-ом (`askStart` + `startQueue`, с «Start anyway»), Dismiss — новый канал записи `asks.dismissRun`
  поверх `dismissRun` hub-а Ticket-а 04 (папка данных Project-а, переживает перезапуск). Session в `error`: текст ошибки,
  поле, Send — `agent.send` в эту Session. Session, прерванная перезапуском: почему worfy не продолжил сам, Continue —
  `sessions.start` на её Node, как Continue Node-а на Canvas. Ticket с «unknown side effects»: вызовы без результата,
  «Checked, include» — `autopilot.include`, ответ main кормит метки Canvas (`takeMarks`). Schedule на паузе: последняя
  ошибка, Resume открывает вид Schedules.
- **Строки, ведущие в вид**, остались строками Ticket-а 07: Schedule, ждущий Accept, — Review в вид Schedules; Product
  Session — Answer «тема: первые строки» в её Session.
- **Hub просьб** (`src/main/asks/sources.ts`, `app.ts`) теперь читает Node-ы Session: закрытый вид Node-а с `restart`
  (continuity.ts) даёт просьбу «Session, прерванная перезапуском», пока его Session не запущена снова; живая Session
  Node-а `kind: product` получает `ProductTurn`. Её ход сворачивается из событий: `prompt` — сообщение владельца и начало
  хода, `text` главного потока и `result` — последнее сообщение, `result` — конец хода, тема — `topic` последнего успешного
  `mind_map_*` (как панель Mind map, worfy-polish 173). Subagent-ы и фоновые задачи — `backgroundTasks()` Session в момент
  сборки (`local_agent` — Subagent). Архив — по layout. Сообщают об изменении: смена state, kind, id Session или
  `restart` в опубликованном виде Node-а (новый `onSessionNodeView` в `app-node-sessions.ts`, фильтр `askNodeChanges`) и
  операции `archive`/`restore` layout-а. События любых других Session сборку не вызывают.
- **Раунд 1 ревью** (находка med: NodeSessions публикует вид при каждом событии Session, и каждый `text`/`tool_use`
  любой Session Node-а пересобирал просьбы Project-а): `askNodeChanges` в `sources.ts` хранит для каждого Node-а последние
  state, kind, id Session и `restart` и сообщает hub-у только их смену; `appAskNodes` в `app.ts` подключает его, забывает
  Node при `remove` layout-а и принимает подставные источники. Новый contract test: поток видов с текстом — ни одной
  сборки, смена state — ровно одна, Node после `remove` сообщает снова, `move` не сообщает, `archive` сообщает. В test
  Product Session добавлена фоновая команда (`local_bash`) — просьбы нет и с ней. В `sessions.md` — фраза о ходе,
  кончившемся, пока окно не слушало просьбы. Test-ы 25 файлов — exit 0 (795), `pnpm typecheck` и `pnpm lint` — exit 0;
  пять mutant-ов раунда 1 красные (без сравнения ключа, пустой `forget`, state вне ключа, `remove` не подключён,
  `background: 0`).
- Feature page `docs/features/sessions.md` — абзац о просьбах Resume и Product Session и строка таблицы файлов; перевод
  в `docs/features/ru/` не правился (ADR-0088).
- Вне следа: `src/shared/ipc/asks.ts`, `src/main/ipc/asks.ts` (канал `asks.dismissRun`: у hub-а была запись Dismiss, но
  не было вызова из окна), `src/main/agent/app-node-sessions.ts` (слушатель видов Node-ов для hub-а), `src/main/asks/app.ts`,
  `src/main/asks/sources.ts` (комментарий в нём прямо отдавал обе просьбы Ticket-у 08), `test/contract/asks-hub.test.ts`,
  `test/unit/link-access.test.ts` (новый канал записи в списке), `docs/features/sessions.md`. Файлы пересечения с #2596
  (`ScheduleCard.tsx`, `ScheduleEditor.tsx`, `AppShell.tsx`, `src/main/schedules/*`, `SchedulesView.tsx`) не тронуты:
  Schedule-ы hub уже читал из `src/main/schedules/store.ts`, вид открывается `setView('schedules')`.

Mutant-ы, все красные: события любой Session сворачиваются как Product Session (`sources.ts`, contract, 1), Subagent в
фоне не считается (`sources.ts`, 1), неудачный вызов `mind_map_*` задаёт тему (`sources.ts`, 1), `asks.dismissRun` без
проверки local-only (`src/main/ipc/asks.ts`, 1), Discard уходит как `autopilot.resume` (`ResumeAsk.tsx`, 1), ответы не
неактивны на read-only экране (`ResumeAsk.tsx`, 1), Continue запускает id Session вместо Node-а (`ResumeAsk.tsx`, 1).

Решено по ходу, где Ticket и spec молчат:

- Dismiss — отдельный канал `asks.dismissRun` в домене `asks`, рядом с `asks.answerSent`: spec называет обе записи
  записями hub-а, а не Autopilot-а. Это запись: Linked machine с read only получает отказ, Project «только на этой
  Machine» для неё не существует.
- «Start again…» открывает окно с `from: 'canvas'` — как кнопка Autopilot на рамке Epic-а; старт, отказ и «Start anyway»
  — окна.
- Resume у Schedule на паузе только открывает вид Schedules: снять паузу там (кнопки вида, #2596 их правит), а не из
  панели.
- Тема Product Session без вызова `mind_map_*` с темой — «No topic yet»; в тексте просьбы — первые три непустые строки
  последнего сообщения одной строкой (hub режет до 300 знаков).
- `shortcut:` в `sources.ts`: ход Product Session, кончившийся до того, как hub начал слушать (ни одно окно ещё не
  спросило просьбы после старта worfy), просьбы не даёт до конца следующего хода; переделать чтением конца хода из
  transcript-а при первом чтении, если это понадобится.
- Пункт «`pnpm test` и `ci-ok`» без Evidence: весь набор и `ci-ok` — у CI на head PR.
