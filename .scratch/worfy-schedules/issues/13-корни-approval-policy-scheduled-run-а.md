# 13: Корни Approval policy для scheduled run-а

Type: task
Status: done 2026-12-03T07:07Z
PR: #2566
Branch: worfy-schedules/13
Blocked by: 01, 03
Source: [spec.md](../spec.md), «Ticket-ы», 13; «Решения по реализации» («Scheduled run» — «Права»); «Решения по
test-ам» (`schedule-approval-roots.test.ts`); решение владельца Q1 spec-а; разбор critic-а, возражение 3; «Волны», Wave 3

Кто: агент. Глубина ревью — `high`: меняет модуль Auto-approval другого Epic-а.

## Что происходит

- Корни Approval policy — только корни Run-а Autopilot-а: worktree-ы Ticket-ов Wave, `.scratch` Project-а, папка
  `<WORFY_DATA_DIR>/autopilot-tmp/<run>` и scratchpad Session-а (ADR-0098, пункт 3; `src/main/agent/auto-approve/roots.ts`).
  Контекст запроса строит `src/main/agent/auto-approve/run-approval.ts` — только для Run-а.
- У scheduled run-а свои корни; их разрешает Amendment ADR-0098 из Ticket-а 01 — поэтому этот Ticket после него.

## Что строить

- Корни scheduled run-а: его worktree, `<WORFY_DATA_DIR>/schedule-tmp/<run>` (TMPDIR Session-а) и scratchpad Session-а.
  Рабочая копия Project-а и `.scratch` — не корни; папка данных worfy вне `schedule-tmp/<run>` — по-прежнему hard deny.
- Открытие контекста политики для scheduled run-а (по образцу `openRunApproval`): окружение git, реальные пути корней
  на старте.
- `git push` и `gh pr create` — park, как раньше (Q1 spec-а); правила allow для push нет. Владелец 2026-12-03 выбрал
  вариант (г) ADR-0118 («Как держится Q1 spec-а»): push, о котором Vendor не спросил, держит hook worfy (Ticket 06).
  Здесь — функция, которую hook зовёт первой: `judge` на корнях run-а; hard deny — отказ без вопроса, остальное — вопрос
  человеку в любом положении Auto-approval.
- Режим Auto-approval Project-а (Off, Shadow, On) действует как у Run-а.
- Функция, которую берёт run (Ticket 06); сам run не строится.

## Где в коде

- `src/main/agent/auto-approve/roots.ts`, `src/main/agent/auto-approve/run-approval.ts`
- `src/main/schedules/approval.ts` (новый, имя — предложение)
- `test/unit/schedule-approval-roots.test.ts` (новый)

## Test-ы

- Unit: запись в worktree run-а — allow; в рабочую копию Project-а и в `.scratch` — не allow; папка данных worfy вне
  `schedule-tmp/<run>` — hard deny; `git push` — park; Off — отказ, Shadow — запись без ответа.
- Прежние test-ы Approval policy проходят без правок.
- Сначала падающий test.

## Готово, когда

- [ ] Корни scheduled run-а — его worktree, `schedule-tmp/<run>` и scratchpad; push — park; прежние test-ы Approval
      policy не менялись.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/auto-approve-*.test.ts test/unit/autopilot-*.test.ts test/unit/autopilot-*.test.tsx test/unit/schedule-*.test.ts test/contract/auto-approve-*.test.ts test/contract/autopilot-*.test.ts test/contract/autopilot.test.ts test/contract/guard-policy-parity.test.ts` exit 0 · mac - · a637fa9294bf89ee5286a3cdb7e6715f88a58e7b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/auto-approve-*.test.ts test/unit/autopilot-*.test.ts test/unit/autopilot-*.test.tsx test/unit/schedule-*.test.ts test/contract/auto-approve-*.test.ts test/contract/autopilot-*.test.ts test/contract/autopilot.test.ts test/contract/guard-policy-parity.test.ts` exit 0, 60 files · mac - · 1b608299113b1615394b2cf6f92e8d67b445fc15
  - evidence: review pass · PR #2566 · - - · 84aa213edda1db134f69db0ab49144c1ac1c9c5b
