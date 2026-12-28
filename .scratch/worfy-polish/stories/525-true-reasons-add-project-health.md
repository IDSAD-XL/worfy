# Code story — worfy-polish 525: Подключение проекта и Health check говорят настоящую причину

Kind: pr · Epic: worfy-polish · Ticket: 525 · PR: - · Language: ru

## 1. Что было не так

Экран называл не ту причину. «Add project» любой отказ git, например `dubious ownership`, показывал как «not a git repository». На Linked machine с Windows из `C:\` некуда было подняться, и папку на диске D выбрать не удавалось. Health check при пропавшей сети советовал новый token, а при отсутствующей команде не говорил, какой именно.

- Требование: [Что получает человек](../issues/525-true-reasons-add-project-health.md#что-получает-человек)

## 2. Что git ответил на самом деле

Code: `src/main/projects/work-tree.ts:39-48` · key lines: 44, 46

```ts
async function revParse(folder: string, args: readonly string[], git: GitRunner): Promise<Said> {
  try {
    return { kind: 'said', text: await git(['-C', folder, 'rev-parse', ...args]) }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    if (OUTSIDE.test(text)) return { kind: 'outside' }
    if (NO_WORK_TREE.test(text)) return { kind: 'said', text: '' }
    return { kind: 'refused', why: words(error) }
  }
}
```

- Что делает: делит ответ git на три: текст, «вне git» и отказ. Отказ несёт слова git без `fatal:`.
- Почему здесь: ticket называет два места с одной ошибкой, диалог и список Project-ов. Оба спрашивают git через этот модуль.
- Без него: репозиторий другого пользователя или worktree с пропавшим репозиторием назван обычной папкой, и команда, которую подсказал git, не видна.
- Требование: [Что делаем](../issues/525-true-reasons-add-project-health.md#что-делаем)
- Риски и пробелы test-ов: «вне git» узнаётся по английскому тексту git, поэтому git всегда запускается с `LC_ALL=C`. Если git изменит этот текст, папка вне git получит отказ его же словами.

## 3. git, который установили только что

Code: `src/main/projects/store.ts:73-82` · key lines: 78, 79

```ts
export function gitWith(source: HarnessScriptEnvSource): GitRunner {
  return async (args) => {
    try {
      return await execGit(args, await source())
    } catch (error) {
      if (((error as Error).cause as NodeJS.ErrnoException | undefined)?.code !== 'ENOENT') throw error
      return execGit(args, await source({ fresh: 'always' }))
    }
  }
}
```

- Что делает: запускает git с данным окружением; если git не найден, читает окружение заново и пробует ещё один раз.
- Почему здесь: ticket требует окружения, в котором git проверяет First run. «Add project» получает его через `runGitAsChecked`.
- Без него: First run говорит, что git есть, а диалог не находит его до перезапуска worfy.
- Требование: [Что делаем](../issues/525-true-reasons-add-project-health.md#что-делаем)
- Риски и пробелы test-ов: список Project-ов намеренно берёт собственное окружение worfy, чтобы не ждать login shell. Его ветки обновятся, даже если git найден только со второй попытки.

## 4. Список дисков Windows

Code: `src/main/projects/browse.ts:101-114` · key lines: 106, 110, 113

```ts
async function browseDrives(fs: BrowseFs, waitMs: number): Promise<BrowseAnswer> {
  const roots = Array.from({ length: 26 }, (_, index) => `${String.fromCharCode(65 + index)}:\\`)
  const found = await Promise.all(
    roots.map(async (root): Promise<BrowsedFolder | null> => {
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), waitMs)
      })
      const asked = fs.isFolder(root).then(async (there) => (there ? { name: root.slice(0, 2), path: root, hidden: false, gitRepo: await fs.there(`${root}.git`) } : null))
      return Promise.race([asked, late]).finally(() => clearTimeout(timer))
    }),
  )
  return { ok: true, path: DRIVES, parent: null, folders: found.filter((drive) => drive !== null), truncated: false, drives: true }
}
```

- Что делает: спрашивает каждую букву A–Z и отдаёт диски, которые ответили вовремя. Ответ имеет форму обычной папки, поэтому экран показывает его теми же строками.
- Почему здесь: ticket просит, чтобы Up на корне диска открывал список дисков. В Node нет вызова, который их перечисляет.
- Без него: Up на `C:\` неактивен, и на другой диск не попасть.
- Требование: [Что делаем](../issues/525-true-reasons-add-project-health.md#что-делаем)
- Риски и пробелы test-ов: test-ы идут с подставленной платформой и файловой системой. Настоящий Windows с двумя дисками проверяет человек.

## 5. Почему сервис не ответил

Code: `src/main/integrations/proxy.ts:754-769` · key lines: 759, 766, 768

```ts
    const hidden = [...secrets, ...this.keysOfRecord(id)]
    const transport = this.store.get(id)?.transport
    const { syscall, code } = (error instanceof Error ? error : {}) as NodeJS.ErrnoException
    if (transport?.kind === 'stdio' && syscall?.startsWith('spawn') === true) {
      const failed = code === 'ENOENT' ? 'was not found' : `could not be started: ${String(code)}`
      return { kind: 'connection', message: scrubServiceText(`the command "${programName(transport.command)}" ${failed}`, hidden), trouble: 'command' }
    }
    // Without the «MCP error -32000: » the MCP SDK puts before it. Cut while it opened, no call went out on it.
    if (error instanceof sdk.McpError && error.message.endsWith(CUT_MESSAGE)) {
      return opened ? { kind: 'connection', message: CUT_MESSAGE, unanswered: true } : { kind: 'connection', message: 'the connection to the service was cut while it opened' }
    }
    // No answer of the service at all: its host and the code of the system.
    const sent = opened && !neverSent(error)
    const unreachable = transport?.kind === 'http' ? couldNotReach(transport.url, error, sent) : null
    if (unreachable !== null) return { kind: 'connection', message: unreachable, trouble: 'unreachable', ...(sent ? { unanswered: true as const } : {}) }
    const message = scrubServiceText(error instanceof Error ? error.message : String(error), hidden)
