# Code story — worfy-polish 307: Flaky shell test Harness-а: `profile-set-move-recover`, «still Full mode» под нагрузкой

Kind: pr · Epic: worfy-polish · Ticket: 307 · PR: - · Language: ru

## 1. Что было не так

Проверка «still Full mode» один раз покраснела под нагрузкой. Строка FAIL показывала stderr предыдущей команды, а не ответ
`profile`, поэтому причину по логу назвать нельзя.

- Требование: [Что происходит](../issues/307-flaky-profile-set-move-recover-still-full-mode.md#что-происходит)

## 2. Проверка режима говорит, что ответил profile

Code: `harness/bin/tests/profile-set-move-recover.test.sh:115-128` · key lines: 118, 119, 125

```sh
mode_is() {
    local name="$1" want="$2" got code rest=0 more
    shift 2
    got="$(run "$PROFILE" -C "$R" --field mode 2>"$T/mode-err")"
    code=$?
    if [ $# -gt 0 ]; then "$@" || rest=$?; fi
    if [ "$got" = "$want" ] && [ "$rest" -eq 0 ]; then
        ok "$name"
        return 0
    fi
    more="profile answered '$(printf '%s' "$got" | head -c 100 | tr '\n' ' ')', exit $code, stderr '$(head -c 300 "$T/mode-err" | tr '\n' ' ')'"
    [ $# -gt 0 ] && more="$more; $1: exit $rest"
    bad "$name" "$more"
}
```

- Что делает: спрашивает режим у `profile`, сохраняет его exit code и stderr и сравнивает ответ с ожидаемым. Если передана ещё одна команда, она тоже должна пройти. При отказе всё это попадает в строку FAIL.
- Почему здесь: Ticket называет этот файл и требует, чтобы строка FAIL показывала ответ, exit code и stderr. Прежняя функция `mode_now` отдавала только ответ.
- Без него: завершение `profile` сигналом не видно совсем: ответ пуст, stderr пуст, bash внутри `$(…)` молчит.
- Требование: [Готово, когда](../issues/307-flaky-profile-set-move-recover-still-full-mode.md#готово-когда)
- Риски и пробелы test-ов: сама `mode_is` отдельного test-а не имеет, её поведение показано на mutant-ах. Причина красного run-а не установлена.

## 3. Что сознательно не меняли

- `harness/bin/profile`: ошибки в нём не найдено. Когда ломается то, от чего он зависит, он пишет причину в stderr.
- Повтора и ожидания в test-е нет: они скрыли бы следующий красный run.

## 4. Как проверено

- 40 запусков test-а, по 6 сразу — каждый exit 0, 215 из 215.
- `bash harness/bin/tests/profile-set-move-recover.test.sh` — exit 0 на bash 3.2 и на bash 5.2.
- 4 mutant-а: `profile` завершён сигналом, отвечает `silent`, отказывает с exit 1; `profile-set` убирает marker раньше времени. Каждый — exit 1, и строка FAIL называет, что именно случилось.
- `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Что значит `exit 137` с пустым ответом и пустым stderr в строке FAIL?
Ответ: процесс `profile` завершён сигналом 9: коды 128+N означают сигнал N, а bash о нём здесь не пишет.
Строки: `harness/bin/tests/profile-set-move-recover.test.sh:115-128`

### 2. Режим верный, а проверка красная. Как такое возможно?
Ответ: не прошла дополнительная команда, например проверка marker-а; её имя и exit code стоят в той же строке FAIL.
Строки: `harness/bin/tests/profile-set-move-recover.test.sh:115-128`
