# 346 — Changes: ветка из строки Branch:, свежая Session Codex в «To», удалённая папка worktree

Type: task
Status: done 2026-12-23T22:33Z
PR: #3340
Branch: worfy-polish/346
Blocked by: None — can start immediately
Source: чтение `src/main/changes/` на main `2fa900806`, 2026-12-23; три дефекта, каждый с красным test-ом

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Незакоммиченная работа не видна**, если ветка Ticket-а названа только строкой `Branch:` (так в Silent mode). Агент пишет в worktree на
   ветке `fix/login-timeout`, а Changes показывает одни commit-ы, пункта Uncommitted нет; без commit-ов список пуст и ошибки нет.
   `ticketWorktrees` (`src/main/workflow/reader.ts:730`) оставляет только ветки вида `<epic>/<NN>`, поэтому сравнение со строкой `Branch:` в
   `src/main/changes/subjects.ts:74` такого worktree не видит. `docs/features/changes.md` обещает обратное.
2. **«To» выбирает старую Session.** К Ticket-у привязаны Session Claude Code девятидневной давности и Session Codex, которая писала минуту
   назад. По умолчанию стоит старая: время последней записи берётся только из истории Claude Code (`src/main/ipc/changes.ts:271-275`), у
   Codex его нет. Комментарий уходит старой Session, и worfy её запускает.
3. **Папку worktree удалили руками** без `git worktree remove`: Changes пишет «No base branch in repo…», хотя `main` на месте, и commit-ов
   ветки не показывает до `git worktree prune`. `src/main/changes/subjects.ts:73-75` берёт worktree, который git пометил `prunable`, а
   `src/main/changes/base.ts:84` считает сбой git-а в несуществующей папке ответом «ветки нет».

## Что делаем

- Changes находит worktree по той же ветке, по которой находит Ticket: и `<epic>/<NN>`, и строка `Branch:`, в основном checkout-е тоже. Что
  видят остальные читатели `ticketWorktrees` (Board, watch), не меняется.
- Время последней записи Session Codex участвует в выборе «To» наравне с Claude Code. Действия на PR (`src/main/ipc/actions.ts`) читают время
  так же: если дефект есть и там, чинится одним местом.
- Worktree без папки пропускается, Ticket читается по ветке.

## Готово, когда

- [x] Test на настоящем git: ветка из `Branch:` в worktree и в основном checkout-е даёт `worktree` с незакоммиченными и новыми файлами; чужая
  ветка с похожим именем не подходит.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts` exit 0 · mac - · 472e75a1a9fa61b09f9250fc928883ac9d003b27
- [x] Test: Board и статус Ticket-ов по этим worktree-ам не изменились.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts test/unit/workflow-branches-gone.test.ts` exit 0 · mac - · 472e75a1a9fa61b09f9250fc928883ac9d003b27
- [x] Test: «To» по умолчанию — Session с более новой записью, какого бы Vendor-а она ни была; недоступная история Codex не мешает списку.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-targets.test.ts test/contract/changes-targets-app.test.ts --repeats 9` exit 0 · mac - · 472e75a1a9fa61b09f9250fc928883ac9d003b27
- [x] Test на настоящем git: папка worktree удалена руками, Changes показывает commit-ы ветки без ошибки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts` exit 0 · mac - · 472e75a1a9fa61b09f9250fc928883ac9d003b27
- [x] `docs/features/changes.md` верна. Mutant-ы красные.
  - evidence: commit pass · Changes: read the worktree of a Branch: line, pass over a deleted one, count Codex records in "To" · - - · 472e75a1a9fa61b09f9250fc928883ac9d003b27
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3338 · - - · 482ed5a4cce5b80d8a71fb8c8abfd34183a71c58

## Где в коде

- `src/main/changes/subjects.ts`, `src/main/workflow/reader.ts`
- `src/main/ipc/changes.ts`, `src/main/changes/targets.ts`

## Итог

**Ветка из строки `Branch:`.** `ticketWorktrees` получила параметр: какие ветки подходят. По умолчанию прежнее `<epic>/<NN>`, его и берут
Board и watch; Changes передаёт `branchNamesTicket` своего Ticket-а, в основном checkout-е тоже. Когда открыты и `<epic>/<NN>`, и ветка из
строки, берётся ветка из строки.

**«To».** Время последней записи считает `lastRecords` (`src/main/changes/targets.ts`): сначала история Claude Code, а для Session без
времени — список thread-ов Codex, который main держит для Canvas. Codex ждём не дольше 2 секунд; не ответил или сломан — список приходит с тем
временем, что уже известно. Session Codex, о которой Codex ещё не сказал, стоит после остальных.

**Действия на PR** (`src/main/ipc/actions.ts`) не изменены: они берут только Session Claude Code
(`ActionLauncher.ticketSession`), поэтому время Codex им не нужно и дефекта там нет.

**Удалённая папка worktree.** Признак — нет `.git` в папке, а не пометка git-а `prunable`: у worktree с `git worktree lock` её нет. Папка без
`.git` внутри checkout-а тоже пропускается: git поднялся бы выше и выдал изменения checkout-а за изменения Ticket-а.

**После review (раунд 1).** У submodule и у checkout-а с `--separate-git-dir` git называет главным worktree папку git-а, и живой checkout
пропускался. Теперь для такой записи worfy спрашивает git, где рабочая папка этой ветки: сначала в checkout-е Project-а, потом в самой
папке git-а, и только если это правда папка git-а, а не остаток worktree внутри чужого репозитория. «Папки нет» — только ENOENT и ENOTDIR; при другой ошибке worktree остаётся, и на экран выходит ошибка git-а.

Test-ы: `test/contract/changes-read.test.ts`, `test/contract/changes-targets.test.ts`, новый `test/contract/changes-targets-app.test.ts`,
`test/contract/workflow-reader.test.ts`. 18 mutant-ов, все красные. gate fast не запускался: полный run делает CI. Windows не проверялась.
