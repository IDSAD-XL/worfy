# 19 — Run history: более новый `runs.changed` не заменяется старым ответом `runs.open`

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S27-M13

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` экран Run history (Flight recorder: история Run-ов Autopilot) открывает Run через `runs.open`
(`openRun`, `src/renderer/flight-recorder/store.ts:165`, запрос `:171`). Пока main считает ответ, он может прислать
целый новый вид Run-а через `runs.changed`. Ответ `runs.open` берётся, только если он не старее присланного:
`const view = sent?.run === run && (sent.rev ?? -1) > (result.value.rev ?? -1) ? sent : result.value` (`:183`).

Выживший mutant S27-M13: `const view = result.value`. Более новый `runs.changed`, пришедший раньше ответа, заменяется
старым ответом: Run, который только что остановился, остаётся на экране «running» до следующего изменения.

## Что делаем

Добавить test в `test/unit/flight-recorder-view.test.tsx`, блок «the screen and main hold the same Run, whatever order
main answers in» (`:635`). Helper `slowMain` (`:588`) держит ответы, пока test их не отпустит (`answer`), и шлёт
`runs.changed` (`send`).

1. `render(<RunHistoryView />)`; открыть Run X (как test `:636`); отпустить только ответ `runs.list`
   (`answer(false, true)`), `runs.open` X ждёт.
2. `main.send(<вид X с rev 5, live: false, причина остановки>)`.
3. Отпустить `runs.open` с видом X `rev` 4 и `live: true`.
4. На экране `run-history-reason` — не «running» (как его читает test `:339`); `useRunHistory.getState().view?.rev` — 5.

С mutant-ом `rev` 4 и «running».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/flight-recorder-view.test.tsx`: с mutant-ом «`const view = … ? sent : result.value` →
      `const view = result.value`» (`src/renderer/flight-recorder/store.ts:183`) красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/flight-recorder-view.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/flight-recorder/store.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/flight-recorder-view.test.tsx` exit 1 with mutant S27-M13 (const view = result.value), exit 0 without it · mac - · 257ca8b43a4f5992a18f61319ce945b0d458230c
- [ ] Test проверяет то, что видно на экране (`run-history-reason`), и вид в store; ни один существующий test не изменён
      (и `slowMain` тоже); остальные test-ы файла и `test/unit/flight-recorder-detail.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/flight-recorder-view.test.tsx test/unit/flight-recorder-detail.test.tsx` exit 0 (105 tests) · mac - · 257ca8b43a4f5992a18f61319ce945b0d458230c
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0; ci-ok on the PR head is the orchestrator's to read · mac - · 257ca8b43a4f5992a18f61319ce945b0d458230c

## Тесты

- `test/unit/flight-recorder-view.test.tsx` — критерии 1 и 2 (extend: блок `:635`; `slowMain` `:588`; образец `:636`)
- `test/unit/flight-recorder-detail.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/flight-recorder/store.ts` — `openRun` (`:165`, `runs.open` `:171`, выбор вида `:183`).
- `test/unit/flight-recorder-view.test.tsx` — `run-history-reason` (`:339`), `slowMain` (`:588`), блок `:635`, образец `:636`.

## Итог

- Новый test в `test/unit/flight-recorder-view.test.tsx` (`:699`), блок «the screen and main hold the same Run,
  whatever order main answers in»: Run X открыт через `slowMain`, ответ `runs.list` отпущен, `runs.open` X ждёт;
  main присылает `runs.changed` с остановленным видом X `rev` 5; затем `runs.open` отвечает живым видом X `rev` 4.
  На экране `run-history-reason` — не «running» и содержит «stopped», `view.rev` в store — 5.
- Код верен и сейчас: правки в `src/renderer/flight-recorder/store.ts` нет. Существующие test-ы и `slowMain` не тронуты.
- Mutant S27-M13 (`const view = result.value`, `store.ts:183`) — exit 1, красный только новый test («expected
  'running' not to be 'running'»). Второй mutant (сравнение `rev` перевёрнуто: `>` → `<`) — exit 1, красный только
  новый test. Без mutant-ов — exit 0; вместе с `test/unit/flight-recorder-detail.test.tsx` — 105 passed.
  `pnpm typecheck`, `pnpm lint` — exit 0.
- Не убивает этот test: mutant «`sent?.run === run` → `true`» — присланный вид здесь того же Run-а.
