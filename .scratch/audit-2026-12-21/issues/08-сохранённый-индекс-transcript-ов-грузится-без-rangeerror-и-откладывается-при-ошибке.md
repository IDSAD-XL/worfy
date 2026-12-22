# 08 — Сохранённый индекс transcript-ов грузится без RangeError и откладывается при ошибке; cache-и Subagent-ов чистятся

Type: task
Status: done 2026-12-22T12:33Z
PR: #3214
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-store.test.ts` exit 0; with the spreads back and no try: RangeError, exit 1 · mac - · 7db3ef65ae42ac12785e7e0c08708a1ee5b0bb3a
- [ ] Contract test: `load`, который бросает, — файл отложен, индекс построен заново, следующий вопрос отвечен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-store.test.ts` exit 0 · mac - · 7db3ef65ae42ac12785e7e0c08708a1ee5b0bb3a
- [ ] Contract test: после выхода файла за горизонт его записи в cache-ах `agents.ts` удалены.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/subagents-update-per-file.test.ts` exit 0 · mac - · 7db3ef65ae42ac12785e7e0c08708a1ee5b0bb3a
- [ ] gate fast зелёный.

## Тесты

- `test/contract/transcript-index-store.test.ts` — пункты 1, 2 (extend, рядом с `:160`).
- `test/contract/subagents-update-per-file.test.ts` — пункт 3 (extend).

## Где в коде

- `src/main/usage/transcript-index/parsers.ts` — `kept.push`, `load`
- `src/main/usage/transcript-index/store.ts` — `read`, `load` в `try`, `setAside`
- `src/main/usage/transcript-index/agents.ts` — cache-и Subagent-ов
- `test/contract/transcript-index-store.test.ts`, `test/contract/subagents-update-per-file.test.ts` — test-ы

## Итог

- Пункт 1: spread в `parsers.ts` уже убран в `main` (PR #3153). Здесь добавлен contract test: сохранённый индекс с
  200 000 строк грузится, для Session и для Subagent-а. С возвращённым spread-ом и без `try` он падает с
  `RangeError: Maximum call stack size exceeded`.
- Пункт 2: `load` в `store.ts` внутри `try`; файл, который не грузится, уходит в `set-aside/`, его часть индекса строится
  заново, следующий вопрос отвечен.
- Пункт 3: выбран горизонт по Session, а не LRU. Записи Session удаляются целиком, когда о ней не спрашивали 15 минут
  (`KEEP_ASKED_MS`) и все её файлы старше `HORIZON_MS`. Без первого условия старая Session на экране читалась бы заново
  при каждом вопросе.
- Закрытые Run-ы отдельно не чистятся: `AgentFiles` о Run-ах не знает, их Session уходят по тому же правилу.
- Ветка — `audit-2026-12-21-08`: имя `audit-2026-12-21/08` git не создаёт, пока есть ветка `audit-2026-12-21`.
