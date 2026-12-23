# 343 — Schedule для Project-а из нескольких репозиториев: Accept, карточка Assistant-а, история

Type: task
Status: done 2026-12-23T20:49Z
PR: #3337
Branch: worfy-polish/343
Blocked by: 341, 342
Source: владелец, 2026-12-23: «нужно что бы была возможность добавлять schedules по проекту с несколькими репозиториями»

Кто: агент. Глубина review — `medium`.

## Что происходит

После ticket-а 342 run умеет работать в нескольких репозиториях, но принять такой Schedule нельзя: Accept требует git в папке Project-а
(`noGit`, `src/renderer/schedules/schedule-form.ts:163`).

## Что делаем

- Schedule принимается, если папка Project-а — git repository или его Profile называет репозитории и каждый из них — git repository. Иначе
  причина называет репозиторий, которого не хватает.
- Редактор и карточка Assistant-а показывают, где пойдёт run: `Runs in: <репозиторий>, <репозиторий>`. Выбора репозиториев нет: run
  получает все.
- Tool Assistant-а предлагает Schedule и для такого Project-а.
- История показывает worktree-ы и PR по репозиториям; Remove worktree перечисляет в диалоге всё, что уйдёт. PR каждой ветки находит PR
  inbox своего репозитория.
- Schedule с одним репозиторием выглядит как раньше.

## Готово, когда

- [x] Test-ы: Project из двух репозиториев принимается в редакторе и в карточке; без git в одном из них — нет, причина называет его.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-attention.test.ts test/unit/schedule-run-outcome.test.ts test/unit/assistant-attention-sources.test.ts test/unit/assistant-duties.test.ts test/unit/schedule-editor.test.tsx test/unit/assistant-schedule-card.test.tsx test/unit/assistant-schedule-tools.test.ts test/unit/schedule-store.test.ts test/unit/schedules-view.test.tsx --repeats 9` exit 0 · mac - · 266a0ca596001cba2dd510a964a1ff3ddce1e47f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-several-repositories.test.ts test/contract/linked-answers.test.ts test/unit/link-access.test.ts --repeats 9` exit 0 · mac - · 266a0ca596001cba2dd510a964a1ff3ddce1e47f
- [x] Test: предложение Assistant-а для такого Project-а доходит до карточки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-attention.test.ts test/unit/schedule-run-outcome.test.ts test/unit/assistant-attention-sources.test.ts test/unit/assistant-duties.test.ts test/unit/schedule-editor.test.tsx test/unit/assistant-schedule-card.test.tsx test/unit/assistant-schedule-tools.test.ts test/unit/schedule-store.test.ts test/unit/schedules-view.test.tsx --repeats 9` exit 0 · mac - · 266a0ca596001cba2dd510a964a1ff3ddce1e47f
- [x] Test-ы истории: два оставшихся worktree-а, два PR, диалог Remove worktree.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-run-attention.test.ts test/unit/schedule-run-outcome.test.ts test/unit/assistant-attention-sources.test.ts test/unit/assistant-duties.test.ts test/unit/schedule-editor.test.tsx test/unit/assistant-schedule-card.test.tsx test/unit/assistant-schedule-tools.test.ts test/unit/schedule-store.test.ts test/unit/schedules-view.test.tsx --repeats 9` exit 0 · mac - · 266a0ca596001cba2dd510a964a1ff3ddce1e47f
- [x] `docs/features/schedules.md`, `docs/features/projects.md` и Guide обновлены. Mutant-ы красные.
  - evidence: commit pass · worfy-polish/343: a Schedule for a Project over several repositories: Accept, the Assistant's card, the history · - - · 33784a2f81d10382163ddb4151e340ffcdcd5793
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3336 · - - · 921bd5627a96de49e8b6a876e36921bb1da416da
- [ ] (вручную) Владелец принимает Schedule для Project-а из нескольких репозиториев, Run now проходит до конца.

## Где в коде

- `src/renderer/schedules/schedule-form.ts`, `src/renderer/schedules/ScheduleEditor.tsx`, `src/renderer/schedules/ScheduleHistory.tsx`
- `src/renderer/assistant/ScheduleProposalCard.tsx`
- `src/main/assistant/proposals/book.ts`, `src/main/mcp/app-server.ts`
- `src/main/schedules/run.ts` (`notePullRequests`)

## Итог

Schedule для Project-а из нескольких репозиториев принимается в редакторе и в карточке Assistant-а, а история показывает worktree и PR
каждого репозитория. Schedule с одним репозиторием выглядит и читается как раньше, его диалог Remove worktree не изменён.

**Решения.**

- **Accept спрашивает main** через новый канал `schedules.place`. Main смотрит тем же кодом, что run на старте (`schedulePlace`,
  `src/main/schedules/repositories.ts`), поэтому форма, карточка, tool Assistant-а и run отвечают одинаково. Канал только для этой
  Machine: Linked machine его не вызывает.
- **Отказ называет репозиторий**: `A run cannot work in this project: <причина>.` Прежний текст про git repository остался для
  папки без git, Profile которой репозиториев не называет. У репозитория без commit-а и у папки внутри чужого репозитория причины свои.
- **Строка `Runs in: api, apps/web`** видна только у Project-а из нескольких репозиториев. Если main отвечает дольше 0,3 с, у кнопки стоит
  «Reading the repositories of the project…», у любого Project-а. После отказа ответ запрашивается снова, когда окно получает фокус.
- **История**: под run-ом список репозиториев: PR, offline и что осталось — worktree, ветка или ничего. В самой строке такого run-а
  этих слов больше нет.
- **Диалог Remove worktree** называет папку run-а, каждый оставшийся worktree, прочие файлы в папке и что потеряется. Если один
  репозиторий отказал, а другие ушли, диалог остаётся открытым и называет только оставшееся.

**Что стало строже для одного репозитория.** Папка внутри чужого репозитория и репозиторий без commit-а раньше проходили Accept, а run в
них не стартовал. Теперь отказывает сам Accept.

**Не сделано.** `schedules.create` и `schedules.accept` в main место run-а не проверяют: это делают окно и tool, а run проверяет ещё раз
на старте. `docs/features/ru/schedules.md` о нескольких репозиториях не говорит.

Проверка: test-ы редактора, карточки, tool-а, истории и contract test-ы на настоящем git, по 10 повторов, exit 0; 8 mutant-ов, все
красные; `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run делает CI. Windows и вид в окне Electron здесь не
проверялись.
