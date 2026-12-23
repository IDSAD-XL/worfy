# 350 — Assistant: «Start Autopilot again» открывает диалог; ответы про Schedules и PR называют настоящую причину

Type: task
Status: claimed 2026-12-23T22:41Z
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

- [ ] Test: вызов Assistant-а открывает диалог и после подтверждения запускает run; отмена, неизвестная Session и Session без человека отказывают как раньше.
- [ ] Test: `schedules_list` для Project-а Linked machine называет Machine, для удалённого говорит, что Project-а нет.
- [ ] Test: `pr_threads_read` при выключенном, не прочитанном и ошибочном inbox называет причину; закрытый PR — прежний ответ.
- [ ] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/mcp/app-server.ts`, `src/main/autopilot/chat-confirm.ts`
- `src/main/vendors/claude/assistant-session.ts`
