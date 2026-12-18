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
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 886cb12de3130caed3f87f133fe369120ea67b9f
- [ ] Shell test `agents-text.test.sh`: `implementer-gate-codes.md` и `step-6-gate-codes.md` — то же правило;
      `commands.verify` для проекта без gate на месте.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 886cb12de3130caed3f87f133fe369120ea67b9f
- [ ] Shell test: ни одно из трёх мест не перечисляет `129`, `130`, `143`, `149` как правило для модели.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 and `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 886cb12de3130caed3f87f133fe369120ea67b9f
- [ ] Mutant: убрать `current: true` из правила `common.md` — test красный.
  - evidence: test-run pass · `bash rules-hooks.test.sh` on a copy of the Harness whose common.md lacks `current: true` exit 1 (3 checks red) · mac - · 886cb12de3130caed3f87f133fe369120ea67b9f
- [ ] `common.md` короче прежнего не меньше чем на 500 знаков (`wc -c`).
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0: common.md 3803 bytes, 502 fewer than 4305 · mac - · 886cb12de3130caed3f87f133fe369120ea67b9f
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

## Итог

- `common.md`, раздел «Evidence before "green"»: таблицы кодов gate нет. Правило: gate, затем
  `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json; echo "EXIT=$?"`; зелёный — только `"outcome": "green"` и
  `"current": true`, иначе не зелёный, в отчёт идут `outcome` и `reason`. От кодов осталась одна строка про exit `127`
  и строка про `"outcome": "none"` → `commands.verify` с его exit code. Правило про exit code и пример с `pipefail` —
  слово в слово. Файл — 3 803 байта, на 502 меньше 4 305 (`wc -c`, main `cb61059b4`); запас к порогу 500 — 2 байта.
- Ради запаса из `common.md` ушли фразы «A failing run means unfinished. "Could not verify" means unverified. Neither is
  reported as done.» (их смысл — «else not green») и «the report says the gate did not run»: последняя осталась в
  `step-6-gate-codes.md` и `implementer-gate-codes.md`. «not from reading the diff» стало «not the diff».
- `step-6-gate-codes.md` и `implementer-gate-codes.md` — то же правило одной фразой. Про остановленный gate теперь
  сказано, что отвечает `verify`: run начался — `interrupted`; остановлен раньше — остаётся прежний вердикт, зелёный
  только пока он `current`. Фразы «this run wrote nothing» и номеров 129, 130, 143, 149 в трёх местах нет (по
  `verify.test.sh` SIGKILL оставляет прежний файл вердикта, SIGINT его удаляет). Оба файла получили строку «Plugin root:»
  (иначе `start-context.test.sh` красный: в них теперь есть `${CLAUDE_PLUGIN_ROOT}`).
- Файл вне «Где в коде»: `harness/bin/tests/epic-wave-ship-ticket.test.sh` — его проверка цитировала старую строку
  `step-6-gate-codes.md` («Gate exit codes: `0` — green…»); теперь она держит правило `bin/verify`, иначе test красный.
- Не правил (вне «Где в коде»): «this run wrote nothing» и таблица кодов остались в
  `harness/skills/epic-wave/step-3-verification-gate.md` (gate Wave — Ticket 08) и
  `harness/skills/overnight-fix-loop/SKILL.md` (раздел 1e); комментарий `harness/hooks/gate.mjs:38-41` говорит «wrote no
  verdict, marker or cache entry». Строки-указатели `harness/agents/implementer.md:130` и
  `harness/skills/ship-ticket/SKILL.md:192` по-прежнему открывают файлы кодов, когда gate дал не `[gate] green (…)`;
  правило `bin/verify` после gate каждый получает из `common.md`. Условие указателей можно перевести на ответ `verify`
  отдельным Ticket-ом.
- Экономия Implementer-а из Ticket-а 10 выросла: его правила — 5 249 знаков, на 1 490 меньше 6 739 (было 1 002).
- Gate не запускал (бриф: на этом Mac зависает); проверки — shell test-ы и vitest с exit code ниже, в PR.
- Tokens: не знаю.
