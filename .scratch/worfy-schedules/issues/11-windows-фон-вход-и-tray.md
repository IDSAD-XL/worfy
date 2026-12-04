# 11: Windows — работа в фоне, запуск при входе и значок в tray

Type: task
Status: claimed 2026-12-04T16:15Z
Branch: worfy-schedules/11
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 11; «Решения по реализации» («Windows»); решения владельца Q11 grilling-а и
Q5 spec-а; «Волны», Wave 6

Кто: агент. Глубина ревью — `medium`. Платформенный PR (ADR-0056, пункт 2; окно и автозапуск Windows): вердикт
Windows — Windows CI job на head PR (ADR-0071, ADR-0086), ручной пункт — на ПК.

## Что происходит

- На Windows закрытое окно завершает worfy: `window-all-closed` → `app.quit()` (`src/main/index.ts:348`). Scheduled run
  там не пойдёт.
- Login item и tray в `src` нет. Повторный запуск открывает окно (`requestSingleInstanceLock`, `src/main/index.ts:96`).
- Q11: «работать в фоне» и «запускать при входе», обе выключены. Q5 spec-а: в фоне — значок в tray с «Open worfy» и
  «Quit».

## Что строить

- Settings → General, только на Windows: «Keep worfy running in the background while schedules are active» и «Start
  worfy when I sign in» (`app.setLoginItemSettings`), обе выключены по умолчанию.
- Пока первая включена и есть Active Schedule, `window-all-closed` не завершает worfy; в tray значок с пунктами «Open
  worfy» и «Quit». Окно открыто или Active Schedules нет — значка нет.
- Вторая стартует worfy без окна, если включена первая, иначе — с окном. Выключение снимает login item.
- На macOS ничего не меняется.

## Где в коде

- `src/main/index.ts` (`window-all-closed`), `src/main/schedules/tray.ts` (новый, имя — предложение)
- `src/renderer/settings/GeneralSection.tsx`
- `test/unit/schedule-windows-background.test.ts` (новый, имя — предложение)

## Test-ы

- Unit: решение «завершать ли worfy» по платформе, настройке и Active Schedules; login item по настройкам; пункты tray.
- Сначала падающий test.

## Готово, когда

- [ ] На Windows обе настройки есть и выключены по умолчанию; в фоне закрытое окно не завершает worfy, в tray — «Open
      worfy» и «Quit».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-windows-background.test.ts test/unit/settings-windows-background.test.tsx` exit 0 · mac - · 50a6fcacec2a6418144827b10b871ce67213c6a9
- [ ] Платформенный PR: Windows CI job зелёный на head PR.
- [ ] (вручную) На ПК: включи фон, закрой окно при Active Schedule → worfy в tray; «Open worfy» открывает окно, «Quit»
      завершает; при выключенном фоне закрытое окно завершает worfy, как раньше.
  - needs: windows stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Новый `src/main/schedules/tray.ts` — `WindowsBackground`: на Windows при включённой «Keep worfy running in the background
while schedules are active» и хотя бы одном Active Schedule (`ScheduleStore.stateOf`) `allClosed()` не завершает worfy, а
показывает значок в tray с пунктами «Open worfy» и «Quit» (`TRAY_ITEMS`); окно открылось — значка нет. Иначе — `app.quit()`
вне macOS, как раньше. «Start worfy when I sign in» пишет login item (`app.setLoginItemSettings`) с аргументом
`--started-at-sign-in` (`SIGN_IN_ARG`); выключение пишет `openAtLogin: false`. Такой старт при включённом фоне и Active
Schedule не открывает окна (`startsHidden`), только значок. `startWindowsBackground` в том же файле связывает это с
Electron: store настроек, store Schedule-ов и `browser-window-created`. В `src/main/index.ts` `window-all-closed` теперь
зовёт `background.allClosed()`, первое окно не создаётся при `startsHidden(process.argv)`, `background.start()` — после
первого окна. Settings → General (`GeneralSection.tsx`) показывает два переключателя только при `currentPlatform() ===
'windows'`; на macOS ничего не меняется.

Вне «Где в коде» правились:

- `src/shared/settings/app-settings.ts` и `src/main/settings/store.ts`: два новых поля `backgroundWhileScheduled` и
  `startAtSignIn` (в схеме, в патче, в чтении файла, в merge и сравнении), отсутствие — выключено
  (`backgroundWhileScheduledOf`, `startAtSignInOf`). Без них переключателям негде храниться.
- `src/main/quit-listeners.ts`: счёт подписчиков `will-quit` в комментарии — 42 (новый — `stopBackground` в `index.ts`).
- `docs/features/app-shell.md`: строка General в таблице разделов Settings называет два переключателя Windows.
- `test/unit/settings-windows-background.test.tsx`: test раздела General (jsdom); test main —
  `test/unit/schedule-windows-background.test.ts`, как назван в Ticket-е.

Решено по ходу, где Ticket молчит:

- **Старт при входе без Active Schedule** открывает окно: без окна и без значка до worfy не добраться.
- **Последний Active Schedule пропал, пока окна нет** (пауза, в том числе с Linked machine, удаление, Finished): значок
  уходит и worfy завершается — как если бы окно закрыли без фона.
- **Клик по значку** открывает окно, как «Open worfy»; правый клик — меню.
- **Картинка значка** — иконка самого `worfy.exe` (`app.getFileIcon(process.execPath)`): отдельного файла в сборке нет.
- **Login item** пишется только при смене переключателя и на старте, если он включён (путь копии мог смениться); на
  старте с выключенным реестр не трогается. Dev-запуск (`electron.exe`) получает папку приложения первым аргументом.
- **Окна входа Integration-ов** при подсчёте окон не считаются (`appWindows`).

Проверено: test-ы `schedule-windows-background` и `settings-windows-background` до кода красные (модуля нет; 2 test-а
раздела), после — exit 0. Unit- и contract-test-ы затронутых модулей, 62 файла — exit 0. `pnpm typecheck`, `pnpm lint` —
exit 0. Мутанты 7 из 7 красные. Настоящий tray, login item и окно на Windows не проверены: это Windows CI job и ручной
пункт на ПК.
