# 02: Правило «кого ждёт Ticket», список просьб и Stage → шаг — чистые функции

Type: task
Status: done 2026-12-04T19:28Z
PR: #2611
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/asks.test.ts` exit 0 · mac - · a51002889a19a1bfc6313b1866683e5a1c6159e8
  - evidence: review pass · PR #2611 · - - · 77eafa12ffb080f3ff374fe0a1140cf33d0b8e59
- [ ] Unit test-ы: все 24 причины остановки Run-а — просьбу дают только исходы `failed`; Stop, Force stop, Interrupt и
      Cancel — нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/asks.test.ts` exit 0 · mac - · a51002889a19a1bfc6313b1866683e5a1c6159e8
  - evidence: review pass · PR #2611 · - - · 77eafa12ffb080f3ff374fe0a1140cf33d0b8e59
- [ ] Unit test: Product Session с работающим Subagent-ом или фоновой задачей просьбы не даёт, без них — даёт; сообщение
      владельца после хода её убирает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/asks.test.ts` exit 0 · mac - · a51002889a19a1bfc6313b1866683e5a1c6159e8
  - evidence: review pass · PR #2611 · - - · 77eafa12ffb080f3ff374fe0a1140cf33d0b8e59
- [ ] Unit test: «Sent» не в числе; перемена `Status:` или `Blocked reason:` его снимает; 24 часа без перемены — «Not
      recorded yet».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/asks.test.ts` exit 0 · mac - · a51002889a19a1bfc6313b1866683e5a1c6159e8
  - evidence: review pass · PR #2611 · - - · 77eafa12ffb080f3ff374fe0a1140cf33d0b8e59
- [ ] Unit test: Stage → шаг для каждой Stage Pipeline.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/asks.test.ts` exit 0 · mac - · a51002889a19a1bfc6313b1866683e5a1c6159e8
  - evidence: review pass · PR #2611 · - - · 77eafa12ffb080f3ff374fe0a1140cf33d0b8e59
- [ ] Правило «кого ждёт Ticket» — одна функция; test сверяет её с прежними местами (карточка Project-а, уведомления,
      Acceptance, ядро внимания, Pipeline), и их прежние test-ы зелёные без правок ожиданий.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/asks.test.ts test/unit/acceptance-queue.test.ts test/unit/pipeline.test.ts test/unit/notify.test.ts test/unit/assistant-attention-sources.test.ts test/contract/project-pulse.test.ts` exit 0 · mac - · a51002889a19a1bfc6313b1866683e5a1c6159e8
  - evidence: review pass · PR #2611 · - - · 77eafa12ffb080f3ff374fe0a1140cf33d0b8e59
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47399855045/job/145291647053 · ci - · 77eafa12ffb080f3ff374fe0a1140cf33d0b8e59

## Итог

Новая папка `src/shared/asks/`, три модуля чистых функций (без Node и DOM):

- `who-waits.ts` — `whoWaits` (`who-waits.ts:45`): owner, machine, team, agent или `null`. Queued и Done — никто;
  blocked — тот, кого называет `Waits:` (owner или Machine), иначе team: blocked Ticket агенты не берут; иначе — кого
  называет `Waits:`, без строки — никто. `isPerson` — owner или Machine.
- `asks.ts` — контракт просьбы (`askSchema`, `asks.ts:96`: id, глагол, вид, название работы, текст до 300 знаков, с
  какого времени, к чему ведёт, можно ли ответить здесь, «Sent»), список Project-а с revision (`askListSchema`,
  `asks.ts:116`) и `asksOf` (`asks.ts:301`) — 13 строк таблицы spec-а над снимком источников (`AskSources`) в её порядке.
  Resume от Run-а — только исход `failed` по `STOP_OUTCOMES` (`stopAsks`, `asks.ts:253`), уходит с новым Run-ом или по
  Dismiss (`dismissedRuns`). Product Session ждёт — `productWaits` (`asks.ts:260`). «Sent» и «Not recorded yet» —
  `answerSent` (`asks.ts:271`), число «N need you» — `needYouCount` (`asks.ts:278`).
- `stage-step.ts` — `stepOf` (`stage-step.ts:27`): Stage → Working, PR или Landing; Queued и Done — `null`.

Прежние места переходят на `whoWaits`, их test-ы не правились:

- карточка Project-а и точка Pipeline — `waitsForPerson` в `src/shared/ipc/project-pulse.ts:51` (всех, кроме agent);
- уведомления — `waitsForPerson` в `src/main/workflow/waits-notify.ts:52` (owner или Machine). Ядро внимания берёт эту же
  функцию в `src/main/assistant/core/sources.ts:178`; сам `sources.ts` и `attention-core.ts` не правились — своего
  правила в `attention-core.ts` нет;
- Acceptance — `blockedOnOwner` в `src/shared/acceptance/queue.ts:58`; группа Waits for you вынесена в `waitsForYou`
  (`queue.ts:64`), её же берёт `asksOf`;
- Pipeline — порог stuck `stuckAfterMs` в `src/shared/workflow/pipeline.ts:459`.

Выбор, где Ticket молчит:

- Три слова `Waits:` (owner, team, agent) читаются без регистра и пробелов по краям, как Autopilot уже читал `owner`.
  Harness (`harness/bin/ticket`, `block --waits`) только обрезает пробелы и регистр сохраняет, так что `Waits: Team`,
  `Waits: Agent` и `Waits: Owner` записать можно. Для них поведение меняется по сравнению с `main`:
  - `Team` и `Agent` раньше считались именем Machine. Уведомление «… is waiting for you» и item `ticket-waits` ядра
    внимания теперь не появляются; blocked Ticket даёт item `workflow` (`blocked`), как с `team`.
  - `Agent` у Ticket-а, который не blocked, раньше входил в число карточки Project-а и в точку Pipeline, теперь не входит.
  - `Owner` и `Team` на Stage агентов (implementing, ci, agent-review, gate-merge) раньше давали порог stuck 2 часа, теперь
    24 часа, как `owner` и `team`.
  - Acceptance не меняется: она и раньше читала `owner` без регистра.

  Test сверки с прежними местами (`test/unit/asks.test.ts`, «who a Ticket waits for: one rule») идёт по значениям в
  нижнем регистре; чтение без регистра проверяет соседний test того же блока.
- Blocked Ticket с `Waits: agent` или без `Waits:` — team: так карточка Project-а и точка Pipeline считали любой blocked
  Ticket и раньше.
- Снимок источников (`AskSources`) — свой тип в `asks.ts`: hub просьб (Ticket 04) собирает его из Session-ов, Autopilot-а,
  workflow model, PR inbox, Acceptance и Schedule-ов. Review «N PRs need you» и Accept «N checks are ready» — одна просьба
  на группу, их `since` — `null`. Check в Ready to check с «Sent» в Accept не входит, с «Not recorded yet» — входит, как на
  вкладке Acceptance.
- Порядок внутри одного вида — старшие первыми, без времени — последними. Allow и Answer Session-ов — одна общая очередь
  по времени.
- `src/shared/pr-inbox/rows.ts` и `src/shared/flight-recorder/from-journal.ts` не правились: `asksOf` берёт `PR_NEED_YOU`
  из `src/shared/ipc/pr-inbox.ts` и `STOP_OUTCOMES` как есть.

ADR: строк в ADR-0119 этот Ticket не требует. Если нужна одна, то в пункт 3, «Одно правило «кого ждёт Ticket»»:
«blocked Ticket без `Waits:` владельца или Machine ждёт team».
