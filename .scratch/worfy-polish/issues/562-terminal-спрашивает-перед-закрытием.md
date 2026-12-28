# 562: Terminal спрашивает перед закрытием, когда в нём идёт команда

Type: task
Status: open
Blocked by: None — can start immediately
Source: ответ владельца 2026-12-28 на вопрос 4 («да, и то и другое»): закрытие Terminal и ⌘Z сразу после его создания спрашивают, когда в нём идёт команда

Кто: агент. Глубина review — `medium`. Номера строк — по main `26bbada51`.

## Что делаем

Закрыть Terminal или нажать ⌘Z после его создания — значит убить shell вместе с командой: dev server, миграцию, ssh. worfy не спрашивает (`docs/features/terminal.md:130-136`).

1. Кнопка закрытия у Terminal, в котором идёт команда, открывает Dialog: команда словами, кнопки `Close terminal` и `Keep it`, фокус на `Keep it`. В пустом prompt Terminal закрывается сразу.
2. То же для ⌘Z, который убрал бы Terminal (обратное к `create` — `remove`), и для ⇧⌘Z, который убирает его снова. Отказ оставляет шаг истории на месте: следующий ⌘Z спросит опять, ⌘Z других шагов не ломается.
3. Main решает, идёт ли команда:
   - zsh — `ShellState.commandRunning`, как сейчас;
   - bash на macOS и Linux — имя foreground-процесса pty отличается от shell;
   - Windows — у shell есть живые дочерние процессы (`windows-pty.ts` уже ходит по дереву);
   - узнать нельзя — спрашиваем: «A command may be running».
   Ответ приходит не позже чем за 1 с; не пришёл — считается «узнать нельзя».
4. Фоновая команда zsh (`cmd &`) тоже считается, если это дёшево узнать; если нет — сказать об этом в «Итоге».
5. Удаление через canvas tools агента не меняется, но Terminal с командой человека агент не убирает: tool отвечает причиной.
6. Удаление Project-а и выход из worfy здесь не меняем.

## Готово, когда

- [ ] zsh, bash и Windows: команда идёт — вопрос, не идёт — закрытие сразу; contract test на каждом, bash и zsh настоящие, Windows в своём CI.
- [ ] ⌘Z и ⇧⌘Z: `Keep it` оставляет Terminal, шаг и порядок истории; test.
- [ ] Команда кончилась при открытом Dialog; Terminal закрыли с другой машины при открытом Dialog; test.
- [ ] main не отвечает — вопрос через 1 с, окно не висит; test.
- [ ] Снимки Dialog-а в обеих темах.
- [ ] `docs/features/terminal.md` и русская страница. CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/nodes/TerminalNode.tsx:535,592`, `src/renderer/canvas/history.ts:137,594`, `src/renderer/canvas/overlays/SelectionToolbar.tsx:112`
- `src/main/ipc/terminal.ts:167,212`, `src/main/terminal/pty.ts:503,667,1040`, `pty-types.ts`, `osc.ts:391`, `windows-pty.ts`
- test-ы: `test/contract/terminal.test.ts`, `terminal-windows.test.ts`, `terminal-shell-integration.test.ts`, `test/unit/history.test.ts`
