# 14 — profile: gate-only репозиторий в общей папке, перенос строки в ci_check, test-ы без настоящего registry

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M10, M18 и M19

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` скрипт Harness `harness/bin/profile` находит profile проекта по registry (`gate/config.json`:
записи `repos` с `match` — путём репозитория — и, не всегда, `profile`). Запись без `profile` — gate-only репозиторий:
gate для него работает, своего profile у него нет.

- `:225` (`workspaceOf`, с `:211`) — папка, общая для репозиториев одного profile, — его workspace, если в ней нет
  репозитория другого profile или репозитория без profile: `repos.some((r) => r.profile !== name && under(…))`.
- `harness/lib/profile-rules.cjs:56` — `workflow.ci_check` (имя CI check-а) не пустой и без переноса строки:
  `(!text(wf.ci_check) || /[\r\n]/.test(wf.ci_check))`.
- `harness/bin/tests/profile.test.sh:12`–`:61` (блок «live registry») — два случая читают настоящий registry Harness-а
  машины, на которой идёт test (`$LIVE_GATE`, `harness/bin/tests/profile-world.sh:14`): проверки каждого проекта
  registry (`:26`–`:39`) и проверки workspace (`:42`–`:58`), их имена начинаются с «live …». Их ожидания строятся из
  чужого registry, и на Mac владельца они красные.

Два выживших mutant-а, test-ы остаются зелёными, и одна находка без mutant-а:

- M10 — записи registry без `profile` пропускаются (`:225`): общая папка, где лежит gate-only репозиторий, становится
  workspace, и Session в ней получает чужой profile.
- M18 — убран запрет переноса строки в `workflow.ci_check` (`profile-rules.cjs:56`): profile с `"a\nb"` читается как
  исправный, и `land` ждёт check, которого нет.
- M19 — test зависит от машины: красный там, где registry не похож на ожидания, и зелёный, ничего не проверив, там,
  где registry нет.

## Что делаем

В `harness/bin/tests/profile.test.sh`:

1. Рядом с проверками workspace (`:202`): в общей папке profile `multi` ещё один git репозиторий, записанный в registry
   без `profile` → `profile -C <общая папка>` exit 3.
2. Рядом с `workflow.ci_check blank -> exit 1` (`:137`): `with_fields '{"workflow":{"ci_check":"a\nb"}}'` (перенос
   строки внутри JSON-строки) → exit 1.
3. M19: два случая блока «live registry» идут над своим fixture registry во временной папке (переопределить
   `HARNESS_HOME` так, чтобы `$LIVE_GATE` указывал на fixture; в fixture — проект из двух репозиториев одного profile
   и worktree одного из них) и проходят на любой машине. Что они проверяют (`--name`, `--field` → 4, `--json`,
   worktree, регистр букв, workspace), не ослабляется; строка `skip live registry checks …` больше не печатается.
   Менять эти два существующих случая можно только ради M19.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новые test-ы в `harness/bin/tests/profile.test.sh` убивают каждый свой mutant: «записи registry без `profile`
      не считаются» (`harness/bin/profile:225`) и «убрать `/[\r\n]/.test(wf.ci_check)`»
      (`harness/lib/profile-rules.cjs:56`). Исполнитель ставит каждый mutant отдельно в своём worktree, запускает файл
      (`bash harness/bin/tests/profile.test.sh`), снимает mutant (`git checkout -- <файл>`) и записывает exit code
      каждого из двух прогонов с mutant-ом (не 0) и прогона без mutant-а (0) как evidence.
  - evidence: test-run pass · `bash harness/bin/tests/profile.test.sh` exit 1 with mutant M10 (r.profile && added at harness/bin/profile:225), exit 1 with mutant M18 (/[\r\n]/ test removed at harness/lib/profile-rules.cjs:56), exit 0 without a mutant · mac - · 1f9cac605c223a0c483fa1b115f586f9040a49b9
- [ ] Два случая блока «live registry» в `harness/bin/tests/profile.test.sh`, которые читают настоящий registry
      Harness-а машины, идут над fixture registry (переопределённый harness home) и проходят на любой машине; их
      проверки не ослаблены. Evidence: строки `ok` этих случаев в выводе файла, ни одной строки
      `skip live registry checks`, exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/profile.test.sh` exit 0 on macOS: 13 ok lines live suite (name, field 4, json, worktree, in_worktree, case, workspace x3), 0 lines skip live registry checks · mac - · 1f9cac605c223a0c483fa1b115f586f9040a49b9
- [ ] Кроме этих двух случаев, ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/profile.test.sh` exit 0, passed 103 failed 0; outside the live block the diff only adds cases · mac - · 1f9cac605c223a0c483fa1b115f586f9040a49b9
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/profile.test.sh` — критерии 1, 2 и 3 (extend: workspace, `:202`; `ci_check`, `:137`; change:
  блок «live registry», `:12`–`:61`, только ради M19)

## Где в коде

- `harness/bin/profile` — `workspaceOf` (`:211`), репозиторий другого profile или без profile (`:225`).
- `harness/lib/profile-rules.cjs` — `workflow.ci_check` (`:56`).
- `harness/bin/tests/profile.test.sh` — блок «live registry» (`:12`–`:61`), `with_fields` (`:124`), `ci_check` (`:137`), workspace (`:202`).
- `harness/bin/tests/profile-world.sh` — `$LIVE_GATE` (`:14`), helper `check` (`:23`).

## Итог

- Код не менялся: оба выживших mutant-а — пробелы test-ов, код и так верен.
- M10: `harness/bin/tests/profile.test.sh:250`–`:255` — общая папка profile `multi`, в ней ещё один git репозиторий
  `ws/gate-only`, записанный в отдельный registry без `profile`; `profile -C <общая папка>` и `-C <её не-git подпапка>`
  → exit 3. С mutant-ом M10 (`r.profile &&` в `harness/bin/profile:225`) файл даёт exit 1 (оба случая получают `multi`),
  без него — exit 0.
- M18: `harness/bin/tests/profile.test.sh:161`–`:162` — `workflow.ci_check` `"a\nb"` → exit 1, stderr называет поле.
  С mutant-ом M18 (снят `/[\r\n]/.test(wf.ci_check)` в `harness/lib/profile-rules.cjs:56`) — exit 1, без него — exit 0.
- M19: изменены два случая блока «live registry» — проверки каждого проекта registry и проверки workspace. Раньше они
  читали настоящий registry машины: на этом Mac были красными (`worktree --name` и `worktree in_worktree` → exit 3 из-за
  устаревшего worktree чужого проекта), а там, где registry нет, не проверяли ничего. Теперь `HARNESS_HOME` на время
  блока — fixture в `$T/live-hh` (`:20`–`:33`): profile `suite` из двух репозиториев в общей папке `Live/Suite` и
  worktree одного из них вне неё; после блока `HARNESS_HOME` и `$LIVE_GATE` возвращаются (`:82`–`:83`), так что
  случай `live registry: unregistered dir -> 3` по-прежнему читает настоящий registry и не изменён. Проверки те же:
  `--name`, `--field` → 4, `--json`, worktree, регистр букв, workspace (13 строк `ok`). Две правки сверх источника
  данных: строки `skip live registry checks …` стали `FAIL` (`:42`, `:79`) — пустой fixture больше не проходит молча;
  ожидаемый путь workspace (`:63`–`:64`) пишется через `printed`, как profile печатает путь на Windows (на macOS и
  Linux строка та же).
- `bash harness/bin/tests/profile.test.sh` на этом Mac — exit 0, passed 103, failed 0 (до правки — exit 1, 2 FAIL).
