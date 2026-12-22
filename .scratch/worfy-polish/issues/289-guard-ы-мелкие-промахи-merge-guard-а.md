# 289 — Merge guard: ложный отказ pwsh -File, медленное длинное слово, env -u у соседних правил

Type: task
Status: claimed 2026-12-22T13:35Z
Branch: worfy-polish/289
Blocked by: —
Source: review PR #3257 (audit-2026-12-21/24), четыре low и соседние места вне diff-а, 2026-12-22

Кто: агент. Глубина review — `medium`. Guard защищает от промаха агента, а не от враждебного агента: новых форм записи
сверх списка не искать.

## Что делаем

1. `pwsh -File x.ps1 -Command "gh pr merge 1 --admin"` получает отказ, хотя слова после `-File x.ps1` — аргументы script-а.
2. Shell, которому дали файл (`curl … | bash script.sh -c x`), stdin не исполняет, а guard спрашивает.
3. Регулярное выражение `/.*[\\/]/` на слове в сотни тысяч знаков без «/» работает секунды: вместо него — `lastIndexOf`.
4. Четыре формы верны, но ни один test их не держит: `--eof` у `xargs`, `-ec` у `pwsh`, `&&` внутри `cmd /c`,
   `--rcfile` и `--init-file` у `bash`.
5. Соседние правила не видят команду за обёрткой с option-ом со значением (`env -u X …`): цели записи shell-а,
   определение программы, `git reset --hard` без кавычек за `cmd /c`. Они читают обёртку той же функцией, что merge guard.

## Готово, когда

- [ ] Test: формы п. 1 и 2 проходят, `pwsh -Command "gh pr merge 1 --admin"` по-прежнему получает отказ.
- [ ] Test: слово в 200 000 знаков без «/» разбирается быстрее секунды.
- [ ] Test: каждая форма п. 4; mutant «форма убрана» красный.
- [ ] Test: `env -u X git reset --hard` и `cmd /c git reset --hard` — тот же ответ, что без обёртки.
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/hooks/guard.mjs` — `shellTargets`, `programOf`, разбор обёрток
- `harness/hooks/tests/guard-merge.test.sh`, `harness/hooks/tests/guard.test.sh`
