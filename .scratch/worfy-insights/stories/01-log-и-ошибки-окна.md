# Code story — worfy-insights 01: Общий log worfy и ошибки окна

Kind: pr · Epic: worfy-insights · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Когда в worfy что-то ломалось, прислать разработчику было нечего: общего log-а нет, ошибка React остаётся в console окна, необработанное исключение main
уходит только в stderr. Теперь всё это — записи одного файла `app.log` с временем и номером сборки. По сети ничего не уходит.

- Требование: [Что получает человек](../issues/01-log-и-ошибки-окна.md#что-получает-человек)

## 2. Как запись попадает в файл

Code: `src/main/diagnostics/app-log.ts:257-275` · key lines: 258, 261, 265

```ts
  private write(level: AppLogLevel, label: string, text: () => string): void {
    if (this.writing) return
    this.writing = true
    try {
      const record: AppLogRecord = { at: this.now(), build: this.build, level, label, text: cleaned(text(), label) }
      this.file.append(`${appLogLines(record)}\n`)
      for (const listener of listeners) {
        try {
          listener(record)
        } catch (error) {
          console.error('[app-log] a listener of the log failed', error)
        }
      }
    } catch (error) {
      console.error(`[app-log] a [${label}] record could not be written`, error)
    } finally {
      this.writing = false
    }
  }
```

- Что делает: собирает запись, чистит её, пишет сразу и отдаёт подписчикам уже очищенной. Пока запись пишется, новая не начинается.
- Почему здесь: файл назван в Ticket-е; подписку `onAppLogRecord` ждёт Ticket 02.
- Без него: предупреждение самого log-а о сбое записи вернулось бы в него же, и так по кругу; ошибка подписчика дошла бы до того, кто просто печатал строку.
- Требование: [1. app.log](../issues/01-log-и-ошибки-окна.md#1-applog)
- Риски и пробелы test-ов: то, что подписчик печатает во время записи, видно только в console.

## 3. Чего в файле не будет

Code: `src/main/diagnostics/app-log.ts:165-176` · key lines: 166, 168, 171, 172, 173

```ts
function cleaned(text: string, label: string): string {
  let clean = stripVTControlCharacters(text.slice(0, READ_CHARS))
    .replace(/\r\n?/g, '\n')
    .replace(COMMAND_TEXT, (_match, head: string, command: string) => head + commandName(command))
    .replace(/[^\P{Cc}\t\n]/gu, '')
    // `Unexpected token 'W', "Write the "... is not valid JSON`: V8 quotes the text it could not read.
    .replace(/(?:\.\.\.)?"[\s\S]{0,80}?"(?:\.\.\.)? is not valid JSON/g, 'the text is not valid JSON')
    .replace(URLS, (_match, scheme: string, rest: string) => scheme + address(rest))
  clean = redactSecrets(clean)
  if (label === 'link') clean = redactLinkSecrets(clean)
  return clean.split('\n', APP_LOG_TEXT_LINES).join('\n').slice(0, APP_LOG_TEXT_CHARS).trimEnd()
}
```

- Что делает: убирает управляющие символы, цитату из ошибки `JSON.parse`, аргументы упавшей команды, query и пароль из URL и секреты, и только потом режет до 30 строк и 8 000 знаков.
- Почему здесь: одно место, через которое идут все четыре уровня. Почему очистка раньше обреза: разрезанный ключ уже не похож на ключ.
- Без него: в файле, который человек пошлёт разработчику, мог бы лежать token или кусок prompt-а.
- Требование: [1. app.log](../issues/01-log-и-ошибки-окна.md#1-applog)
- Риски и пробелы test-ов: секрет неизвестного вида вне URL пройдёт. У команды, пришедшей текстом без самой ошибки, пропадает и её ответ.

## 4. Две копии console одновременно

Code: `src/main/diagnostics/console-tee.ts:14-32` · key lines: 20, 28, 29

```ts
export function teeConsole(methods: readonly ConsoleMethod[], copy: (method: ConsoleMethod, args: unknown[]) => void): () => void {
  const installed = methods.map((method) => {
    const print = console[method] as Print
    const state = { print, active: true }
    const wrapper: Print = (...args) => {
      print.apply(console, args)
      if (state.active) copy(method, args)
    }
    wrappers.set(wrapper, state)
    console[method] = wrapper
    return { method, state }
  })
  return () => {
    for (const { method, state } of installed) {
      state.active = false
      for (let top = wrappers.get(console[method]); top !== undefined && !top.active; top = wrappers.get(console[method])) console[method] = top.print
    }
  }
}
```

- Что делает: кладёт обёртку на метод console. Снятая обёртка перестаёт копировать, а с console уходит, когда над ней больше нет действующей.
- Почему здесь: log Link и `app.log` стоят одновременно; Ticket требует, чтобы снятая первой не снимала вторую.
- Без него: снятая первой нижняя обёртка осталась бы в console навсегда.
- Требование: [1. app.log](../issues/01-log-и-ошибки-окна.md#1-applog)
- Риски и пробелы test-ов: чужая обёртка поверх наших не снимается, наши под ней только передают строки дальше.

## 5. Необработанный rejection

Code: `src/main/diagnostics/uncaught-log.ts:27-38` · key lines: 30, 32, 33

```ts
export function reportUncaught(source: UncaughtEvents, report: (origin: string, what: unknown) => void): () => void {
  const exception = (error: unknown, origin: string): void => report(origin, error)
  const warning = (warned: Error): void => {
    if (warned.name === REJECTION_WARNING && !warned.message.startsWith(REJECTION_ADVICE)) report('unhandledRejection', warned.message)
  }
  source.on('uncaughtExceptionMonitor', exception)
  source.on('warning', warning)
  return () => {
    source.off('uncaughtExceptionMonitor', exception)
    source.off('warning', warning)
  }
}
```

- Что делает: исключение берёт из события, которое только наблюдает, а rejection — из предупреждения Node.
- Почему здесь: Electron держит main в режиме `warn-with-error-code`, и до `uncaughtExceptionMonitor` rejection не доходит.
- Без него: rejection main в log не попал бы; слушатель `unhandledRejection` убрал бы предупреждение и exit code, которые есть сегодня.
- Требование: [2. Когда открывать](../issues/01-log-и-ошибки-окна.md#2-когда-открывать)
- Риски и пробелы test-ов: test идёт на настоящем Node в том же режиме, но не в самом Electron. Текст второго предупреждения взят из Node и может измениться.

## 6. Ошибки окна

Code: `src/main/diagnostics/app-log.ts:223-236` · key lines: 226, 231

```ts
  windowError({ kind, message, stack, component }: WindowError, from: number): void {
    let seen = this.windows.get(from)
    if (seen === undefined) {
      seen = { errors: 0, timer: setTimeout(() => this.endMinute(from), MINUTE_MS) }
      seen.timer.unref()
      this.windows.set(from, seen)
    }
    seen.errors += 1
    if (seen.errors > WINDOW_ERRORS_A_MINUTE) return
    const where = component === undefined ? '' : ` in ${component}`
    // The stack of Chromium begins with the name and the message.
    const what = stack === '' ? message : stack.startsWith(message) ? stack : `${message}\n${stack}`
    this.write('window', 'window', () => `[window] ${kind}${where}: ${what}`)
  }
```

- Что делает: пишет ошибку окна, но не больше 20 в минуту с одного окна; остальные считает, и их число уходит одной строкой.
- Почему здесь: предел стоит в main, по id окна, поэтому окно его не обойдёт.
- Без него: ошибка в цикле отрисовки за минуту вытеснила бы из файла всё остальное.
- Требование: [3. Ошибки окна](../issues/01-log-и-ошибки-окна.md#3-ошибки-окна)
- Риски и пробелы test-ов: сами сообщения окно шлёт без предела, main отбрасывает лишние после вызова.

## 7. Сбой сборки Update

Code: `src/main/update/build.ts:446-449` · key lines: 448

```ts
  private logFailure(): void {
    const { from, exit } = this.last
    console.error([`[update] build failed: ${this.progress?.step ?? 'start'}, exit ${exit}`, ...lastLines(this.logFile, from)].join('\n'))
  }
```

- Что делает: пишет одну запись о неудачной сборке: шаг, exit code последней команды и её последние строки.
- Почему здесь: проба модели показала, что `app.log` должен получать и строки сборки, это сказано в spec-е.
- Без него: причина сбоя осталась бы только в `build.log`, который следующая сборка перезаписывает.
- Требование: [4. Строки сборки Update](../issues/01-log-и-ошибки-окна.md#4-строки-сборки-update)
- Риски и пробелы test-ов: шаг, который бросил исключение, пишет прежняя строка `[update] the build of <sha> failed`, без хвоста вывода.

## 8. Ротация, когда файл занят

Code: `src/main/storage/rotating-file.ts:79-95` · key lines: 82, 83, 88

```ts
  private rotate(): void {
    const aside = `${this.path}.next`
    // A file set aside whose rotation did not end: worfy stopped in the middle, or it could not be put back.
    if (sizeOf(aside) !== undefined) this.keep(aside)
    this.rename(this.path, aside)
    try {
      this.keep(aside)
    } catch (error) {
      try {
        this.rename(aside, this.path)
      } catch {
        // It stays aside, for the next rotation.
      }
      throw error
    }
    this.size = 0
  }
```

- Что делает: сначала откладывает текущий файл, и только потом двигает старые; если старый не двигается, возвращает текущий на место.
- Почему здесь: через `RotatingFile` пишут log Link, `app.log` и, после review, `BlockLog`.
- Без него: на Windows, пока другая программа держит текущий файл, каждая новая запись сверх предела удаляла бы по одному старому файлу.
- Требование: [1. app.log](../issues/01-log-и-ошибки-окна.md#1-applog)
- Риски и пробелы test-ов: занятый файл показан подменой `rename`, не на Windows.

## 9. Что сознательно не меняли

- `uncaught-stderr.ts` и его test: до открытия log-а исключение по-прежнему видно в stderr, окно ошибки Electron осталось.
- Строки без метки не получили меток: они только считаются.

## 10. Как проверено

- 40 файлов test-ов затронутых модулей — exit 0; `pnpm lint` и `pnpm typecheck` — exit 0; 40 mutant-ов, из них 39 красные, лишняя проверка убрана; после review ещё 16, все красные.
- Не запускались: полный `pnpm test`, e2e, Windows и настоящее приложение.

## Проверить себя

1. Почему rejection main берётся из события `warning`, а не из `unhandledRejection`?
   - Ответ: слушатель `unhandledRejection` отменил бы предупреждение Node и exit code, то есть изменил бы поведение; `warning` только сообщает.
   - Строки: `src/main/diagnostics/uncaught-log.ts:27-38`
2. Почему секреты убираются до обреза записи, а не после?
   - Ответ: обрез мог бы разрезать ключ, и его начало уже не узнал бы ни один образец.
   - Строки: `src/main/diagnostics/app-log.ts:165-176`
3. Что будет, если запись в файл не удалась и worfy печатает об этом в console?
   - Ответ: в log это не вернётся: пока запись пишется, новая не начинается. Подписчики запись всё равно получат.
   - Строки: `src/main/diagnostics/app-log.ts:257-275`
