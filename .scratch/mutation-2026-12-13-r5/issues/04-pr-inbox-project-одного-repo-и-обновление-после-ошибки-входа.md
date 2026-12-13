# 04 — PR inbox: Project одного repo и обновление после ошибки входа

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r5/04
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M3 и M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `33e8393fb` один PR inbox app собирается в `sharedPrInbox` (`src/main/ipc/pr-inbox.ts:109`).

- Папки репозиториев Project-а даёт `repoFolders` (`:68`): папки из layout Project-а (`projectLayouts().get(root)`), а
  если Harness не называет ни одного репозитория (Project из одного repo, `repos: []`), — корень Project-а. `:70` —
  `return layout.repos.length > 0 ? layout.repos.map((repo) => repo.path) : [root]`. Этим пользуются чтение PR inbox
  (`:116`) и Send ответов (`sharedPrReplySender`, `:138`, вызов на `:147`).
- После каждой проверки Health check (подписка на `healthReports()`, `:126`–`:130`) окна получают `prInbox.changed`
  только для Project-ов, у которых чтение PR inbox упало на входе в GitHub: `:128` —
  `if (reader.snapshot(project.id).signInFailed === true) toEveryWindow(…)`.

Два выживших mutant-а, test-ы остаются зелёными: `repoFolders` не экспортирован, а `sharedPrInbox` не вызывает ни
`test/contract/pr-inbox.test.ts`, ни `test/contract/pr-inbox-send.test.ts` — оба собирают `PrInbox` со своим `repos`.

- M3 — `> 0` → `>= 0` (`:70`): у Project-а из одного repo список папок пуст; PR inbox и Send читают пустой список
  repo, inbox пуст без ошибки.
- M4 — `=== true` → `!== true` (`:128`): после повторной проверки Health check Project с ошибкой входа не обновляется
  (окно показывает старую ошибку, хотя вход уже починен), а остальные Project-ы обновляются зря.

## Что делаем

Добавить test-ы в `test/contract/pr-inbox.test.ts`, новым блоком:

1. Project, layout которого `repos: []` → `repoFolders(root)` равно `[root]`; layout с двумя repo → их пути.
2. Два Project-а этой Machine, у одного `snapshot(id).signInFailed === true`, у другого `false`; событие `healthReports`
   → `prInbox.changed` ушёл ровно для первого.

Как дотянуться до кода. Первый путь — без изменения кода: вызвать `sharedPrInbox()` с `vi.mock` (с `importOriginal`,
остальные экспорты те же) для `projectStore` (`src/main/projects/store.ts`), `projectLayouts`
(`src/main/workflow/folder.ts`) и `toEveryWindow` (`src/main/broadcast.ts`); событие Health check — через
`healthReports().setChecks(…)` или `reportFailure`/`reportOk` (`src/main/first-run/health-reports.ts:122`, `:135`).
Если такие mock-и ломают другие test-ы файла, разрешено минимальное изменение кода: экспортировать `repoFolders` и
вынести тело подписки (`:127`–`:129`) в экспортированную функцию с теми же аргументами, без изменения поведения. Это
изменение записывается в «Итог».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Test-ы `refresh` из Epic-а mutation-2026-12-13-r2 (Ticket 03) дописываются в тот же файл: кто влит вторым, делает
rebase.

## Готово, когда

- [ ] Новые test-ы в `test/contract/pr-inbox.test.ts` убивают каждый свой mutant: «`> 0` → `>= 0`»
      (`src/main/ipc/pr-inbox.ts:70`) и «`=== true` → `!== true`» (`:128`). Исполнитель ставит каждый mutant отдельно в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts`), снимает mutant
      (`git checkout -- src/main/ipc/pr-inbox.ts`) и записывает exit code каждого из двух прогонов с mutant-ом (не 0) и
      прогона без mutant-а (0) как evidence. Если исполнитель экспортировал код для test-а, mutant ставится в тот же код
      после этого изменения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts` exit 1 with each mutant (M3 pr-inbox.ts:70 > 0 to >= 0, M4 :128 === true to !== true), exit 0 without · mac - · ef4b1242aaaa2d62a81547f78d7158c58d57f793
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts` exit 0, 68 of 68; the diff only adds one describe block with two tests · mac - · ef4b1242aaaa2d62a81547f78d7158c58d57f793
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/pr-inbox.test.ts` — критерии 1 и 2 (extend: новый блок; импорт из `src/main/ipc/pr-inbox`, `:19`)

## Где в коде

- `src/main/ipc/pr-inbox.ts` — `repoFolders` (`:68`), выбор папок (`:70`), `sharedPrInbox` (`:109`), подписка на Health check (`:126`), Project с ошибкой входа (`:128`).
- `src/main/workflow/folder.ts` — `projectLayouts` (`:201`).
- `src/main/projects/store.ts` — `projectStore` (`:355`).
- `src/main/first-run/health-reports.ts` — `subscribe` (`:94`), `reportFailure` (`:122`), `healthReports` (`:335`).
- `test/contract/pr-inbox.test.ts` — импорт (`:19`), блок Health check (`:1325`).

## Итог

- Новый блок `describe("the app's reader …")` в конце `test/contract/pr-inbox.test.ts` (`:1496`), два test-а;
  существующие test-ы и код не менялись. Код и сейчас верен: без mutant-ов файл зелёный, 68 из 68, exit 0.
- Путь к коду — первый из Ticket-а, без изменения кода и без экспорта: `vi.doMock` (с `importOriginal`) для
  `projectStore`, `projectLayouts` и `toEveryWindow`, модуль `src/main/ipc/pr-inbox.ts` грузится заново
  (`vi.resetModules`) в каждом test-е блока (`appModule`, `:1523`). `vi.doMock`, а не `vi.mock`: подмена не
  поднимается в начало файла и не трогает остальные 66 test-ов; после каждого test-а — `vi.doUnmock` и
  `vi.resetModules`.
- `:1553` — Project из одного repo (layout `repos: []`, корень — git-папка с origin `demo-org/api`) читает свой корень:
  `[demo-org/api]`; Project над двумя repo читает папки layout-а (`demo-org/api`, `demo-org/web`), а не свой корень
  (`demo-org/other`). `repoFolders` не экспортирован, и test зовёт `repos` из options собранного `PrInbox` так, как
  его зовёт каждое чтение (`reposOf`, `:1549`, приведение типа к закрытому полю `options`). Git-папки локальные,
  `git remote get-url` в сеть не ходит. Mutant M3 (`> 0` → `>= 0`, `:70`) — exit 1; дополнительный mutant
  (`> 0` → `> 99`: всегда корень) — exit 1.
- `:1569` — два Project-а, `snapshot(id).signInFailed` подменён (`vi.spyOn` на экземпляре reader-а): `true` у `p1`,
  `false` у `p2`; `healthReports().setChecks(…)` → `prInbox.changed` ровно один, для `p1`. Mutant M4
  (`=== true` → `!== true`, `:128`) — exit 1.
