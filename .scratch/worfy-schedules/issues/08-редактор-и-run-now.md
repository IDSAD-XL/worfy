# 08: Редактор Schedule-а и Run now

Type: task
Status: done 2026-12-05T20:51Z
PR: #2596
Branch: worfy-schedules/08
Blocked by: 02, 05, 07, 15
Source: [spec.md](../spec.md), «Ticket-ы», 08; «Решения по реализации» («Вид Schedules» — редактор, «Согласие»);
«Решения по test-ам» (`schedule-editor.test.tsx`, `schedules.spec.ts`); решения владельца Q3, Q7, Q13, Q18 grilling-а и Q4
spec-а; разбор critic-а, возражение 2; «Волны», Wave 6

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Создать Schedule без Assistant-а нельзя: формы нет. Q7: Schedules работают без Assistant-а.
- e2e этого Ticket-а ждёт планировщик (05) и run (06): поэтому он после них (возражение 2 critic-а).

## Что строить

- Редактор (New schedule и Edit): Name, Project, Vendor, Model (picker Vendor-а; Accept записывает точный id), Prompt
  (точный текст, моноширинный, до 20 000 символов), When — пресеты, время, дни, Time zone (по умолчанию пояс Machine),
  у Custom — поле RRULE; Limits — «Use global threshold (80 %)» или свои значения.
- «Next runs:» — три даты, которые считает main через канал (не renderer); ошибка правила под полем («More often than
  once an hour is not allowed»).
- Project без git — «Schedules need a git repository: each run works in its own worktree.», Accept неактивен.
- Правка Prompt, Project, Vendor или Model — строка «This change needs a new Accept» и кнопка Accept; остальное — Save.
- Кнопка **Run now** на карточке (Ticket 07): run вида run now, недоступна, пока идёт run этого Schedule или Schedule не
  Active.
- «Review and Accept» у Needs Accept открывает редактор.

## Где в коде

- `src/renderer/schedules/ScheduleEditor.tsx` (новый), `src/renderer/schedules/ScheduleCard.tsx`
- `src/main/ipc/schedules.ts` — канал ближайших дат и run-now
- `test/unit/schedule-editor.test.tsx`, `test/e2e/schedules.spec.ts` (новые), строка в `scripts/e2e-specs.table.json`

## Test-ы

- Unit: три даты; «This change needs a new Accept» на правке четырёх полей и Save на остальных; Accept неактивен без git;
  Run now недоступен во время run-а.
- E2E `schedules.spec.ts`: Assistant выключен; New schedule, три даты, Accept; `WORFY_NOW` за 30 с до даты → Node
  Session с принятым текстом и строка Done; Run now; Pause/Resume; Delete с подтверждением; View button переносится в
  Header. `WORFY_AGENT=fake`.
- Сначала падающий test.

## Готово, когда

- [ ] Schedule создаётся и правится в форме при выключенном Assistant-е; Run now стартует run.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-editor.test.tsx test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts test/unit/schedules-view.test.tsx` exit 0 · mac - · e43abac9e3f127c6fc97628a4156d98b94377ead
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-editor.test.tsx test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts test/unit/schedules-view.test.tsx` exit 0 (round 2) · mac - · afb653dffc1972bd3a20aa2c3d469bd76725edd9
  - evidence: review pass · PR #2596 · - - · 14c884c966771729d1c53286e1ac3b25fecf4a7c
- [ ] `schedule-editor.test.tsx` и `schedules.spec.ts` зелёные.
  - evidence: review pass · PR #2596 · - - · 14c884c966771729d1c53286e1ac3b25fecf4a7c
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47502959887/job/145623661754 · ci - · 14c884c966771729d1c53286e1ac3b25fecf4a7c

## Итог

`src/renderer/schedules/ScheduleEditor.tsx` — редактор (New schedule, Edit, Review and Accept) в диалоге поверх вида
Schedules: Name, Project, Vendor, Model, Prompt (моноширинный, до 20 000 символов), When — пресеты Once…Monthly и Custom
с полем RRULE, дата, время, дни, Time zone (по умолчанию пояс Machine), Limits — «Use global threshold (N %)» или свои
доли. Правило собирает общий `ruleOfPreset` (`recurrence.ts`), его текст отказа — под полем; три даты «Next runs:» считает
main по своим часам (`appNow`) через новый канал `schedules.nextRuns` (`local`). Project без git — строка «Schedules need
a git repository: each run works in its own worktree.», Accept неактивен. Правка Prompt, Project, Vendor или Model —
строка «This change needs a new Accept» и `schedules.accept` со всеми полями; другая правка — Save, `schedules.update`
только с изменёнными полями. `SchedulesWithEditor` — вид Schedules с редактором; его монтирует `AppShell.tsx`.

