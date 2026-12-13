# 04 — старый ответ `prInbox.get` не заменяет новый в Pull requests

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M2

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `a0102fac3` `src/renderer/pr-inbox/usePrInbox.ts` держит одну копию PR inbox на Project для всего окна.
Каждый запрос `prInbox.get` получает номер (`load`, `:59`), и ответ кладётся в копию, только если он новейший из
пришедших: `newest` (`:52`) отвечает `false`, если `(applied.get(projectId) ?? 0) > request` (`:53`). Так ответ на
ранний запрос, пришедший после ответа на поздний, отбрасывается. Ранний ответ, пришедший первым, остаётся, пока не
придёт поздний: чтение при открытии вида (`readPrInboxOnOpen`, `:130`; worfy-polish 125) отвечает после того, как main
прочитал GitHub.

Выживший mutant: убрано `|| (applied.get(projectId) ?? 0) > request`. Test-ы остаются зелёными: test-ы чтения при
открытии вида (`test/unit/pr-inbox-view.test.tsx:1327`) отвечают на обычный запрос сразу, и ответы приходят по порядку.
С mutant-ом, если первый обычный запрос отвечает позже, чем чтение при открытии вида, его старый snapshot заменяет
свежий: Pull requests показывают устаревший список до следующего чтения.

## Что делаем

Добавить test в `test/unit/pr-inbox-view.test.tsx`, блок «the read on opening the view (worfy-polish 125)» (`:1327`).
Ответы main — через `answers` у `preload` (`:165`; тип `Answers`, `:162`): promise отвечает позже. Render — сам, как в
test-е на `:1346` (`preload` и `render(<PullRequestsView />)`): `view()` (`:916`) ждёт строк, а первый ответ придержан.

1. Два snapshot-а через `snapshotOf` (`:96`) и `row` (`:48`): A со строкой «Old title», B со строкой «New title».
2. `prInbox.get` без `opened` — первый вызов придержан на promise, чтение с `opened: true` отвечает B сразу.
3. `render(<PullRequestsView />)`, затем `setView('pull-requests')` → в списке строка «New title».
4. Отпустить первый вызов с A → строка «New title» на месте, «Old title» нет (`queryByText`).

С mutant-ом после шага 4 список показывает A.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/pr-inbox-view.test.tsx`: с mutant-ом «убрано
      `|| (applied.get(projectId) ?? 0) > request`» (`src/renderer/pr-inbox/usePrInbox.ts:53`) красный, без mutant-а —
      зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/pr-inbox-view.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/pr-inbox/usePrInbox.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/pr-inbox-view.test.tsx` exit 1 with the mutant (newest() without the request-order check), exit 0 without it · mac - · 1de9f3cbb678d7a8f41f33628ecbdb310db4e54a
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/pr-inbox-view.test.tsx` exit 0, 100 passed; the diff only adds a test · mac - · 1de9f3cbb678d7a8f41f33628ecbdb310db4e54a
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/pr-inbox-view.test.tsx` — критерий 1 (extend: блок «the read on opening the view (worfy-polish 125)», `:1327`; `preload`, `:165`; `Answers`, `:162`)

## Где в коде

- `src/renderer/pr-inbox/usePrInbox.ts` — `newest` (`:52`, проверка на `:53`), `load` (`:59`), `readPrInboxOnOpen` (`:130`).
- `test/unit/pr-inbox-view.test.tsx` — `row` (`:48`), `snapshotOf` (`:96`), `Answers` (`:162`), `preload` (`:165`), блок polish 125 (`:1327`).

## Итог

- Новый test в `test/unit/pr-inbox-view.test.tsx:1408`, последний в блоке «the read on opening the view
  (worfy-polish 125)». Обычный `prInbox.get` придержан на promise, который test отпускает сам; чтение при открытии вида
  отвечает snapshot-ом со строкой «New title» сразу. Потом первый запрос отвечает snapshot-ом со строкой «Old title» —
  в списке остаётся «New title», «Old title» нет. Таймеров нет.
- Код верен и сейчас: правки в `src/renderer/pr-inbox/usePrInbox.ts` нет. Существующие test-ы не тронуты; файл —
  100 passed.
- Mutant M2 (убрано `|| (applied.get(projectId) ?? 0) > request`, `usePrInbox.ts:53`) — exit 1, красный только новый
  test. Ещё два mutant-а тоже красные только на нём: убрано `applied.set(projectId, request)` (`:54`) и в `load`
  `if (!newest(projectId, request)) return` заменено на вызов без проверки (`:71`). Без mutant-а — exit 0.
