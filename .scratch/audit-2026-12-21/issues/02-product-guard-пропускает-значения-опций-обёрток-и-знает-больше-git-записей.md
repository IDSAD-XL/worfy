# 02 — Product guard и push guard scheduled run-а пропускают значения опций обёрток; больше команд записи git и gh

Type: task
Status: claimed 2026-12-22T01:23Z
Branch: audit-2026-12-21-02
Blocked by: —
Source: [spec.md](../spec.md), раздел «Guards Product Session и scheduled run-а», находки guards-2, guards-3; [ADR-0118](../../../docs/adr/0118-schedules.md)

Кто: агент. Глубина review — `medium`. Важность: MED (guards-2), LOW (guards-3).

## Что происходит

- `src/main/agent/product-guard.ts:415` (`refusedSimple`) ищет программу так:
  `words.findIndex((word) => … && !word.startsWith('-') && !/^\d+[smhd]?$/.test(word) && !LEADING_WORDS.has(programOf(word)))`.
  Флаг обёртки пропускается, его значение — нет. В `env -u X git push` программой становится `X`, проверка отвечает
  «можно». Так же проходят `timeout -s KILL 5 git push`, `env -C dir git push`, `xargs -I {} git push`.
- `pushCommand` (`product-guard.ts:386-388`) зовёт тот же `refusedSimple`; его использует push guard scheduled run-а
  (`src/main/vendors/claude/push-guard.ts:56`, ADR-0118). Дыра общая.
- `product-guard.ts:106` — `GIT_WRITES` = `add, commit, push, merge, rebase, reset`; `:108` — `GH_PR_WRITES` =
  `create, new, merge`. Product Session по правилу «не меняет репозиторий через git», но `git checkout`, `git pull`,
  `git stash`, `git restore`, `git cherry-pick`, `gh pr close`, `gh pr edit`, `gh api -X POST` проходят.

Guard защищает от промаха агента, а не от враждебного агента. Значит, нужны формы, которые агент пишет сам; `sudo -u`
и сборка команды из переменных — вне ticket-а.

## Что делаем

1. Для каждого слова из `LEADING_WORDS` — таблица его опций со значением (как `VALUED` в `pastRunners` Harness guard-а,
   `harness/hooks/guard.mjs:373`): `env -u -C -S`, `timeout -s -k`, `xargs -I -n -L -d -a -E`, `nice -n`. Значение
   такой опции пропускается вместе с флагом.
2. `GIT_WRITES` дополнить: `pull, checkout, switch, restore, stash, cherry-pick, revert, rm, mv, clean, apply, am, tag,
   branch, worktree`. `GH_PR_WRITES` дополнить: `close, reopen, edit, comment, review, ready`. `gh api` с `-X`/`--method`
   не `GET`, а также с `-f`/`-F` (неявный POST) — запись.
3. `docs/features/product-session.md:141` — список запрещённых команд следует коду.

Границы: инструмент Monitor в guard-ах — ticket 25 (тот же файл, поэтому он во второй Волне). Таблицы инструментов
сводит в один модуль worfy-polish 261 (другой Epic); этот ticket их состав не трогает.

## Готово, когда

- [ ] Unit test: `env -u X git push`, `timeout -s KILL 5 git push`, `xargs -I {} git push`, `env -C d git commit -m x`
      — отказ в Product Session; до исправления — «можно» (записано в PR).
- [ ] Contract test push guard-а scheduled run-а: `env -u X git push` — отказ.
- [ ] Unit test: `git checkout main`, `git pull`, `git stash`, `gh pr close 1`, `gh api -X POST repos/o/r/issues` —
      отказ; `git status`, `git log`, `gh pr view 1`, `gh api repos/o/r` — проходят.
- [ ] `docs/features/product-session.md` перечисляет те же команды, что код.
- [ ] Прежние случаи test-ов — без правки ожиданий; gate fast зелёный.

## Тесты

- `test/unit/product-guard.test.ts` — пункты 1, 3 (extend, рядом с `:255-276`).
- `test/contract/schedule-claude-push.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/agent/product-guard.ts` — `refusedSimple`, `LEADING_WORDS`, `GIT_WRITES`, `GH_PR_WRITES`, `pushCommand`
- `test/unit/product-guard.test.ts` — test-ы guard-а
- `test/contract/schedule-claude-push.test.ts` — test-ы push guard-а scheduled run-а
- `docs/features/product-session.md` — таблица запретов
