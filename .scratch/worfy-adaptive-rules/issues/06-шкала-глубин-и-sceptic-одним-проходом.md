# 06: Одна шкала глубин review для ship-ticket и epic-wave; sceptic-и одним проходом

Type: task
Status: done 2026-12-19T03:49Z
PR: #3167
Branch: worfy-adaptive-rules/06
Blocked by: 05, 18
Source: [spec.md](../spec.md), «Таблица решений», C4, C5; «Решения владельца», 3; «Решено при нарезке» (классы риска)

Кто: агент. Глубина review — `high` (смысл настройки, которую выбрал владелец).

## Что происходит

Номера строк — по main `7d0ffa795`.

- **Одно слово — две гарантии.** `low` в `ship-ticket` — один Reviewer читает diff и гоняет test-ы, без мутаций
  (`harness/skills/ship-ticket/step-7-review.md:34`). `low` в gate Wave — Verifier проверяет отчёт Implementer-а и
  повторяет мутацию по своему выбору (`harness/skills/epic-wave/step-3-verification-gate.md:124`). Общего минимума
  текст не называет.
- **Sceptic на каждую находку.** `medium` — по одному на каждую `high` и `med`, `high` — на каждую находку
  (`step-7-review.md:35-36`, `step-3-verification-gate.md:125-126`). Цена круга растёт с каждой находкой.
- **Profile.** Поля `review.depth.wave`, `review.depth.first_round`, `review.depth.later_rounds`
  (`harness/profiles/README.md:231-233`) называют ступень словом; смысл ступени — в двух таблицах выше.
- Порядок «Which depth» и правило `eco` держит `harness/bin/tests/epic-wave-ship-ticket.test.sh:1052-1130`.
- Классы риска — `harness/skills/ship-ticket/risk-classes.md` (Ticket 05).

## Что делаем

Глубина `low` остаётся как есть: отчёт Ticket-а 18 напечатал `stop: low`
(`evals-history/review-variants-2026-12/report.md`, строка решения для Ticket-а 06), поэтому ступень `low` не теряет
ни одной нынешней проверки.

1. **Общий минимум ступени** — одна таблица в `step-7-review.md`, на которую ссылается `step-3-verification-gate.md`:
   - `low` — один независимый агент проверяет пункты «Готово, когда» и главные риски по `risk-classes.md`;
   - `medium` — плюс одна специализация по найденному классу риска (линза по классу);
   - `high` — независимые направления review и мутации условий из классов риска;
   - `max` — как сейчас, только по слову владельца.
   Отдельной колонкой — что добавляет Wave: Verifier проверяет отчёт Implementer-а на каждой ступени.
2. **Мутации по ступени.** `low` — нет своих; Verifier Wave повторяет мутацию из отчёта, если её условие — в классе
   риска (правило отчёта — Ticket 07). `medium` — изменённые строки классов риска. `high` — каждое условие классов
   риска. Значения — по итогу Ticket-а 18: если вариант «глубина `low`» отклонён, ступень `low` не теряет ни одной
   нынешней проверки, и «Итог» называет строку отчёта.
3. **C5 — sceptic-и одним проходом.** На `medium` и `high` все спорные находки `high` и `med` получают одного sceptic-а
   за один проход. Отдельный sceptic на находку — только если: риски независимы и сложны; verdict-ы агентов спорят;
   блокирующее решение дорого, а воспроизводимой проверки нет. Причина пишется в отчёт круга.
4. **Старые Profile-и.** Имена ступеней те же, поля Profile-я не меняются, Profile никто не переписывает. В
   `harness/profiles/README.md`, у трёх полей — что значит каждая ступень после этого Ticket-а и чем отличается от
   прежней. Строка `Review depth: …` в отчёте skill-а называет шкалу: `scale 2026-12`. Гарантия, которой ступень
   лишилась, перечислена в README; если отчёт 18 её не подтвердил, ступень её не лишается.
5. Узкий круг (`harness/skills/epic-wave/step-3-findings-and-rework.md`) не меняется: там один агент и так.
6. **Contract test** в `epic-wave-ship-ticket.test.sh`: обе таблицы ссылаются на одну шкалу, правило sceptic-ов и
   строка шкалы в отчёте (критерии ниже). Порядок «Which depth» и правило `eco` не меняются.

## Готово, когда

- [ ] Shell test `epic-wave-ship-ticket.test.sh`: таблица минимума одна (в `step-7-review.md`), а
      `step-3-verification-gate.md` ссылается на неё и называет только добавку Wave.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 73211d84c55fafac19c54bbee450e95e6ded75a7
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 8e06d3d0f7bac3bde60c050120e176c9745869e8
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · d5c565ebc44e1a100920eee84814bf1571f31df4
- [ ] Shell test: обе таблицы ссылаются на `risk-classes.md` в колонке мутаций.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 73211d84c55fafac19c54bbee450e95e6ded75a7
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 8e06d3d0f7bac3bde60c050120e176c9745869e8
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · d5c565ebc44e1a100920eee84814bf1571f31df4
- [ ] Shell test: правило sceptic-ов называет один проход и три исключения; фраза «one sceptic per finding» как
      правило по умолчанию исчезла из обеих таблиц.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 73211d84c55fafac19c54bbee450e95e6ded75a7
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 8e06d3d0f7bac3bde60c050120e176c9745869e8
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · d5c565ebc44e1a100920eee84814bf1571f31df4
- [ ] Shell test: `profiles/README.md` у трёх полей `review.depth.*` называет `scale 2026-12` и список изменений;
      прежние проверки «eco overrides it» (`:1070-1075`) зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 73211d84c55fafac19c54bbee450e95e6ded75a7
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 8e06d3d0f7bac3bde60c050120e176c9745869e8
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · d5c565ebc44e1a100920eee84814bf1571f31df4
- [ ] Shell test: порядок «Which depth» (`:1116-1130`) не изменился.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 73211d84c55fafac19c54bbee450e95e6ded75a7
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 8e06d3d0f7bac3bde60c050120e176c9745869e8
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · d5c565ebc44e1a100920eee84814bf1571f31df4
- [ ] Mutant: вернуть «one sceptic per finding» в таблицу `high` — test красный.
  - evidence: test-run pass · mutant in a copy of harness/ (high row refutes with one sceptic per finding): `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 1 · mac - · 73211d84c55fafac19c54bbee450e95e6ded75a7
  - evidence: test-run pass · mutant in a copy of harness/ (high row refutes with one sceptic per finding): `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 1 · mac - · 8e06d3d0f7bac3bde60c050120e176c9745869e8
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · ci-ok and lint-typecheck success on head fb1c5e1 of #3167 · linux - · fb1c5e15e3dbe1853576680c6e284fcb9809eb5e

