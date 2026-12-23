# 13 — запрос из трёх символов в Command palette ищет в transcript-ах

Type: task
Status: done 2026-12-23T00:30Z
PR: #3300
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S22-M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `cbfce7c84` Command palette, кроме команд, ищет набранное в transcript-ах Session-ов Project-а (группа
«In transcripts»). `useTranscriptSearch` (`src/renderer/palette/CommandPalette.tsx:297`) ищет запрос длиной от
`TRANSCRIPT_SEARCH.minQuery` до `maxQuery`: `wanted.length >= TRANSCRIPT_SEARCH.minQuery && …` (`:300`).
`minQuery` — 3 (`src/shared/ipc/claude-home.ts:325`), и схема main принимает запрос от 3 символов (`:360`).

Выживший mutant S22-M6: `>=` → `>`. Запрос ровно из 3 символов (`jwt`, `api`, `sql`) никогда не ищет в
transcript-ах, хотя main его принимает. Test-ы `test/unit/palette-transcripts.test.tsx` ищут `zebra` (`:73`) и проверяют,
что 2 символа не ищут (`:91`); ровно 3 символа и поиск — нет.

## Что делаем

Добавить test в `test/unit/palette-transcripts.test.tsx`, блок «the In transcripts group of the palette» (`:72`),
рядом с test-ом про короткий запрос (`:91`). Helper-ы файла: `open` (`:61`), `type` (`:66`), `wait` (`:67`), `note`
(`:70`), `calls`; fake timers уже стоят (`beforeEach`, `:33`). Проверка — через то, что человек набирает и видит.

1. `open()`; `type('jwt')`.
2. До конца задержки — note «Searching…»; `await wait(TRANSCRIPT_SEARCH_DELAY_MS)`.
3. `calls.map(({ channel, input }) => [channel, input])` — `[['claudeHome.search', { projectRoot: '/repo/one', query: 'jwt' }]]`.

С mutant-ом note нет и вызова нет.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/palette-transcripts.test.tsx`: с mutant-ом «`wanted.length >= TRANSCRIPT_SEARCH.minQuery`
      → `>`» (`src/renderer/palette/CommandPalette.tsx:300`) красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/palette-transcripts.test.tsx`),
      снимает mutant (`git checkout -- src/renderer/palette/CommandPalette.tsx`) и записывает оба exit code как
      evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/palette-transcripts.test.tsx` with the mutant exit 1, only the new test red; without it exit 0, 12 passed · mac - · 3cffd3fbe08f499bd59b9dd5c60497cca35b5a3e
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/palette-transcripts.test.tsx` exit 0; only a new test added · mac - · 3cffd3fbe08f499bd59b9dd5c60497cca35b5a3e
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3297 · - - · 591a234b9e9b768eee6abbf4bc7a7bdb79850d3c

## Тесты

- `test/unit/palette-transcripts.test.tsx` — критерий 1 (extend: блок «the In transcripts group of the palette», `:72`; образцы `:73`, `:91`)

## Где в коде

- `src/renderer/palette/CommandPalette.tsx` — `useTranscriptSearch` (`:297`, граница на `:300`), note «Searching…» (`:351`).
- `src/shared/ipc/claude-home.ts` — `TRANSCRIPT_SEARCH` (`:325`), схема запроса (`:360`).
- `test/unit/palette-transcripts.test.tsx` — `beforeEach` (`:33`), `open` (`:61`), `type` (`:66`), `wait` (`:67`), `note` (`:70`), блок `:72`.

## Итог

Новый test «searches a query of exactly 3 characters, the shortest main takes» в `test/unit/palette-transcripts.test.tsx`:
набрано `jwt`, видно «Searching…», после паузы один вызов `claudeHome.search` с этим запросом. С mutant-ом S22-M6 красный
только он. Код верен и сейчас, правки в `src/` нет.
