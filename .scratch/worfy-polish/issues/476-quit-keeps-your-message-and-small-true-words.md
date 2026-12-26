# 476 — Выход из worfy не теряет сообщение в Schedule, и окно говорит правду

Type: task
Status: done 2026-12-26T02:57Z
PR: #3490
Branch: worfy-polish/476
Blocked by: 465, 472
Source: reviews 465, 470 и 472, 2026-12-25 (мелочи вне diff-а)

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Сообщение в Session запуска Schedule.** Запуск кончился, Session отдаётся человеку (`giveBack` в `src/main/schedules/run.ts`), worfy ждёт агента до 60 с. Если в это время worfy закрыть, сообщение человека из очереди пропадает. Оно должно вернуться после старта удержанным в очереди, как у обычной Session.
2. **Вопрос о несохранённом Canvas остаётся.** `src/main/update/idle.ts`, `asking`: вопрос открыт, Canvas тем временем записан. Вопрос всё ещё держит Update, а через 3 часа toast винит Wave. После удачной записи вопрос закрывается сам, и Update идёт дальше.
3. **Toast о Canvas.** `src/renderer/canvas/not-saved-toast.ts`: «closing worfy loses the last changes», хотя выход теперь спрашивает (472). Сказать, что worfy спросит перед закрытием.
4. **Ошибка при вводе token-а Integration.** `src/renderer/integrations/model.ts`, `keepSecrets` показывает сырой `result.error` с именем внутреннего канала. Взять тот же перевод, что у соседних действий (`integrationReason`).
5. **«Mac asleep».** `src/renderer/schedules/words.ts` повторяет `missedReasonWords` из `src/shared/schedules/schedule.ts`: оставить одно место. Assistant (`src/main/assistant/summary/install.ts`, `src/main/mcp/app-server.ts`) получает «Mac asleep» как есть и на Windows: дать ему те же слова.

Пункт, который не подтвердился по коду, исправления не получает: назвать его в «Итоге».

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the changed tests of 7 files exit 0, 15 mutants red; point 5 is a shared function with no red test · mac - · 5a7a671b8567ecaa68eca81c8d683837fa4911ae
  - evidence: review pass · PR #3485 · - - · 77778cc946d03b8228c8b8f40ebdcbf2e57f9ae3
- [ ] Страницы `docs/features/schedules.md`, `updates.md`, `canvas.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 115 test files of the touched modules exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · 5a7a671b8567ecaa68eca81c8d683837fa4911ae
  - evidence: review pass · PR #3485 · - - · 77778cc946d03b8228c8b8f40ebdcbf2e57f9ae3
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3485 · - - · 77778cc946d03b8228c8b8f40ebdcbf2e57f9ae3

## Где в коде

- `src/main/schedules/run.ts`, `src/main/update/idle.ts`
- `src/renderer/canvas/not-saved-toast.ts`, `src/renderer/integrations/model.ts`, `src/renderer/schedules/words.ts`
- `src/main/assistant/summary/install.ts`, `src/main/mcp/app-server.ts`

## Итог

Пункты 1–4 подтвердились и исправлены. Пункт 5 подтвердился наполовину.

1. **Сообщение человека переживает выход.** Пока агент отвечает на передачу Session, сообщение стоит в её очереди удержанным, а не лежит в памяти: чат его показывает.
   Запись живых Session-ов (`live-sessions.json`) берёт такую Session как обычную с момента, когда run отдал её человеку. После старта сообщение снова в той же Session,
   одно, удержано для «Send queued». Терялось оно и позже: агент не ответил за 60 с или отказал, а worfy закрыли. Это закрыто тем же правилом. Второго хранилища нет,
   `session.ts` и `continuity.ts` не менялись. Агент ответил — сообщение уходит само, как раньше.
2. **Вопрос закрывается сам.** Как только записан последний Canvas (или его Project ушёл из списка), вопрос исчезает как оставшийся без ответа: ни выхода, ни «Restart now»,
   ни roll back не будет, их надо нажать снова. Update, который ждал покоя, идёт дальше.
3. **Toast о Canvas**: «worfy tries again by itself; until then, quitting worfy asks first, as the last changes would be lost.»
4. **Ошибка token-а** показана словами причины, без имени канала; если пропала связь с Linked machine, названа она.
5. **«Mac asleep».** `words.ts` берёт слова из `missedReasonWords`, поведение то же. Про Assistant не подтвердилось: `install.ts` и `app-server.ts` уже отвечают «computer asleep»
   с ticket-а 473. Красного test-а у этого пункта нет: менять в поведении нечего, слова держат прежние test-ы.

Что стоит знать:

- Если на вопрос о двух Canvas-ах записался один, вопрос стоит, и список в нём прежний, с обоими именами.
- Нажатие «Quit and lose the changes» в тот самый миг, когда вопрос закрылся, ничего не делает: worfy остаётся открытым.
- После старта действуют обычные правила Session: прошло больше часа или Project на паузе — сообщение ждёт за кнопкой Continue.

**Осталось, вне ticket-а.** Сообщение, написанное в Session run-а, который ещё идёт, при выходе worfy не записывается: run продолжится после старта, а сообщение нет
(прочитано в коде, test-а нет). Имя канала в тексте ошибки показывают и другие действия экрана Integrations (`ClaudeServers.tsx`, `dialogs.tsx`, `IntegrationsSection.tsx`).

Не проверено: окно приложения, e2e, настоящие Claude Code и Codex, Windows (её проверит CI). Весь набор и gate fast по брифу не запускались.
