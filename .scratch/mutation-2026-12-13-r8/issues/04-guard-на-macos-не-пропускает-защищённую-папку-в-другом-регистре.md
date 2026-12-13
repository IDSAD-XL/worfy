# 04 — Guard на macOS не пропускает защищённую папку, написанную в другом регистре

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H5

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `a0102fac3` `harness/lib/protected-areas.cjs` решает для guard-а, лежит ли путь в защищённой области
(`~/.ssh`, `~/.claude`, `~/.gitconfig` и другие, `HOME_AREAS`). Путь сравнивается в форме `keyOf` (`:82`): регистр
букв сворачивается там, где файловая система его не различает (`:90`), а это решает `foldsCase` (`:78`):
`platform === "win32" || platform === "darwin"`. `areaOf` (`:198`) сравнивает такие ключи.

Выживший mutant: из `foldsCase` на `:78` убран `darwin`. На macOS файловая система по умолчанию регистр не различает:
`~/.SSH/id` — это тот же файл, что `~/.ssh/id`. С mutant-ом ключи `…/.SSH/id` и `…/.ssh` не совпадают, и запись
агента в `~/.SSH/…` или `~/.Claude/…` проходит мимо guard-а.

Test-ы остаются зелёными. Блок модуля с подставленной платформой (`harness/hooks/tests/guard-areas.test.sh:359`)
проверяет только `win32`. Случай `~/.CLAUDE` через guard (`:144`) запускается только там, где `uname` говорит Darwin или
Windows (`FOLDS`, `:29`), то есть зависит от runner-а; на Linux runner-е CI он не идёт вовсе, а на Mac, по отчёту
прогона, mutant его тоже пережил.

## Что делаем

Добавить test в `harness/hooks/tests/guard-areas.test.sh`, рядом с блоком модуля на путях Windows (`:358`), по его
образцу: `node -e` загружает модуль (`$LIB`), `protectedAreas({ env: { HOME: "/Users/someone" }, platform: "darwin",
homedir: "/Users/someone", harnessHome: "/Users/someone/.claude/worfy-harness" })`, `openPlaces(areas, { env: {},
platform: "darwin" })`, и `areaOf(…, { platform: "darwin" })`:

- `"/Users/someone/.SSH/id"` → `ssh`;
- `"/Users/someone/.Claude/settings.json"` → `claude-home`;
- для сравнения `areaOf("/home/someone/.SSH/id", …)` с `platform: "linux"` и `HOME` `/home/someone` → не область
  (на Linux это другая папка).

Платформа подставляется аргументом `platform`, а не берётся у runner-а: test идёт одинаково на Linux, Mac и Windows.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новый test в `harness/hooks/tests/guard-areas.test.sh`: с mutant-ом «убрать `|| platform === "darwin"` из
      `foldsCase`» (`harness/lib/protected-areas.cjs:78`) он красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает файл (`bash harness/hooks/tests/guard-areas.test.sh`), снимает mutant
      (`git checkout -- harness/lib/protected-areas.cjs`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-areas.test.sh` exit 1 with the mutant (foldsCase without darwin: "the module on macOS: - - - ssh"), exit 0 without it · mac - · d992ab3e685421ee7c7e0c0e656a695e73ff9924
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-areas.test.sh` exit 0, passed 263, failed 0; the diff only adds a block · mac - · d992ab3e685421ee7c7e0c0e656a695e73ff9924
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/hooks/tests/guard-areas.test.sh` — критерии 1 и 2 (extend: рядом с блоком модуля на путях Windows, `:358`)

## Где в коде

- `harness/lib/protected-areas.cjs` — `foldsCase` (`:78`), `keyOf` (`:82`, свёртка регистра `:90`), `areaOf` (`:198`).
- `harness/hooks/tests/guard-areas.test.sh` — `FOLDS` (`:29`), случай `~/.CLAUDE` (`:144`), блок модуля на путях Windows (`:358`–`:371`).

## Итог

- Новый test «the module on macOS» в `harness/hooks/tests/guard-areas.test.sh:373-387`, сразу после блока модуля на
  путях Windows: платформа подставлена аргументом, `~/.SSH/id` и `~/.Claude/settings.json` на `darwin` → `ssh` и
  `claude-home`; на `linux` `~/.SSH/id` → не область, `~/.ssh/id` → `ssh` (контроль, что области на Linux строятся).
- Код верен и сейчас: правки в `harness/lib/protected-areas.cjs` нет. Существующие test-ы не тронуты; файл — 263 passed, 0 failed.
- Mutant «`foldsCase` без `darwin`» (`protected-areas.cjs:78`) — exit 1, красный только новый test (`- - - ssh`); случай
  `~/.CLAUDE` через guard на Mac его по-прежнему пропускает. Mutant «`foldsCase` и для `linux`» — exit 1, красный только
  новый test (`ssh claude-home ssh ssh`). Без mutant-а — exit 0.
