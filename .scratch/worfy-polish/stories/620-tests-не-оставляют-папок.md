# Code story — worfy-polish 620: Test-ы не оставляют папок во временной папке

Kind: pr · Epic: worfy-polish · Ticket: 620 · PR: - · Language: ru

## 1. Что было не так

Test удалял свою временную папку, а поздняя запись worfy создавала её снова с одним файлом внутри. Часть test-ов папку
не удаляла совсем. За несколько дней на одном компьютере набралось 40 000 папок, и ни один запуск не был красным.

- Требование: [Что сейчас](../issues/620-tests-не-оставляют-папок.md#что-сейчас)

## 2. Папки считаются по вызовам, которые их создают

Code: `test/temp-folders.ts:29-44` · key lines: 31, 35, 44

```ts
  const made: string[] = []
  const note = (folder: unknown): void => {
    if (typeof folder === 'string' && temp.has(dirname(folder))) made.push(folder)
  }
  fs.mkdtempSync = ((...args: Parameters<typeof mkdtempSync>) => {
    const folder = mkdtempSync(...args)
    note(folder)
    return folder
  }) as typeof mkdtempSync
  fs.promises.mkdtemp = (async (...args: Parameters<typeof mkdtemp>) => {
    const folder = await mkdtemp(...args)
    note(folder)
    return folder
  }) as typeof mkdtemp
  // The named imports of node:fs and node:fs/promises follow.
  syncBuiltinESMExports()
```

- Что делает: запоминает каждую папку, которую файл test-ов создал прямо во временной папке компьютера.
- Почему здесь: brief предлагал список временной папки до и после файла. Файлы одного запуска идут одновременно, рядом
  работают другие копии репозитория, и такой список показал бы и чужие папки.
- Без него: проверка не знала бы, чья папка осталась.
- Требование: [Что делаем, п. 2](../issues/620-tests-не-оставляют-папок.md#что-делаем)
- Риски и пробелы test-ов: папку, которую создал дочерний процесс, проверка не видит.

## 3. Файл test-ов красный, если его папка осталась

Code: `test/setup-temp-folders.ts:10-21` · key lines: 10, 13, 16

```ts
if (process.platform !== 'win32') {
  const folders = noteTempFolders()
  afterAll(() => {
    const left = folders.takeLeft()
    folders.stop()
    if (left.length === 0) return
    throw new Error(
      `this test file left ${left.length} folder${left.length === 1 ? '' : 's'} in the temporary folder:\n${left.join('\n')}\n` +
        'Remove each with removeTestTree (test/remove.ts), after the last write into it: saveLayoutNow() for a layout.json.',
    )
  })
}
```

- Что делает: после файла смотрит, какие из его папок есть на диске, и называет их вместе с файлами внутри. Сама ничего
  не удаляет.
- Почему здесь: файл стоит первым в `setupFiles`, а hooks после файла идут в обратном порядке, поэтому этот — последний,
  когда test уже всё убрал. `vitest.config.ts` назван в ticket-е.
- Без него: новый test с поздней записью снова копил бы папки, и никто бы этого не увидел.
- Требование: [Готово, когда](../issues/620-tests-не-оставляют-папок.md#готово-когда)
- Риски и пробелы test-ов: на Windows проверка выключена, остатки там не измерены. Запись, которая пришла уже после
  последнего hook-а, проверка не застаёт.

## 4. Остановленный Assistant больше не пишет в папку данных

Code: `src/main/assistant/core/install.ts:94-103` · key lines: 97

```ts
    sources.journal.recent(project.id).then(
      guard('the Autopilot journal', (runs: JournalEvent[][]) => {
        // Read to its end after the stop: an item would be written into the data folder of a core that is gone.
        if (stopped) return
        const from = core.catchUpFrom(project.id)
        for (const line of runs.flat()) if (Date.parse(line.at) >= from) autopilotAttention(core, line)
      }),
      (error: unknown) => log(`[assistant] ${project.id}: the Autopilot journal could not be read`, error),
    )
  }
```

- Что делает: журнал Autopilot-а, дочитанный после `stop()`, отбрасывается.
- Почему здесь: это единственная найденная запись самой worfy после остановки; ticket просит чинить такую на её месте.
- Без него: остановленная часть записывала `assistant-items.json` и создавала удалённую папку снова.
- Требование: [Что делаем, п. 1](../issues/620-tests-не-оставляют-папок.md#что-делаем)
- Риски и пробелы test-ов: test останавливает её до конца чтения; остановка посреди разбора строк невозможна, он идёт без
  ожиданий.

## 5. Новый старт в том же test-е сначала сохраняет прежний

Code: `test/contract/app-orchestrators-pause.test.ts:203-207` · key lines: 206, 207

```ts
async function startAfterRestart(paused: boolean, options: { queue?: LiveSession['queue']; kind?: LiveSession['kind']; state?: LiveSession['state']; vendor?: Agent; beforeRun?: () => void | Promise<void> } = {}) {
  // As worfy at its quit. afterEach reaches the store of the last start alone: a change this one still held was written
  // after the folder was gone, and made it again.
  await saveLayoutNow()
  vi.resetModules()
```

- Что делает: перед сбросом модулей записывает Canvas, который ещё держит хранилище прежнего старта.
- Почему здесь: этот файл оставил больше всех папок. После сброса модулей до прежнего хранилища уже не дотянуться.
- Без него: `afterEach` сохранял только последний старт, и на десяти повторах оставалось 54 папки.
- Требование: [Что делаем, п. 1](../issues/620-tests-не-оставляют-папок.md#что-делаем)
- Риски и пробелы test-ов: не записано

## 6. Что сознательно не меняли

Хранилище Canvas пишет через четверть секунды после изменения, а журнал состояний Session — своей очередью. worfy
дописывает оба при выходе, поэтому код не менялся: test-ы теперь ждут этих записей. Временную папку компьютера проверка
не чистит. У `mobile/vitest.config.ts` свой список setup-файлов, и этой проверки там нет.

## 7. Как проверено

Каждый изменённый файл запущен один, каждый test по десять раз, с собственной временной папкой: `--repeats 9`. Числа по
файлам — в «Итоге» ticket-а. Проверка сама проверена настоящим vitest на test-е, который оставляет папку:
`test/contract/temp-folders-check.test.ts`. Весь `pnpm test` не запускался, его выполняет CI.

## Проверить себя

1. Почему проверка не сравнивает временную папку до и после файла?
   - Ответ: рядом работают другие файлы и другие запуски, и в списке были бы их папки. Поэтому запоминаются только папки,
     которые создал сам этот файл.
   - Строки: `test/temp-folders.ts:30-37`
2. Почему `saveLayoutNow()` в `afterEach` не хватало test-у с двумя стартами worfy?
   - Ответ: сброс модулей даёт новое хранилище. Прежнее остаётся со своим таймером и пишет, когда папки уже нет.
   - Строки: `test/contract/app-orchestrators-pause.test.ts:204-207`
