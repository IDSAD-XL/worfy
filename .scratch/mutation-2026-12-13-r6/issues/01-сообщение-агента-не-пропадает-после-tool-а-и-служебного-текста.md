# 01 — Сообщение агента не пропадает после tool-а и служебного текста

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H1; раздел «Выжившие — MED», находка M3

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `b6e5df1a4` строки Session view собирает `foldTranscript` (`src/renderer/session/fold.ts:97`). Номер строки,
куда идут потоковые куски текста, лежит в `streamingText` (`:103`). Ветка `delta` (`:160`) дописывает кусок в эту
строку, а если её нет, открывает новую. Ветка `text` (`:173`) заменяет потоковую строку целым блоком (`:180`) и
сбрасывает `streamingText = null` (`:181`). Служебный текст SDK (`synthetic: true`) в потоковую строку не пишет:
`:175` — `const slot = event.synthetic ? null : streamingText`, и он встаёт отдельной строкой.

Выжившие mutant-ы:

1. H1: убран сброс `streamingText = null` на `:181`. Ветка `tool_use` (`:198`) `streamingText` не трогает. В одном ходе
   delta A → text A → tool_use → delta B → text B кусок B дописывается в уже законченную строку A, потом text B
   её заменяет. Сообщение A пропадает из Session view, остаётся одна строка B.
2. M3: `:175` → `const slot = streamingText`. Служебный текст SDK посреди потока заменяет недописанный ответ модели.

Test-ы остаются зелёными. Блок `foldTranscript` (`test/unit/session-view.test.tsx:58`) проверяет одну потоковую
строку. Test anchor-ов (`:189`, `:191`) начинает с целого блока без delta перед ним, так что `streamingText` после
него и так `null`. Ни один test не передаёт `synthetic: true`.

## Что делаем

Добавить test-ы в `test/unit/session-view.test.tsx`, в блок `foldTranscript` (`:58`), с готовыми helper-ами `delta`
(`:50`), `text` (`:42`) и `toolUse` (`:51`):

1. `foldTranscript([delta('A '), delta('part'), text('A whole'), toolUse('t1', 'Read', {}), delta('B '), delta('part'), text('B whole')])`
   → две строки `text`, `A whole` и `B whole`, обе `streaming: false`, и строка `tools` между ними.
2. `foldTranscript([delta('part'), text('service', { synthetic: true })])` → две строки `text`: `part` с
   `streaming: true` и `service` с `synthetic: true`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test 1 в `test/unit/session-view.test.tsx`: с mutant-ом H1 «убрать `streamingText = null`»
      (`src/renderer/session/fold.ts:181`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/session-view.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/session/fold.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx` exit 1 with mutant H1 (fold.ts:181 reset removed, new test red), exit 0 without it (100 passed) · mac - · 5127424531f11022479c16dff605f68b951fb7fe
- [ ] Test 2 там же: с mutant-ом M3 «`event.synthetic ? null : streamingText` → `streamingText`» (`:175`) он красный,
      без mutant-а — зелёный; оба exit code записаны как evidence тем же порядком.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx` exit 1 with mutant M3 (fold.ts:175 slot = streamingText, new test red), exit 0 without it (100 passed) · mac - · 5127424531f11022479c16dff605f68b951fb7fe
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx` exit 0 (100 passed); the diff only adds two tests · mac - · 5127424531f11022479c16dff605f68b951fb7fe
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/session-view.test.tsx` — критерии 1–3 (extend: блок `foldTranscript`, `:58`; helper-ы `:42`, `:50`, `:51`)

## Где в коде

- `src/renderer/session/fold.ts` — `foldTranscript` (`:97`), `streamingText` (`:103`), ветка `delta` (`:160`), ветка `text` (`:173`), служебный текст (`:175`), сброс (`:181`), ветка `tool_use` (`:198`).
- `test/unit/session-view.test.tsx` — helper-ы (`:42`, `:50`, `:51`), блок `foldTranscript` (`:58`).

## Итог

- Код верен: оба новых test-а зелёные на текущем `src/renderer/session/fold.ts`, правки кода нет.
- Два test-а в `test/unit/session-view.test.tsx`, в блоке `foldTranscript`, сразу за первым test-ом:
  `:71` — delta A → text A → tool_use → delta B → text B даёт строки `text`, `tools`, `text` (`A whole` и
  `B whole`, обе `streaming: false`); `:78` — delta `part`, потом text с `synthetic: true` даёт две строки `text`:
  `part` с `streaming: true` и `service` с `synthetic: true`.
- Mutant H1 (убран `streamingText = null`, `fold.ts:181`): test `:71` красный, exit 1; без него — 100 из 100, exit 0.
- Mutant M3 (`event.synthetic ? null : streamingText` → `streamingText`, `fold.ts:175`): test `:78` красный, exit 1;
  без него — 100 из 100, exit 0.
- `pnpm typecheck` и `pnpm lint` — exit 0. `ci-ok` на head PR ждёт Orchestrator.
