# 350 — Assistant: «Start Autopilot again» открывает диалог; ответы про Schedules и PR называют настоящую причину

Type: task
Status: done 2026-12-23T23:45Z
PR: #3350
Branch: worfy-polish/350
Blocked by: None — can start immediately
Source: чтение `src/main/mcp/app-server.ts` на main `2fa900806`, 2026-12-24; три дефекта, каждый с красным test-ом

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Assistant никогда не открывает диалог Start Autopilot.** В Settings → Assistant → Duties → Work stands для «Start Autopilot again» выбрано
   On its own или Pre-approved, run остановился, Assistant вызывает действие, а диалога нет; в журнале отказ «worfy cannot tell which Session
   asked». `docs/features/assistant.md` обещает диалог. Starter (`src/main/autopilot/chat-confirm.ts`, `autopilotStarter`) ищет Session в
   registry, а Session Assistant-а стартует мимо него (`src/main/vendors/claude/assistant-session.ts`).
2. **`schedules_list` отвечает пустым списком** про Project Linked machine и про удалённый Project: Session может сказать «расписаний нет».
   `workflow_read`, `pr_threads_read` и `autopilot_runs_read` в этом случае отказывают и называют Machine.
3. **`pr_threads_read` говорит «is not an open PR»**, когда PR inbox выключен, ещё не прочитан или прочитан с ошибкой (нет сети).

## Что делаем

- Для Session Assistant-а starter открывает диалог: она известна worfy и работает не без человека (подтверждает всегда он). После
  подтверждения run стартует; ожидания «конца хода Orchestrator-а» у Assistant-а нет. Session, которой worfy не знает, и Session внутри
  Autopilot run-а получают прежние отказы.
- `schedules_list` с `projectId` проходит ту же проверку Project-а, что соседние чтения; без `projectId` ответ прежний.
- `pr_threads_read`, не найдя PR, называет причину: PR inbox выключен, ещё не прочитан, текст ошибки чтения. Прочитанный inbox без этого PR
  отвечает как сейчас.

## Готово, когда

- [x] Test: вызов Assistant-а открывает диалог и после подтверждения запускает run; отмена, неизвестная Session и Session без человека отказывают как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-start-tool.test.ts test/contract/worfy-app-tools.test.ts test/contract/assistant-two-machines.test.ts test/unit/assistant-schedule-tools.test.ts --repeats 9` exit 0 · mac - · f94106201f4c467a8e3a2faa685b5bc8dccfb47a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-start-tool.test.ts test/contract/worfy-app-tools.test.ts test/contract/assistant-two-machines.test.ts test/contract/pr-inbox.test.ts test/unit/assistant-schedule-tools.test.ts test/unit/start-autopilot-modal.test.tsx test/unit/queue-list.test.tsx test/unit/assistant-window.test.ts --repeats 9` exit 0 · mac - · d14242ce7da379cc14c0b1307c8b7ad1a47a21fc
- [x] Test: `schedules_list` для Project-а Linked machine называет Machine, для удалённого говорит, что Project-а нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-start-tool.test.ts test/contract/worfy-app-tools.test.ts test/contract/assistant-two-machines.test.ts test/unit/assistant-schedule-tools.test.ts --repeats 9` exit 0 · mac - · f94106201f4c467a8e3a2faa685b5bc8dccfb47a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-start-tool.test.ts test/contract/worfy-app-tools.test.ts test/contract/assistant-two-machines.test.ts test/contract/pr-inbox.test.ts test/unit/assistant-schedule-tools.test.ts test/unit/start-autopilot-modal.test.tsx test/unit/queue-list.test.tsx test/unit/assistant-window.test.ts --repeats 9` exit 0 · mac - · d14242ce7da379cc14c0b1307c8b7ad1a47a21fc
- [x] Test: `pr_threads_read` при выключенном, не прочитанном и ошибочном inbox называет причину; закрытый PR — прежний ответ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-start-tool.test.ts test/contract/worfy-app-tools.test.ts test/contract/assistant-two-machines.test.ts test/unit/assistant-schedule-tools.test.ts --repeats 9` exit 0 · mac - · f94106201f4c467a8e3a2faa685b5bc8dccfb47a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-start-tool.test.ts test/contract/worfy-app-tools.test.ts test/contract/assistant-two-machines.test.ts test/contract/pr-inbox.test.ts test/unit/assistant-schedule-tools.test.ts test/unit/start-autopilot-modal.test.tsx test/unit/queue-list.test.tsx test/unit/assistant-window.test.ts --repeats 9` exit 0 · mac - · d14242ce7da379cc14c0b1307c8b7ad1a47a21fc
- [x] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
  - evidence: test-run pass · `python3 mut.py` 13 mutants, each run of the tests exit 1 · mac - · f94106201f4c467a8e3a2faa685b5bc8dccfb47a
  - evidence: test-run pass · `python3 mut3.py` 20 mutants of the review round, each run of the tests exit 1 · mac - · d14242ce7da379cc14c0b1307c8b7ad1a47a21fc
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3344 · - - · cfc0cc9231df639bf965bde3206b1a3d740a242f

