# Code story — worfy-polish 381: Импорт старого Harness: ссылки, `~/.claude` как symlink и hook через интерпретатор

Kind: pr · Epic: worfy-polish · Ticket: 381 · PR: - · Language: ru

## 1. Что было не так

Перенос старого Harness терял относительные ссылки и после отката, не начинался, когда `~/.claude` сам symlink, и оставлял hook `bash <файл>` без его файла.

- Требование: [Что происходит](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-происходит)

## 2. Ссылка копируется как ссылка

Code: `src/main/harness/migrate/restore.ts:356-359` · key lines: 357

```js
function copyAsIs(from, to) {
  if (lstatSync(from).isSymbolicLink() && !existsSync(from)) symlinkSync(readlinkSync(from), to)
  else cpSync(from, to, { recursive: true, verbatimSymlinks: true })
}
```

- Что делает: ссылку, которая из этого места никуда не ведёт, создаёт заново с тем же текстом; остальное копирует `cpSync`, как раньше.
- Почему здесь: `restore.mjs` работает из папки backup-а без import-ов приложения, поэтому такая же функция есть и в `apply.ts`.
- Без него: проверка по `lstat` пропустила бы ссылку, а `cpSync` упал бы с ENOENT на середине отката.
- Требование: [Что делаем](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-делаем)
- Риски и пробелы test-ов: на Windows ссылка на файл требует Developer Mode; без него эти test-ы пропускаются.

## 3. План тот же, что в форме

Code: `src/main/harness/migrate/apply.ts:363-365` · key lines: 365

```ts
    // The plan the form showed: built from the same spelling of the two homes, the one settings.json and the
    // Profiles name. Its operations hold relative paths; everything is written under the real folders of checkHome().
    const built = buildPlan({ ...options, pluginState })
```

- Что делает: `apply` строит план по тому же написанию пути, что форма; пути операций относительные, и пишет он по настоящей папке.
- Почему здесь: id строк сравниваются с выбором из формы сразу после этого вызова.
- Без него: команды `$HOME/.claude/…` не попадали в настоящую папку, строки hooks исчезали, и Move отвечал «changed since the form was opened».
- Требование: [Что делаем](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-делаем)
- Риски и пробелы test-ов: Profile, в котором написан настоящий путь вместо `~/.claude`, не переписывается; форма его и не показывает.

## 4. Что запускает команда hook-а

Code: `src/main/harness/migrate/hook-command.ts:79-97` · key lines: 84, 91, 96

```ts
export function hookRun(command: string, userHome: string): HookRun {
  const first = splitCommand(command)
  const interpreter = INTERPRETERS.find((each) => each.name.test(first.head.split(/[\\/]/).at(-1) ?? ''))
  if (interpreter === undefined) {
    const target = pathTarget(first.head, userHome)
    return { target, sure: target !== null && inside(userHome, target) !== null && !compound(command) }
  }
  let sure = !compound(command)
  let word = splitCommand(first.rest)
  while (/^[-+]/.test(word.head) && word.head !== '--') {
    if (interpreter.loads?.test(word.head)) sure = false
    if (interpreter.value.test(word.head)) word = splitCommand(word.rest)
    else if (!interpreter.flag.test(word.head)) return { target: null, sure: false }
    word = splitCommand(word.rest)
  }
  if (word.head === '--') word = splitCommand(word.rest)
  const target = pathTarget(word.head, userHome)
  return { target, sure: sure && word.head !== '' && (target !== null || !word.head.includes('$')) }
}
```

- Что делает: находит файл за интерпретатором и его ключами и говорит, всё ли это, что запускает команда. Незнакомый ключ, `-c`, список команд или программа вне домашней папки — «не уверен».
- Почему здесь: файл новый; он отделяет чтение команды от строк формы в `plan.ts`.
- Без него: `bash $HOME/.claude/hooks/session-start.sh` оставался в `settings.json` и падал при каждом срабатывании.
- Требование: [Что делаем](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-делаем)
- Риски и пробелы test-ов: script человека, который сам запускает файл из аргумента, считается только упомянувшим его.

## 5. Неразобранная команда не остаётся без файла

Code: `src/main/harness/migrate/plan.ts:401-403` · key lines: 402

```ts
    // What else the command may run: only a file the move can take matters.
    const named = sure ? [] : removable.filter((rel) => rel !== entry && namesFile(hook.command, rel, claudeHomes, userHome))
    if (file === undefined && named.length === 0) continue
```

- Что делает: для команды, в которой нет уверенности, ищет в тексте файлы, которые перенос может удалить. Такая строка предлагает только «Keep».
- Почему здесь: `plan.ts` назван в «Где в коде»; отказ в `apply.ts` уже был и читает эти же файлы.
- Без него: `env bash <файл>` молча терял бы свой файл.
- Требование: [Что делаем](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-делаем)
- Риски и пробелы test-ов: имя, собранное из переменных самой команды, в тексте не найти.

## 6. Что сознательно не меняли

- `under`, `within` и `refuseLinks`: защита от записи за две папки та же.
- Формат `manifest.json`: в старом backup-е лежит свой `restore.mjs`.
- Gate registry, которая сама относительная ссылка, переезжает той же строкой и на новом месте никуда не ведёт; это вне тикета и названо в «Итог».

## 7. Как проверено

- Три новых файла test-ов с `--repeats 9` — exit 0; 22 test-а красные на прежнем коде. Все test-ы переноса и их соседи — exit 0.
- 35 mutant-ов красные. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему мало заменить `existsSync` на `lstat`?
Ответ: `cpSync` на ссылке, которая никуда не ведёт, падает с ENOENT, и откат остановился бы на середине.
Строки: `src/main/harness/migrate/restore.ts:356-359`

### 2. Команда `~/bin/mine.sh ~/.claude/hooks/stop.sh`: что с ней станет?
Ответ: ничего. Это один script человека без списка команд, поэтому путь считается его аргументом, и отказа нет.
Строки: `src/main/harness/migrate/hook-command.ts:79-97`

### 3. Почему план строится по пути из настроек, а не по настоящему?
Ответ: `settings.json` называет `~/.claude`, и только так строки совпадают со строками формы; записи идут по настоящей папке.
Строки: `src/main/harness/migrate/apply.ts:363-365`
