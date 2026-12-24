# 389 — Changes во время rebase читает worktree, а сбой git называет сбоем

Type: task
Status: done 2026-12-24T15:11Z
PR: #3390
Branch: worfy-polish/389
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24, подтверждено красными test-ами (scan main-стороны Changes, 1, 3 и 5)

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Worktree посреди rebase.** Агент делает rebase, git остановился на конфликте. `git worktree list` печатает для такого worktree `detached` без ветки,
   `ticketWorktrees` (`src/main/workflow/reader.ts`) запись пропускает, и `ticketSubjects` (`src/main/changes/subjects.ts`) читает ветку как «нигде не открыта».
   Changes молча показывает commit-ы до rebase: ни Uncommitted, ни исправленных файлов, ни причины.
2. **Сбой git.** git отказал (папка другого владельца, timeout), а экран говорит «Ticket … has no worktree or branch to read»: `subjects.ts` глотает обе ошибки
   (`.catch(() => [])`), `ticketWorktrees` принимает любой код 128 за «вне git».
3. **«Show new commits» в review PR.** После force-push голова PR есть локально, а commit, на котором начато review, — нет. `prSource`
   (`src/main/ipc/changes.ts`) проверяет только head и base, и чтение отвечает «No branch <sha> in …» вместо чтения с GitHub.

## Что делаем

- **1.** Для Changes у записи `detached` имя ветки берётся из состояния rebase в git-папке worktree (`rebase-merge/head-name`, `rebase-apply/head-name`).
  Subject — worktree, с Uncommitted. Для остальных читателей `ticketWorktrees` ничего не меняется. Просто отсоединённый HEAD без rebase — как сейчас.
- **2.** Репозиторий, который не удалось прочитать, приходит с `error` и словами git-а; остальные репозитории Ticket-а показаны. «Нет ни worktree, ни ветки»
  говорится, только когда git так ответил. Папка вне git — как сейчас.
- **3.** Чтение с локального git выбирается, только если там есть все commit-ы, которые называет запрос; иначе GitHub.
- Чтение ничего не пишет в репозиторий (ADR-0110).

## Готово, когда

- [x] Test-ы на настоящем git для пунктов 1 и 3 (merge- и apply-rebase) и с подменённым отказом для пункта 2; красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts test/contract/changes-pr.test.ts` exit 0 · mac - · dc9e4fd6c780f95506f7d7997becdd121df36102
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts test/contract/changes-pr.test.ts` exit 0 · mac - · 6f819e35235728c29d6990c31d81dcb92a5d9d97
- [x] Test: отсоединённый HEAD без rebase и папка вне git читаются, как прежде.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts` exit 0 · mac - · dc9e4fd6c780f95506f7d7997becdd121df36102
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts` exit 0 · mac - · 6f819e35235728c29d6990c31d81dcb92a5d9d97
- [x] Прежние test-ы Changes и workflow reader зелёные, mutant-ы красные. `docs/features/changes.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes- test/unit/changes- test/contract/workflow- test/unit/workflow-` exit 0 · mac - · dc9e4fd6c780f95506f7d7997becdd121df36102
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/changes- test/unit/changes- test/contract/workflow- test/unit/workflow-` exit 0 · mac - · 6f819e35235728c29d6990c31d81dcb92a5d9d97
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3388 · - - · 717fe9a6b33327d07e9cd7d5ed8c7b5515e2ff87

## Где в коде

- `src/main/changes/subjects.ts`, `src/main/workflow/reader.ts`
- `src/main/ipc/changes.ts`

## Итог

**Worktree посреди rebase.** Changes один раз спрашивает у git общую git-папку репозитория и читает из неё файлы: `rebase-merge/head-name` или
`rebase-apply/head-name` самого checkout-а и каждого worktree, а папку worktree — из его `gitdir`. Работает и для submodule, `--separate-git-dir` и worktree
bare-репозитория. Файлы читаются, только когда обычный worktree Ticket-а не нашёлся.

**Какие base и head показаны.** Head — `HEAD` worktree, до которого дошёл rebase, base — merge-base с этим `HEAD`. Видны уже перенесённые commit-ы, конфликт
и незакоммиченное; ещё не перенесённых commit-ов нет, пока rebase не пойдёт дальше. Вариант «head — старая ветка» отвергнут: diff worktree-а против неё
показал бы чужие commit-ы новой базы как правки Ticket-а.

**Сбой git.** Репозиторий приходит записью с `error` и первой строкой слов git-а, остальные репозитории показаны; `changes.file` и `changes.commits` отвечают той
же ошибкой. «Вне git» — это код 128 и ни одного `.git` в папке и выше: слова git-а зависят от языка. Остановленный по времени git второй раз не спрашивается.
Папка checkout-а, которой нет на диске, раньше молча пропускалась, теперь приходит с «Project folder not found».

**«Show new commits».** Локальный git читает PR, только если в нём есть head, base и commit, который называет scope (Since my review или Commit), иначе GitHub.

**Workflow reader** не изменён (`src/main/workflow/reader.ts` тот же, что на main).

**Не сделано.** Если git отказывает только внутри обычного worktree, ошибка по-прежнему из `base.ts` («No base branch in …»). Если rebase брошен и в той же
папке сделан `git checkout --detach`, папка остаётся за веткой rebase, пока его не прервали: сам git тоже считает, что rebase идёт.

**После review (раунд 1).** Раньше git запускался сразу во всех detached worktree; теперь число запусков от их числа не зависит, это держит test (1 и 12
worktree). git, который отказал в папке rebase, даёт `error`, а не старые commit-ы. Rebase, брошенный ради другой ветки в той же папке, папку не держит.

Test-ы: `test/contract/changes-read.test.ts`, `test/contract/changes-pr.test.ts`, `test/contract/workflow-reader.test.ts`. 30 mutant-ов, все красные. gate fast не
запускался: полный run делает CI. На Windows локально не проверялось.
