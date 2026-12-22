# 289 — Merge guard: ложный отказ pwsh -File, медленное длинное слово, env -u у соседних правил

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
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
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh && bash harness/hooks/tests/guard-areas.test.sh` exit 0 · mac - · ded10c9e129e622e637b26e035c601d9f82ee7e8
- [ ] Test: слово в 200 000 знаков без «/» разбирается быстрее секунды.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · ded10c9e129e622e637b26e035c601d9f82ee7e8
- [ ] Test: каждая форма п. 4; mutant «форма убрана» красный.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · ded10c9e129e622e637b26e035c601d9f82ee7e8
- [ ] Test: `env -u X git reset --hard` и `cmd /c git reset --hard` — тот же ответ, что без обёртки.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0 · mac - · ded10c9e129e622e637b26e035c601d9f82ee7e8
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3278 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `harness/hooks/guard.mjs` — `shellTargets`, `programOf`, разбор обёрток
- `harness/hooks/tests/guard-merge.test.sh`, `harness/hooks/tests/guard.test.sh`

## Итог

- П. 1: `scriptOf` не берёт script из слов после `-File x.ps1`. `-Command` раньше `-File` и `-File` без файла — прежний отказ.
- П. 2: `givesFile` отвечает, дан ли shell-у файл. Не файл: `-`, `/dev/stdin`, слово после `-s`, нераскрытая переменная,
  значение option-а (`-eo pipefail`), операнд `cmd`. `pwsh x.ps1` без `-File` файлом не считается.
- П. 3: `lastPart` на `lastIndexOf` вместо выражения. То же выражение (только с «/») стояло ещё в двух местах,
  `leadingWord` и `silentCheck`; каждое одно держало guard дольше 15 секунд, поэтому исправлены все.
- П. 4: test-ы на `xargs --eof`, `pwsh -ec`, `"&&"` внутри `cmd /c`, `--rcfile` и `--init-file`.
- П. 5: обёртку снимает `pastWrappers`, общая для merge guard-а, целей записи и `programOf`; `cmd /c git reset --hard`
  раздел 1 читает через `scriptOf`. `env -u X git reset --hard` получал отказ и раньше, test теперь это держит.
- Файла `guard.test.sh` в репозитории нет: test-ы раздела 1 стоят в `guard-silent.test.sh`, целей записи — в
  `guard-areas.test.sh`, `ticket mark` и `profile-set` — в `guard-marks.test.sh`.
- Старый и новый guard сверены на всех командах test-ов: 2379 вызовов, 1421 разная команда. Из отказа в пропуск перешли только
  формы п. 1 и 2. 25 mutant-ов красные.
- Вне Ticket-а: `silentCheck` не видит `git commit` за `env -u X`; `pwsh -File x.ps1 -Command "git reset --hard"` по-прежнему
  получает отказ раздела 1, который читает каждое слово с пробелом. Оба — в 297.

gate fast не запускался: полный run делает CI.
