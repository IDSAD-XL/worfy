# 06: Одна шкала глубин review для ship-ticket и epic-wave; sceptic-и одним проходом

Type: task
Status: open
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
- [ ] Shell test: обе таблицы ссылаются на `risk-classes.md` в колонке мутаций.
- [ ] Shell test: правило sceptic-ов называет один проход и три исключения; фраза «one sceptic per finding» как
      правило по умолчанию исчезла из обеих таблиц.
- [ ] Shell test: `profiles/README.md` у трёх полей `review.depth.*` называет `scale 2026-12` и список изменений;
      прежние проверки «eco overrides it» (`:1070-1075`) зелёные.
- [ ] Shell test: порядок «Which depth» (`:1116-1130`) не изменился.
- [ ] Mutant: вернуть «one sceptic per finding» в таблицу `high` — test красный.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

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
