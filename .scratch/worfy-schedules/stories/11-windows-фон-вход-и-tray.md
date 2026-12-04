# Code story — worfy-schedules 11: Windows — работа в фоне, запуск при входе и значок в tray

Kind: pr · Epic: worfy-schedules · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

На Windows закрытое окно завершало worfy (`window-all-closed` → `app.quit()`), и дата Schedule-а проходила как «worfy
closed». Login item и значка в tray не было.

- Требование: [Что происходит](../issues/11-windows-фон-вход-и-tray.md#что-происходит)

## 2. Последнее окно закрыто: tray или выход

Code: `src/main/schedules/tray.ts:106-133` · key lines: 108, 112, 122, 123, 129, 132

```ts
  /** The last window has closed: the tray when worfy stays in the background, else worfy quits (never on macOS). */
  allClosed(): void {
    if (this.stays()) {
      this.update()
      return
    }
    if (this.deps.platform !== 'darwin') this.deps.quit()
  }

  /**
   * After any change — a window opened, a Schedule or a setting changed: the icon while worfy has no window and stays
   * in the background. In the background, when it no longer stays, worfy quits.
   */
  update(): void {
    if (!this.started) return
    const stays = this.stays()
    if (stays && this.deps.windowCount() === 0) {
      this.tray ??= this.deps.showTray([
        { label: TRAY_ITEMS[0], click: () => this.deps.openWindow() },
        { label: TRAY_ITEMS[1], click: () => this.deps.quit() },
      ])
      return
    }
    if (this.tray === null) return
    this.hide()
    // In the background, and it no longer stays: no window and no icon would leave nothing to reach worfy by.
    if (!stays && this.deps.windowCount() === 0) this.deps.quit()
  }
```

- Что делает: при Windows, включённом фоне и Active Schedule (`stays`) последнее закрытое окно оставляет worfy и
  показывает значок с «Open worfy» и «Quit»; иначе worfy завершается вне macOS, как раньше. Окно открылось — значок
  уходит; Active Schedule пропал, пока окна нет, — значок уходит и worfy завершается.
- Почему здесь: Ticket называет `src/main/schedules/tray.ts` и `window-all-closed`; правило «пока первая включена и есть
  Active Schedule» и пункты tray — строки «Что строить». Выход при пропаже последнего Active Schedule — не записано,
  решено по ходу.
- Без него: на Windows scheduled run не шёл бы при закрытом окне; без выхода в `update` worfy остался бы без окна и без
  значка.
- Требование: [Что строить](../issues/11-windows-фон-вход-и-tray.md#что-строить)
- Риски и пробелы test-ов: настоящий `Tray` Electron-а и `window-all-closed` на Windows не проверены, только fakes;
  это Windows CI job и ручной пункт на ПК.

## 3. Login item и старт без окна

Code: `src/main/schedules/tray.ts:84-104` · key lines: 89, 100, 101

```ts
  /**
   * Whether this start (its `argv`) opens no window: it came from the sign-in, and worfy stays in the background.
   * Without an Active Schedule it opens the window: a worfy with neither window nor icon could be reached by nothing.
   */
  startsHidden(argv: readonly string[]): boolean {
    return argv.includes(SIGN_IN_ARG) && this.stays()
  }

  /**
   * After the start has opened its first window, or decided to open none: the tray from now on, and the login item
   * written again while it is on — a copy moved or updated since registers its own path.
   */
  start(): void {
    this.started = true
    if (this.deps.platform === 'win32') {
      const choice = this.deps.choice()
      if (choice.signIn) this.write(choice)
      else this.written = false
    }
    this.update()
  }
```

- Что делает: старт с аргументом `--started-at-sign-in` при фоне и Active Schedule не открывает окна. На старте
  включённый login item пишется заново; выключенный реестр не трогает. Смена переключателя (`settingsChanged`) пишет
  login item, только если он поменялся; выключение — `openAtLogin: false`.
- Почему здесь: «Вторая стартует worfy без окна, если включена первая, иначе — с окном. Выключение снимает login item» —
  строка «Что строить». Окно при старте без Active Schedule и запись на старте — не записано, решено по ходу.
- Без него: вход в систему открывал бы окно и при включённом фоне; выключение оставляло бы worfy в автозапуске.
- Требование: [Что строить](../issues/11-windows-фон-вход-и-tray.md#что-строить)
- Риски и пробелы test-ов: `app.setLoginItemSettings` на Windows не вызывался по-настоящему; dev-запуск получает папку
  приложения первым аргументом (`loginItemOf`), и это проверено только на fake.

## 4. Подключение в main

Code: `src/main/index.ts:355-360` · key lines: 358, 360

```ts
      // loadFile, and only for this first window; windows opened later only log such a failure.
      // A start at sign-in on Windows with the background on and an Active Schedule opens no window, only the tray icon
      // (worfy-schedules ticket 11, schedules/tray.ts); every other start opens the window.
      if (!background.startsHidden(process.argv)) inStep('createMainWindow', () => createMainWindow({ firstOfStart: true }))
      started = true
      background.start()
```

- Что делает: первое окно не создаётся при старте без окна; `background.start()` после него включает значок и login
  item. `window-all-closed` зовёт `background.allClosed()` (строка 382).
- Почему здесь: Ticket называет `src/main/index.ts` (`window-all-closed`).
- Без него: `WindowsBackground` никто бы не звал.
- Требование: [Что строить](../issues/11-windows-фон-вход-и-tray.md#что-строить)
- Риски и пробелы test-ов: test-ы старта `index.ts` (`app-user-model-id`, `startup-failure`) идут с выключенными
  переключателями; старт без окна в них не проверен.

## 5. Два переключателя только на Windows

Code: `src/renderer/settings/GeneralSection.tsx:269-284` · key lines: 269, 271, 277

```tsx
      {currentPlatform() === 'windows' ? (
        <>
          <BackgroundSwitchRow
            field="backgroundWhileScheduled"
            label="Keep worfy running in the background while schedules are active"
            description="Closing the window leaves worfy in the tray while a schedule is active, so its runs still start. Open worfy and Quit are in the menu of the tray icon."
            testId="settings-background"
          />
          <BackgroundSwitchRow
            field="startAtSignIn"
            label="Start worfy when I sign in"
            description="With the background on and a schedule active, worfy starts in the tray without a window."
            testId="settings-start-at-sign-in"
          />
        </>
      ) : null}
```

- Что делает: на Windows Settings → General показывает оба переключателя; каждый пишет своё поле app settings
  (`backgroundWhileScheduled`, `startAtSignIn`), отсутствие поля — выключено.
- Почему здесь: Ticket называет `GeneralSection.tsx`; «только на Windows», «обе выключены по умолчанию» — строки «Что
  строить». Хранение в app settings (`src/shared/settings/app-settings.ts`, `src/main/settings/store.ts`) — вне «Где в
  коде», решено по ходу.
- Без него: включить фон было бы нечем.
- Требование: [Что строить](../issues/11-windows-фон-вход-и-tray.md#что-строить)
- Риски и пробелы test-ов: платформа берётся из user agent окна; на настоящем Windows раздел не открывался.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/schedule-windows-background.test.ts` — до кода exit 1 (модуля нет), после —
  exit 0 (14 test-ов); `test/unit/settings-windows-background.test.tsx` — до правки раздела 2 test-а красные, после exit 0.
- Unit- и contract-test-ы затронутых модулей, 62 файла — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты 7 из 7 красные: выход при закрытом окне всегда, без выхода при пропаже Active Schedule, login item на каждую
  смену настроек, старт без окна без аргумента входа, фон и на Linux, патч переключателей не доходит до store,
  переключатели и на macOS.

## Проверить себя

1. Почему worfy завершается сам, если при закрытом окне последний Schedule поставили на паузу?
   - Ответ: значок есть только при Active Schedule; без окна и без значка до worfy не добраться, поэтому `update` зовёт
     `quit`.
   - Строки: `src/main/schedules/tray.ts:129-132`
2. Почему вход в систему открывает окно, если фон включён, но Active Schedule нет?
   - Ответ: `startsHidden` требует и аргумент входа, и `stays()`, а `stays()` без Active Schedule ложно.
   - Строки: `src/main/schedules/tray.ts:88-89`
