# 307 — Flaky shell test Harness-а: `profile-set-move-recover`, «still Full mode» под нагрузкой

Type: task
Status: claimed 2026-12-22T23:38Z
Branch: worfy-polish/307
Blocked by: —
Source: проверка batch 11 (PR #3296) на Mac Orchestrator-а, 2026-12-23

Кто: агент. Глубина review — `low`.

## Что происходит

`harness/bin/tests/profile-set-move-recover.test.sh`, пять shell test-ов сразу и рядом три группы vitest, typecheck и
lint: одна проверка из 215 красная —
`an edit where the files came to (committed): still Full mode`. Отдельно — 215 из 215, в CI зелёный.

Проверка сравнивает ответ `mode_now` (`bin/profile --field mode`) с `full`. Проверки вокруг неё зелёные: marker на
месте, отказ назвал файл, следующий move откатил и прошёл. Значит, профиль остался в Full mode, а команда `profile` в тот
раз ответила не `full` или ничего. Что именно она ответила, test не печатает: в строке FAIL стоит stderr
предыдущей команды. Причина не установлена.

## Что делаем

1. Проверка режима печатает в строке FAIL то, что ответил `profile`, его exit code и его stderr.
2. Воспроизвести под нагрузкой (несколько копий test-а сразу) и найти причину: в `bin/profile` или в test-е. Если
   `profile` под нагрузкой отвечает неверно, это ошибка Harness-а и исправляется в нём, а не повтором в test-е.
3. Не воспроизвелось за 40 запусков под нагрузкой — сделать пункт 1, записать числа в «Итог»; повтор и ожидание в test
   не добавлять.

## Готово, когда

- [ ] Строка FAIL проверки режима называет ответ, exit code и stderr `profile`; показано на mutant-е.
- [ ] Причина названа и исправлена, с test-ом; или в «Итоге» числа запусков под нагрузкой без красного.
- [ ] Прежние 215 проверок не изменены по смыслу, все зелёные, на bash 3.2 и на bash 5.2.
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/bin/tests/profile-set-move-recover.test.sh` — `mode_now`, `refused`, `back_to_full`, `bad`
- `harness/bin/profile`
