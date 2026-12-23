# 307 — Flaky shell test Harness-а: `profile-set-move-recover`, «still Full mode» под нагрузкой

Type: task
Status: done 2026-12-23T00:30Z
PR: #3300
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
  - evidence: test-run pass · `bash harness/bin/tests/profile-set-move-recover.test.sh` on 4 mutants of bin/profile and bin/profile-set, each exit 1; the FAIL line names the answer, the exit code and the stderr · mac - · 55744dfb813dec9e0fdef29d329a72167b930f1a
- [ ] Причина названа и исправлена, с test-ом; или в «Итоге» числа запусков под нагрузкой без красного.
  - evidence: test-run pass · `xargs -P 6 bash profile-set-move-recover.test.sh` 40 runs, 6 at once, each exit 0 · mac - · 55744dfb813dec9e0fdef29d329a72167b930f1a
- [ ] Прежние 215 проверок не изменены по смыслу, все зелёные, на bash 3.2 и на bash 5.2.
  - evidence: test-run pass · `bash harness/bin/tests/profile-set-move-recover.test.sh` exit 0, 215 of 215 on bash 3.2 and on bash 5.2 (docker, no network) · mac - · 55744dfb813dec9e0fdef29d329a72167b930f1a
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3298 · - - · 591a234b9e9b768eee6abbf4bc7a7bdb79850d3c

## Где в коде

- `harness/bin/tests/profile-set-move-recover.test.sh` — `mode_now`, `refused`, `back_to_full`, `bad`
- `harness/bin/profile`

## Итог

- **Под нагрузкой красное не повторилось, причина не установлена**: 40 запусков, по 6 копий сразу, 60–68 s каждый, load
  average до 12, — все exit 0, по 215 из 215. Запуски шли на версии до последней правки текста строки FAIL; сама проверка
  с тех пор не менялась. Рядом были только копии этого же test-а, а не vitest, typecheck и другие shell test-ы, как в
  красном run-е.
- Проверка режима теперь `mode_is`: её строка FAIL называет ответ `profile`, его exit code и stderr, а у трёх проверок с
  дополнительным условием — и его результат. Повтора и ожидания нет.
- Что видно из лога красного run-а. В нём есть stderr test-а, и строки от `profile` там нет. По очереди сломано то, от чего
  зависит `profile`: git убит, не найден или молчит; resolver убит или пуст; `profile.json` пуст или пропал; registry пуст.
  Каждый раз на stderr есть причина, а без git ответ всё равно верный, `full`. Пустой ответ без единого слова дал только
  один случай: сигнал завершил сам процесс `profile`. Bash внутри `$(…)` о таком сигнале не пишет.
- Поэтому вероятнее всего процесс `profile` завершил сигнал извне. Это вывод исключением, а не наблюдение: старая
  проверка exit code не сохраняла, отчётов о падении node и записей о завершении
  процессов в системном журнале за это время не нашлось. Неверный ответ `silent` старый лог тоже не исключает, но profile в тот момент был в Full mode: следующий move откатил и прошёл.
- `harness/bin/profile` не изменён: ошибки в нём не найдено. Следующий красный run ответит сам: `exit 137` или `143` —
  сигнал, `exit 0` с другим значением — ошибка в `profile`.

Названия 215 проверок прежние (сравнены с логом красного run-а). gate fast не запускался: полный run делает CI.
