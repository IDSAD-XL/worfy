# 421 — Autopilot: старый Subagent не держит Tickets новой Wave, а перезагрузка окна не оставляет агента ждать ответа

Type: task
Status: done 2026-12-25T02:30Z
PR: #3431
Branch: worfy-polish/421
Blocked by: None — can start immediately
Source: scan 2026-12-25 (запуск Autopilot из чата, картинки, Bindings), дефекты 1 и 3; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

1. В Session Orchestrator-а когда-то оборвался Subagent посреди внешнего вызова (`git push`). Позже в этой же Session первая Wave Autopilot-а; worfy перезапускается посреди неё. `heldTickets` (`src/main/autopilot/held-tickets.ts`) читает все файлы `subagents/` Session, без отбора по времени, и run не продолжает Tickets: «git push … may or may not have run». Старый Subagent без Ticket-а держит все Tickets Wave.
2. Агент вызвал `autopilot_start`, окно Start Autopilot открыто, человек перезагрузил страницу (View ▸ Reload). Окна больше нет, агент ждёт до 10 минут, а новая просьба отклоняется: «already waits for the user to confirm it» (`WindowAsks.ask` в `src/main/autopilot/chat-confirm.ts` слушает только `closed`).

Red test-ы: `scans/chatstart/zz-scan-held-old-subagent.test.ts`, `zz-scan-ask-reload.test.ts`.

## Что делаем

- Пункт 1: считаются только Subagent-ы, которые что-то писали после начала этой Wave (`wave-started` в journal-е). `subagentsBeside` уже принимает `keep`, а `src/main/quit-grace.ts` так отсекает старые файлы: возьми то же. Ошибаться надо в сторону осторожности: время файла или начало Wave не прочитать — Subagent считается, как сейчас. Продолжение Wave после прежнего перезапуска считает от начала самой Wave, а не от последнего старта worfy.
- Пункт 2: новый документ в окне или гибель renderer-а завершает просьбу так же, как закрытие окна (`onNewDocument`, `onPageGone` из `src/main/clients.ts`). Агент сразу узнаёт, что окна с вопросом больше нет, и может попросить снова. Переход внутри страницы просьбу не завершает.

## Готово, когда

- [x] Test-ы на оба пункта, красные без исправления; также: Subagent этой Wave по-прежнему держит свой Ticket, Subagent без Ticket-а из этой Wave держит все, старый файл дописан во время Wave, после reload вторая просьба открывает окно.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t "worfy-polish ticket 421"` over the 3 changed test files exit 0; the cases of the scan red without the change, exit 1 · mac - · c7a643a1dff23c26df5d1851a42041222895868e
- [x] Прежние test-ы Autopilot и quit зелёные, mutant-ы красные. `docs/features/autopilot.md` и `autopilot-chat.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 67 test files of Autopilot, quit and their neighbours exit 0; 10 mutants red; `pnpm lint` exit 0 · mac - · c7a643a1dff23c26df5d1851a42041222895868e
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3425 · - - · 6ce7e47341a97bb638f1247312e54ac61168c605

## Где в коде

- `src/main/autopilot/held-tickets.ts`
- `src/main/autopilot/run.ts` — вызов `deps.heldTickets`
- `src/main/autopilot/chat-confirm.ts` — `WindowAsks.ask`

## Итог

- **Подтверждено красными test-ами.** Оба дефекта есть в коде: до исправления старый Subagent держал Tickets Wave, а после reload просьба ждала дальше и вторая отклонялась.
- **Старый Subagent.** `heldTickets` считает только Subagent-ы, чей файл дописан не раньше начала Wave. Начало берётся из `wave-started` этой Wave (`heldOf` в `src/main/autopilot/run.ts`), поэтому прежний перезапуск worfy его не сдвигает. Время файла или начало Wave неизвестно — Subagent считается, как раньше.
- **Reload.** `WindowAsks` завершает просьбу, когда в окне появился новый документ, вместо страницы встала страница ошибки или renderer упал. Переход внутри страницы и остановленная загрузка просьбу не завершают. Следующая просьба открывает окно.
- **Текст отказа.** Прежний `NO_WINDOW_MESSAGE` говорил «No worfy window is open», а после reload окно открыто. Теперь он называет обе причины: окна нет, или то, что спрашивало, закрыто или перезагружено.

Что стоит знать:

- О Subagent-ах прерванной Wave говорит страница `docs/features/autopilot-faults.md`, а не `autopilot.md`: исправлена она и `autopilot-chat.md`.
- `src/main/quit-grace.ts` не тронут, поэтому чтение времени файла (`modifiedAtOf`) теперь есть в двух файлах.
- Просьба, посланная упавшей странице или странице, которая ещё грузится после reload, как и раньше, до неё не доходит: агент ждёт до 10 минут или до следующего reload.
- Test `zz-scan-ask-reload` «after the reload the agent may ask again» как написан остаётся красным: он просит второй раз в том же синхронном шаге, до ответа на первую просьбу. Test в репозитории ждёт этот ответ, как агент.

Проверено: test-файлы Autopilot, quit и соседних модулей, новые test-ы с `--repeats 9`, `pnpm typecheck`, `pnpm lint` — exit 0; 10 mutant-ов, все красные. gate fast не запускался: полный run делает CI.

Не проверено: настоящий reload в окне Electron, настоящий Claude Code, e2e, Windows.
