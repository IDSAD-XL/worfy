# 344 — Attention item Schedule-а закрывается по run-у, а не по всему Schedule-у

Type: task
Status: claimed 2026-12-23T20:05Z
Branch: worfy-polish/343
Blocked by: 342
Source: review ticket-а 316 (PR #3303), 2026-12-23

Кто: агент. Глубина review — `low`.

## Что происходит

Ядро Attention закрывает items по Schedule-у целиком. Отсюда два случая:

1. Вчерашний run кончился Needs you и ждёт человека. Сегодняшний run поднял запрос, человек ответил — закрываются оба item-а
   (`follow`, `src/main/schedules/run.ts`, сигнал `answered`). Проверено на настоящем `AttentionCore`; на main до 316 было так же.
2. Чтобы не закрыть чужой item, `closeItem` ничего не закрывает, если за 14 дней был run с исходом Needs you. Тогда item запроса,
   которого уже никто не ждёт, остаётся открытым.

Третий случай найден чтением кода, test-ом не проверен: run оборвал перезапуск worfy, пока запрос ждал в park, и run не продолжен — его
item остаётся открытым (`interrupted`, там же).

## Что делаем

- Run закрывает только свой item: ответ на запрос, Error, Timed out, Interrupted.
- Условие про 14 дней в `closeItem` уходит.

## Готово, когда

- [ ] Test-ы на настоящем `AttentionCore`: оба случая и третий, если он подтвердится; красные до правки.
- [ ] `docs/features/schedules.md` обновлена. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/schedules/run.ts`, `src/main/schedules/app.ts`
- `src/main/assistant/core/attention-core.ts`, `src/main/assistant/core/sources.ts`
