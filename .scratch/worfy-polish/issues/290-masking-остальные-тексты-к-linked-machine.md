# 290 — Masking: остальные тексты Session, которые уходят на Linked machine как есть

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/290
Blocked by: 272
Source: отчёт PR #3263 (worfy-polish/272), находки вне diff-а, 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

Ticket 272 маскирует Asks, уведомления и ошибку Session. Другими путями на Linked machine уходят те же значения:

- `src/main/ipc/assistant.ts` — `assistant.waiting`: «Asks: <вопрос>» и ошибки Session; скрыты только секреты известных
  форматов, таблица Session и список слов не применяются;
- `src/main/ipc/claude-home.ts` — имена живых Session терминала в `claudeHome.live`;
- `src/shared/ipc/autopilot.ts` — сообщение Autopilot-а и описание фоновых задач;
- `src/main/notify.ts` — уведомление о Ticket-е (`ticket-note`) уходит с `Blocked reason` как есть, а в Asks тот же текст
  замаскирован (review PR #3263);
- `runs.*`, причина ошибки в `schedules.history`, тексты ошибок, брошенных `sessions.start` и похожими вызовами.

Отдельно: ответ на карточку вопроса из окна этого компьютера (поле «Other», `src/main/agent/session.ts`) уходит агенту
без Masking, а `docs/features/masking.md` говорит, что каждый текст для агента проходит через одну точку.

## Готово, когда

- [ ] Test: каждый канал списка даёт Linked machine имя вместо значения, окну этого компьютера — значение.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-answers.test.ts test/contract/linked-texts.test.ts test/contract/client-events-senders.test.ts test/unit/assistant-window.test.ts --repeats 9` exit 0 · mac - · 66ed6c816981b213922fc9439f42209d3e3177df
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-answers.test.ts test/contract/linked-texts.test.ts test/contract/client-events-senders.test.ts test/contract/autopilot-prepare.test.ts test/unit/assistant-window.test.ts --repeats 9` exit 0 · mac - · 3951a16d637441404d7daaa9cd54367bfb162518
- [ ] Test: ответ в поле «Other» доходит до агента замаскированным по правилам Session.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts test/contract/masking-link.test.ts --repeats 9` exit 0 · mac - · 66ed6c816981b213922fc9439f42209d3e3177df
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts test/contract/masking-link.test.ts test/unit/question-card.test.tsx test/unit/masking-chat.test.tsx test/unit/habits-dont-ask.test.tsx --repeats 9` exit 0 · mac - · 3951a16d637441404d7daaa9cd54367bfb162518
- [ ] Каналы, которые решено оставить как есть, названы в `docs/features/masking.md` с причиной; CI PR-а зелёный.
  - evidence: review pass · PR #3279 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/main/agent/client-events.ts`, `src/main/ipc/assistant.ts`, `src/main/ipc/claude-home.ts`
- `src/main/agent/session.ts`
- `test/contract/linked-texts.test.ts`

## Итог

- Общее место — `linkedAnswer` в `src/main/agent/client-events.ts`: ответ со многими текстами, по одному masker-у на
  каждую Session или Project. Сам способ прежний, `HistoryMasker` из ticket-а 272; пока Linked machine не спрашивает,
  ничего не маскируется.
- Каждое значение маскируется отдельно от слов worfy: `maskedQuote` маскирует весь текст, а потом то, что стоит после
  каждого `: ` первой строки. Иначе таблица после «Asks: » или «session-error: » не узнаётся.
- Замаскированы: элементы Assistant-а (`assistant.waiting`); `autopilot.changed` и ответы `autopilot.*` — сообщение,
  фоновые задачи, вызовы без результата; имена живых Session терминала; `schedules.list` и `schedules.history` — prompt и
  причины; `runs.open`, `runs.retry`, `runs.changed`, `runs.patched`; `ticket-note`; тексты ошибок любого вызова с Linked
  machine и чтений по подписке.
- Элемент Assistant-а хранит рядом со своей строкой целый текст, из которого она обрезана (`whole`): иначе половина
  значения на границе ушла бы как есть.
- «Other»: `Session.answerQuestion` маскирует набранное, как сообщение. Ответ с Linked machine сначала маскируется, потом
  имя, под которым скрыто значение самого вопроса, заменяется значением. Строка для model к ответу не добавляется.
- Уходит как есть и почему — `docs/features/masking.md`, «What Masking does not cover»: файлы Project-а и то, что worfy
  читает из них, из git и GitHub; вывод терминала; имя Schedule; ids, ссылки и имена самого worfy в Run-е; тексты,
  обрезанные до сохранения.
- Rework после review PR #3279 (раунд 1). Пройдены output-схемы всех 288 channels с доступом с Linked machine, не по
  памяти: `liveSessionSchema` несут шесть; четыре `claudeHome.*` уже маскировали, `projectPulse.get` и
  `projectPulse.changed` — нет, теперь маскируют имена. Тот же обход нашёл ещё одну дыру: описания фоновых задач
  Orchestrator-а в `autopilot.prepare`, теперь замаскированы.
- `workTrack.read`, `workTrack.watch`, `workTrack.changed`: имена Session и Subagent-ов — таблицей их Session, причина, по
  которой нет данных, — настройками Project-а. Заголовки фактов без Session (Run, PR, CI, gate, Ticket) остаются.
- Карточка вопроса в окне этого компьютера показывает настоящие значения с tooltip, как сообщение: вопрос, варианты и
  ответ, живая и прочитанная из transcript-а в чате Product Session. На Linked machine остаются имена. В обычной Session
  после restart-а вопрос — строка tool call, она показывает то, что запускал агент, как и раньше.
- Черновик Habit: в `habits.propose` (его пишет model) уходят имена, а набранное человеком возвращается в черновик уже в
  окне. Сохранённый Habit идёт агенту через Masking Project-а (`Session.agentText`); кусок, скрытый вручную только в
  таблице одной Session, там не узнаётся — записано в `docs/features/habits.md`.
- Ошибка вызова с относительным путём или с папкой вне всех Project-ов маскируется настройками каждого Project-а по
  очереди.
- Дополнение из review PR #3272 (worfy-polish/282): строка Ask о запросе сети от Codex без команды называет доступ, как
  карточка, — `Network access to <host> (<protocol>)`; host маскируется отдельно от слов worfy. Test:
  `test/contract/linked-texts.test.ts`, «names the network access a Codex request without a command asks for».
- Кроме «Где в коде» изменены: `src/main/agent/app-orchestrators.ts`, `src/main/asks/sources.ts`, `src/main/assistant/`
  (`core/attention-core.ts`, `core/sources.ts`, `window/view.ts`), `src/main/flight-recorder/linked.ts` (новый),
  `src/main/ipc/` (`agent.ts`, `autopilot.ts`, `autopilot-prepare.ts`,
  `project-pulse.ts`, `runs.ts`, `schedules.ts`, `work-track.ts`), `src/main/link/` (`caller.ts`,
  `ipc-adapter.ts`, `notes.ts`), `src/main/notify.ts`, `src/main/push/handlers.ts`, `src/shared/` (`asks/asks.ts`,
  `assistant/attention.ts`, `assistant/linked.ts`, `schedules/schedule.ts`),
  `src/renderer/session/` (`QuestionCard.tsx`, `DontAskAgain.tsx`, `Transcript.tsx`, `transcript-view.ts`).
