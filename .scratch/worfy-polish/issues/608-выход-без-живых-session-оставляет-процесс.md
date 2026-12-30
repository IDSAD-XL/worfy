# 608: Выход без живых Session закрывает окно, а worfy продолжает работать

Type: task
Status: done 2026-12-30T19:33Z
PR: #3688
Blocked by: None — can start immediately
Source: проба копии worfy 0.4.0+61b251e с выдуманными данными, 30 декабря 2026 (Orchestrator)

Кто: агент. Глубина review — `medium`.

## Что случилось

Копия worfy без живых Session получила команду на выход. Окно закрылось, а процесс остался: через 45 секунд он ещё работал. Так вышло во всех копиях с сохранённой Product Session, а в копии с живой Session почти всегда проходило как надо.

Причина измерена на копии со строками журнала. `QuitGrace.beforeQuit` (`src/main/quit-grace.ts:293`) держит первый `before-quit` и ведёт выход по шагам. Если ждать нечего (нет живых Session и записей на диск), шаги проходят за одни microtask, и `app.quit()` из `src/main/index.ts:507` приходит, пока Electron ещё раздаёт первый `before-quit`. Внутренний выход начинает закрывать окна, а внешний потом сбрасывает признак «идёт выход». Окна закрыты, `will-quit` не приходит, вместо него приходит `window-all-closed`; на macOS он ничего не делает.

Порядок в плохом случае: `before-quit` (задержан), через 3 мс `app.quit()`, `before-quit`, окно закрыто, `window-all-closed`, дальше ничего. В хорошем: то же, но между первым `before-quit` и `app.quit()` прошло 8–25 мс, и после закрытия окна идёт `will-quit`.

С `setTimeout(() => app.quit(), 0)` в этом месте три копии из трёх завершились за 1–1,5 секунды.

## Что делаем

- Выход из координатора идёт на следующем обороте event loop, никогда не из microtask. Так уже сделано у Link (`src/main/link/service.ts:1805`) и у Integrations (`src/main/ipc/integrations.ts:758`).
- Посмотреть остальные места, где `app.quit()` может прийти из microtask во время раздачи `before-quit` или `will-quit`: `src/main/ipc/terminal.ts:285`, `src/main/ipc/update.ts:522`, `src/main/schedules/tray.ts:216`. Где может, исправить так же; где нет, назвать причину в итоге.
- Модель `app` в test-ах повторяет это поведение Electron: `quit()` во время раздачи `before-quit` теряет признак выхода.

## Готово, когда

- [ ] Test с такой моделью красный на нынешнем коде: выход без живых Session, без ожидания.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/quit-grace.test.ts test/contract/terminal.test.ts -t "worfy-polish ticket 608" --repeats 9` exit 0; six of the tests red on the old code · mac - · 2471db77eeedc738b9ca14d81e5afee5482ed52a
  - evidence: review pass · PR #3677 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Выход, выключение компьютера и «Restart now» проходят до конца и с живой Session, и без неё.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/quit-grace.test.ts test/contract/update-restart-continuity.test.ts test/contract/update-restart.test.ts test/contract/autopilot-faults-quit.test.ts` exit 0, over a model of Electron · mac - · 2471db77eeedc738b9ca14d81e5afee5482ed52a
  - evidence: review pass · PR #3677 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3677 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3

## Итог

worfy без живых Session завершается по команде на выход; раньше закрывалось только окно, а процесс оставался.

- **Координатор** (`src/main/quit-grace.ts`): последний шаг ждёт следующего оборота event loop и только потом отпускает выход. До этого момента любой
  другой `before-quit` он задерживает. Через этот шаг идут выход, «Restart now», откат и выключение компьютера. Их записи на диск сделаны раньше, поэтому
  выключение ждёт на один оборот дольше и ничего не теряет. Повторный выход после ответа на вопрос о несохранённом Canvas отсрочки не требует:
  координатор задерживает и его.
- **Terminal-ы** (`src/main/ipc/terminal.ts`): исправлено так же. Обработчик `will-quit` ждёт закрытия shell-ов. Если ждать оказалось нечего,
  `app.quit()` приходил во время раздачи `will-quit`, а Electron такой вызов не слушает.
- **Update** (`src/main/ipc/update.ts`, `quitForUpdate`): не менялось. `app.quit()` здесь вызывается, только пока координатора нет, а приложение
  создаёт его до Update; с координатором выход идёт через `grace.leave('update')`.
- **Значок в области уведомлений Windows** (`src/main/schedules/tray.ts`): не менялось. Нажатие «Quit» и закрытие последнего окна — отдельные события, не
  во время раздачи. Конец scheduled run-а может прийти и посреди выхода, но тогда выход уже ведёт координатор или обработчик `will-quit`, и он сам
  вызовет `app.quit()` позже: потерянный здесь вызов лишний.
- **Модель Electron** — `test/electron-quit.ts`: `quit()` во время раздачи `before-quit` теряет признак выхода, во время `will-quit` ничего не делает.

Red на прежнем коде — шесть test-ов: выход без живых Session; «Restart now» и выход сразу после него; выключение компьютера, при котором система
завершает и worfy (с живой Session и без неё); выход после согласия потерять изменения Canvas; Terminal-ы, которым ждать нечего.

По qmd: то же поведение Electron при `will-quit` уже находили в worfy-link 02, решение там такое же.

Не проверено: настоящий Electron и e2e, Windows, весь `pnpm test` (его запускает CI).
