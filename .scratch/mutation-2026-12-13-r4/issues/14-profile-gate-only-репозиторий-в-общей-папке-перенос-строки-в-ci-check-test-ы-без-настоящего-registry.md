# 14 — profile: gate-only репозиторий в общей папке, перенос строки в ci_check, test-ы без настоящего registry

Type: task
Status: claimed 2026-12-13T05:17Z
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
- [ ] Два случая блока «live registry» в `harness/bin/tests/profile.test.sh`, которые читают настоящий registry
      Harness-а машины, идут над fixture registry (переопределённый harness home) и проходят на любой машине; их
      проверки не ослаблены. Evidence: строки `ok` этих случаев в выводе файла, ни одной строки
      `skip live registry checks`, exit 0.
- [ ] Кроме этих двух случаев, ни один существующий test не изменён; остальные test-ы файла зелёные.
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