## Тесты

- `harness/bin/tests/epic-wave-ship-ticket.test.sh` — критерии 1–6.
- Брифу — `harness/bin/tests/epic-wave-ship-ticket.test.sh`, `harness/bin/tests/skill-blocks.test.sh`,
  `harness/bin/tests/agents-text.test.sh`, `test/contract/harness-plugin.test.ts`,
  `test/contract/workflow-profile.test.ts` (схема полей Profile-я не меняется).

## Где в коде

- `harness/skills/ship-ticket/step-7-review.md` — таблица глубин (`:27-37`), «Which depth» (`:46-62`)
- `harness/skills/epic-wave/step-3-verification-gate.md` — «Gate depth» и таблица (`:111-127`)
- `harness/profiles/README.md` — `review.depth.*` (`:231-233`)
- `harness/bin/tests/epic-wave-ship-ticket.test.sh`

## Итог

- **Одна таблица.** Минимум ступеней — одна таблица `scale 2026-12` в `harness/skills/ship-ticket/step-7-review.md:36-41`
  с последней колонкой «What a wave's gate adds»: Verifier проверяет отчёт Implementer-а на каждой ступени и занимает
  место одного агента минимума. `harness/skills/epic-wave/step-3-verification-gate.md:123-136` ссылается на неё и
  называет только добавку Wave: агентов gate, линзы и мутацию Verifier-а. Число агентов gate на каждой ступени
  прежнее (Verifier; Verifier и один Reviewer; Verifier и два-три Reviewer-а). На `medium` и `high` Verifier
  сохраняет проверки `low`, а специализацию `medium` по классу риска берёт Reviewer рядом с ним.
- **`low` не теряет ни одной проверки.** Отчёт Ticket-а 18 (`evals-history/review-variants-2026-12/report.md`, раздел
  «Decisions»: «Ticket 06 (depth `low`): **do not change** — `stop: low`, kept share 0.38») отклонил более дешёвый
  `low`. Поэтому `low` по-прежнему: один Reviewer читает diff и гоняет test-ы, своих мутаций нет, sceptic-ов нет;
  добавлены пункты «Готово, когда» и главные риски по `risk-classes.md`. Verifier Wave сохраняет мутацию по своему
  выбору и сначала берёт мутацию из отчёта Implementer-а, если её условие в классе риска.
- **Мутации.** `medium` — по-прежнему изменённые строки, строки классов риска первыми; `high` — по-прежнему каждая
  строка кода и, кроме того, каждое условие класса риска, которого касается правка. Отчёт 18 не проверял сужение
  мутаций, поэтому ни одна ступень их не теряет.
- **C5.** На `medium` находки `high` и `med`, на `high` все находки, `low` тоже, получают одного sceptic-а за один
  проход (`step-7-review.md:43-49`); свой sceptic у находки — в трёх случаях, причина в отчёте круга. Свой sceptic у
  каждой находки — единственная гарантия, которой ступень лишилась; она названа в
  `harness/profiles/README.md:239-263`. Правило sceptic-ов узкого круга не тронуто.
- **Старые Profile-и.** Поля и имена ступеней прежние; три строки `review.depth.*` в README называют `Scale 2026-12` и
  ссылаются на абзац с изменениями. Строка отчёта: `Review depth: <depth> — <where it came from>, scale 2026-12` — в
  шаблонах `step-7-review.md`, `review-of-another-pr.md`, общем шаблоне verdict-а gate
  (`step-3-findings-and-rework.md:66`), `max-review` и примере `step-5-report.md`; вне следа Ticket-а, по замечанию
  review круга 1.
- **Test-ы.** Раздел 9g `harness/bin/tests/epic-wave-ship-ticket.test.sh`; проверки
  `harness/bin/tests/review-depth.test.sh:136-137` держат новые ячейки `medium` и `high` вместо прежних «one sceptic
  per …», `LINE_DEPTH` там требует суффикс шкалы, отдельная проверка — каждую строку глубины трёх skill-ов.
  Mutant-ы в копиях всего `harness/`: 12 первого круга и 18 круга переделки, все красные; среди них «one sceptic per
  finding» в строке `high`.
- **Бриф круга rework.** По просьбе Orchestrator-а фраза брифа в `step-3-findings-and-rework.md` согласована с
  `implementer-rework-round.md` Ticket-а 07: test на каждое новое поведение, mutant — для правила из класса
  `risk-classes.md`, правило вне классов может обойтись без него. Test держит условие класса.
