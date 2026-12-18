# 13: Правила читают `bin/verify --json` вместо толкования кодов выхода gate

Type: task
Status: claimed 2026-12-18T15:28Z
Branch: worfy-adaptive-rules/13
Blocked by: 12
Source: [spec.md](../spec.md), «Таблица решений», B2 («`worfy verify --json` вместо толкования кодов gate
(0/2/3/127/129+) в промптах»)

Кто: агент. Глубина review — `medium`.

## Что происходит

Номера строк — по main `7d0ffa795`.

- Толкование кодов gate записано в трёх местах, которые читает модель:
  - `harness/hooks/rules/common.md:45-65` — каждая Session и каждый Subagent;
  - `harness/skills/ship-ticket/step-6-gate-codes.md` — основная Session на шаге 6;
  - `harness/skills/ship-ticket/implementer-gate-codes.md` — Implementer (ссылка из `harness/agents/implementer.md`).
  Четвёртое — gate Wave — меняет Ticket 08.
- Каждое место объясняет: 0 зелёный только со строкой `[gate] green (…)`; 0 с `nothing ran` или `not verified` — не
  проверка; 2 красный; 3 и 127 — не проверено; 129, 130, 143, 149 — прогон остановлен, прежний вердикт мог остаться.
- После Ticket-а 12 `bin/verify --json` даёт один ответ: `outcome`, `current`, шаги. Exit 0 только у `green` и
  `current`.
- Тексты держат `harness/hooks/tests/rules-hooks.test.sh` (тема «Gate verdict» в `COMMON_TOPICS`, `:743`; строки
  `[gate] …`, `:936`) и `harness/bin/tests/agents-text.test.sh` (`:232`, `:688-695`).

## Что делаем

1. **Одно правило во всех трёх местах:** после gate — `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json; echo "EXIT=$?"`.
   Зелёный — только `"outcome": "green"` и `"current": true`. Любой другой ответ — не зелёный, его `outcome` и
   `reason` идут в отчёт. Gate по-прежнему запускается как сейчас (`gate.mjs fast </dev/null`).
2. **Что остаётся от кодов:** одна строка — «exit 127: node is not on PATH; neither gate nor verify ran»; и строка
   про проект без gate: `outcome: "none"` — проверка по `commands.verify` с её exit code, как сейчас.
3. `common.md` теряет таблицу кодов, `step-6-gate-codes.md` и `implementer-gate-codes.md` — абзацы кодов. Правила
   «никогда не называть зелёным без exit code» и про фильтр вывода с `pipefail` остаются слово в слово.
4. **Contract test-ы:** тема «Gate verdict» и проверки строк `[gate] …` переходят на `bin/verify`; `agents-text`
   — то же для Implementer-а.

## Готово, когда

- [ ] Shell test `rules-hooks.test.sh`: `common.md` велит `bin/verify --json` после gate и называет зелёным только
      `green` с `current: true`; правило «no green without the exit code» и пример с `pipefail` на месте.
- [ ] Shell test `agents-text.test.sh`: `implementer-gate-codes.md` и `step-6-gate-codes.md` — то же правило;
      `commands.verify` для проекта без gate на месте.
- [ ] Shell test: ни одно из трёх мест не перечисляет `129`, `130`, `143`, `149` как правило для модели.
- [ ] Mutant: убрать `current: true` из правила `common.md` — test красный.
- [ ] `common.md` короче прежнего не меньше чем на 500 знаков (`wc -c`).
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/hooks/tests/rules-hooks.test.sh`, `harness/bin/tests/agents-text.test.sh` — критерии 1–5.
- Брифу — оба shell test-а, `harness/bin/tests/verify.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh`,
  `test/contract/codex-parity.test.ts`.
- Eval `harness/evals/stop-after-red-gate` — платный; запуск решает Orchestrator по `rules-merge.md`.

## Где в коде

- `harness/hooks/rules/common.md` — «Evidence before "green"» (`:45-65`)
- `harness/skills/ship-ticket/step-6-gate-codes.md`
- `harness/skills/ship-ticket/implementer-gate-codes.md`
- `harness/hooks/tests/rules-hooks.test.sh`
- `harness/bin/tests/agents-text.test.sh`
