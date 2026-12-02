# 196 — harness-evals-outcome: bash-скрипт подготовки на Windows кончается кодом 2304 без вывода

Type: task
Status: claimed 2026-12-02T14:22Z
Branch: worfy-polish/196
Blocked by: None — can start immediately
Review depth: medium
Source: CI run 46871430050, job `windows (3/3)`, head 7585dcf31 (#2515), 2026-12-02; решение 2026-11-20 («упадёт
снова — ticket»).

## Что происходит

Suite «the tests-intact check» в `test/contract/harness-evals-outcome.test.ts` падает при подготовке: `keptRuns`
запускает до одного bash на CPU, и один из них кончается кодом 2304 (9 << 8) с пустыми stdout и stderr. Весь suite из
19 test-ов не идёт. Случаи на runner-ах Windows:

- 2026-11-09, run 42713304422, скрипт `git:lazy-fetch` (запись в `worfy-throughput` 66);
- 2026-11-20, run 44735668795, скрипт `imported-it`, рядом EBUSY rmdir (Code story `worfy-pr-review` 08);
- 2026-12-02, run 46871430050, скрипт `comma-operator`.

`worfy-throughput` 23 называет тот же статус у других файлов (exit 9 без строки FAIL). Причина не установлена.

## Что строить

- Установить причину: кто завершает bash (MSYS fork, снятие дерева процессов, Job Object, нагрузка, соседний test),
  с доказательством, а не по совпадению. Если без наблюдения не выйти — вывести в ошибку то, чего не хватает (время
  работы скрипта, сколько bash шло рядом, последняя команда), и ждать следующего случая.
- Исправить причину. Без повторов, без поднятия timeout-ов, без карантина всего suite: он закрыл бы 19 test-ов.

## Где в коде

- `test/contract/harness-evals-outcome.test.ts`

## Готово, когда

- [ ] Причина названа в «Итоге» с доказательством, или добавлен вывод, который её назовёт, и это сказано прямо
- [ ] Исправление закреплено test-ом, который красный без него (если причина найдена)
- [ ] Ни один timeout не поднят, повторов нет, все 19 test-ов suite идут на Windows
- [ ] `ci-ok` зелёный на PR