```

- Что делает: узнаёт отсутствующую команду и отсутствие связи и вместе с текстом отдаёт вид отказа, `trouble`. В тексте только имя программы или host и код системы.
- Почему здесь: ticket называет `failureOf`. Только здесь ещё есть сама ошибка: дальше идёт готовый текст.
- Без него: человек видит `fetch failed` или `spawn … ENOENT`, а Health check не отличает пропавшую сеть от негодного token-а.
- Требование: [Что делаем](../issues/525-true-reasons-add-project-health.md#что-делаем)
- Риски и пробелы test-ов: на Windows cmd.exe запускается всегда и лишь затем кончается с ошибкой; этот путь проверен подменой spawn, а не на настоящем Windows. Из целой строки в поле Command показано только имя программы (`programName`); у программы с пробелом в имени видно его первое слово, потому что дальше может стоять ключ.

## 6. Совет по причине

Code: `src/main/integrations/health.ts:36-41` · key lines: 36, 40

```ts
  if (trouble === 'unreachable') return { step: `Check the network and the address, then press Test in ${PLACE}.${integration.auth === 'none' ? '' : ' The sign-in is kept.'}`, signIn: false }
  if (trouble === 'command') return { step: `Install the command, or add the Integration again with another one, then press Test in ${PLACE}.`, signIn: false }
  if (trouble === 'access' && token) return { step: `The service does not let this token in: put in another one with "New token…" in ${PLACE}.`, signIn: false }
  const again = `Press Test in ${PLACE} to try again.`
  if (oauth) return { step: `${again} If it goes on, sign in again.`, signIn: true }
  return { step: token ? `${again} If the service refuses the token, "New token…" there takes another one.` : again, signIn: false }
```

- Что делает: выбирает совет по виду отказа. Sign in предлагается, только когда новый вход может помочь.
- Почему здесь: ticket просит совет по статусу. Вид отказа приходит от proxy третьим аргументом; общая схема статуса не менялась, и старая сборка читает её как прежде.
- Без него: при пропавшей сети строка зовёт входить заново или искать новый token, хотя прежний годен.
- Требование: [Что делаем](../issues/525-true-reasons-add-project-health.md#что-делаем)
- Риски и пробелы test-ов: вид отказа живёт в памяти proxy; после перезапуска worfy он появится со следующей попыткой.

## 7. Сначала установить, потом входить

Code: `src/main/first-run/checks.ts:363-369` · key lines: 366, 367

```ts
  if (!claudeSignedIn(account)) {
    // A Terminal Node stands on the Canvas of a Project; without one any terminal does.
    const projects = await deps.projects().catch(() => [])
    const where = projects.length > 0 ? 'in a Terminal Node' : 'in a terminal'
    if ((await terminal).missing) return row('fail', 'not signed in', `First ${INSTALL_CLAUDE}, then run claude ${where} and /login: you sign in yourself`)
    return row('fail', 'not signed in', `Run claude ${where}, then /login: you sign in yourself`, 'claude')
  }
```

- Что делает: без `claude` в терминале первым советует установить Claude Code и не даёт команду, которая не запустится. Пока Project-а нет, говорит о любом терминале.
- Почему здесь: место названо в ticket-е. Запуск `claude --version` у First run один, его ответ читают обе строки.
- Без него: новый пользователь получает команду `claude`, которой у него нет, и совет открыть Terminal Node, который без Project-а открыть негде.
- Требование: [Что делаем](../issues/525-true-reasons-add-project-health.md#что-делаем)
- Риски и пробелы test-ов: где лежит `claude`, решает PATH login shell; установка рядом с ним сюда не попадает.

## 8. Что сознательно не меняли

Что в адресе считается ключом, решает `keysOf` из Ticket-а 523, второго правила нет. Текст каталога, когда сервис не ответил до Add, показывает адрес каталога целиком: ключа в нём нет. Список Project-ов запускает git с прежним окружением worfy.

- Требование: [Готово, когда](../issues/525-true-reasons-add-project-health.md#готово-когда)

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на изменённых test-ах и на всех, которые называют изменённые файлы: exit 0.
- Те же новые test-ы с кодом из main красные; mutant-ы новых правил красные.
- Проверка типов четырёх проектов и eslint изменённых файлов: exit 0.
- Не запускались gate fast, e2e и настоящий Windows.

- Требование: [Готово, когда](../issues/525-true-reasons-add-project-health.md#готово-когда)

## Проверить себя

1. Почему «not a git repository: <путь>» не считается папкой вне git?
Ответ: путь после двоеточия git пишет, когда файл `.git` есть, а репозитория, на который он указывает, нет: это worktree или submodule.
Строки: `src/main/projects/work-tree.ts:17-22`

2. Почему после обрыва связи текст бывает двух видов?
Ответ: запрос, который уже ушёл, сервис мог выполнить; «Could not reach» здесь сказал бы неправду.
Строки: `src/main/integrations/proxy.ts:765-768`

3. Что будет со списком дисков, если сетевой диск не отвечает?
Ответ: через отведённое время его буква выпадет из списка, остальные диски показаны.
Строки: `src/main/projects/browse.ts:105-113`
