# 08 — Сохранённый индекс transcript-ов грузится без RangeError и откладывается при ошибке; cache-и Subagent-ов чистятся

Type: task
Status: claimed 2026-12-22T01:22Z
Branch: audit-2026-12-21-08
Blocked by: —
Source: [spec.md](../spec.md), раздел «Transcript-ы и usage», находки transcript-5, transcript-4

Кто: агент. Глубина review — `medium`. Важность: MED (transcript-5, проверено в node: 120 000 элементов проходят,
150 000 — RangeError), LOW (transcript-4).

## Что происходит

- `src/main/usage/transcript-index/parsers.ts:201` и `:214` — `state.kept?.push(...kept)`. При загрузке (`:264`) весь
  сохранённый массив идёт одним spread-ом; на большом transcript-е — `RangeError: Maximum call stack size exceeded`.
- `src/main/usage/transcript-index/store.ts:262` — `growing?.load?.(parse.value)` стоит вне `try`. `read()` отклоняется,
  `this.loaded ??= this.read()` (`:218`) запоминает отклонённый promise, и каждый следующий вопрос к индексу падает.
  Файл не откладывается и не перестраивается, так что после restart-а ошибка повторяется, пока transcript не станет
  старше `HORIZON_MS` (35 дней).
- `src/main/usage/transcript-index/agents.ts:200-209` — Map-ы `threads`, `agents`, `journals`, `metas`, `listings`,
  `answers`, `trees`, `made` никогда не чистятся.

## Что делаем

1. В обоих местах `parsers.ts` — добавление без spread (цикл или `concat`).
2. `store.ts`: `load` внутри `try`; при ошибке файл откладывается (`setAside`, причина «a parse in it does not load») и
   индекс строится заново, как для файла, который не разбирается.
3. `agents.ts`: записи файлов старше горизонта индекса и закрытых Run-ов удаляются (или LRU по Session) — выбор в PR,
   с причиной.

## Готово, когда

- [ ] Contract test: сохранённый индекс с 200 000 строк `kept` грузится; до исправления — RangeError (записано в PR).
- [ ] Contract test: `load`, который бросает, — файл отложен, индекс построен заново, следующий вопрос отвечен.
- [ ] Contract test: после выхода файла за горизонт его записи в cache-ах `agents.ts` удалены.
- [ ] gate fast зелёный.

## Тесты

- `test/contract/transcript-index-store.test.ts` — пункты 1, 2 (extend, рядом с `:160`).
- `test/contract/subagents-update-per-file.test.ts` — пункт 3 (extend).

## Где в коде

- `src/main/usage/transcript-index/parsers.ts` — `kept.push`, `load`
- `src/main/usage/transcript-index/store.ts` — `read`, `load` в `try`, `setAside`
- `src/main/usage/transcript-index/agents.ts` — cache-и Subagent-ов
- `test/contract/transcript-index-store.test.ts`, `test/contract/subagents-update-per-file.test.ts` — test-ы
