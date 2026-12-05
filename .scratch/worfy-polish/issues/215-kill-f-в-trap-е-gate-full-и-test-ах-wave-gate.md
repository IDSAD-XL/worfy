# 215 — `kill -f` в trap-е gate full (skill epic-wave) и в test-ах wave-gate: тот же риск, что в polish 197

Type: bug
Status: claimed 2026-12-05T18:12Z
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
- [ ] Test-ы wave-gate зелёные на Mac; job-ы harness-scripts на Windows зелёные на head PR.
- [ ] Timeout-ы не подняты, повторов, skip и карантина нет.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
