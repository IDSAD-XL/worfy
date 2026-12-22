# 281 — Ошибка записи одного файла индекса transcript-ов не отменяет запись остальных

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-store.test.ts --repeats 9` exit 0 · mac - · 1a0c9fc98478aed4411d28dd18f01a0a4204a1cf
- [ ] Ошибка одного файла — одна строка в log-е, без повтора на каждый `flush` подряд.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-store.test.ts --repeats 9` exit 0 · mac - · 1a0c9fc98478aed4411d28dd18f01a0a4204a1cf
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3268 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/main/usage/transcript-index/store.ts` — `flush`
- `test/contract/transcript-index-store.test.ts`
- `docs/features/limits-ledger.md`

## Итог

`flush` пробует каждый файл отдельно и убирает его из списка несохранённых, только когда он записан. Неудачный остаётся и
пишется следующим `flush`: при новом изменении transcript-а или при выходе, отдельного таймера на повтор нет.

В log идёт одна строка на `flush` и только о файлах, которые не записались впервые: сколько их и причина первого. Файл,
который сохранился и потом снова не записался, даёт новую строку. Временная копия неудачной записи удаляется.

`flush` больше не бросает ошибку, поэтому обёртка `save` убрана вместе со строкой «the transcript index was not saved».
Ошибка в test-ах — папка на месте файла; полный диск и занятый файл на Windows не воспроизведены.
