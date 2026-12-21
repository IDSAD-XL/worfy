# 05 — сообщение, которое Assistant не принял, остаётся в поле; Shift+Enter — новая строка; фильтры Journal

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Branch: mutation-2026-12-13-r14/05
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S25-M5, S25-M6 и S25-M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` у панели Assistant (`src/renderer/assistant/AssistantPanel.tsx`) нет test-ов на Composer (поле
сообщения) и вкладку Journal — все пять mutant-ов файла выжили.

- Composer (`:452`): `send` отправляет текст через `sendMessage` (`src/renderer/assistant/useAssistant.ts:189`, канал
  `assistant.send` на `:190`) и стирает поле и переходит в Chat только если main принял сообщение: `if (!taken) return`
  (`:458`). Enter отправляет, Shift+Enter даёт новую строку: `event.key === 'Enter' && !event.shiftKey && …` (`:464`).
- Journal (`:311`): фильтры «Done on its own» и «Your actions» (`:306`–`:307`, кнопки `:321`) делят записи по `row.by`
  (`:313`).

Выжившие mutant-ы:

- S25-M5: `if (!taken) return` удалено. Сообщение, которое main отклонил (`assistant.send` не ok, например Assistant
  занят), стирается из поля, и панель уходит в Chat: человек теряет написанный текст.
- S25-M6: `!event.shiftKey &&` удалено. Shift+Enter отправляет недописанное сообщение.
- S25-M4: `row.by !== 'you'` → `true`. «Done on its own» показывает и действия самого человека.

## Что делаем

Добавить блок test-ов в `test/unit/assistant-panel.test.tsx` (новый `describe`, рядом с блоком вкладки Chat, `:485`).
Main подменён через `ipc.invoke` (`:13`); панель рисуется `render(<AssistantPanel view={view(…)} />)` (`view` — `:61`).

1. S25-M5. `ipc.invoke` на `assistant.send` отвечает `{ ok: false, error: 'busy' }`. Ввести «hello» в textbox «Message to
   Assistant», Enter → в поле по-прежнему «hello», вкладка Chat не выбрана заново. С mutant-ом поле пусто.
2. S25-M6. `assistant.send` отвечает ok. Ввести «a», `keyDown` Enter с `shiftKey: true` → `assistant.send` не вызван;
   затем простой Enter → один вызов с `{ text: 'a' }`. С mutant-ом вызов уже после Shift+Enter.
3. S25-M4. `view({ journal: [запись by 'assistant' «Muted CI», запись by 'you' «Dismissed X»] })` (поля записи —
   по типу `JournalRow`), открыть вкладку «Journal» (как `:501`), нажать «Done on its own» → видно «Muted CI», нет
   «Dismissed X»; нажать «Your actions» → наоборот. С mutant-ом на первом шаге видны обе.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/unit/assistant-panel.test.tsx`: каждый красный со своим mutant-ом и зелёный без него —
      S25-M5 «удалено `if (!taken) return`» (`src/renderer/assistant/AssistantPanel.tsx:458`), S25-M6 «удалено
      `!event.shiftKey &&`» (`:464`), S25-M4 «`row.by !== 'you'` → `true`» (`:313`). Исполнитель ставит каждый mutant
      отдельно в своём worktree, запускает test-ы (`node scripts/vitest-electron.mjs test/unit/assistant-panel.test.tsx`),
      снимает mutant (`git checkout -- src/renderer/assistant/AssistantPanel.tsx`) и записывает exit code с mutant-ом и
      без как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-panel.test.tsx` exit 1 with each mutant (S25-M5, S25-M6, S25-M4, one at a time), exit 0 without · mac - · 6505fa7f56207fc9849d5594ecd817c184cede5c
- [ ] Test-ы проходят через то, что видит и нажимает человек (роли и текст Testing Library), не через внутренности
      компонента; ни один существующий test не изменён; остальные test-ы файла и `test/unit/error-boundary.test.tsx`
      зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-offer.test.tsx test/unit/assistant-panel.test.tsx test/unit/assistant-speech-card.test.tsx test/unit/error-boundary.test.tsx` exit 0 · mac - · 6505fa7f56207fc9849d5594ecd817c184cede5c
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 6505fa7f56207fc9849d5594ecd817c184cede5c

## Тесты

- `test/unit/assistant-panel.test.tsx` — критерии 1 и 2 (extend: новый блок рядом с `:485`; `ipc` `:13`, `view` `:61`)
- `test/unit/error-boundary.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/assistant/AssistantPanel.tsx` — фильтры Journal (`:306`–`:307`), `Journal` (`:311`, отбор `:313`), `Composer` (`:452`, `taken` `:458`, Enter `:464`, поле `:473`).
- `src/renderer/assistant/useAssistant.ts` — `sendMessage` (`:189`, `assistant.send` `:190`).
- `test/unit/assistant-panel.test.tsx` — `ipc` (`:13`), `view` (`:61`), вкладка Journal (`:501`), блок Chat (`:485`).

## Итог

- Новый блок «the box to write and the Journal filters» в `test/unit/assistant-panel.test.tsx` (`:514`), сразу после
  блока вкладки Chat, — три test-а: сообщение, которое main не принял (`assistant.send` → `{ ok: false, error: 'busy' }`),
  остаётся в поле, и вкладка Chat не выбирается (`:528`); Shift+Enter ничего не отправляет, простой Enter отправляет
  `{ text: 'a' }` один раз (`:539`); «Done on its own» показывает только запись Assistant, «Your actions» — только
  запись человека (`:549`).
- Код верен и сейчас: правки в `src/renderer/assistant/AssistantPanel.tsx` нет. Существующие test-ы не тронуты; файл —
  39 passed.
- Каждый mutant ставился отдельно, команда `node scripts/vitest-electron.mjs test/unit/assistant-panel.test.tsx`:
  S25-M5 (`if (!taken) return` удалено, `:458`) — exit 1, красный только первый test (поле пусто вместо «hello»);
  S25-M6 (`!event.shiftKey &&` удалено, `:464`) — exit 1, красный только второй (вызов уже после Shift+Enter);
  S25-M4 (`row.by !== 'you'` → `true`, `:313`) — exit 1, красный только третий («Dismissed X» виден в «Done on its
  own»). Без mutant-а — exit 0.
