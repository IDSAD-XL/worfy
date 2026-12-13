# Code story — mutation-2026-12-13-r4 14: profile: gate-only репозиторий в общей папке, перенос строки в ci_check, test-ы без настоящего registry

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

Скрипт Harness `harness/bin/profile` находит profile проекта по registry (`gate/config.json`). Mutation testing нашёл
два правила без test-а: запись registry без `profile` (gate-only репозиторий) в общей папке profile-а мешает этой папке
стать workspace (M10), и имя CI check-а `workflow.ci_check` не может содержать перенос строки (M18). Третья находка (M19)
— не mutant: два случая блока «live registry» в `harness/bin/tests/profile.test.sh` читали настоящий registry машины и
на этом Mac были красными из-за устаревшего worktree чужого проекта, а там, где registry нет, ничего не проверяли.

- Требование: [Что происходит](../issues/14-profile-gate-only-репозиторий-в-общей-папке-перенос-строки-в-ci-check-test-ы-без-настоящего-registry.md#что-происходит)

## 2. Gate-only репозиторий в общей папке

Code: `harness/bin/tests/profile.test.sh:248-255` · key lines: 251, 253, 254

```bash
# A gate-only repository (a registry entry without "profile") in the common directory: the gate runs there for
# another project, so the common directory is not this profile's workspace.
mkdir -p "$T/ws/gate-only" && git -C "$T/ws/gate-only" init -q -b main
printf '{"repos":[{"key":"a","match":"%s","profile":"multi"},{"key":"b","match":"%s","profile":"multi"},{"key":"g","match":"%s"}]}\n' \
    "$T/ws/a" "$T/ws/b" "$T/ws/gate-only" >"$T/ws-gate-only.json"
check "common directory holding a gate-only repo -> 3" 3 "" env CLAUDE_GATE_CONFIG="$T/ws-gate-only.json" "$PROFILE" -C "$T/ws" --name
check "non-git subdir of a common directory holding a gate-only repo -> 3" 3 "" \
    env CLAUDE_GATE_CONFIG="$T/ws-gate-only.json" "$PROFILE" -C "$T/ws/notes" --name
```

- Что делает: в общей папке `ws` двух репозиториев profile `multi` кладёт третий git репозиторий и пишет его в
  отдельный registry без `profile`; сама общая папка и её не-git подпапка должны дать exit 3.
- Почему здесь: Ticket просит этот случай рядом с проверками workspace; отдельный registry оставляет прежний `ws.json`
  и его случаи как были.
- Без него: mutant M10 (`r.profile &&` в `harness/bin/profile:225`) проходит, и Session в общей папке с gate-only
  репозиторием получает profile `multi`.
- Требование: [Что делаем](../issues/14-profile-gate-only-репозиторий-в-общей-папке-перенос-строки-в-ci-check-test-ы-без-настоящего-registry.md#что-делаем)
- Риски и пробелы test-ов: случай, где gate-only репозиторий лежит выше общей папки, не проверяется.

## 3. Перенос строки в имени CI check-а

Code: `harness/bin/tests/profile.test.sh:160-162` · key lines: 161, 162

```bash
# A line break inside the name (JSON "a\nb"): no CI check is called that, and land would wait for it forever.
with_fields '{"workflow":{"ci_check":"a\nb"}}'
check "workflow.ci_check with a line break -> exit 1 naming the field" 1 "workflow.ci_check" bash -c "'$PROFILE' -C '$T/repo' --name 2>&1 >/dev/null"
```

- Что делает: profile с `ci_check` `"a\nb"` (в одинарных кавычках bash `\n` доходит до JSON как escape переноса строки)
  должен дать exit 1, и stderr должен назвать поле.
- Почему здесь: Ticket просит случай рядом с `workflow.ci_check blank -> exit 1`.
- Без него: mutant M18 (снят `/[\r\n]/.test(wf.ci_check)` в `harness/lib/profile-rules.cjs:56`) проходит.
- Требование: [Что делаем](../issues/14-profile-gate-only-репозиторий-в-общей-папке-перенос-строки-в-ci-check-test-ы-без-настоящего-registry.md#что-делаем)
- Риски и пробелы test-ов: `\r` отдельно не проверяется; mutant, снимающий только `\r` из класса, не будет красным.

## 4. Fixture registry для блока «live registry»

Code: `harness/bin/tests/profile.test.sh:20-34` · key lines: 28, 32, 33

```bash
LIVE_HH="$T/live-hh"
mkdir -p "$LIVE_HH/gate" "$LIVE_HH/projects/suite" "$T/Live/Suite/AppRepo" "$T/Live/Suite/ApiRepo"
git -C "$T/Live/Suite/AppRepo" init -q -b main
git -C "$T/Live/Suite/AppRepo" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
git -C "$T/Live/Suite/AppRepo" worktree add -q --detach "$T/Live/app-wt" 2>/dev/null
git -C "$T/Live/Suite/ApiRepo" init -q -b main
printf '{"schema":1,"name":"suite","commands":{"test":"make test"}}\n' >"$LIVE_HH/projects/suite/profile.json"
printf '# suite rules\n' >"$LIVE_HH/projects/suite/rules.md"
printf '{"repos":[{"key":"app","match":"%s","profile":"suite"},{"key":"api","match":"%s","profile":"suite"}]}\n' \
    "$T/Live/Suite/AppRepo" "$T/Live/Suite/ApiRepo" >"$LIVE_HH/gate/config.json"
HARNESS_HOME_REAL="${HARNESS_HOME-unset}"
LIVE_GATE_REAL="$LIVE_GATE"
export HARNESS_HOME="$LIVE_HH"
LIVE_GATE="$LIVE_HH/gate/config.json"
if [ -f "$LIVE_GATE" ]; then
```

- Что делает: строит Harness state folder во временной папке: profile `suite` из двух репозиториев в общей папке
  `Live/Suite` (буквы в верхнем регистре — чтобы шла проверка регистра) и worktree одного из них вне неё; на время блока
  `HARNESS_HOME` указывает туда, и profile читает registry и profile оттуда.
- Почему здесь: Ticket предлагает переопределить `HARNESS_HOME`, чтобы `$LIVE_GATE` указывал на fixture; сами проверки
  блока (`--name`, `--field` → 4, `--json`, worktree, регистр, workspace) не тронуты.
- Без него: результат зависит от машины — красный при устаревшей записи в registry, пустой без registry.
- Требование: [Что делаем](../issues/14-profile-gate-only-репозиторий-в-общей-папке-перенос-строки-в-ci-check-test-ы-без-настоящего-registry.md#что-делаем)
- Риски и пробелы test-ов: fixture не проверяет проекты, которые на этой машине действительно записаны в registry; на
  Windows блок впервые идёт по-настоящему, его проверяет CI job Windows harness-scripts.

## 5. Пустой fixture — FAIL, и возврат к настоящему registry

Code: `harness/bin/tests/profile.test.sh:77-82` · key lines: 78, 82

```bash
else
    fail=$((fail + 1))
    echo "FAIL live registry: the fixture $LIVE_GATE was not written"
fi
# Back to this machine's Harness state folder and registry for the rest of the file.
if [ "$HARNESS_HOME_REAL" = unset ]; then unset HARNESS_HOME; else export HARNESS_HOME="$HARNESS_HOME_REAL"; fi
```

- Что делает: строка `skip live registry checks …` стала FAIL — блок без данных больше не проходит молча; после блока
  `HARNESS_HOME` (и на следующей строке `$LIVE_GATE`) возвращаются к прежним значениям.
- Почему здесь: Ticket требует, чтобы строка `skip live registry checks` больше не печаталась; возврат нужен, чтобы
  случай `live registry: unregistered dir -> 3` в конце файла остался неизменным.
- Без него: следующий за блоком синтетический раздел сохраняет `HARNESS_HOME_WAS` — он сохранил бы путь fixture вместо
  настоящего, и конечный случай читал бы fixture.
- Требование: [Готово, когда](../issues/14-profile-gate-only-репозиторий-в-общей-папке-перенос-строки-в-ci-check-test-ы-без-настоящего-registry.md#готово-когда)
- Риски и пробелы test-ов: not recorded.

## 6. Как проверено

- `bash harness/bin/tests/profile.test.sh` — exit 0, passed 103, failed 0; до правки на этом Mac — exit 1, 2 FAIL.
- С mutant-ом M10 — exit 1 (оба новых случая получают `multi`); с mutant-ом M18 — exit 1; mutant-ы сняты
  `git checkout`.
- `node scripts/vitest-electron.mjs test/contract/gitattributes.test.ts test/contract/ci-workflow.test.ts` — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему новый случай M10 пишет отдельный registry, а не добавляет запись в `ws.json`?
   Ответ: с записью без `profile` в `ws.json` общая папка `ws` перестала бы быть workspace, и прежние случаи
   «workspace root -> profile» стали бы красными.
   Строки: `harness/bin/tests/profile.test.sh:251`
2. Зачем возвращать `HARNESS_HOME` сразу после блока «live registry»?
   Ответ: синтетический раздел запоминает `HARNESS_HOME` как «настоящий» и восстанавливает его в конце; без возврата
   последний случай `live registry: unregistered dir -> 3` читал бы fixture, а не registry машины.
   Строки: `harness/bin/tests/profile.test.sh:82`
