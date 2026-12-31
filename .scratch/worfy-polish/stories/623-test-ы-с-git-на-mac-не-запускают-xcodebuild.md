# Code story — worfy-polish 623: test-ы с git на Mac не запускают `xcodebuild` при каждом вызове

Kind: pr · Epic: worfy-polish · Ticket: 623 · PR: - · Language: ru

## 1. Что было не так

`/usr/bin/git` на Mac — прослойка, которая ищет настоящий git через Xcode. С новой домашней папкой, а она у каждого test-а своя, прослойка каждый раз запускает `xcodebuild`: 270 ms вместо 20 ms на вызов. Кроме того, до test-ов доходил адрес сервера Insights из окружения того, кто их запустил.

- Требование: [Что сейчас](../issues/623-test-ы-с-git-на-mac-не-запускают-xcodebuild.md#что-сейчас)

## 2. Настоящий git спрашивают один раз и только когда он нужен

Code: `scripts/vitest-electron.mjs:108-118` · key lines: 110, 114, 118

```js
function gitFolder(path) {
  if (process.platform !== 'darwin' || !path) return null
  if (path.split(delimiter).find((dir) => existsSync(join(dir, 'git'))) !== '/usr/bin') return null
  const xcrun = spawnSync('xcrun', ['--find', 'git'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: XCRUN_MS,
    killSignal: 'SIGKILL',
  })
  const target = xcrun.status === 0 ? xcrun.stdout.trim() : ''
  if (!isAbsolute(target) || !statSync(target, { throwIfNoEntry: false })?.isFile()) return null
```

- Что делает: на macOS, когда первый git в PATH — прослойка, спрашивает у `xcrun` путь настоящего. Отказ, молчание дольше 5 s и ответ, который не файл, дают `null`: PATH останется прежним.
- Почему здесь: ticket называет `scripts/vitest-electron.mjs` и команду `xcrun --find git`.
- Без него: каждый вызов git в test-ах идёт через прослойку.
- Требование: [Что делаем](../issues/623-test-ы-с-git-на-mac-не-запускают-xcodebuild.md#что-делаем)
- Риски и пробелы test-ов: Mac с Command Line Tools без Xcode не проверен. Windows и Linux на Mac проверены подменой `process.platform`, по-настоящему их проверяет CI.

## 3. Папка с одной ссылкой, общая для всех запусков

Code: `scripts/vitest-electron.mjs:119-132` · key lines: 119, 123, 128

```js
  const folder = join(REPO, 'node_modules', '.cache', 'git-of-tests', createHash('sha256').update(target).digest('hex').slice(0, 16))
  const link = join(folder, 'git')
  try {
    mkdirSync(folder, { recursive: true })
    symlinkSync(target, link)
  } catch {
    // An earlier run made it, or one that started at the same moment; or the folder cannot be written. The next line tells.
  }
  try {
    return readlinkSync(link) === target ? folder : null
  } catch {
    return null
  }
}
```

- Что делает: создаёт папку, в которой лежит только ссылка на git, или берёт готовую. Имя папки выведено из пути git, поэтому её содержимое никогда не меняют.
- Почему здесь: ticket просит папку с одной ссылкой, а не весь набор программ Xcode.
- Без него: в PATH попали бы и другие программы Xcode, а одновременные запуски с разным Xcode переписывали бы ссылку друг другу.
- Требование: [Что делаем](../issues/623-test-ы-с-git-на-mac-не-запускают-xcodebuild.md#что-делаем)
- Риски и пробелы test-ов: папку, которую нельзя записать, отдельный test не проверяет. Папка старого Xcode остаётся в `node_modules/.cache`, по одной на каждый путь git.

## 4. Что получают test-ы

Code: `scripts/vitest-electron.mjs:134-140` · key lines: 138, 140

```js
// The list stays out of the tests' environment: a test that starts this script again must not inherit it.
const env = { ...process.env }
delete env.WORFY_TEST_FILES
// Nor does the address of the insights server: a Session that worfy started hands it on, and a test must not know a real one.
delete env.WORFY_INSIGHTS_URL
const git = gitFolder(env.PATH)
if (git !== null) env.PATH = [git, env.PATH].join(delimiter)
```

- Что делает: убирает адрес сервера Insights на всех системах и ставит папку с git в начало PATH.
- Почему здесь: здесь скрипт уже собирал окружение дочернего процесса; ticket просит обе правки в этом файле.
- Без него: `test/unit/insights-start.test.ts` красный в Session, которую worfy запустил с этим адресом.
- Требование: [Готово, когда](../issues/623-test-ы-с-git-на-mac-не-запускают-xcodebuild.md#готово-когда)
- Риски и пробелы test-ов: test, который задаёт свой PATH, папки не видит. Так и задумано.

## 5. Что сознательно не меняли

- Запуск shell test-а Harness-а руками, `bash harness/bin/tests/<имя>.test.sh`: общего места у таких запусков нет. Из `pnpm test` они получают новый PATH сами.
- git, который в PATH стоит раньше `/usr/bin/git`: это не прослойка, и выбор остаётся за тем, кто запустил test-ы.

- Требование: [Итог](../issues/623-test-ы-с-git-на-mac-не-запускают-xcodebuild.md#итог)

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/vitest-electron.test.ts --repeats 9` — `exit 0`. Один из test-ов делает `merge` и `submodule add` настоящим git через ссылку.
- Три файла test-ов с git до и после: 103,9 и 31,6 s; 20,5 и 4,1 s; 5,7 и 2,3 s.
- Каждое из 11 правил сломано в копии дерева, и каждый раз краснеет test.
- Весь `pnpm test`, Windows и Linux на этом Mac не запускались.

- Требование: [Готово, когда](../issues/623-test-ы-с-git-на-mac-не-запускают-xcodebuild.md#готово-когда)

## Проверить себя

1. Почему папка названа по пути git, а не одним постоянным именем?
   - Ответ: тогда её содержимое никогда не нужно менять. Два запуска с разным Xcode берут разные папки и не переписывают ссылку друг другу.
   - Строки: `scripts/vitest-electron.mjs:119`
2. Почему ошибка создания ссылки не останавливает запуск?
   - Ответ: чаще всего она значит, что ссылку уже сделал другой запуск. Решает следующая проверка: ссылка ведёт на нужный git — папка годится, иначе PATH прежний.
   - Строки: `scripts/vitest-electron.mjs:128`
3. Что будет, если у человека первым в PATH стоит git из Homebrew?
   - Ответ: ничего не изменится, `xcrun` даже не спросят: первый git найден не в `/usr/bin`.
   - Строки: `scripts/vitest-electron.mjs:110`
