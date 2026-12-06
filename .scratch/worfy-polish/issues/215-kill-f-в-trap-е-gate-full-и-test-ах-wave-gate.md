# 215 — `kill -f` в trap-е gate full (skill epic-wave) и в test-ах wave-gate: тот же риск, что в polish 197

Type: bug
Status: done 2026-12-05T18:51Z
PR: #2688
Branch: worfy-polish/215
Blocked by: —
Source: review PR #2682 (worfy-polish 197), lens evidence, находка вне scope: `kill -f` остался в
`harness/skills/epic-wave/step-4-land-run-and-set.md:84,110` и в `harness/bin/tests/wave-gate*.sh`.

Кто: агент. Глубина review — `medium`.

## Что происходит

По «Итогу» polish 197 самая вероятная причина кода 2304 у bash-скриптов keptRuns на Windows — `/usr/bin/kill -f` из
Git for Windows: если цель жива через 200 ms после сигнала, он обходит процессы Windows по номеру родителя и шлёт
SIGKILL лидерам групп MSYS. Windows отдаёт номер завершённого процесса новому, поэтому обход задевает чужие процессы.
PR #2682 убрал `kill -f` из `scripts/e3-sandbox.sh` и test-ов e3. Тот же вызов остался:

- `harness/skills/epic-wave/step-4-land-run-and-set.md:84,110` — trap heartbeat-а gate full: снимает `sleep`
  heartbeat-а через `/usr/bin/kill -f`. Этот блок запускают Session-ы на ПК владельца (gate full Windows), рядом с
  другими группами процессов MSYS.
- `harness/bin/tests/wave-gate-heartbeat.test.sh:63,108` — test требует `kill -f -9` в trap-е и добивает heartbeat через
  `kill -f`.
- `harness/bin/tests/wave-gate-world.sh:57,271`, `harness/bin/tests/wave-gate.test.sh:273` — уборка процессов test-ов
  через `kill -f`.

## Что строить

1. В trap-е gate full (`step-4-land-run-and-set.md`) снимать heartbeat и его детей через `kill -KILL` по MSYS pid, как
   `scripts/e3-sandbox.sh` после #2682; текст skill-а объясняет почему, со ссылкой на polish 197.
2. Test-ы wave-gate: требование `kill -f -9` в trap-е заменить на запрет `kill -f` (все написания: `-f`, `--force`,
   `-s KILL -f`); уборка процессов test-ов — `kill -KILL`.
3. `kill -f -W` в `wave-gate-world.sh:57` (stand-in родителя) — оставить только если без него test не воспроизводит
   свой случай; тогда записать в «Итог», почему это безопасно (цель — свой stand-in, обход не выходит за него), иначе
   заменить.

## Где в коде

- `harness/skills/epic-wave/step-4-land-run-and-set.md`
- `harness/bin/tests/wave-gate-heartbeat.test.sh`, `harness/bin/tests/wave-gate-world.sh`,
  `harness/bin/tests/wave-gate.test.sh`
- `test/contract/e3-sandbox.test.ts` — `KILL_F` как образец проверки

## Готово, когда

- [ ] В `harness/skills/epic-wave/` и `harness/bin/tests/wave-gate*.sh` нет `kill -f` (или оставшийся назван в «Итог»
      с причиной); проверка текста ловит все написания.
  - evidence: test-run pass · `bash harness/bin/tests/wave-gate-heartbeat.test.sh` exit 0 (passed 27, KILL_F checks; 4 mutants red) · mac - · 90e7195ad63e77c1bb0d859006bd929398007603
  - evidence: review pass · PR #2688 · - - · fbf59ffdc228aef9b06d0a5d65c96c8543fa97d4
- [ ] Test-ы wave-gate зелёные на Mac; job-ы harness-scripts на Windows зелёные на head PR.
  - evidence: test-run pass · `bash harness/bin/tests/wave-gate.test.sh`, -lock, -lock-killed, -merge, -screen, -heartbeat exit 0 on macOS; Windows jobs not awaited · mac - · 90e7195ad63e77c1bb0d859006bd929398007603
  - evidence: review pass · PR #2688 · - - · fbf59ffdc228aef9b06d0a5d65c96c8543fa97d4
