# 25 — Guards судят Monitor как shell; Product Session не создаёт и не удаляет worktree

Type: task
Status: claimed 2026-12-22T04:50Z
Branch: audit-2026-12-21-25
Blocked by: 02
Source: [spec.md](../spec.md), раздел «Guards Product Session и scheduled run-а», находка guards-1; заметка «Вне ticket-а» в worfy-polish 256

Кто: агент. Глубина review — `low`. Важность: LOW. Во второй Волне: тот же `product-guard.ts`, что ticket 02.
Начинать после worfy-polish 256 (Monitor в "Always allow") и 261 (одна таблица shell- и файловых инструментов): оба
меняют эти таблицы; если 261 уже свёл их в один модуль, Monitor вносится туда.

## Что происходит

- Инструмент Monitor запускает shell-команду из поля `command` (SDK: `MonitorInput.command`, «Shell command or script»).
- `src/main/agent/product-guard.ts:103` — `SHELL_TOOLS = new Set(['Bash', 'PowerShell'])`; `:146-147` — всё, что не в
  таблицах, получает `ALLOW`. Monitor с `git commit` проходит запрет Product Session.
- `src/main/vendors/claude/push-guard.ts:36` — `SHELLS = { Bash: 'bash', PowerShell: 'powershell' }`; `:53` — неизвестный
  инструмент проходит. Monitor с `git push` проходит push guard scheduled run-а.
- По тому же `ALLOW` (`product-guard.ts:146-147`) в Product Session проходят EnterWorktree (создаёт ветку и worktree),
  ExitWorktree с удалением worktree и Agent с `isolation: "worktree"`: это записи git, которые Product Session делать не
  должна (`docs/features/product-session.md:141` запрещает ей менять репозиторий через git). Решения, которое их
  разрешает, нет: `.scratch/worfy-product-session/spec.md:188` говорит только о списке Bash.
- worfy-polish 256 прямо оставляет Monitor отдельному ticket-у («Вне ticket-а»).

Агент запускает Monitor, чтобы следить за выводом (`tail -f`), а worktree в Product Session — редкий промах; guard
защищает от промаха, не от враждебного агента. Отсюда LOW.

## Что делаем

1. Monitor с непустым `command` судится как `Bash` в Product guard и в push guard; Monitor без `command` — как сейчас.
2. Для Session вида `product` EnterWorktree, ExitWorktree и Agent с непустым `isolation` получают отказ: либо в
   `productToolDecision` с причиной, которую видит агент, либо через `disallowedTools` в опциях запроса
   (`src/main/vendors/claude/query.ts`, ветка `request.kind === 'product'`, `:447`). Выбор — в PR, с причиной; Agent без
   `isolation` проходит, как сейчас.
3. `memory-guard.ts:60` держит ту же таблицу shell-инструментов; если 261 ещё не свёл таблицы, memory guard — вне
   ticket-а (запись в память через Monitor — не тот промах, от которого он защищает).
4. `gh pr checkout` (и `gh pr co`) переключает branch, а guard его пропускает: добавить в `GH_PR_WRITES` (review PR #3213).
5. `< list xargs git add` проходит: файл перенаправления ввода `<` читается как программа; пропускать его, как файл `>`
   (`simpleCommands`, review PR #3213).

## Готово, когда

- [ ] Unit test: Monitor `git commit -m x` в Product Session — отказ; Monitor `tail -f a.log` — проходит.
- [ ] Contract test: Monitor `git push` в scheduled run-е — отказ.
- [ ] Unit test: в Product Session EnterWorktree, ExitWorktree и Agent с `isolation: "worktree"` — отказ; Agent без
      `isolation` — проходит.
- [ ] gate fast зелёный.

## Тесты

- `test/unit/product-guard.test.ts` — пункты 1, 3 (extend).
- `test/contract/schedule-claude-push.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/agent/product-guard.ts` — `SHELL_TOOLS`, `productToolDecision`
- `src/main/vendors/claude/push-guard.ts` — `SHELLS`
- `src/main/vendors/claude/query.ts` — опции Product Session, если отказ идёт через `disallowedTools`
- `test/unit/product-guard.test.ts`, `test/contract/schedule-claude-push.test.ts` — test-ы
