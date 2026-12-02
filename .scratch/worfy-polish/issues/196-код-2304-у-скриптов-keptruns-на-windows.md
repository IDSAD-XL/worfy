# 196 — harness-evals-outcome: bash-скрипт подготовки на Windows кончается кодом 2304 без вывода

Type: task
Status: done 2026-12-02T15:00Z
PR: #2519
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
  - evidence: test-run pass · `pnpm test test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · bca0cc1b5ea244f227c1eb0604b5724c6ad96e6b
  - evidence: review pass · PR #2519 · - - · c19019c89fc1596052674946fceca55cbce4325e
- [ ] Исправление закреплено test-ом, который красный без него (если причина найдена)
  - evidence: review pass · PR #2519 · - - · c19019c89fc1596052674946fceca55cbce4325e
- [ ] Ни один timeout не поднят, повторов нет, все 19 test-ов suite идут на Windows
  - evidence: gate pass · `gate fast` exit 0 · mac - · bca0cc1b5ea244f227c1eb0604b5724c6ad96e6b
  - evidence: review pass · PR #2519 · - - · c19019c89fc1596052674946fceca55cbce4325e
- [ ] `ci-ok` зелёный на PR
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46905194048/job/143553560473 · ci - · c19019c89fc1596052674946fceca55cbce4325e

## Итог

**Причина не установлена.** Доказано, что это за статус; кто его прислал — нет. Поэтому исправления нет, есть вывод,
который назовёт отправителя в следующем случае. Исходники runtime читались по msys2-runtime 3.6.5; на runner-е Git for
Windows 2.56.1, его версия runtime по логу не видна.

**Что значит 2304.** `0x900`: runtime MSYS отдаёт Windows-родителю сигнал во втором байте кода (`pinfo::exit`,
`winsup/cygwin/pinfo.cc`), то есть bash получил SIGKILL. Обычный `exit 9` дал бы 9. SIGKILL шлёт только `kill()`
процесса MSYS: сам runtime его не порождает (в `sigproc.cc`, `fork.cc`, `spawn.cc`, `exceptions.cc` только обработка).

| Версия | Вывод | Почему |
| --- | --- | --- |
| MSYS fork не удался | противоречит | процесс не получает SIGKILL, а bash пишет `fork: …` в stderr; stderr пуст |
| `taskkill /T /F` или `child.kill` другого test-файла | противоречит | TerminateProcess с кодом 1, не 2304 |
| `/usr/bin/kill -f` снял сам bash | противоречит | `exit_process_tree` ставит 128+9 = 137; но процессам MSYS, дочерним снимаемого, шлёт `kill(pid, 9)` — они дали бы 2304 |
| Job Object | противоречит | код задаёт закрывающий, сигнала MSYS нет; соседние bash тех же lane-ов жили |
| Нехватка ресурсов от параллельных lane-ов | как прямая причина противоречит, как условие открыто | сама нагрузка SIGKILL не шлёт; может замедлить соседа, который шлёт |
| `vitest-pool: Timeout terminating forks worker` | открыто | строка есть рядом по времени в двух случаях из трёх (11-09, 12-02), в 11-20 её нет |
| SIGKILL от `e3-sandbox.test.ts` | за, но не доказано | см. ниже |

**Связь с `test/contract/e3-sandbox.test.ts`** («40 runs each end within 15 s…»). Во всех трёх красных job-ах этот test
упал в первой попытке и прошёл в retry (строка FLAKY), и оба окна перекрываются:

| Run | Подготовка tests-intact (границы по длительностям test-ов) | `e3-sandbox.test.ts` |
| --- | --- | --- |
| 42713304422, 11-09 | 22:37:35–22:39:07 | 22:38:17–22:39:45, retry x1 |
| 44735668795, 11-20 | 12:27:33–12:28:53 | 12:28:16–12:29:42, retry x1 |
| 46871430050, 12-02 | 11:30:18–11:32:17 | 11:31:00–11:32:31, retry x1 |

В двух других логах `windows (3/3)`, которые нашлись на диске (11-11 и 11-17), retry у него нет и suite зелёный. Выборка
мала: 3 из 3 против 0 из 2. Поиском по `test/`, `scripts/`, `harness/` других SIGKILL через MSYS в этом shard-е не
найдено; `e3-sandbox` шлёт их по pid (`kill -KILL`, `/usr/bin/kill -f -9`: trap в `scripts/e3-sandbox.sh`, `procs.sh`,
`bounded.sh`). `worfy-throughput` 23 называет тот же статус у `wave-gate-*.test.sh` — там те же `kill -f -9`. Как сигнал
попадает в чужой bash, не доказано. Возможный путь по коду: `sig_send` (`sigproc.cc`) открывает процесс по
`dwProcessId` из записи цели и копирует handle по его номеру, не проверяя, что процесс тот же, — после повторной выдачи
Windows pid сигнал уйдёт новому владельцу. Обе стороны могут быть и жертвами третьей. EBUSY 11-20 ничего не решает:
остальные lane-ы ещё шли, когда `afterAll` удалял папку.

**Что сделано** (`test/contract/harness-evals-outcome.test.ts`). Ошибка `keptRuns` дополнительно говорит: сколько шёл
скрипт, время конца (UTC), какие скрипты `keptRuns` шли рядом, папку run-а, последние 8 команд с временем и pid
(`BASH_ENV` с `set -x` в отдельный файл; stdout и stderr скрипта те же; нужен bash 5, на macOS 3.2 — «none recorded»),
на Windows pid MSYS и Windows каждого bash run-а и список процессов MSYS на момент конца (сам `kill` с аргументами, если
ещё жив). Код расшифрован: сигнал MSYS или NT status. Ошибка приходит, когда кончились все lane-ы, и называет каждый
упавший скрипт: один bash или несколько. Список процессов читается не дольше 3 s (× множитель) и только после отказа.

Поведение проверок, timeout-ы, параллельность и набор test-ов suite не менялись; повторов и пропусков нет. Параллельность
не сужена: ничто на неё не указывает.

**Как читать следующий случай:** время конца против времени FLAKY-теста `e3-sandbox`; есть ли в списке `kill … -9 <pid>`
с pid MSYS или Windows упавшего bash; один скрипт или несколько.

Проверки (commit bca0cc1b5):
- красный test сначала: `pnpm test test/contract/harness-evals-outcome.test.ts -t "keptRuns, the kept runs"` — exit 1, 5 failed.
- `pnpm test test/contract/harness-evals-outcome.test.ts` — exit 0, 165 passed. Вспомогательные функции живут в этом же
  файле, другие файлы их не импортируют.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0; gate fast — exit 0, `[gate] green (fast)`.
- 8 мутантов (сигнал MSYS не читается; младший байт не важен; NT status не читается; платформа не важна; только первая
  ошибка; закончившийся скрипт считается идущим; версия bash не спрошена; наблюдения нет) — каждый красный.
- Скрипт `BASH_ENV` на bash 5.2 (контейнер Linux): команды в файле, stdout и stderr прежние, `bash -c` по-прежнему
  становится своей последней командой. Код 2304 от `kill -9` и список процессов проверит job Windows: test «names the
  signal of a bash ended by kill -9».
- Пункт 2 «Готово, когда» не относится к делу: причина не найдена. `ci-ok` на head PR ждёт Orchestrator.
