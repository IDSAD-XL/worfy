# 278 — Замок e2e: gate full одного PR берёт его общей командой, два правила замка проверены test-ами

Type: task
Status: claimed 2026-12-22T13:35Z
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
- [ ] Test: runner убит, его команда идёт — замок не отдан; mutant без записи pid красный.
- [ ] Test: держатель сменился между первым и вторым взглядом — замок не удалён; mutant без второго взгляда красный.
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/lib/e2e-lock.cjs`
- `harness/skills/epic-wave/step-4-land-run-and-set.md`
- `test/contract/e2e-lock.test.ts`