Run now — кнопка на карточке (`ScheduleCard.tsx`), неактивна, пока у Schedule идёт run (новейшая строка без исхода) или
он не Active; отказ main — на карточке. Канал `schedules.runNow` идёт в `runScheduleNow` (`src/main/schedules/app.ts`) →
`ScheduleScheduler.runNow`: та же очередь, keep-awake, те же 2 часа (Interrupt, через минуту остановка, Timed out) и
счёт трёх сбоев подряд, что у run-а по дате, — механизм планировщика, не копия. Проверка паузы Project-а для Run now
пропущена (решение владельца 2026-12-03); согласие и порог Limits проверяет `ScheduledRuns.start`, как у любого run-а.

Вне «Где в коде» правились:

- `src/main/schedules/scheduler.ts` — `runNow` и пропуск паузы Project-а для вида `run now` в `launch`; `SchedulerRuns`
  получил `running()` (он уже был у `ScheduledRuns`). Без этого Run now через `appScheduledRuns()` шёл бы без 2 часов.
- `src/main/schedules/app.ts` — планировщик приложения запоминается, `runScheduleNow` отказывает, пока он не запущен.
- `src/shared/ipc/schedules.ts` — канал `schedules.nextRuns` и новое описание `schedules.runNow`.
- `src/renderer/shell/AppShell.tsx` — монтирует `SchedulesWithEditor` вместо `SchedulesView` (обратные вызовы `onNew` и
  `onEdit` вида Ticket 07 ждали этого).
- `src/renderer/schedules/schedules.css` — стили редактора.
- `test/unit/schedule-scheduler.test.ts`, `test/unit/schedule-store.test.ts`, `test/unit/schedules-view.test.tsx`,
  `test/unit/link-access.test.ts` — Run now, канал дат, кнопка Run now в списках кнопок карточки, доступ нового канала.

Решено по ходу, где Ticket молчит:

- **Model — поле точного id текстом, не picker.** Список моделей Vendor-а (`agent.models`) есть только у идущей Session;
  до неё ни один Vendor список не отдаёт (тот же факт — в «Итог» Ticket-а 05). `modelAlias` остаётся прежним, пока
  модель та же, иначе null.
- **Git — по `branch` из `projects.list`:** `null` значит, что git не читает папку; отдельного канала нет.
- **Run now отказывает без строки истории:** Schedule не Active, run идёт или его запуск (по дате или Run now) ждёт
  очереди, worfy закрывается. Ожидание считает `waiting` планировщика: каждый запуск в очереди до конца своего `launch`.
  Run now, который ждал очереди, пока Schedule поставили на паузу, удалили или worfy закрылся, отказывает с причиной.
  Даты правила Run now не сдвигает. Error или Timed out у Run now считаются в три сбоя подряд, как у run-а по дате.
- **Второй раунд ревью:** Run now за запуском по дате в очереди кончался «Skipped: previous run still in progress» с
  уведомлением — теперь отказ; добавлены test-ы на Save одних порогов Limits, на `modelAlias` (остаётся при той же
  модели, null при другой) и на неактивный Run now до ответа main. Дата нового Schedule по умолчанию — по часам окна,
  не main: канала часов main у окна нет, «Next runs:» всё равно считает main.
- **Ответ `schedules.runNow`** — когда Session стартовала или строка сказала, почему нет (Limits, consent lost).
- **Не тронутое правило** в Edit уходит в Save и Accept как записано, без пересборки из пресета.
- **Свои пороги:** пустой недельный — выключен; доля — целое от 1 до 100.
- **Редактор не закрывается щелчком мимо** (`closeOnBackdrop={false}`): набранный текст не теряется.
- **E2E `schedules.spec.ts`:** `WORFY_NOW` за минуту до даты, а не за 30 с — запуск приложения и заполнение формы на CI
  могут занять больше 30 с, а Schedule, созданный после даты, её уже не получит. Текст, который получила Session, читается
  из журнала fake agent (`WORFY_AGENT_LOG`). Локально не запускался (правило брифа), только в CI.
