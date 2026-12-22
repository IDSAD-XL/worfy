# 25 — Guards судят Monitor как shell; Product Session не создаёт и не удаляет worktree

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/product-guard.test.ts` exit 0 · mac - · 6bbe5113f7cc5e5728248c0d235e6499a81f060b
- [ ] Contract test: Monitor `git push` в scheduled run-е — отказ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-claude-push.test.ts` exit 0 · mac - · 6bbe5113f7cc5e5728248c0d235e6499a81f060b
- [ ] Unit test: в Product Session EnterWorktree, ExitWorktree и Agent с `isolation: "worktree"` — отказ; Agent без
      `isolation` — проходит.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/product-guard.test.ts` exit 0 · mac - · 6bbe5113f7cc5e5728248c0d235e6499a81f060b
- [ ] gate fast зелёный.

## Тесты

- `test/unit/product-guard.test.ts` — пункты 1, 3 (extend).
- `test/contract/schedule-claude-push.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/agent/product-guard.ts` — `SHELL_TOOLS`, `productToolDecision`
- `src/main/vendors/claude/push-guard.ts` — `SHELLS`
- `src/main/vendors/claude/query.ts` — опции Product Session, если отказ идёт через `disallowedTools`
- `test/unit/product-guard.test.ts`, `test/contract/schedule-claude-push.test.ts` — test-ы

## Итог

- Monitor с `command` судят как Bash все три guard-а: Product guard, push guard scheduled run-а и memory guard. Часть
  worfy-polish 282 про память сделана здесь (решение Orchestrator-а). Monitor с `ws` без `command` проходит; Bash без
  команды — отказ, как раньше.
- Push guard отдаёт политике run-а Monitor как `Bash`: force push через Monitor получает отказ сразу, а не вопрос.
- EnterWorktree, ExitWorktree и Agent с `isolation` — отказ в `productToolDecision`. Не `disallowedTools`: он не
  различает Agent с `isolation` и без него и не даёт причины. `isolation: "remote"` — тоже отказ: это не запись git в этом
  репозитории, но такой агент работает в облаке, где guard его вызовов не судит.
- `gh pr checkout` и `gh pr co` — отказ. Файл после `<` и слово после `<<<` — не слова команды; поэтому
  `git branch < list.txt` теперь проходит как чтение.
- Contract test держит PowerShell в push guard-е: mutant, который знает только Bash, теперь красный.
- Границы: каким shell-ом Monitor работает на Windows, типы SDK (0.3.354) не говорят, команда читается как Bash;
  Subagent, чьё собственное определение просит worktree, проходит — в вызове этого не видно.
- Кроме «Где в коде» изменены `tool-targets.ts`, `memory-guard.ts`, их test-ы и страницы `product-session.md`,
  `claude-memory.md`, `schedules.md`. `query.ts` не менялся. gate fast не запускали: полный набор гоняет CI.
