# 561: Interrupt спрашивает, когда работают фоновые агенты

Type: task
Status: open
Blocked by: 560
Source: ответ владельца 2026-12-28 на вопрос 3 («да»): кнопка Interrupt просит подтверждение только тогда, когда у Session работают фоновые агенты

Кто: агент. Глубина review — `medium`. Номера строк — по main `26bbada51`.

## Что делаем

Interrupt во время turn-а убивает и фоновые задачи Session: worfy не включает `perTaskStopAffordance` (`docs/adr/0050-*.md`). Один щелчок стоит часов работы агентов.

1. У Session без живых фоновых задач Interrupt работает сразу, как сейчас.
2. Есть живые — открывается Dialog: сколько агентов и фоновых команд остановится, их названия (до пяти, дальше «and N more»), кнопки `Interrupt` и `Keep working`. Фокус на `Keep working`. Esc закрывает Dialog и ничего не останавливает.
3. Задачи кончились, пока Dialog открыт, — он говорит об этом, `Interrupt` остаётся; turn кончился сам — Dialog закрывается.
4. Правило одно для всех кнопок: поле ввода, header, Node Session на Canvas, `QuietTurn` (и его Restart, который тоже прерывает), Product Session, чат Orchestrator-а. Force stop Autopilot-а спрашивает своим Dialog-ом, его не трогаем.
5. Число и названия приходят из main: `Session.backgroundTasks()` уже ведёт их и шлёт событие `background_tasks`, renderer его не читает. Подписи задач проходят Masking, как остальной чат.
6. Codex таких событий не шлёт. Если у него видны работающие Subagent-ы, спрашиваем по ним; что с ними делает его Interrupt, неизвестно, поэтому текст: «may stop».
7. Вызов из Linked machine идёт тем же путём; старый worfy на той стороне числа не присылает — тогда кнопка работает, как раньше.

## Готово, когда

- [ ] Нет фоновых задач: interrupt уходит с первого щелчка; test.
- [ ] Есть задачи: без ответа запроса нет, `Keep working` и Esc ничего не шлют, `Interrupt` шлёт один; test на каждой кнопке из пункта 4.
- [ ] Задача началась или кончилась при открытом Dialog — число верное; turn кончился — Dialog закрыт; test.
- [ ] Перезапуск окна во время работы агентов: число верное сразу после открытия, до первого нового события; test.
- [ ] Старый worfy на Linked machine; test.
- [ ] Снимки Dialog-а в обеих темах.
- [ ] `docs/features/sessions.md` и русская страница. CI PR-а зелёный.

## Где в коде

- `src/renderer/session/interrupt.ts:8`, `MessageInput.tsx:685`, `SessionView.tsx:395,569`, `src/renderer/canvas/nodes/SessionNode.tsx:743`, `src/renderer/composer/QuietTurn.tsx:60,68`
- `src/main/agent/session.ts:523,1989`, `src/shared/agent/background-tasks.ts:78`, `src/shared/agent/events.ts:444`
- `src/renderer/theme/kit/Dialog.tsx:78`; образец — `src/renderer/projects/RemoveProject.tsx`
- test-ы: `test/unit/session-view.test.tsx`, `quiet-turn.test.tsx`, `background-tasks.test.ts`
