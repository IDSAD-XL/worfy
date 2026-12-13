# 03 — Ответ Assistant, который ждал до выхода worfy, после перезапуска закрывается как «не ответил»

Type: task
Status: done 2026-12-13T00:56Z
PR: #2901
Branch: audit-code-2026-12-13/03
Blocked by: —
Source: [spec.md](../spec.md), раздел «Находки», «Assistant», находка correctness-services-1; [ADR-0114](../../../docs/adr/0114-assistant-app-session.md)

Кто: агент. Глубина review — `medium`.

## Что делаем

На коммите аудита `47411d7e9` ответ Assistant (помощник worfy в боковой панели, раздел Chat) может навсегда остаться в
состоянии ожидания:

- `src/main/assistant/window/view.ts:738` — `send()` сохраняет в `window.json` (`<WORFY_DATA_DIR>/assistant/window.json`)
  пустой ответ с `state: 'pending'`. Закрывает его только `settle` в promise run-а в памяти (`:740-748`), через
  `answer()` (`:752`).
- Если worfy выходит или падает, пока Session Assistant ещё отвечает, promise пропадает вместе с процессом, а в файле
  остаётся `pending`. Других мест, где `pending` пишется или снимается, нет: `grep -rn "'pending'" src/main/assistant
  src/shared/assistant` находит только `view.ts:738` и схему `src/shared/assistant/window.ts:141`.
- `src/renderer/assistant/AssistantPanel.tsx:385` показывает для `pending` три точки набора («Assistant is writing») —
  после перезапуска они не исчезают никогда.

Что меняется: при первой загрузке состояния окна (`load()`, `view.ts:237-240`, первое чтение `this.deps.store.read()`)
каждое сообщение `pending` становится `failed` с текстом `NO_ANSWER.stopped` («I was turned off before I answered.»,
`view.ts:192`). Живого run-а в этот момент быть не может: `AssistantWindow` создаётся один раз при старте, и первая
загрузка идёт раньше любого `send()`. Перезаписать ли `window.json` сразу или при следующей записи — выбор
исполнителя, записать в PR.

Границы: `send()`, `answer()`, схема `window.json` и renderer не меняются. Сообщение `pending` текущего запуска (run ещё
идёт) остаётся `pending`, как сейчас.

## Готово, когда

- [ ] Unit test в `test/unit/assistant-window.test.ts`, раздел «the conversation» (`:605`): store
      (`memoryWindowState` с начальным состоянием) держит сообщение пользователя и ответ `pending`; новый
      `AssistantWindow` над этим store в `view().conversation` показывает ответ в `failed` с текстом «I was turned off
      before I answered.». До исправления test красный (exit 1, записано в PR).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts` exit 0 (exit 1 before the fix) · mac - · 45d34396f7eb37c76d85acbb588320c244469048
  - evidence: review pass · PR #2901 · - - · d9dbf1ee6234a0ed56128c415ae95e23d6feb036
- [ ] Существующие test-ы раздела «the conversation» зелёные: ответ, который ещё идёт в этом запуске, по-прежнему
      `pending` (`:613-627`).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts test/unit/assistant-window-app.test.ts test/unit/assistant-switch.test.ts test/contract/assistant-two-machines.test.ts` exit 0 · mac - · 45d34396f7eb37c76d85acbb588320c244469048
  - evidence: review pass · PR #2901 · - - · d9dbf1ee6234a0ed56128c415ae95e23d6feb036
- [ ] `docs/features/assistant.md`, абзац **Chat** (`:170-172`): одно предложение — ответ, который не пришёл до выхода
      worfy, после перезапуска показан как «I was turned off before I answered.».
  - evidence: commit pass · audit-code-2026-12-13/03: close an Assistant answer left pending by an earlier run · - - · 45d34396f7eb37c76d85acbb588320c244469048
  - evidence: review pass · PR #2901 · - - · d9dbf1ee6234a0ed56128c415ae95e23d6feb036
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49045351855/job/150866051959 · ci - · d9dbf1ee6234a0ed56128c415ae95e23d6feb036

## Тесты

- `test/unit/assistant-window.test.ts` — критерии 1 (extend), 2

## Где в коде

- `src/main/assistant/window/view.ts` — `load()` (`:237`), `send()` (`:733`), `answer()` (`:752`), `NO_ANSWER` (`:188`).
- `src/main/assistant/window/store.ts` — `memoryWindowState(initial)` (`:75`), store для test-а.
- `test/unit/assistant-window.test.ts` — `world()` и раздел «the conversation» (`:605`).
- `docs/features/assistant.md` — абзац **Chat** (`:170`).

## Итог

- `AssistantWindow.load()` (`src/main/assistant/window/view.ts:242`) при первом чтении `window.json` делает каждый ответ
  `pending` ответом `failed` с текстом `NO_ANSWER.stopped` («I was turned off before I answered.»).
- Как различаются два случая. Ответ, оставленный прошлым процессом, виден только при первом чтении состояния: тогда
  `this.state` ещё `null`. Ответ текущего процесса появляется позже: `send()` пишет его через `save()`, а `save()` сначала
  вызывает `load()`, так что первое чтение уже прошло, и при следующих вызовах `load()` отдаёт состояние из памяти без
  правки. `AssistantWindow` в процессе один (`src/main/assistant/window/app.ts:90`, `shared ??=`), и `this.state` после
  первого чтения больше не сбрасывается в `null`.
- Запись в файл — при следующей записи состояния, не сразу: `load()` зовут и пути только для чтения (`view()`), и
  писать файл из чтения не нужно. Пока записи нет, каждый новый запуск закрывает тот же ответ так же; время сообщения
  (`at`) не меняется.
- Test `closes an answer left waiting by an earlier run of worfy…` (`test/unit/assistant-window.test.ts:637`): до
  исправления exit 1 (ответ `pending`, текст пустой), после — exit 0. Он же проверяет, что новый ответ этого процесса
  остаётся `pending` и что закрытый ответ попадает в store со следующей записью.
- Mutant-ы: закрывать `pending` при каждом `load()`, а не только при первом, — красные два test-а, в том числе
  существующий `keeps the user message, waits for the answer, and shows it`; закрывать без текста `NO_ANSWER.stopped` —
  красный новый test.
- Страница `docs/features/assistant.md`, абзац **Chat**: добавлено одно предложение о таком ответе.