- [ ] `schedule-approval-roots.test.ts` зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-approval-roots.test.ts` exit 0 · mac - · a637fa9294bf89ee5286a3cdb7e6715f88a58e7b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-approval-roots.test.ts` exit 0, 27 tests · mac - · 1b608299113b1615394b2cf6f92e8d67b445fc15
  - evidence: review pass · PR #2566 · - - · 84aa213edda1db134f69db0ab49144c1ac1c9c5b
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · a637fa9294bf89ee5286a3cdb7e6715f88a58e7b
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 1b608299113b1615394b2cf6f92e8d67b445fc15
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47053240552/job/144076599488 · ci - · 84aa213edda1db134f69db0ab49144c1ac1c9c5b

## Итог

`src/main/schedules/approval.ts` — `openScheduleApproval({ root, worktree, run, mode, … })`: корни — worktree run-а,
`<WORFY_DATA_DIR>/schedule-tmp/<run>` (создаётся на старте, `close()` удаляет) и scratchpad. `launch` — то, с чем
Ticket 06 запускает Session (`SessionLaunch.approval`): режим, окружение (`TMPDIR` и окружение git), `judge`.
`judgePush` — то, что hook зовёт первым: `refuse` у hard deny, иначе `ask`. Никто этого пока не зовёт.

Суд запроса вынут из `openRunApproval` в `policyJudge` (`run-approval.ts`) без изменений; корни даёт тот, кто его
открыл. `roots.ts` — только комментарии: `scratch: null` он умел и раньше. Правила политики и прежние test-ы не
правились. `judge` с hard deny и `park` о push — прежние.

Решено по ходу, где Ticket молчит:

- **Рабочая копия Project-а и `.scratch` — hard deny** (`other-worktree`), а не просто «не allow»: для run-а это чужой
  checkout. У Run-а Autopilot-а там стоит сам Orchestrator, и запись вне `.scratch` — park.
- **Worktree run-а берётся по пути из `git worktree list`** (сверка по реальному пути); рабочая копия Project-а и папка
  не из списка — ошибка старта, папка временных файлов тогда не создаётся. Run без политики идёт как при Off.
- **Корень не привязан к ветке:** worktree — корень, пока его путь есть в списке git, на какой бы ветке он ни стоял
  (агент может завести в нём свою), и после `git worktree remove` и `add` на тот же путь. Нет в списке — корня нет.
- **При открытии на месте worktree-а, `schedule-tmp` и `schedule-tmp/<run>` — настоящие папки,** не ссылки и не junction,
  а `.git` worktree-а ведёт в этот репозиторий; иначе ошибка. Run открывают снова после перезапуска, и пути пишутся
  заново. Ссылки выше (`/tmp`, `/var`) допускаются. Project внутри самого worktree-а — ошибка.
- **`<run>` — id run-а из истории (UUID), его даёт Ticket 06:** так Session, продолженная после перезапуска (ADR-0108),
  получает ту же папку. Не UUID — ошибка.
- **`TMPDIR` процесса сам по себе не корень** (у Run-а Autopilot-а — корень, даже чужого run-а): Session scheduled run-а
  другой run не забирает.
- **В Off Session стартует без `TMPDIR` и окружения git,** как у Run-а.
- **`judgePush`: вопрос — и на то, что политика разрешила бы, не прочитала, или на чём упала;** отказ только у hard deny,
  дословно по ADR-0118. Force push внутри непрочитанной команды человек увидит как вопрос.
- **После `close()`** режим — Off, `judge` — отказ `no-run`, и запросу, который судили в этот момент, тоже; ждать
  человека нельзя. `judgePush` тогда — `refuse`: ADR-0118 об этом молчит, а закрытому run-у пушить нечего. Session,
  которую после run-а ведёт человек, hook Ticket-а 06 спрашивать `judgePush` не должен.
- **Реальный путь scratchpad-а записывается при первом запросе,** который его назвал: на старте его ещё нет.

Осталось Ticket-у 06: остатки `schedule-tmp` после падения worfy никто не убирает; подсказки политики (`HINTS`) называют
`.scratch` и Ticket, которых у scheduled run-а нет (`policy.ts` вне «Где в коде»).
Страница `docs/features/auto-approval.md` не менялась: поведение worfy прежнее, документация — Ticket 12.
