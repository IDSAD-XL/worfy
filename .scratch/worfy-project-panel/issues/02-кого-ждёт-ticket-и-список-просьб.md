# 02: Правило «кого ждёт Ticket», список просьб и Stage → шаг — чистые функции

Type: task
Status: claimed 2026-12-04T18:10Z
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 02; «Решено советником» («Просьбы» — таблица и порядок, «Какие остановки
Run-а дают Resume», «Product Session ждёт», «Ответ на Ticket» — «Sent» и «Not recorded yet», «Одно правило «кого ждёт
Ticket»», «In work» — шаги); «Решения по реализации» («Модули», «Контракт просьбы»); «Решения по test-ам», Seam 1;
решения владельца Q27, Q31, Q44, Q51, Q52; истории 12, 16, 21, 27, 33; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- «Ticket ждёт человека» считается в двух местах по-разному: карточка Project-а — любой blocked Ticket и ожидание
  команды (`src/shared/ipc/project-pulse.ts:49-52`), уведомления — только владельца или Machine
  (`src/main/workflow/waits-notify.ts:51`). Свои правила у Acceptance, ядра внимания и Pipeline.
- Исходы остановки Run-а уже разложены для Run history: `STOP_OUTCOMES` в
  `src/shared/flight-recorder/from-journal.ts:169`.
- Образец чистой очереди с test-ами — очередь Acceptance (`src/shared/acceptance/queue.ts`,
  `test/unit/acceptance-queue.test.ts`).

## Что строить

1. **Правило «кого ждёт Ticket»**: owner, machine, team, agent или никто — одна функция. Её зовут Acceptance,
   уведомления, ядро внимания, Pipeline и (дальше) Needs you; смысл каждого места остаётся своим: Needs you берёт
   только owner, точка Pipeline — всех, кроме agent. Прежние места переходят на неё в этом Ticket-е без смены
   поведения.
2. **Список просьб из снимка источников** — по таблице spec-а («Решено советником», «Просьбы»), 13 строк: глагол, вид,
   что на просьбе, куда идёт ответ. Порядок: Allow и Answer от Session-ов (старшие первыми) → Resume → Ticket-ы и
   Product Session → Review → Accept. Review — одна просьба «N PRs need you» на группы Needs my review, Needs my answer,
   Needs a fix; Accept — одна «N checks are ready» на группу Ready to check (Q31, Q44). Update first, Failed, In work и
   Older в Needs you не попадают.
3. **Контракт просьбы**: устойчивый id, глагол, вид, название работы, текст до 300 знаков, с какого времени, к чему
   ведёт (Session, Ticket, Run, вид), можно ли ответить здесь, отправлен ли ответ и когда; список Project-а несёт
   revision.
4. **Resume от Run-а** — только исход `failed` по `STOP_OUTCOMES` (`no-progress`, `wave-unfinished`, `turn-error`,
   `session-error`, `main-red` и другие). Stop, Force stop, Interrupt, Cancel, «все Ticket-ы сделаны» и «остались
   Ticket-ы владельца» просьбы не дают. Просьба уходит с новым Run-ом Project-а или по Dismiss.
5. **Product Session ждёт**: её ход кончен, ни один её Subagent и ни одна её фоновая задача не работают, после хода нет
   сообщения владельца. Уходит с сообщением владельца или с архивом Node-а.
6. **«Sent» и «Not recorded yet»** ответа на Ticket: «Sent» не входит в число, пока у Ticket-а не поменялись `Status:`
   или `Blocked reason:`; через 24 часа без перемены — «Not recorded yet» с Send again.
7. **Stage → шаг**: Working — implementing; PR — ci, agent-review, human-review, check, release; Landing — gate-merge,
   awaiting-merge, deploy, closing. Queued и Done шага не дают.

## Где в коде

- `src/shared/asks/` (новая папка; имена файлов — предложение: `who-waits.ts`, `asks.ts`, `stage-step.ts`)
- `src/shared/ipc/project-pulse.ts`, `src/main/workflow/waits-notify.ts`, `src/main/assistant/core/attention-core.ts`,
  `src/shared/acceptance/queue.ts`, `src/shared/workflow/pipeline.ts` — прежние правила, переходят на одно
- `src/shared/flight-recorder/from-journal.ts` — `STOP_OUTCOMES`
- `src/shared/pr-inbox/rows.ts` — группы Pull requests
- `test/unit/asks.test.ts` (новый), `test/unit/acceptance-queue.test.ts`

## Готово, когда

- [ ] Unit test на каждую строку таблицы просьб и на порядок между ними.
- [ ] Unit test-ы: все 24 причины остановки Run-а — просьбу дают только исходы `failed`; Stop, Force stop, Interrupt и
      Cancel — нет.
- [ ] Unit test: Product Session с работающим Subagent-ом или фоновой задачей просьбы не даёт, без них — даёт; сообщение
      владельца после хода её убирает.
- [ ] Unit test: «Sent» не в числе; перемена `Status:` или `Blocked reason:` его снимает; 24 часа без перемены — «Not
      recorded yet».
- [ ] Unit test: Stage → шаг для каждой Stage Pipeline.
- [ ] Правило «кого ждёт Ticket» — одна функция; test сверяет её с прежними местами (карточка Project-а, уведомления,
      Acceptance, ядро внимания, Pipeline), и их прежние test-ы зелёные без правок ожиданий.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
