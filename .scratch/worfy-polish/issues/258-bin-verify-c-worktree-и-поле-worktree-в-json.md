# 258 — `bin/verify -C <worktree>` во всех правилах и поле `worktree` в его JSON

Type: bug
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: worfy-polish/258
Blocked by: —
Source: max-review 2026-12-21 (Orchestrator) — вердикт REJECTED по Epic-у worfy-adaptive-rules, находка (2) (Sonnet
medium, Opus low, sceptic подтвердил) и Consider про step 5 implementer-а и fallback `commands.verify`.

Кто: агент. Глубина review — `medium`. Security-relevant: от этого ответа зависит merge.

## Что происходит

- `bin/verify` уже понимает `-C <path>` (`harness/bin/verify:4`, `:51`), но ни одно правило его не передаёт: команда
  везде — `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json` в текущей папке:
  - `harness/hooks/rules/common.md:35`;
  - `harness/skills/ship-ticket/step-6-gate-codes.md:7`;
  - `harness/skills/ship-ticket/implementer-gate-codes.md:5`;
  - `harness/skills/overnight-fix-loop/SKILL.md:211`, `:223`;
  - `harness/skills/epic-wave/step-3-verification-gate.md:45`, `:95`;
  - `harness/agents/reviewer.md:246`.
- Текущая папка Bash у verifier-а и reviewer-а — не всегда worktree ticket-а (orchestrator в main checkout, reviewer
  после `cd`). Тогда verify отвечает про другой tree, и его `"outcome": "green"`, `"current": true` — правда, но про
  чужой worktree.
- В JSON verify нет поля `worktree` (`harness/bin/verify:28`, `:70-80`): по ответу нельзя проверить, про какой tree он.
- Step 5 implementer-а запускает только gate (`harness/agents/implementer.md:123-130`): команды verify в нём нет, хотя
  `:130` и `harness/skills/ship-ticket/SKILL.md:192` ветвятся по ответу `bin/verify --json`. Implementer, который
  следует step 5 буквально, не видит `"outcome": "none"` и файл кодов не читает.
- `common.md:34-39` больше не говорит, что делать, когда gate не покрывает проект (не зарегистрирован, exit `3`):
  до worfy-adaptive-rules там было «the verdict comes from the profile's `commands.verify` … and the report says the
  gate did not run» (`git show e22b8bc8f:harness/hooks/rules/common.md`, `:60-62`). Теперь `commands.verify` назван
  только для `"outcome": "none"`.

## Что делаем

1. `bin/verify --json` отдаёт `worktree`: корень tree, про который ответ (`worktreeRoot` от `-C` или текущей папки;
   `null`, когда папка не в git worktree). Header `harness/bin/verify` и `docs/features/gate-and-github.md` называют
   поле.
2. Каждое место из списка выше запускает `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <worktree>` и сравнивает
   `worktree` ответа с тем tree, который проверяет: другое значение — не green, как `stale`.
3. Step 5 implementer-а (`harness/agents/implementer.md`) и step 6 ship-ticket (`harness/skills/ship-ticket/SKILL.md`)
   запускают verify с `-C` сразу после gate, той же строкой.
4. `common.md` возвращает fallback: проект не зарегистрирован или gate его не покрывает (exit `3`, `"outcome": "none"`) —
   решают `commands.verify` профиля (или собственные lint и test-ы проекта) с exit code, и отчёт говорит, что gate не
   запускался.
5. Не меняется: правило green (`"outcome": "green"` и `"current": true`) и коды выхода verify.

## Готово, когда

- [ ] Test: `verify --json -C <tree>` из другой папки отдаёт `worktree` этого tree и его outcome; вне git — `worktree:
  null`, outcome `missing`.
  - evidence: test-run pass · `bash harness/bin/tests/verify.test.sh` exit 0 · mac - · 4797d1142a506e47ab5e0682b9a08c6a0ad580ca
  - evidence: review pass · PR #3247 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: каждое место из списка в «Что происходит» содержит `-C` и сравнение `worktree` (test по тексту правил, как
  другие test-ы правил Harness-а).
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 4797d1142a506e47ab5e0682b9a08c6a0ad580ca
  - evidence: review pass · PR #3247 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: step 5 `harness/agents/implementer.md` содержит команду verify.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 4797d1142a506e47ab5e0682b9a08c6a0ad580ca
  - evidence: review pass · PR #3247 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: `common.md` содержит fallback на `commands.verify` для проекта, который gate не покрывает.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 4797d1142a506e47ab5e0682b9a08c6a0ad580ca
  - evidence: review pass · PR #3247 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Mutant: поле `worktree` убрано из JSON — test verify красный.
  - evidence: test-run pass · `HARNESS_DIR=<copy without the field> bash harness/bin/tests/verify.test.sh` exit 1, the unchanged copy exit 0 · mac - · 4797d1142a506e47ab5e0682b9a08c6a0ad580ca
  - evidence: review pass · PR #3247 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0 через gate fast; `node scripts/check-personal.mjs` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/verify.test.sh` — поле `worktree`, `-C` из другой папки.
- Test по тексту правил: тот contract test, что уже проверяет `harness/hooks/rules/common.md` и skill-ы (найти по
  `common.md` в `test/contract/`), или новый рядом с ним.

## Где в коде

- `harness/bin/verify` — поле `worktree`, header
- `harness/hooks/rules/common.md` — команда с `-C`, сравнение `worktree`, fallback `commands.verify`
- `harness/skills/ship-ticket/step-6-gate-codes.md`, `harness/skills/ship-ticket/implementer-gate-codes.md`,
  `harness/skills/ship-ticket/SKILL.md`
- `harness/skills/overnight-fix-loop/SKILL.md`
- `harness/skills/epic-wave/step-3-verification-gate.md`
- `harness/agents/implementer.md`, `harness/agents/reviewer.md`
- `docs/features/gate-and-github.md` — поле `worktree`
- `harness/bin/tests/verify.test.sh`, test по тексту правил в `test/contract/`

## Итог

`bin/verify --json` отдаёт `worktree` — корень tree, про который ответ (`null` вне git). Все места списка запускают его с
`-C` и сравнивают это поле со своим tree; другое значение — не green, как `stale`. Step 5 implementer-а и step 6
ship-ticket запускают gate и verify одной строкой. `common.md` снова говорит, что для незарегистрированного проекта и
`"outcome": "none"` решают `commands.verify` или собственные lint и test-ы проекта, и отчёт называет, что gate не
запускался. Правило green и коды выхода verify не изменились.

- Предел `common.md` (3805 bytes) не поднят: ради места убрана первая фраза «Rules for every session and every subagent»
  и сокращены четыре строки раздела Context hygiene.
- Незарегистрированный проект в `step-6-gate-codes.md` и epic-wave по-прежнему чинит человек: это строже `common.md`.
- Test-ы правил — shell test-ы Harness-а (`agents-text`, `epic-wave-ship-ticket`, `rules-hooks`), где эти правила уже
  проверялись, а не новый файл в `test/contract/`; их запускает `test/harness-scripts-suite.ts`.
- Gate fast не запускался: полный прогон делает CI. Платный eval не запускался.
