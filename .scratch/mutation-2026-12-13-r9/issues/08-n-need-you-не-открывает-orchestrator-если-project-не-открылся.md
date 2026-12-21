# 08 — «N need you» не открывает Orchestrator, если Project не открылся

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `a0102fac3` часть «N need you» на карточке Project-а в боковой панели (`src/renderer/shell/sidebar/ProjectsSection.tsx`)
открывает разговор с Orchestrator-ом этого Project-а: `openNeedYou` (`:588`) сначала открывает Project
(`openProject`, `src/renderer/projects/useProjects.ts:148`; для Project-а этой Machine — `projects.select`), и если тот
отказал, показывает причину и выходит: `if (failure !== undefined) return fail(failure)` (`:591`). Только потом панель
Project-а переходит на Work, а `openOrchestrator` (`src/renderer/session/navigation.ts:290`) переключает окно на Session
view и шлёт `orchestrator.open`, который стартует Orchestrator.

Выживший mutant: `return fail(failure)` → `fail(failure)`. Test-ы остаются зелёными: test «N need you»
(`test/unit/sidebar-all-projects.test.tsx:327`) берёт только удачное открытие. С mutant-ом Project не открылся, а окно
всё равно уходит на Session view и стартует Orchestrator Project-а, который человек открыть не смог. Если и
`orchestrator.open` откажет, его причина заменит причину отказа открытия.

## Что делаем

Добавить test в `test/unit/sidebar-all-projects.test.tsx`, блок «Project cards» (`:301`), рядом с test-ом на `:327`.
Отказ открытия — через `selectRefusal` (`:68`; stub отвечает им на `projects.select`, `:101`–`:102`), как в test-е на
`:185`. Действия — через то, что видит человек:

1. `selectRefusal = 'the Project folder is gone'`, вид — Canvas (`useNavigation.setState({ view: 'canvas', … })`, как на
   `:331`), `mountSection('ProjectsSection')` (`:131`), строка карточки beta — «1 busy·1 need you».
2. Клик по `partOf(BETA.id, 'need-you')` (`:383`).
3. `findByRole('alert')` содержит «the Project folder is gone»; вызовов `orchestrator.open` нет; вид остался `canvas`;
   вкладка панели beta не стала `work`.

С mutant-ом на шаге 3 уходит `orchestrator.open`, а вид — `session`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/sidebar-all-projects.test.tsx`: с mutant-ом «`return fail(failure)` → `fail(failure)`»
      (`src/renderer/shell/sidebar/ProjectsSection.tsx:591`) красный, без mutant-а — зелёный. Исполнитель ставит mutant
      в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/sidebar-all-projects.test.tsx`),
      снимает mutant (`git checkout -- src/renderer/shell/sidebar/ProjectsSection.tsx`) и записывает оба exit code как
      evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-all-projects.test.tsx` exit 0 without the mutant, exit 1 with return fail(failure) -> fail(failure) at ProjectsSection.tsx:591 · mac - · 4994d51b29ce9e193867dcbd9f2fdae27113e13b
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-all-projects.test.tsx` exit 0, 17 passed; only a new test added · mac - · 4994d51b29ce9e193867dcbd9f2fdae27113e13b
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/sidebar-all-projects.test.tsx` — критерий 1 (extend: блок «Project cards», `:301`; `selectRefusal`, `:68`; `mountSection`, `:131`; `partOf`, `:383`)

## Где в коде

- `src/renderer/shell/sidebar/ProjectsSection.tsx` — `fail` (`:501`), `openNeedYou` (`:588`, выход на `:591`).
- `src/renderer/projects/useProjects.ts` — `openProject` (`:148`).
- `src/renderer/session/navigation.ts` — `openOrchestrator` (`:290`): Session view и `orchestrator.open`.
- `test/unit/sidebar-all-projects.test.tsx` — `selectRefusal` (`:68`), stub `projects.select` (`:101`), `mountSection` (`:131`), test отказа открытия (`:185`), test «N need you» (`:327`).

## Итог

- Новый test в `test/unit/sidebar-all-projects.test.tsx`, блок «Project cards», сразу после test-а «N need you»
  (`:346`): `projects.select` отвечает отказом «the Project folder is gone», клик по «need you» карточки beta
  показывает alert с этой причиной, `orchestrator.open` не уходит, вид остаётся `canvas`, вкладка панели beta — не Work.
- Код верен и сейчас: правки в `src/renderer/shell/sidebar/ProjectsSection.tsx` нет. Существующие test-ы не тронуты.
- Mutant-ы: M6 `return fail(failure)` → `fail(failure)` — exit 1 (уходит `orchestrator.open`); `return fail(failure)` →
  `return` — exit 1 (alert не найден); без mutant-ов — exit 0, 17 из 17.
- Code story: [stories/08-…](../stories/08-n-need-you-не-открывает-orchestrator-если-project-не-открылся.md).
