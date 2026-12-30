# 608: Выход без живых Session закрывает окно, а worfy продолжает работать

Type: task
Status: open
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
- [ ] Выход, выключение компьютера и «Restart now» проходят до конца и с живой Session, и без неё.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
