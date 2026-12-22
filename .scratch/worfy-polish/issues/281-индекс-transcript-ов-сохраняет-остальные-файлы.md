# 281 — Ошибка записи одного файла индекса transcript-ов не отменяет запись остальных

Type: task
Status: claimed 2026-12-22T05:43Z
Branch: worfy-polish/281
Blocked by: —
Source: проверка PR #3242 (worfy-polish/268), 2026-12-22

Кто: агент. Глубина review — `low`. Начинать после merge PR #3242: он правит тот же файл.

## Что происходит

`flush` в `src/main/usage/transcript-index/store.ts` сначала очищает список несохранённых, потом пишет файлы по одному.
Ошибка на одном (нет места, файл занят на Windows) прерывает цикл: остальные не записаны и в списке их уже нет. После
restart-а worfy читает эти transcript-ы заново; данные не теряются, теряется время старта.

## Готово, когда

- [ ] Test: запись второго файла из трёх падает — первый и третий сохранены, второй остался несохранённым и пишется
      следующим `flush`.
- [ ] Ошибка одного файла — одна строка в log-е, без повтора на каждый `flush` подряд.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/usage/transcript-index/store.ts` — `flush`
- `test/contract/transcript-index-store.test.ts`
- `docs/features/limits-ledger.md`
