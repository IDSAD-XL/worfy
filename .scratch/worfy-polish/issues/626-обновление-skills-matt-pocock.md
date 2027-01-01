# 626: skills Matt Pocock обновлены до `main` от 2026-12-28

Type: task
Status: claimed 2027-01-01T01:39Z
Branch: worfy-polish/626
Blocked by: None — can start immediately
Source: владелец 2027-01-01, «все да» на три вопроса об обновлениях upstream

Глубина review — `low`.

## Что делаем

Копия 20 skills в `harness/skills/` стоит на 1.3.1 (commit `49dd158d`). Перенести изменения upstream до commit-а `558baad3`, сохранив правки worfy.

- В `grilling` берём удаление правила «пока Subagent ищет факты, задавай остальные вопросы»: вопросы не меняются, пока человек отвечает.
- Не берём новое правило `domain-modeling` удалять старый ADR: в worfy принятый ADR не переписывают, его меняет новый ADR или Amendment.
- Новые skills из `in-progress/` upstream не берём.
- Mock drift (mock делает то, чего настоящая зависимость не делает) называют и `worfy:implementer`, и `worfy:reviewer`: они не вызывают skill `tdd`.
- Правила Claude memory: утверждение о коде несёт дату или commit.

## Готово, когда

- [ ] Файлы копии равны upstream `558baad3`, кроме правок из `THIRD_PARTY.md`; hash-и в contract test-е новые, test зелёный.
- [ ] `worfy:implementer`, `worfy:reviewer` и правила памяти несут новые строки, test-ы Harness зелёные.
- [ ] Eval-ы затронутых skills прогнаны, результат и цена в «Итоге».

## Где в коде

- `harness/skills/` (13 skills), `harness/skills/THIRD_PARTY.md`, `test/contract/harness-third-party-skills.test.ts`
- `harness/agents/implementer.md`, `harness/agents/reviewer.md`, `harness/hooks/rules/orchestrator.md`
- `docs/features/skills-agents-and-hooks.md`
