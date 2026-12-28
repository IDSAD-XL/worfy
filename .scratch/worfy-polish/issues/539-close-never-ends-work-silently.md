# 539: Close и New Orchestrator Session не обрывают работу молча

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, чтение областей «session» и «orchestrators», head `17d054100`

Кто: агент. Глубина review — `high`: потерянная работа агентов. Номера строк — по этому head, пути от `src/main/agent/`.

## Что получает человек

Кнопка «New Orchestrator Session» не убивает агентов идущей Wave, Close не обрывает работающий ход. worfy говорит, что именно закончится, и ждёт решения человека.

## Что делаем

1. **[high] New Orchestrator Session при живых фоновых задачах** (`orchestrator.ts:441-452`; `src/renderer/session/CacheLine.tsx:22-35`; `src/renderer/canvas/nodes/OrchestratorNode.tsx:149`, `:190-202`): то же правило, что у Restart (`restartWouldEndTasks`). Строка «Not cached any more» не предлагает
   кнопку, пока задачи живы. Причина отказа видна.
2. **[med] Ход идёт рядом с вопросом фонового Subagent-а** (`resume.ts:72-74`, `session.ts:1823-1877`; `SessionNode.tsx:607`, `:741-751`): Close и New Orchestrator Session спрашивают признак «ход работает», а не state; Interrupt виден в обоих состояниях.
3. **[med] Close при фоновых задачах** (`node-sessions.ts:708`, `session.ts:1406-1421`): вопрос «N background tasks would end», второй ответ закрывает. Отказ без выхода не годится: зависшую задачу надо уметь закрыть. Одно правило на пункты 1–3.
4. **[med] Сообщение или Resume сразу после Close** (`node-sessions.ts:701-713`, `:764-778`, `:961`; `resume.ts:53-57`): новый процесс ждёт выхода прежнего (ADR-0064) и для Claude, и для Codex; нет ложного «Still running in terminal».
5. **[low] `/clear` и журнал состояний** (`session-states.ts:245-300`): файл прежнего разговора остаётся у него, итог стоимости процесса сохраняется.
6. **[low] Orchestrator после «Stop Sessions and change»** (`src/renderer/session/SessionView.tsx:103-116`, `:474`): отправка сначала открывает его.
7. **[low] «Run wave» в очереди за `/clear`** (`src/main/actions/launch.ts`, `sendWave`): Binding пишется тому разговору, в котором пошла Wave.
8. **Проверить:** возврат на прежний Vendor кнопкой (`orchestrator.ts:455-459`) и слова `docs/features/sessions.md:892-899`; picker «Plan only» после одобренного плана (`Pickers.tsx:465`).

## Готово, когда

- [ ] Пункты 1–7: test, красный без исправления, на поддельном агенте с фоновой задачей и с задержкой выхода.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/session-close.test.ts` exit 0 · mac - · dec4b2fd1b03b3e9d8b377701093f23800bbe7c4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/session-states.test.ts` exit 0 · mac - · dec4b2fd1b03b3e9d8b377701093f23800bbe7c4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/run-wave-again.test.ts` exit 0 · mac - · dec4b2fd1b03b3e9d8b377701093f23800bbe7c4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx` exit 0 · mac - · dec4b2fd1b03b3e9d8b377701093f23800bbe7c4
  - evidence: review pass · PR #3581 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Autopilot, Schedules, Remove project и смена аккаунта закрывают Session как прежде.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-background.test.ts` exit 0 · mac - · dec4b2fd1b03b3e9d8b377701093f23800bbe7c4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-run-handover.test.ts` exit 0 · mac - · dec4b2fd1b03b3e9d8b377701093f23800bbe7c4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects.test.ts` exit 0 · mac - · dec4b2fd1b03b3e9d8b377701093f23800bbe7c4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-account.test.ts` exit 0 · mac - · dec4b2fd1b03b3e9d8b377701093f23800bbe7c4
  - evidence: review pass · PR #3581 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/orchestrator.ts`, `resume.ts`, `node-sessions.ts`, `session.ts`, `session-states.ts`, `src/renderer/canvas/nodes/SessionNode.tsx`, `OrchestratorNode.tsx`

## Итог

- **Одно правило.** `closeRefusal` (`resume.ts`) спрашивают Close Session Node, `agent.close` и New Orchestrator Session. Работающий ход — отказ, даже
  когда state говорит `needs_permission` из-за вопроса фонового Subagent-а (`Session.turnWorks`). Живые фоновые задачи — отказ с их числом, пока человек не
  согласился завершить столько же: ответ несёт `endTasks`, и задача, начатая после вопроса, спрашивает заново.
- **Окна.** Node показывает вопрос с Cancel и «Close anyway» / «Start anyway»; Interrupt есть и в `needs_permission`. Строка «Not cached any more» при живых
  задачах вместо кнопки говорит «2 background tasks run: no new Session now», а отказ main пишет словами, не только в tooltip.
- **Старт после Close.** `SessionRegistry.start` ждёт выхода процесса закрытой Session того же разговора, кто бы её ни закрыл; уходящие процессы самого worfy
  больше не считаются терминалом. Настоящий терминал отказывает как прежде.
- **`/clear`.** Файл журнала состояний остаётся у прежнего разговора (ожидания закончены, `closed`), итог стоимости процесса идёт дальше. «Run wave» из очереди получает
  Binding с началом своего хода, в том разговоре, где он идёт.
- **Закрытая Session.** Сообщение в Session view сначала открывает Orchestrator (`orchestrator.open`) или Session Node (`sessions.start`). `/btw` ничего не открывает.
- **Пункт 8, возврат на прежний Vendor.** Кнопка начинает новый разговор, как говорит её имя; прежний продолжает только следующий старт worfy
  (`codex-orchestrator.test.ts`). Код верен, фраза в `docs/features/sessions.md` исправлена.
- **Пункт 8, picker «Plan only».** По коду worfy передаёт `permissionMode` события `status`, а настройки не меняет. Выходит ли настоящий агент из plan сам после
  одобренного плана, видно только по его записи: здесь его не запускали. Не проверено, кода нет.
- **Известные границы.** О Subagent-ах Codex, работающих после хода, worfy не знает, и Close о них не спрашивает. Файл, брошенный в поле закрытого Orchestrator-а, по-прежнему не
  прикладывается, пока сообщение его не открыло.