## Где в коде

- `src/main/mcp/app-server.ts`, `src/main/autopilot/chat-confirm.ts`
- `src/main/vendors/claude/assistant-session.ts`

## Итог

Действие «Start Autopilot again» открывает диалог, а два чтения называют настоящую причину.

- **Кто спросил.** Server `worfy-app` есть только у Session Assistant-а, и он сам говорит starter-у, кто спрашивает: поле `assistant` в
  `AutopilotToolRequest`. Registry такую Session не держит, и starter её там больше не ищет. Остальные отказы прежние: id ещё не
  известен, Session нет в registry, Session ведёт Autopilot run.
- **После подтверждения** запуск идёт прежним путём, `startFromChat` с `by: 'tool'`. Свободный Orchestrator — run стартует сразу. Занятый —
  run ждёт его, как при запуске кнопкой, и Assistant получает «Autopilot waits for the Orchestrator and starts when it is free».
- **Поздний отказ.** Если ждавший run потом отказан, notice в Session Assistant-а не попадает: её уже нет, `notify` это молча пропускает.
  Человек видит остановку run-а отдельным пунктом (`run-stopped`, причина `start-refused`).
- **Один диалог на Project.** У `worfy-app` был свой экземпляр starter-а, поэтому рядом с ask-ом Orchestrator-а во втором окне открылся бы
  ещё один. Теперь `appAutopilotStarter` один на приложение.
- **`schedules_list`** с `projectId` проходит `readableProject`. В общий отказ про Linked machine добавлены Schedules.
- **`pr_threads_read`** называет: inbox выключен, последнее чтение не удалось (текст ошибки идёт как данные), ещё не прочитан, поиск дал
  полную страницу и PR мог в неё не попасть. Сверх ticket-а: PR найден поиском, но его подробности не прочитались — раньше это тоже был ответ «is not an open PR».

`src/main/vendors/claude/assistant-session.ts` не менялся: id Session он уже передаёт server-у.

После review, раунд 1:

- **Отказ после нажатия** видит человек. Ответ `autopilot.confirm.answer` приходит, когда run стартовал или отказан; отказ — toast в том же
  окне, какой бы Project ни был активен. Так для любой Session: спросившая могла закончиться, пока окно ждало. До ответа main окно стоит, как
  у кнопки Autopilot. В журнале Assistant-а у отказа теперь есть причина.
- **Окно** говорит «Asked by the Assistant», а в конце «time is up — nothing started». После нажатия вместо отсчёта стоит «Starting…».
- **Выключенный PR inbox** забывает прочитанное: список, время и ошибку. После включения он сразу «ещё не прочитан», а не «выключен».
- **`disableAutoBackground` не ставим.** В `sdk.d.ts` 0.3.354 его имя есть только в комментарии, в типах server-а поля нет. По документации
  Claude Code долгий вызов MCP уходит в фон только в интерактивном режиме, а в Agent SDK — лишь при `CLAUDE_AUTO_BACKGROUND_TASKS=1`.
  `worfy-canvas` для `autopilot_start` тоже ничего не ставит.

Gate fast не запускался: полный прогон делает CI.
