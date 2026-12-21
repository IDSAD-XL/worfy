# 06 — PR inbox: свои комментарии, resolved thread-ы и репозитории не с github.com

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S12-M3, S12-M4 и S12-M5

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `2f3568507` PR inbox (`src/main/github/inbox.ts`, список pull request-ов, которые ждут человека) делает
три вещи, которые никакой test не держит.

1. `rowOf` (`:956`) считает новые комментарии строки (`newSinceSeen`) без комментариев самого человека (`viewer`):
   `(viewer === null || !same(comment.author, viewer)) && …` (`:958`).

   Выживший mutant S12-M3: условие автора убрано. Test-ы считают комментарии только коллеги (`ANA`,
   `test/contract/pr-inbox.test.ts:104`). С mutant-ом свой ответ в PR показывается как новый комментарий.

2. `unresolvedThreads` строки — только открытые thread-ы: `pull.threads.filter((thread) => !thread.isResolved).length`
   (`:981`).

   Выживший mutant S12-M4: фильтр убран, считаются все thread-ы. Во всех stub-ах test-ов thread-ы открытые
   (`isResolved: false`, `:99`). С mutant-ом строка и текст следующего шага показывают «N open threads» и для уже
   resolved thread-ов.

3. `remoteRepos` (`:994`) берёт только репозитории на github.com: `if (remote === null || remote.host !== 'github.com') continue`
   (`:999`).

   Выживший mutant S12-M5: `|| remote.host !== 'github.com'` убрано. Test ADR-0005 (`:1044`) проверяет папку без
   `origin` (`:1061`), но не `origin` на другом хосте. С mutant-ом Project с origin на GitLab или GitHub Enterprise
   получает term `repo:owner/name` в поиске по github.com: поиск может найти чужой репозиторий с тем же именем или
   упасть целиком.

## Что делаем

Добавить test-ы в `test/contract/pr-inbox.test.ts` новым блоком. `rowOf` экспортирован из `src/main/github/inbox.ts`
— test может звать его прямо (добавить в импорт `:16`); `remoteRepos` уже импортирован. Хелперы файла: `ME` (`:44`),
`ANA` (`:45`).

1. S12-M3: pull с одним комментарием от `ME`, созданным позже `seenAt` → `rowOf(pull, false, ME, seenAt).newSinceSeen`
   равно 0 (с mutant-ом 1); тот же pull с комментарием от `ANA` → 1 (контроль).
2. S12-M4: pull с thread-ами `[{ isResolved: true, … }, { isResolved: false, … }]` →
   `rowOf(pull, false, null, null).unresolvedThreads` равно 1 (с mutant-ом 2).
3. S12-M5: `remoteRepos(['/a'], git)`, где `git` — stub `GitRunner` (`src/main/workflow/stages.ts:49`), который на
   `remote get-url origin` отвечает `{ code: 0, stdout: 'https://gitlab.com/o/r.git\n' }` → `[]` (с mutant-ом `['o/r']`);
   тот же stub с `https://github.com/o/r.git` → `['o/r']` (контроль).

`rowOf` принимает уже прочитанный pull (`ReadPull`, `src/main/github/inbox.ts:294`), а не ответ GraphQL, как `stubPull`
(`:71`): test собирает `ReadPull` сам. Тот же test-файл дописывает открытый Ticket `mutation-2026-12-13-r5/04` (другие
mutant-ы, `src/main/ipc/pr-inbox.ts`): кто приземляется вторым, делает rebase.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test S12-M3 в `test/contract/pr-inbox.test.ts`: с mutant-ом «`(viewer === null || !same(comment.author, viewer)) && `
      убрано из фильтра `fresh`» (`src/main/github/inbox.ts:958`) красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts`),
      снимает mutant (`git checkout -- src/main/github/inbox.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts -t "row counts"` exit 1 with mutant S12-M3, file exit 0 without it · mac - · 5517b4cc75c7bfa4c5dd37df4e6eaf9fa8e60abf
- [ ] Test S12-M4 там же: с mutant-ом «`pull.threads.filter((thread) => !thread.isResolved).length` →
      `pull.threads.length`» (`inbox.ts:981`) красный, без mutant-а — зелёный; оба exit code записаны так же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts -t "row counts"` exit 1 with mutant S12-M4, file exit 0 without it · mac - · 5517b4cc75c7bfa4c5dd37df4e6eaf9fa8e60abf
- [ ] Test S12-M5 там же: с mutant-ом «`remote === null || remote.host !== 'github.com'` → `remote === null`»
      (`inbox.ts:999`) красный, без mutant-а — зелёный; оба exit code записаны так же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts -t "row counts"` exit 1 with mutant S12-M5, file exit 0 without it · mac - · 5517b4cc75c7bfa4c5dd37df4e6eaf9fa8e60abf
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts` exit 0, 71 of 71 · mac - · 5517b4cc75c7bfa4c5dd37df4e6eaf9fa8e60abf
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/pr-inbox.test.ts` — критерии 1, 2 и 3 (extend: новый блок; импорт `:16`; `ME`, `:44`; `ANA`, `:45`; `stubPull`, `:71`)

## Где в коде

- `src/main/github/inbox.ts` — `rowOf` (`:956`, `fresh` на `:958`, `unresolvedThreads` на `:981`), `remoteRepos` (`:994`, хост на `:999`).
- `src/main/workflow/stages.ts` — тип `GitRunner` (`:49`).
- `test/contract/pr-inbox.test.ts` — импорт (`:16`), `stubPull` (`:71`), test ADR-0005 (`:1044`).

## Итог

- Новый блок «row counts and the repositories read» в `test/contract/pr-inbox.test.ts:1586`, три test-а. Код верен,
  правки кода нет; существующие test-ы не изменены — только импорт `:16` дополнен `rowOf` и `ReadPull`, и добавлен
  импорт типа `GitRunner` (`:21`).
- `ReadPull` test собирает сам (`readPull`, `:1591`), а не через `stubPull`: `rowOf` принимает уже прочитанный pull.
- S12-M3 (`:1618`): комментарий `ME` после `seenAt` → `newSinceSeen` 0, тот же от `ANA` → 1. С mutant-ом — exit 1.
- S12-M4 (`:1625`): thread-ы resolved и открытый → `unresolvedThreads` 1. С mutant-ом — exit 1.
- S12-M5 (`:1630`): stub `GitRunner` с origin на gitlab.com → `[]`, на github.com → `['o/r']`. С mutant-ом — exit 1.
- Без mutant-ов весь файл — exit 0, 71 из 71. `pnpm typecheck`, `pnpm lint` — exit 0. `ci-ok` ждёт Orchestrator.
