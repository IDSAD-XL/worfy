# 446 — Assistant: ушедшая и вернувшаяся причина снова видна, скрытое не тратит Limits; Needs you сохраняет временную папку

Type: task
Status: claimed 2026-12-25T05:08Z
Branch: worfy-polish/446
Blocked by: 430
Source: глубокий review Assistant и Schedules (Opus, Fable; пункт 2 нашли обе), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. У моего PR упал CI, job перезапущен и упал снова: группа `needs-fix` → `waiting` → `needs-fix` с тем же `updatedAt`, и пункт в Waits for you не возвращается. `src/main/assistant/core/sources.ts:281-286` закрывает его через `resolve`, который ключи не удаляет (`attention-core.ts:200`, `:254-282`). То же у строк Health check (`sources.ts:371-375`) и Limits (`:388-394`). Когда причина ушла, её возвращение — новое событие. Пункт, который человек сам закрыл или отложил, от мигания `UNKNOWN` у GitHub не возвращается.
2. Assistant будят пункты, которых человек не видит: Duty выключена, на паузе, сужена до других Project-ов, или вид скрыт через dislike. `wake/app.ts:32`, `wake/planner.ts:178-179` не смотрят `Duties.look` (`duties.ts:349-390`). Решение Orchestrator-а: скрытое не будит, ни пачкой, ни срочно; пункты без Duty будят, как сейчас. Платный check Slack и Jira при выключенной Duty не идёт, как бесплатный check CI (`main-ci-check.ts:162-168`).
3. Check Slack и Jira при исчерпанных Limits считается поломкой connector-а, и ожидание растёт до суток, хотя окно давно сброшено (`sources/connector-check.ts:103-124`, `schedule/scheduler.ts:364`). ADR-0114 обещает проверку Limits. Удержанный check не запускается и не считается провалом, срок — конец ожидания Limits; причина видна в Settings.
4. Уведомление о том же срочном пункте приходит заново после каждого перезапуска worfy (`window/notices.ts:33`), а `assistant.md:686-689` обещает обратное. Рассказанные id хранятся рядом с `card.told`, список не растёт без конца.
5. Scheduled run с Auto-approval передан человеку как Needs you, агент работает дальше, а папка `TMPDIR` уже удалена (`src/main/schedules/run.ts:1258-1264`, `approval.ts:144`, `:175-177`). При Needs you папка живёт до конца Session, остатки убираются при следующем старте worfy; удаляются только папки, которые создал worfy. Done — как сейчас.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления.
- [ ] Прежние test-ы Assistant, Schedules и PR inbox зелёные, mutant-ы красные. `docs/features/assistant.md`, `schedules.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/assistant/core/`, `wake/`, `sources/`, `schedule/`, `window/notices.ts`, `src/main/schedules/run.ts`, `approval.ts`
