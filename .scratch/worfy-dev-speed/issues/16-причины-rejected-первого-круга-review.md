# 16: Причины REJECTED первого круга review — разбор окна и правка самой частой

Type: task
Status: claimed 2026-12-13T00:29Z
Branch: worfy-dev-speed/16
Blocked by: —
Source: [Ticket 10](10-повторный-замер.md), «Итог», метрика «Первый круг review REJECTED» (54.6 % по verdict-комментариям
ticket PR при цели ≤ 25 %; база 41 % — по verdict-файлам); [spec.md](../spec.md), «Цель и числа»; решения владельца
2026-11-29, 4 и 10

Кто: агент. Глубина review — `medium`.

## Что сделать

Ранний review и самопроверка implementer-а (Ticket 03) в окне Ticket-а 10 не опустили долю REJECTED первого круга:
54.6 % при цели ≤ 25 %. База 41 % считалась по verdict-файлам, замер — по verdict-комментариям Gate на PR
(`verdictComments`, `src/shared/flight-recorder/pr-facts.mjs`), так что часть роста может быть разницей источников.
Почему круг REJECTED, числа не говорят: текст находок скрипт не разбирает.

1. **Разбор.** `scripts/dev-speed.mjs --review-reasons` (или отдельный скрипт рядом): для каждого ticket PR окна с
   REJECTED в первом круге — линза и вид первой находки (по заголовкам verdict-комментария: test-ы, mutation, docs
   против кода, пути Windows, граница модулей, сам код); таблица «вид → число PR». Fixture и unit test — как у
   `test/unit/dev-speed.test.ts`; в выводе только числа, линзы и виды.
2. **Правка самой частой причины.** По таблице п. 1 — одна правка там, где находку можно поймать до PR: шаг
   самопроверки implementer-а (`implementer-self-check.md`), строка брифа (skill `epic-wave`) или правило reviewer-а
   (`harness/agents/reviewer.md`), если находка — расхождение правил, а не ошибка кода. Что выбрано и почему — в «Итог».
3. Оба источника в одной строке таблицы `dev-speed.mjs`: по verdict-комментариям и по verdict-файлам, если они есть в
   окне, — чтобы база и замер сравнивались по одному определению.

## Где в коде

- `scripts/dev-speed.mjs`, `test/unit/dev-speed.test.ts`, `test/fixtures/dev-speed/`
- `src/shared/flight-recorder/pr-facts.mjs` (только чтение `verdictComments`)
- `harness/skills/ship-ticket/implementer-self-check.md`, `harness/skills/epic-wave/SKILL.md`, `harness/agents/reviewer.md`

## Готово, когда

- [ ] `test/unit/dev-speed.test.ts` на fixture: виды находок п. 1 считаются и совпадают с ручным счётом fixture —
      `pnpm test -- test/unit/dev-speed.test.ts` exit 0; `node scripts/check-personal.mjs` — exit 0.
- [ ] Таблица п. 1 по окну Ticket-а 10 в «Итог» (запускает Orchestrator, только на чтение) и выбранная правка п. 2.
- [ ] Через 7 дней после merge: доля REJECTED первого круга — число (цель ≤ 25 %).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог
