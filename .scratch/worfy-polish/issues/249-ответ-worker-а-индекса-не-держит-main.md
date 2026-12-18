# 249 — Ответ worker-а индекса транскриптов не держит main и виден watchdog-у

Type: task
Status: claimed 2026-12-17T23:57Z
Branch: worfy-polish/249
Blocked by: —
Source: worfy-polish 247 (#3136), «Итог», пункт 5; `diagnostics/main-thread.log` владельца 2026-12-16–17.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `main-thread.log` владельца: блоки main с меткой `unknown` по 230–440 ms, примерно 6–11 раз в час весь день
  2026-12-16, и реже 2026-12-17; отдельные до 2–5 s.
- Разбор 247: вероятная причина — приём большого ответа worker-а индекса транскриптов
  (`src/main/usage/transcript-index/client.ts`, около `:119`). Десериализация сообщения worker-а идёт на main вне
  любого callback-а async_hooks, поэтому watchdog (`src/main/perf/watchdog.ts`) пишет её как `unknown`, и по логу
  нельзя понять, какой вопрос к индексу её вызвал. Опыт 247 показал 300 ms на большом ответе.

## Что делаем

1. Метка: блок, который даёт ответ worker-а, пишется в лог с меткой вопроса (`transcriptIndex.<method>` или метка
   задачи, которая спросила), а не `unknown`.
2. Замер на синтетическом индексе (нейтральные транскрипты): какие методы индекса возвращают ответы больше ~1 MB и
   сколько main тратит на их приём. Цифры — в «Итог».
3. Ответы, которые main принимает дольше 50 ms на fixture размером с долгую Session, сделать меньше (отдавать только
   то, что читает вызывающий: срез, счётчики, страницу) или передавать так, чтобы приём не держал main (например,
   transferable `ArrayBuffer` с разбором по частям). Что выбрано и почему — в «Итог». Ответ вызывающему по содержанию
   не меняется.

## Готово, когда

- [ ] Test: блок main во время приёма ответа worker-а помечен меткой вопроса, не `unknown` (красный до правки).
- [ ] Замер: самый долгий блок main на приём ответа каждого метода индекса на fixture — меньше 50 ms; до и после — в
  «Итог»; команда замера в репозитории (по образцу `test/contract/subagents-update-cost.test.ts`, по запросу через
  переменную окружения).
- [ ] Все существующие test-ы `src/main/usage/transcript-index/*`, Limits ledger и Work track, которые читают индекс,
  зелёные; ни один не ослаблен.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
- [ ] вручную: на Mac владельца за сутки в `main-thread.log` нет блоков `unknown` от 200 ms с прежней частотой; те,
  что остались, несут метку.

## Тесты

- Новый contract test приёма ответа worker-а с меткой watchdog-а.
- Замер по запросу — новый файл в `test/contract/`.
- Существующие test-ы, которые импортируют `src/main/usage/transcript-index/client.ts` и `src/main/perf/watchdog.ts`.

## Где в коде

- `src/main/usage/transcript-index/client.ts` — приём ответа worker-а
- `src/main/usage/transcript-index/` — worker и методы индекса
- `src/main/perf/watchdog.ts` — метки
- `docs/features/storage-and-diagnostics.md` — если меняется то, что страница говорит о метках
