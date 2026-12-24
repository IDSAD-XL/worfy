# 389 — Changes во время rebase читает worktree, а сбой git называет сбоем

Type: task
Status: claimed 2026-12-24T09:56Z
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

- [ ] Test-ы на настоящем git для пунктов 1 и 3 (merge- и apply-rebase) и с подменённым отказом для пункта 2; красные без исправления.
- [ ] Test: отсоединённый HEAD без rebase и папка вне git читаются, как прежде.
- [ ] Прежние test-ы Changes и workflow reader зелёные, mutant-ы красные. `docs/features/changes.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/changes/subjects.ts`, `src/main/workflow/reader.ts`
- `src/main/ipc/changes.ts`
