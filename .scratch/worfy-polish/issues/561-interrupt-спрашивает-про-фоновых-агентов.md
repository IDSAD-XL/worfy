# 561: Interrupt спрашивает, когда работают фоновые агенты

Type: task
Status: done 2026-12-28T19:36Z
PR: #3632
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/interrupt-question.test.tsx test/unit/session-view.test.tsx test/unit/quiet-turn.test.tsx test/unit/session-node-drop.test.tsx` exit 0 · mac - · bfab818c483155f74028d22cfb46c078e30bfecf
  - evidence: review pass · PR #3616 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Есть задачи: без ответа запроса нет, `Keep working` и Esc ничего не шлют, `Interrupt` шлёт один; test на каждой кнопке из пункта 4.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx test/unit/quiet-turn.test.tsx test/unit/session-node-drop.test.tsx test/contract/agent-session.test.ts` exit 0 · mac - · bfab818c483155f74028d22cfb46c078e30bfecf
  - evidence: review pass · PR #3616 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Задача началась или кончилась при открытом Dialog — число верное; turn кончился — Dialog закрыт; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/interrupt-question.test.tsx` exit 0 · mac - · bfab818c483155f74028d22cfb46c078e30bfecf
  - evidence: review pass · PR #3616 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Перезапуск окна во время работы агентов: число верное сразу после открытия, до первого нового события; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/interrupt-question.test.tsx test/contract/agent-session.test.ts test/contract/agent-controls.test.ts` exit 0 · mac - · bfab818c483155f74028d22cfb46c078e30bfecf
  - evidence: review pass · PR #3616 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Старый worfy на Linked machine; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/interrupt-question.test.tsx` exit 0 · mac - · bfab818c483155f74028d22cfb46c078e30bfecf
  - evidence: review pass · PR #3616 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Снимки Dialog-а в обеих темах.
  - evidence: screenshot pass · `../evidence/561-question-light.png` · mac dev · bfab818c483155f74028d22cfb46c078e30bfecf · scrub: 2026-12-28
  - evidence: screenshot pass · `../evidence/561-question-dark.png` · mac dev · bfab818c483155f74028d22cfb46c078e30bfecf · scrub: 2026-12-28
  - evidence: review pass · PR #3616 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] `docs/features/sessions.md` и русская страница. CI PR-а зелёный.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · bfab818c483155f74028d22cfb46c078e30bfecf

## Где в коде

- `src/renderer/session/interrupt.ts:8`, `MessageInput.tsx:685`, `SessionView.tsx:395,569`, `src/renderer/canvas/nodes/SessionNode.tsx:743`, `src/renderer/composer/QuietTurn.tsx:60,68`
- `src/main/agent/session.ts:523,1989`, `src/shared/agent/background-tasks.ts:78`, `src/shared/agent/events.ts:444`
- `src/renderer/theme/kit/Dialog.tsx:78`; образец — `src/renderer/projects/RemoveProject.tsx`
- test-ы: `test/unit/session-view.test.tsx`, `quiet-turn.test.tsx`, `background-tasks.test.ts`

## Итог

- Пока в фоне Session никто не работает, Interrupt действует с первого щелчка. Работает хоть кто-то — открывается окно:
  «2 agents and 1 command work in the background. Interrupt stops them too:», до пяти названий, дальше «and N more», кнопки
  `Keep working` (фокус) и `Interrupt`. Esc — то же, что `Keep working`.
- Правило одно на все кнопки, `src/renderer/session/useInterruptQuestion.tsx`: шапка и поле ввода (Orchestrator, Session,
  Product Session), Session Node, обе кнопки тихого turn-а. Окно — `InterruptQuestion.tsx`.
- На каждый щелчок окно спрашивает main: `agent.controls` теперь отдаёт `backgroundTasks`. Поэтому число верно и сразу после
  перезапуска окна. Дальше список держит событие `background_tasks`; в список событий чата оно больше не попадает.
- Restart тихого turn-а раньше при живых задачах просто отказывал. Теперь он спрашивает, и ответ «да» перезапускает: в
  `agent.restart` есть `endTasks`, число задач из окна, как у Close. Стало больше — main отказывает с новым числом. Модель в
  чате Assistant-а это поле задать не может (`src/main/assistant/calls/yes.ts`), там Restart отказывает, как раньше.
- Codex: спрашиваем по работающим Subagent-ам из дерева, которое уже читают Canvas и Session view, с текстом «may stop». Пока
  дерево не прочитано, Interrupt действует сразу.
- Linked machine: названия приходят с placeholder-ами. Старый worfy на той стороне списка не отдаёт, но событие
  `background_tasks` шлёт и он; пришло с открытия окна — спрашиваем по нему, нет — кнопка работает, как раньше.
- Решено здесь: щелчок мимо окна и второй щелчок двойного щелчка ничего не делают, иначе двойной щелчок по Interrupt мог бы
  сам ответить на вопрос. Окно тихого turn-а остаётся, когда строка уходит от признака жизни; ошибка тогда приходит toast-ом.
- Из прежних решений (qmd): ADR-0050 — Interrupt во время turn-а убивает фоновые задачи; Ticket 539 — Close спрашивает
  так же, числом; Ticket 443 — ответ «Nothing to interrupt», он остался.
- Снимки: [светлая тема](../evidence/561-question-light.png), [тёмная](../evidence/561-question-dark.png). Это разметка
  компонента из test-а с настоящими стилями в headless Chrome, не окно приложения.
- Не проверено: настоящее приложение и e2e, настоящий Codex, настоящий старый worfy на Linked machine (в test-е — ответ без поля).
