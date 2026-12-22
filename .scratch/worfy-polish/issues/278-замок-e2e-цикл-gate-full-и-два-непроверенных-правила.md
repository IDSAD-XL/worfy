# 278 — Замок e2e: gate full одного PR берёт его общей командой, два правила замка проверены test-ами

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/278
Blocked by: —
Source: review PR #3221 (audit-2026-12-21/18), 2026-12-22

Кто: агент. Глубина review — `low`. Начинать после merge PR #3221.

## Что происходит

- PR #3221 дал команду `e2e-lock.cjs run`: она берёт замок, обновляет его, пока команда идёт, и снимает. Блок «gate full
  одного PR» в `harness/skills/epic-wave/step-4-land-run-and-set.md` остался на своём цикле в shell: старый замок он
  удаляет только по возрасту (30 минут), не глядя, жив ли держатель, и без takeover token-а. Двое ждущих могут удалить
  замок друг у друга.
- Нет test-а на то, что `run` записывает pid дочерней команды: mutant без этой записи зелёный. Правило за ним: замок
  убитого runner-а, команда которого ещё идёт, забирать нельзя.
- Нет test-а на второй взгляд в `holder.json` под takeover token-ом: mutant без него зелёный в `e2e-lock.test.ts` и в
  обоих `wave-gate-lock*`.

## Готово, когда

- [ ] Блок «gate full одного PR» берёт замок через `e2e-lock.cjs run`; своего цикла с `mkdir` и `rmdir` в skill-е нет.
  - evidence: test-run pass · `bash harness/bin/tests/wave-gate.test.sh` exit 0 · mac - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] Test: runner убит, его команда идёт — замок не отдан; mutant без записи pid красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/e2e-lock.test.ts --repeats 9` exit 0; mutant without the pid of the command red · mac - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] Test: держатель сменился между первым и вторым взглядом — замок не удалён; mutant без второго взгляда красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/e2e-lock.test.ts --repeats 9` exit 0; mutant without the second look at holder.json red · mac - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3276 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `harness/lib/e2e-lock.cjs`
- `harness/skills/epic-wave/step-4-land-run-and-set.md`
- `test/contract/e2e-lock.test.ts`

## Итог

- **Блок gate full одного PR** (`harness/skills/epic-wave/step-4-land-run-and-set.md`) берёт замок через `e2e-lock.cjs run`.
  Цикл с `mkdir`, heartbeat, `trap` и три десятка строк их описания убраны. `harness/skills/gate-queue/SKILL.md` подставляет свою
  команду в тот же блок как `bash -c '<команда>'`.
- **Два поведения старого блока сохранены в команде.** `--pr <N>` пишет PR в `holder.json`: по нему worfy показывает
  `gate running`. Строка ожидания повторяется каждые 10 минут (`WAVE_GATE_LOCK_TELL_S`): фоновая команда, молчащая час,
  останавливает run Autopilot-а.
- **Test-ы двух правил** — в `test/contract/e2e-lock.test.ts`. Runner не убивается, его pid в `holder.json` подменяется: на
  Windows команда закончилась бы вместе с ним. Для второго взгляда добавлена точка остановки `dead`. Оба mutant-а красные.
- **`wave-gate-heartbeat.test.sh` удалён** вместе с heartbeat-ом, который он проверял. Поиск `kill -f` из него перенесён в
  `wave-gate.test.sh`; там же блок выполняется под bash и zsh.
- Настоящий gate full под новым блоком не запускался.
