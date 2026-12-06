# 218 — Schedule: пять мест, где код расходится со spec-ом worfy-schedules

Type: bug
Status: done 2026-12-06T15:47Z
PR: #2729
Branch: worfy-polish/218
Blocked by: —
Source: worfy-schedules 12 (PR #2724, страницы `docs/features/schedules.md`), «Итог» implementer-а и review PR #2724
(линза docs accuracy, 2026-12-06): все пять расхождений подтверждены по коду с file:line.

Кто: агент. Глубина review — `medium`.

## Что происходит

Spec `.scratch/worfy-schedules/spec.md` обещает, а код на main (после #2724) не делает:

1. **Модель не сверяется с Vendor-ом перед run-ом.** `src/main/schedules/app.ts:44` (`model()`) отдаёт
   `schedule.model` без проверки. Spec: строка 246–247 (псевдоним разрешается заново, другой id — Needs Accept) и строка
   412 таблицы сбоев («Модели нет у Vendor-а» → Skipped: model not available). Ни Skipped, ни Needs Accept по модели не
   наступают.
2. **Ни одна встроенная Duty Assistant-а не берёт источник `schedule`.** `src/shared/assistant/duties.ts:142,150,157`.
   Spec, строка 310: Attention item-ы источника `schedule` (needs-you, missed, needs-accept, paused-after-failures, …).
   Сами item-ы пишутся, но в Waits и в Duty-ях их не видно.
3. **Нет кнопки Remove worktree.** `src/renderer/schedules/ScheduleEditor.tsx:292`: `SchedulesWithEditor` не передаёт
   `onRemoveWorktree`. Spec, строки 292, 336, 556: строка истории «worktree kept» даёт Remove worktree с подтверждением.
4. **Ссылка на PR в истории не заполняется.** `src/main/schedules/run.ts:517` и `src/main/schedules/scheduler.ts:544`
   пишут только `pr: null`. Spec, строка 336: строка истории показывает PR, если он есть.
5. **Пометка offline хранится, но не показывается.** История run-а держит `offline`, `ScheduleHistory` её не выводит.

## Что строить

Для каждого из пяти пунктов: сделать, как говорит spec, test-ом сначала (красный до правки). Если для пункта в «Итог»
какого-то Ticket-а worfy-schedules есть записанное решение отложить его — не строить, а назвать это решение в «Итог»
и поправить строку spec-а одной фразой. После правок — страницы `docs/features/schedules.md` и
`docs/features/ru/schedules.md` описывают новое поведение (раздел о расхождениях со spec-ом убрать или сократить).

## Где в коде

- `src/main/schedules/app.ts` — модель перед run-ом
- `src/main/schedules/run.ts` — исходы run-а, `noticeOf`, поле `pr`
- `src/main/schedules/scheduler.ts` — запись строки истории
- `src/shared/assistant/duties.ts` — источник `schedule` во встроенных Duty
- `src/renderer/schedules/ScheduleEditor.tsx` — `onRemoveWorktree`
- `src/renderer/schedules/ScheduleHistory.tsx` — PR, offline, Remove worktree
- `docs/features/schedules.md`, `docs/features/ru/schedules.md` — описание
- `.scratch/worfy-schedules/spec.md` — только если пункт отложен решением (одна фраза)
- `test/unit/`, `test/contract/` — test-ы модулей выше (по одному на пункт)

## Готово, когда

- [ ] Пункты 1–5: каждый сделан по spec-у с test-ом, красным до правки, или назван отложенным с решением и строкой spec-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-model.test.ts test/unit/schedule-run-lines.test.ts test/unit/assistant-duties.test.ts test/unit/schedules-view.test.tsx test/unit/schedule-editor.test.tsx test/unit/schedule-store.test.ts test/unit/link-access.test.ts test/contract/schedule-worktree.test.ts` exit 0 (16 tests red before the fix) · mac - · 35083ceb9feb96836afbddef8875b97efd90ed72
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-model.test.ts test/unit/schedule-run-lines.test.ts test/unit/codex-capabilities.test.ts test/unit/schedule-store.test.ts test/contract/codex-session.test.ts test/contract/schedule-worktree.test.ts` exit 0, 168 tests (review round 2: 10 tests red before the fix) · mac - · 7e4a67f43b6b05b89220e1fcf25a20103d1a8462
  - evidence: review pass · PR #2729 · - - · 8b49fa54f775a370937afd6d4d28e7bdd465700a
- [ ] Страницы en и ru описывают новое поведение и говорят одно и то же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/check-feature-docs.test.ts test/unit/feature-docs-lag.test.ts test/unit/feature-pages-line-ends.test.ts test/contract/feature-pages-in-build.test.ts test/unit/guide-lag.test.ts` exit 0 · mac - · 35083ceb9feb96836afbddef8875b97efd90ed72
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/check-feature-docs.test.ts test/unit/feature-docs-lag.test.ts test/unit/feature-pages-line-ends.test.ts test/unit/guide-lag.test.ts test/contract/feature-pages-in-build.test.ts` and the unit tests of the touched modules, 51 files, exit 0 (review round 2) · mac - · 7e4a67f43b6b05b89220e1fcf25a20103d1a8462
  - evidence: review pass · PR #2729 · - - · 8b49fa54f775a370937afd6d4d28e7bdd465700a
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47646345194/job/146081228900 · ci - · 8b49fa54f775a370937afd6d4d28e7bdd465700a

## Итог

Все пять пунктов построены; две части пункта 1 оставлены как есть по записанным решениям, и строка spec-а это говорит.

1. **Модель перед run-ом.** `SessionRegistry.modelsOf(vendor)` (`src/main/agent/session/registry.ts`) отдаёт id моделей,
   которые перечисляет живая Session этого Vendor-а — capabilities драйвера для её процесса, как их получают pickers
   composer-а. `vendorModel` (`src/main/schedules/run.ts`) сверяет точный id Schedule-а на Codex с `model/list` живой
   Session Codex: id нет в списке — `null`, и run пишет «Skipped: model not available» (Attention item и уведомление —
   прежний код `run.ts`). `app.ts` подключает это вместо прежнего `Promise.resolve(schedule.model)`.
   Не построено, по решениям: (а) Claude Code — id берётся как записан: `supportedModels()` перечисляет псевдонимы, а не
   каждый id, который он запускает («Итог» Ticket-а 06 worfy-schedules, «Модель»); (б) без живой Session Vendor-а списка
   нет, id берётся как записан («Итог» Ticket-а 05, «Модель run-а»; `shortcut:` в `vendorModel`); (в) псевдоним заново не
   разрешается: в приложении его нет — Model редактора точный id текстом, `modelAlias` всегда null («Итог» Ticket-а 08).
   Spec, раздел «Согласие», пункт «Модель» — одна фраза об этом.
2. **Waits.** Встроенная Duty «Waits for you» (`src/shared/assistant/duties.ts`) берёт источник `schedule`, все шесть
   видов, с Open (ведёт в Project Schedule-а — `openTargetOf`, как у прочих subject-ов без своего вида).
3. **Remove worktree.** `SchedulesWithEditor` передаёт `onRemoveWorktree`; `RemoveWorktreeDialog`
   (`ScheduleHistory.tsx`) сначала спрашивает: папка, «Its uncommitted changes are lost», ветка остаётся, если в ней
   есть коммиты; Cancel и Remove. Новый канал `schedules.removeWorktree` (`local`) → `removeScheduleWorktree` (`app.ts`) →
   `removeKeptWorktree` (`run.ts`): отказ run-у, который идёт, строке без worktree, несуществующей строке и Project-у,
   которого нет; потом `git worktree remove --force` (и когда папки уже нет; раунд 2 ниже) и `update-ref -d` ветки только
   на базе. Строка — без worktree; ветка уходит из строки, только если удалена.
4. **PR.** `startSchedules` слушает изменения PR inbox (`appPrInboxSource`); `notePullRequests` пишет URL открытого PR,
   чей `headRefName` — ветка строки, в строку без PR. PR остаётся в строке и после merge.
5. **offline.** Строка истории показывает «offline» с title о `git fetch`.

Решено по ходу, где Ticket молчит:

- Remove worktree удаляет и незакоммиченные правки (`--force`): иначе кнопка не убирает ни один оставленный worktree с
  правками; подтверждение говорит об этом. Живую Session в этом worktree кнопка проверяет с раунда 2 (ниже).
- PR пишется в строку при изменении inbox, а не при чтении истории: inbox показывает только открытые PR, и ссылка на
  смерженный PR иначе пропала бы.
- Вне «Где в коде»: `src/main/agent/session/registry.ts` (`modelsOf` — Session не знает своего Vendor-а снаружи),
  `src/shared/ipc/schedules.ts` и `src/main/ipc/schedules.ts` (канал Remove worktree), `docs/features/assistant.md`
  (строки о Waits for you), test-ы `test/unit/link-access.test.ts`, `test/unit/schedule-store.test.ts`.

Проверено: test-ы модулей по имени — unit 33 файла exit 0, contract 63 файла exit 0; `pnpm typecheck` exit 0; `pnpm lint`
exit 0 (с `evidence-check --changed`); семь mutant-ов своего кода — все красные. Полный `pnpm test`, gate fast и e2e не
запускались (по брифу); `ci-ok` — на PR.

### Раунд 2 review (2026-12-06)

Review раунда 1 (PR #2729) — REJECTED, две находки medium и четыре low. Все test-ы ниже были красными до правки (10).

- **Коммиты на detached HEAD не теряются.** `removeKept` (`src/main/schedules/run.ts:289-293`) читает HEAD worktree-а из
  `git worktree list --porcelain` (`headOf`) и спрашивает `for-each-ref --contains <HEAD> refs/heads refs/remotes`
  (`held`); HEAD, который не держит ни одна ветка (agent сделал `checkout --detach` и commit, или rebase остановился на
  полпути), — отказ `DETACHED_COMMITS` словами в диалоге, worktree остаётся. Contract test на настоящем git
  (`test/contract/schedule-worktree.test.ts`): commit на detached HEAD → отказ, commit достижим; detached HEAD на коммите
  ветки удаляется.
- **Скрытые модели Codex.** `model/list` теперь с `includeHidden: true` (`src/main/vendors/codex/session.ts:514`); новый
  `VendorDriver.runnableModels` (`src/main/vendors/driver.ts:27`) у Codex — `codexRunnableModels`
  (`src/main/vendors/codex/capabilities.ts:193`): все id списка, без фильтра picker-а `shownModels`.
  `Session.runnableModels` (`src/main/agent/session.ts:790`) и `SessionRegistry.modelsOf` берут его вместо capabilities.
  Unit test со скрытой моделью — `test/unit/codex-capabilities.test.ts`, `test/unit/schedule-run-model.test.ts`.
- **Low.** `removeKeptWorktree` (`run.ts:1016-1018`) отказывает папке вне `<root>/.claude/worktrees/schedule-…`, ветке вне
  `schedule/` и worktree-у, где ещё работает живая Session (`sessionLiveIn` из `sharedRegistry().list()`, `app.ts:132`).
  `ScheduleStore.putRun` (`src/main/schedules/store.ts:263`) не затирает записанный `pr` копией с `pr: null` из памяти
  `ScheduledRuns`. Test-ы — `test/unit/schedule-run-lines.test.ts`, `test/unit/schedule-store.test.ts`.
- **`git worktree prune` убран.** Git 2.50 (проверено на временном репозитории): `git worktree remove --force <папка,
  которой нет>` даёт exit 0 и забывает только этот worktree; prune забывал бы все пропавшие worktree-ы Project-а. Contract
  test: забыт только свой пропавший worktree.
- Вне «Где в коде» в этом раунде: `src/main/vendors/driver.ts`, `src/main/vendors/codex/{capabilities,index,session}.ts`,
  `src/main/agent/session.ts` (список моделей, которые процесс запускает), `src/main/schedules/store.ts` (`pr`), их test-ы
  `test/unit/codex-capabilities.test.ts`, `test/contract/codex-session.test.ts`.

Проверено в раунде 2: test-ы модулей по имени — unit 51 файл (с test-ами страниц Feature) exit 0, contract 102 файла exit
0; `pnpm typecheck` exit 0; `pnpm lint` exit 0 (с `evidence-check --changed`); пять mutant-ов (held, sessionLiveIn,
pr в store, includeHidden, правило папки) — все красные.