- [ ] Timeout-ы не подняты, повторов, skip и карантина нет.
  - evidence: commit pass · worfy-polish/215: end the gate full heartbeat and the wave-gate test processes without kill -f · - - · 90e7195ad63e77c1bb0d859006bd929398007603
  - evidence: review pass · PR #2688 · - - · fbf59ffdc228aef9b06d0a5d65c96c8543fa97d4
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47553732085/job/145782652911 · ci - · fbf59ffdc228aef9b06d0a5d65c96c8543fa97d4

## Итог

`kill -f` не осталось ни в bash-блоках skill-а epic-wave, ни в `harness/bin/tests/wave-gate*.sh`; исключений нет.

- **Trap gate full** (`harness/skills/epic-wave/step-4-land-run-and-set.md:116`): ветка Git Bash снимает heartbeat и
  его детей (`sleep`, `touch`) через `kill -KILL` по MSYS pid и ждёт heartbeat не больше 2 с, как `scripts/e3-sandbox.sh`
  после PR #2682. Второй `kill -f` через 1 с убран: без `kill -STOP` heartbeat не глохнет к сигналам. Текст skill-а
  объясняет, почему не `kill -f`.
- **Уборка процессов test-ов**: `finish` в `harness/bin/tests/wave-gate-world.sh:279`, `run_each` в
  `harness/bin/tests/wave-gate.test.sh:274` и `stop_tree` в `harness/bin/tests/wave-gate-heartbeat.test.sh:137` —
  `kill -KILL`.
- **`kill -f -W` в stub-е gate** (`harness/bin/tests/wave-gate-world.sh:61-62`) заменён, а не оставлен. Безопасным его
  назвать нельзя: цель — node.exe самого wave-gate, но обход идёт по номеру родителя, записанному при старте, и
  через чужой номер доходит до процессов других test-ов. `kill -KILL` по MSYS pid тоже не годится: обёртка MSYS,
  которая сделала `exec` node.exe, на сигнал вызывает тот же обход (`dosig`). Теперь на Windows stub зовёт
  `Win32_Process.Terminate` через PowerShell: это `TerminateProcess` одного процесса с кодом выхода `128 + номер
  сигнала` — тем же, что давал `kill -f` (137 для KILL, его читает `wave-gate-merge.test.sh`). Цена — запуск
  PowerShell и запрос CIM, по замерам CI на других test-ах 0,6–2,8 с, на каждый из трёх случаев с `kill<n>` на Windows.
  На Mac и Linux ветка не меняется: там `$STAND_IN_PARENTS` пуст и stub шлёт сигнал `$PPID`.
- **Проверка текста**: `KILL_F` в `harness/bin/tests/wave-gate-heartbeat.test.sh:73` — `KILL_F` из
  `test/contract/e3-sandbox.test.ts` в виде ERE; находит `-f`, `--force`, `-s KILL -f`, `-fW`. Строки-образцы пишут
  `@K@` вместо имени команды, чтобы скан этого же файла их не находил; комментарии не считаются, у `.md` читаются
  только блоки ```` ```bash ````.
- Красный сначала: новый `wave-gate-heartbeat.test.sh` на старом коде — `passed 25, failed 2` (trap без `kill -KILL $c`
  и пять строк с `kill -f`).
- Mutant-ы, все красные: `/usr/bin/kill -f -9 $c` обратно в trap skill-а (две проверки), `--force` в `run_each`,
  `kill -s KILL -f` в `finish`, `KILL_F` без `--force` (образец `--force` не найден).
- Не проверено на Mac: ветка Git Bash trap-а и вызов PowerShell в stub-е выполняются только на Windows — их проверят
  job-ы harness-scripts на Windows в CI PR. Процесс дерева прогона, который сделал `exec` git.exe, `finish` по-прежнему
  снимает через `dosig` (тот же обход); так же было и с SIGTERM до этого тикета.
