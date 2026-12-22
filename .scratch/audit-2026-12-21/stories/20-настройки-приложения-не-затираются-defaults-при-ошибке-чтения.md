# Code story — audit-2026-12-21 20: Настройки приложения не затираются defaults-ами, когда файл временно не читается

Kind: pr · Epic: audit-2026-12-21 · Ticket: 20 · PR: - · Language: ru

## 1. Что было не так

Настройки читаются из `app-settings.json` один раз и дальше живут в памяти. Если файл был на месте, но чтение
отказывало (EBUSY, EPERM: на Windows файл держит антивирус или индексатор), store брал defaults и запоминал их, как
настоящие. Следующая смена любой настройки записывала поверх файла defaults с одним изменением, и выбор владельца
пропадал.

- Требование: [Что происходит](../issues/20-настройки-приложения-не-затираются-defaults-при-ошибке-чтения.md#что-происходит)

## 2. Defaults отдаются, но не запоминаются

Code: `src/main/settings/store.ts:586-596` · key lines: 589, 592, 594

```ts
  /** The settings to answer with: the defaults while the file cannot be read, so the window still opens. */
  private current(): AppSettings {
    try {
      return this.load()
    } catch (error) {
      // Not a parse problem (those are set aside by readJsonFile) but an I/O one, such as no permission.
      if (!this.warned) console.warn(`worfy: ${this.file} could not be read, the app settings are the defaults until it can be: ${error instanceof Error ? error.message : String(error)}`)
      this.warned = true
      return defaultAppSettings()
    }
  }
```

- Что делает: отвечает настройками файла, а если чтение бросило, отдаёт defaults и не кладёт их в `value`. Поэтому следующий вопрос снова идёт в `load`, то есть к файлу. Предупреждение в журнал пишется один раз.
- Почему здесь: п. 1 «Что делаем»; `store.ts` назван в «Где в коде» (чтение настроек, кэш, `set`).
- Без него: одна неудачная попытка чтения при старте оставляла defaults до конца работы приложения.
- Требование: [Что делаем, п. 1](../issues/20-настройки-приложения-не-затираются-defaults-при-ошибке-чтения.md#что-делаем)
- Риски и пробелы test-ов: когда файл снова читается, событие `changed` не рассылается. Окно, которое уже получило defaults, показывает их до следующей смены настройки; test-а на это нет.

## 3. Пока файл не читается, менять нечего

Code: `src/main/settings/store.ts:598-606` · key lines: 601, 604

```ts
  /** The settings a change starts from; throws while the file cannot be read, for the write would put the defaults over it. */
  private changeable(): AppSettings {
    try {
      return this.load()
    } catch (error) {
      const reason = error instanceof Error && 'code' in error ? String(error.code) : 'unknown error'
      throw new Error(`${basename(this.file)} could not be read (${reason}), so the change was not saved. Try again in a moment.`, { cause: error })
    }
  }
```

- Что делает: даёт `set`, `setAutoApproval` и `setAutoContinue` состояние, от которого считается изменение. Чтение бросило — бросает и он, с кодом ошибки и без пути к файлу; до записи дело не доходит.
- Почему здесь: п. 2 «Что делаем» просит понятное сообщение и отказ от записи. Все три метода пишут файл целиком, поэтому правило у них общее.
- Без него: `set` записал бы defaults поверх файла, который просто был занят.
- Требование: [Что делаем, п. 2](../issues/20-настройки-приложения-не-затираются-defaults-при-ошибке-чтения.md#что-делаем)
- Риски и пробелы test-ов: как отказ выглядит в окне Settings, test-ы этого PR не проверяют.

## 4. Файл остаётся байт в байт

Code: `test/contract/app-settings.test.ts:944-962` · key lines: 951, 952, 953, 960

```ts
    it.each(['EBUSY', 'EPERM', 'EACCES'])('%s: get answers the defaults, a change throws and leaves the file as it is', (code) => {
      disk.busy = { path: file, code }
      const store = new AppSettingsStore(file)
      const events: AppSettings[] = []
      store.on('changed', (state) => events.push(state))
      expect(store.get()).toStrictEqual(DEFAULT_APP_SETTINGS)
      const refused = `${APP_SETTINGS_FILE} could not be read (${code}), so the change was not saved`
      expect(() => store.set({ interfaceScale: 1.2 })).toThrow(refused)
      expect(() => store.setAutoApproval(PROJECT, 'on')).toThrow(refused)
      expect(() => store.setAutoContinue(PROJECT, true)).toThrow(refused)
      expect(store.get()).toStrictEqual(DEFAULT_APP_SETTINGS)
      expect(events).toEqual([])
      // One warning, not one per question.
      expect(warn).toHaveBeenCalledOnce()

      disk.busy = undefined
      expect(readFileSync(file, 'utf8')).toBe(text)
      expect(readdirSync(join(file, '..'))).toEqual([APP_SETTINGS_FILE])
    })
```

- Что делает: чтение бросает EBUSY, EPERM или EACCES; `get` отдаёт defaults, все три изменения бросают, события нет, а текст файла тот же.
- Почему здесь: п. 1 «Готово, когда»; файл test-а назван в «Тесты».
- Без него: возврат кэша или записи поверх занятого файла никто бы не заметил.
- Требование: [Готово, когда](../issues/20-настройки-приложения-не-затираются-defaults-при-ошибке-чтения.md#готово-когда)
- Риски и пробелы test-ов: занятый файл изображает mock `readFileSync`; настоящей блокировки файла на Windows в test-е нет.

## 5. Что сознательно не меняли

Файл, который не разбирается, по-прежнему откладывается как `app-settings.json.unreadable-<time>`, и настройки начинаются
с defaults. `src/main/storage/json-file.ts` не менялся. У test-а «a write that fails changes nothing in memory and
announces nothing» изменено ожидание: папка на месте файла теперь появляется после чтения, и отказывает только запись.

- Требование: [Что происходит](../issues/20-настройки-приложения-не-затираются-defaults-при-ошибке-чтения.md#что-происходит)

## 6. Как проверено

`node scripts/vitest-electron.mjs test/contract/app-settings.test.ts` — exit 0; до исправления новые test-ы красные
(5 из 102). Шесть mutant-ов `store.ts` (defaults запоминаются; каждый из трёх методов берёт defaults; предупреждение на
каждый вопрос; прочитанное не запоминается) — каждый exit 1.

- Требование: [Готово, когда](../issues/20-настройки-приложения-не-затираются-defaults-при-ошибке-чтения.md#готово-когда)

## Проверить себя

### 1. Почему `get` при занятом файле отдаёт defaults, а `set` бросает?
Ответ: ответ с defaults ничего не портит, и окно открывается; запись же кладёт в файл всё состояние целиком и стёрла бы настройки, которые там лежат.
Строки: `src/main/settings/store.ts:586-606`

### 2. Антивирус отпустил файл через секунду после старта. Нужен ли restart, чтобы main увидел настройки?
Ответ: нет: defaults не запомнены, и следующий вопрос читает файл снова.
Строки: `src/main/settings/store.ts:575-596`
