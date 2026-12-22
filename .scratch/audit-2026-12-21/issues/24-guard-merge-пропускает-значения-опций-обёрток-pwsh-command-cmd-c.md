# 24 — Guard: merge guard пропускает значения опций обёрток и читает `pwsh -Command` и `cmd /c`

Type: task
Status: open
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
- [ ] Test: `pwsh -Command "gh pr merge 1 --admin"`, `powershell -c "gh pr merge 1 --admin"`,
      `cmd /c gh pr merge 1 --admin` — отказ.
- [ ] Прежние случаи таблицы обёрток (`guard-merge.test.sh:386-410`) — без правки ожиданий; gate fast зелёный.

## Тесты

- `harness/hooks/tests/guard-merge.test.sh` — пункты 1, 2 (extend).

## Где в коде

- `harness/hooks/guard.mjs` — `pastWrappers`, `AREA_SHELLS`, разбор `-c` у shell-ов
- `harness/hooks/tests/guard-merge.test.sh` — test-ы merge guard-а
