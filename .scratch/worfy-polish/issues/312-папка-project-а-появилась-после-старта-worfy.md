# 312 — Папка Project-а, которая появилась после старта worfy, читается без перезапуска

Type: task
Status: claimed 2026-12-23T01:40Z
Branch: worfy-polish/312
Blocked by: —
Source: чтение жизни Project-а на main `8bd2248ac` агентом Orchestrator-а, 2026-12-23; test, который это показывает, красный

Кто: агент. Глубина review — `medium`.

## Что происходит

Project лежит на внешнем диске, worfy запущен раньше, чем диск подключён. До перезапуска worfy показывает не те Ticket-ы:

- Silent mode: Epic-ов нет, стоит «Project folder not found», читается `<root>/.scratch` вместо Workflow folder;
- Full mode: Ticket-ы читаются из рабочей папки, а не из `main`, и за refs никто не следит: после merge Ticket остаётся `open`.

Причина: `execFile` с папкой `cwd`, которой нет, отвечает `ENOENT`, как и отсутствие скрипта. `runProfile`
(`src/main/workflow/profile.ts`) принимает это за «there is no profile script» и отвечает `miss: 'none'`. Повторяется
только `failed` (`src/main/workflow/watch.ts`), поэтому ответ остаётся навсегда. `docs/features/projects.md`, «When the
Harness gives no answer», обещает повтор без перезапуска.

## Что делаем

Отличать «нет скрипта» от «нет папки Project-а». Второе — `failed`: worfy спрашивает снова через 10, 30, 60 с и дальше
каждые 5 минут. Проверить остальных, кто запускает скрипты Harness-а с `cwd` Project-а и читает `ENOENT`
(`src/main/ipc/eco-mode.ts`, `bin/ticket`, `bin/epic-status`).

## Готово, когда

- [ ] Contract test на настоящих скриптах `harness/bin`: папки нет при старте, затем она есть; Silent и Full mode приходят к тому же, что при папке на месте. Красный до правки.
- [ ] Harness-а нет вовсе — Full mode сразу, как сейчас; test.
- [ ] Папка исчезла и вернулась во время работы worfy: проверено, результат в «Итоге».
- [ ] Mutant-ы красные. Windows: `ENOENT` для `cwd` там тот же или другой код — test это учитывает.
- [ ] `docs/features/projects.md` называет случай «папки нет».
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/workflow/profile.ts` — `harnessScriptRunner`, `runProfile`
- `src/main/workflow/folder.ts`, `src/main/workflow/watch.ts`
