# 24 — Guard: merge guard пропускает значения опций обёрток и читает `pwsh -Command` и `cmd /c`

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: audit-2026-12-21-24
Blocked by: 01
Source: [spec.md](../spec.md), раздел «Guard hook-а Harness», находки harness-hooks-4, harness-hooks-5

Кто: агент. Глубина review — `medium`. Важность: MED (harness-hooks-4, подтверждена запуском guard-а), LOW
(harness-hooks-5). Во второй Волне: тот же `harness/hooks/guard.mjs`, что ticket 01.

## Что происходит

- `harness/hooks/guard.mjs:1956-1965` (`pastWrappers`) снимает обёртки так: `while (w.length && (/^-/.test(w[0]) || … ||
  /^\d+(\.\d+)?[smhd]?$/.test(w[0]))) w = w.slice(1)`. Флаг `-u`, `-s`, `-I` снимается, а его значение (`X`, `KILL`,
  `{}`) становится программой. `env -u X gh pr merge 1 --admin`, `timeout -s KILL 60 gh pr merge 1 --admin`,
  `xargs -I {} gh pr merge {} --admin` проходят merge guard. Та же функция кормит `osSettingsOf`, `runsStdin`,
  `runsDownload`, `runOf` — у них та же дыра.
- `guard.mjs:2181-2185` — shell-скрипт ищется флагом `/^-[A-Za-z]*c[A-Za-z]*$/`: в `-Command` нет строчной `c`, так что
  `pwsh -Command "gh pr merge 1 --admin"` проходит. `cmd` нет в `AREA_SHELLS` (`:1966`): `cmd /c gh pr merge …` проходит.

Guard защищает от промаха агента: `timeout`, `xargs`, `pwsh -Command` на Windows агент пишет сам. `sudo` — вне ticket-а.

## Что делаем

1. `pastWrappers` использует `pastRunners` (`:373`): у него уже есть таблица `VALUED` опций со значением для каждой
   обёртки (`env -u/-C`, `timeout -s/-k`, `xargs -I…`).
2. Для `pwsh`/`powershell` скрипт — после `-c`, `-Command`, `-EncodedCommand` (без учёта регистра; `-EncodedCommand`
   декодируется из base64 UTF-16LE). `cmd` добавлен с `/c` и `/k`: скрипт — остаток строки.

## Готово, когда

- [ ] Test: `env -u X gh pr merge 1 --admin`, `timeout -s KILL 60 gh pr merge 1 --admin`,
      `xargs -I {} gh pr merge {} --admin` — отказ; до исправления — проходят (записано в PR).
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0, 345 passed (exit 1, 24 failed, on the code before the change) · mac - · 6f07a38ddd2ae6267a7ec51e25eba04ff8c513af
- [ ] Test: `pwsh -Command "gh pr merge 1 --admin"`, `powershell -c "gh pr merge 1 --admin"`,
      `cmd /c gh pr merge 1 --admin` — отказ.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0, 345 passed (exit 1, 24 failed, on the code before the change) · mac - · 6f07a38ddd2ae6267a7ec51e25eba04ff8c513af
- [ ] Прежние случаи таблицы обёрток (`guard-merge.test.sh:386-410`) — без правки ожиданий; gate fast зелёный.

## Тесты

- `harness/hooks/tests/guard-merge.test.sh` — пункты 1, 2 (extend).

## Где в коде

- `harness/hooks/guard.mjs` — `pastWrappers`, `AREA_SHELLS`, разбор `-c` у shell-ов
- `harness/hooks/tests/guard-merge.test.sh` — test-ы merge guard-а

## Итог

- `pastWrappers` удалён: разделы 5 (защищённые области) и 6 (merge) guard-а снимают обёртки через `pastRunners`, где у
  опций есть таблица значений. `env -u X`, `timeout -s KILL 60`, `xargs -I {}` перед `gh pr merge 1 --admin` — отказ.
- Из таблицы `xargs` убраны `--replace`, `--max-lines` и `--eof`: своё значение они берут только через `=`, и иначе
  `xargs --replace gh pr merge {} --admin` начал бы проходить. Добавлен кластер вида `-0I {}`.
- Скрипт shell-а находит одна функция `scriptOf`: `-c` у POSIX shell-ов, `-Command` и `-EncodedCommand` с их короткими
  формами у PowerShell, `/c`, `//c` и `/k` у `cmd`. `cd` внутри скрипта с `\` и с `/d` меняет папку, по которой ищется Project.
- `-c` ищется только среди опций самого shell-а: `bash tools/x.sh -check "gh pr merge 1 --admin"` раньше получал ложный
  отказ, теперь проходит. `curl … | bash -lc 'cat > f'` тоже больше не отказ, а `curl … | cmd` — отказ.
- Обычные команды из брифа проходят; список — в `harness/hooks/tests/guard-merge.test.sh`. На 286 командах корпусов
  guard-pipe решения до и после совпали.
- Отказ раздела 1 скрипту в кавычках для `ssh`, `docker`, `pwsh`, `cmd`, `wsl` не менялся.
- Не читается: `powershell "…"` без опции, скрипт из файла и stdin. Gate fast локально не запускался (решение Orchestrator-а):
  полный набор test-ов гоняет CI.
- Ветка — `audit-2026-12-21-24`: имя `audit-2026-12-21/24` git не создаёт, пока есть ветка `audit-2026-12-21`.
