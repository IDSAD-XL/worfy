# 07: Вид Schedules — View button, список, карточка, история

Type: task
Status: done 2026-12-03T01:03Z
PR: #2537
Branch: worfy-schedules/07
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 07; «Решения по реализации» («Вид Schedules»); решения владельца Q9, Q19, Q20
grilling-а; разбор critic-а, возражение 2 (Run now — в Ticket-е 08); «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Видов шесть: реестр `src/renderer/shell/views.tsx`, id — `VIEW_BUTTON_IDS` (`src/shared/layout/view-buttons.ts`).
  Ремонт расстановки (`repairViewButtons`) ставит недостающий id в его зону по умолчанию.
- Q19: своя View button, которую можно переносить. Q9: удаление только кнопкой. Q20: 50 run-ов в истории.

## Что строить

- View button `schedules`: седьмая в реестре и в `VIEW_BUTTON_IDS`, зона по умолчанию — Footer после Runs; подпись
  «Schedules», tooltip «Schedules — sessions that start by time on this machine», строка Command palette `view:schedules`,
  бейдж — число Schedules в Needs Accept и Paused after failures.
- Вид: все Schedules Machine по Project-ам, текущий сверху; строка «Schedules run only on this machine while worfy is
  open and the machine is awake.»; место под кнопку New schedule (её действие — Ticket 08).
- Карточка: имя, Project, Vendor · модель, правило словами, «Next: …» или причина, chip состояния, последний исход;
  кнопки Pause / Resume, Edit (открывает редактор Ticket-а 08), History, Delete. Delete — диалог «Delete schedule
  "<name>"? Its history goes too; worktrees and branches stay.» с Delete и Cancel. Needs Accept — «Review and Accept».
  Run now — не здесь, а в Ticket-е 08.
- История под карточкой: до 50 строк, новые сверху; вид, исход с причиной, длительность, Open Session, ветка, PR,
  «worktree kept» с Remove worktree.

## Где в коде

- `src/renderer/shell/views.tsx`, `src/shared/layout/view-buttons.ts`, `src/renderer/palette/commands.ts`
- `src/renderer/schedules/SchedulesView.tsx`, `ScheduleCard.tsx`, `ScheduleHistory.tsx` (новые, имена — предложение)
- `test/unit/schedules-view.test.tsx` (новый), `test/unit/view-buttons.test.ts`

## Test-ы

- Unit вида: состояния карточки, Delete с подтверждением, Cancel ничего не удаляет, история из 50 строк.
- `view-buttons.test.ts`: старая расстановка получает `schedules` в Footer.
- Сначала падающий test.

## Готово, когда

- [ ] View button Schedules стоит в Footer по умолчанию и переносится, как остальные; вид показывает карточки и историю.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view test/unit/view- test/unit/schedule test/unit/link-access` exit 0 · mac - · a33047422c6065e7beb1387b309e33b7da230efd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view test/unit/view- test/unit/schedule test/unit/link-access` exit 0 · mac - · 6b598a44a3d373ef63ca9270bd0ab6127ee4bed9
  - evidence: review pass · PR #2537 · - - · f641ae6f76737b2e504c24ce5e1a05583f89b27f
- [ ] `schedules-view.test.tsx` и `view-buttons.test.ts` зелёные; снимки обеих тем приложены к PR.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view.test.tsx test/unit/view-buttons.test.ts` exit 0 · mac - · a33047422c6065e7beb1387b309e33b7da230efd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedules-view.test.tsx test/unit/view-buttons.test.ts` exit 0 · mac - · 6b598a44a3d373ef63ca9270bd0ab6127ee4bed9
  - evidence: review pass · PR #2537 · - - · f641ae6f76737b2e504c24ce5e1a05583f89b27f
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46994938815/job/143889078356 · ci - · f641ae6f76737b2e504c24ce5e1a05583f89b27f

## Итог

