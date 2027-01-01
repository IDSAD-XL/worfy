# 626: skills Matt Pocock обновлены до `main` от 2026-12-28

Type: task
Status: done 2027-01-01T08:24Z
PR: #3735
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-third-party-skills.test.ts` exit 0 · mac - · 1adf4e0510b57f56461c2a775d49cfce69198d4e
  - evidence: review pass · PR #3735 · - - · a94b1598921d7656ec8191fa6aefc99d515df041
- [ ] `worfy:implementer`, `worfy:reviewer` и правила памяти несут новые строки, test-ы Harness зелёные.
  - evidence: test-run pass · gate fast exit 0, verify green; agents-text, start-context, rules-hooks exit 0 · mac - · 1adf4e0510b57f56461c2a775d49cfce69198d4e
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/53073797948/job/164353522733 · ci - · a94b1598921d7656ec8191fa6aefc99d515df041
- [ ] Eval-ы затронутых skills прогнаны, результат и цена в «Итоге».
  - evidence: test-run pass · eval:harness: 40 из 40 cases, после правок ревью 15 из 15, порог 0.8 · mac - · 1adf4e0510b57f56461c2a775d49cfce69198d4e
  - evidence: review pass · PR #3735 · - - · a94b1598921d7656ec8191fa6aefc99d515df041

## Где в коде

- `harness/skills/` (13 skills), `harness/skills/THIRD_PARTY.md`, `test/contract/harness-third-party-skills.test.ts`
- `harness/agents/implementer.md`, `harness/agents/reviewer.md`, `harness/hooks/rules/orchestrator.md`
- `docs/features/skills-agents-and-hooks.md`

## Итог

- Перенесены изменения 13 skills до upstream `558baad3`. Правки worfy сохранены, `teach/GLOSSARY-FORMAT.md` удалён вслед за upstream.
- `ADR-FORMAT.md` остался версией 1.3.1; новый test держит, что указания удалить ADR в нём нет.
- `reviewer.md` и `orchestrator.md` упирались в предел размера: сокращены соседние фразы, пределы прежние.
- Ревью `low`, один reviewer: находок high и med нет, три low исправлены (`harness/README.md`, `bin/TICKETS.md`, раздел Agent review в `code-review`).
- Eval-ы: 40 из 40 cases не ниже порога 0.8 (16,9 USD), после правок ревью повторены 15 затронутых, 15 из 15 (14,4 USD). Ниже 1: `trigger-tdd-2` 0.83, `implementer-story` 0.92 и 0.83 (0.83 было и 2026-11-30), `reviewer-verdict` 0.89, `skill-to-tickets-format` 0.92, `epic-wave-tickets` 0.92.
- Русская страница Feature ещё называет 1.3.1: переводу разрешено отставать.
