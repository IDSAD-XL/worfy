# 08: Needs you — Resume и Product Session: Run, Session, side effects, Schedule

Type: task
Status: claimed 2026-12-05T14:46Z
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
- [ ] Component test: Run со сбоем — причина словами, «Start again…» открывает окно Start Autopilot, Dismiss убирает
      просьбу и переживает перезапуск; Stop владельцем просьбы не даёт.
- [ ] Component test: Session в `error` и Session, прерванная перезапуском, — сообщение или Continue уходят в эту
      Session.
- [ ] Component test: «Checked, include» у Ticket-а с «unknown side effects» возвращает его в Run.
- [ ] Component test: Schedule на паузе после трёх ошибок и Schedule, ждущий Accept, ведут в вид Schedules.
- [ ] Component test: Product Session, которая ждёт владельца, — просьба Answer; пока работает её Subagent — просьбы
      нет.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