`src/renderer/schedules/` — вид: `SchedulesView.tsx` (список по Project-ам), `ScheduleCard.tsx` (карточка, Delete),
`ScheduleHistory.tsx` (история), `useSchedules.ts` (список окна и число для бейджа), `words.ts` (тексты),
`schedules.css`. Запись `schedules` в `src/renderer/shell/views.tsx`; строка Command palette `view:schedules` строится из
этого registry, поэтому `palette/commands.ts` не изменился.

Вне «Где в коде»: по решению оркестратора — `src/shared/ipc/schedules.ts` и `src/main/schedules/store.ts` (событие);
по необходимости — `src/main/ipc/schedules.ts` (рассылка события окнам), `src/renderer/shell/AppShell.tsx` (место вида),
`src/renderer/shell/Toolbar.tsx` (тип `ShellView`), test-ы с перечнем View buttons, `docs/features/app-shell.md`.

Снимки обеих тем снимает CI: test Schedules в `test/e2e/view-buttons.spec.ts` кладёт их в
`test-results/e2e/snapshots/07-schedules-list`, `07-schedules-history`, `07-schedules-delete`. Здесь e2e не запускался.

Решено по ходу, где spec молчит:

- **Событие `schedules.changed`** несёт `{ projectId }`, `project`, `read`. Store шлёт его после записи файла: неудачная
  запись не шлёт ничего, Schedule, который переехал в другой Project, — по событию на оба. Окно читает список заново, по
  одному вопросу за раз; так же — на `projects.changed`, потому что Linked machine видит Schedules только своих Project-ов. О Project-е `localOnly` Linked machine не слышит; id Project-а, которого в списке уже нет, она
  услышать может, но списка по нему не получит.
- **Кнопки без дела нет.** `SchedulesView` получает `onNew`, `onEdit`, `onRemoveWorktree`; без них нет New schedule, Edit и
  «Review and Accept», Remove worktree. Сейчас `AppShell` не передаёт ничего: это Ticket-ы 08 и 06.
- **Pause** — только у Active; **Resume** — у любого на паузе, кроме Finished, и у Needs Accept на паузе тоже. Карточка не
  меняется, пока не пришёл новый список; до списка, который спросили после ответа main, кнопка неактивна. Второй клик двойного
  клика не шлёт ничего. Отказ main виден на карточке до следующего нажатия.
- **Needs Accept** вместо даты: «Does not run until you accept it», на паузе — ещё и причина паузы. Finished: «No dates
  left». Active, чья последняя дата уже наступила: «Its last date has come».
- **Даты** — в часовом поясе правила, год — только не текущий. Если у Machine в эту минуту другое время, рядом стоит и оно, с
  именем пояса: «Mon 30 Nov, 07:40 (01:40 America/New_York)»; день — когда он другой. Пояс другой, а время то же (Berlin и
  Paris) — ничего не добавлено. Пояс Machine — поле `timeZone` ответа `schedules.list`; в окне Linked machine он той Machine.
  Так на карточке (Next, Last run) и в плановой дате истории; «Catch-up for 07:40» — в поясе правила.
- **Delete** в диалоге первым держит focus на Cancel; пока main удаляет, Cancel и Esc не закрывают его. Потом
  focus — на следующей карточке, после последней — на заголовке вида.
- **Бейдж** не считает Finished, который был на паузе после отказов: дат у него нет.
- **Open Session:** run идёт и Node известен — живая Session на нём; иначе transcript, а если worfy держит эту Session
  живой — она. «Session not found» — run начался и кончился без Session или Project-а нет в списке. Что файла
  transcript-а больше нет, скажет сам вид Session.
- **Header из семи кнопок:** правило 1400 px идёт по признаку «четыре и больше» (`data-many`), а не по списку чисел:
  `ViewZone.tsx` и `shell.css`.
- **Schedules Project-а, которого нет в списке,** стоят последними под «Project not found».
- **Окно Linked machine:** кнопок `local`-каналов нет, Pause нет при доступе только на чтение. Остальное — Ticket 10.

Страница Feature `schedules.md`, термины и перевод — Ticket 12.
