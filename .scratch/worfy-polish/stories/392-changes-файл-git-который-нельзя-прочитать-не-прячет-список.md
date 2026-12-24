# Code story — worfy-polish 392: Changes: изменённый файл, который нельзя прочитать, не прячет весь список

Kind: pr · Epic: worfy-polish · Ticket: 392 · PR: - · Language: ru

## 1. Что было не так

Один изменённый файл, который git отслеживает и не может открыть, обрывал `git diff --numstat` кодом 128. Вместо файлов Ticket-а человек видел ошибку.

- Требование: [Что происходит](../issues/392-changes-файл-git-который-нельзя-прочитать-не-прячет-список.md#что-происходит)

## 2. Что случилось: имена и проверка файлов

Code: `src/main/changes/scopes.ts:278-292` · key lines: 283, 285, 292

```ts
async function workTreeDiff(context: ChangesContext, revs: string[], renames: '-M' | '--no-renames', options: ReadOptions = {}): Promise<ListedFile[]> {
  const diff = (what: string[], files: ListedFile[] = []): Promise<GitRead> =>
    context.git(context.subject.cwd, ['diff', ...what, '-z', renames, '--no-abbrev', ...revs, '--', ...files.flatMap((file) => (file.oldPath === null ? [file.path] : [file.oldPath, file.path]))])
  const counts = ['--raw', '--numstat', ...whitespace(options)]
  const read = await diff(counts)
  if (read.code === 0) return withoutTouched(context, revs, parseDiffList(read.stdout))
  // Stopped at a limit, or never started: a second run would be no better.
  const names = read.code === null ? null : await diff(['--raw'])
  if (names?.code !== 0) throw failed('git diff', read)
  const all = parseRawList(names.stdout)
  const closed = new Set<string>()
  await runPool(all, UNTRACKED_AT_ONCE, async (file) => {
    if (file.status !== 'D' && (await unreadable(context, file.path))) closed.add(file.path)
  })
  if (closed.size === 0) throw failed('git diff', read)
```

- Что делает: при коде 0 всё как раньше, один запуск git. При сбое читает имена одним `--raw`, пробует открыть каждый файл и, если открылись все, отдаёт прежнюю ошибку.
- Почему здесь: ticket просит не добавлять запусков git обычному чтению и оставить другой сбой ошибкой. Через эту функцию идут и список, и «uncommitted».
- Без него: один такой файл прячет весь список в All changes, Uncommitted и Compare against.
- Требование: [Что делаем](../issues/392-changes-файл-git-который-нельзя-прочитать-не-прячет-список.md#что-делаем)
- Риски и пробелы test-ов: на Windows файл, занятый другой программой, не проверен; test на другой сбой git идёт и там.

## 3. Остальные файлы считаются по путям

Code: `src/main/changes/scopes.ts:293-304` · key lines: 294, 298, 302

```ts
  // A path given to git stands for all under it too: a file whose name is now the folder of a closed one is not asked for.
  const blocked = new Set(all.filter((file) => [file.path, file.oldPath].some((path) => path !== null && [...closed].some((each) => each === path || each.startsWith(`${path}/`)))))
  const counted = new Map<string, ListedFile>()
  await runPool(chunksOf(all.filter((file) => !blocked.has(file))), UNTRACKED_AT_ONCE, async (files) => {
    const part = await diff(counts, files)
    if (part.code !== 0) throw failed('git diff', part)
    for (const file of parseDiffList(part.stdout)) counted.set(file.path, file)
  })
  // Of a file git was asked for and did not name only the stat changed, unless its name is not in NFC (see withoutTouched).
  const listed = all.flatMap((file) => (blocked.has(file) ? file : (counted.get(file.path) ?? (file.path === file.path.normalize('NFC') ? [] : file))))
  return withoutTouched(context, revs, listed)
}
```

- Что делает: спрашивает счёт читаемых файлов, до 50 на запуск, и собирает список: у непрочитанных счёт неизвестен, у кого сменилось только время — строки нет.
- Почему здесь: ticket требует верный счёт у остальных файлов. Предел в 50 путей — тот же, что у 390, из-за длины командной строки Windows.
- Без него: известны были бы только имена, без строк.
- Требование: [Что делаем](../issues/392-changes-файл-git-который-нельзя-прочитать-не-прячет-список.md#что-делаем)
- Риски и пробелы test-ов: имя в NFD на macOS остаётся без счёта, как в 390. Повторный сбой git — ошибка, это держит test со сломанным объектом.

## 4. Открывается ли файл

Code: `src/main/changes/scopes.ts:259-269` · key lines: 263, 267

```ts
async function unreadable(context: ChangesContext, path: string): Promise<boolean> {
  const file = join(context.subject.cwd, path)
  try {
    // Only a file is opened: git reads a link by its target, and opening a pipe would wait for its writer.
    if ((await lstat(file)).isFile()) await (await open(file, 'r')).close()
    return false
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code !== 'ENOENT' && code !== 'ENOTDIR'
  }
}
```

- Что делает: открывает обычный файл на чтение и сразу закрывает. Исчезнувший файл непрочитанным не считается: git назовёт его удалённым.
- Почему здесь: слова git бывают на языке человека; причину решает сам файл.
- Без него: пришлось бы узнавать сбой по английскому тексту.
- Требование: [Что делаем](../issues/392-changes-файл-git-который-нельзя-прочитать-не-прячет-список.md#что-делаем)
- Риски и пробелы test-ов: ссылка на закрытый файл, файл вне index и исчезнувший файл проверены; pipe — нет.

## 5. Что сознательно не меняли

- Commit и ветка, не взятая ни в один worktree: рабочее дерево там не читается.
- Открытие одного файла: `changes.file` и раньше отдавал причину от git.
- Суммы в шапке: файл без счёта в них 0, как в 390.

## 6. Как проверено

- `node scripts/vitest-electron.mjs` на всех test-ах Changes — exit 0; изменённый блок с `--repeats 9` — exit 0; на прежнем коде 7 новых test-ов красные.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 18 mutant-ов красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему имена читаются отдельным запуском, а не берутся из первого вывода?
Ответ: код 0 у `--raw` доказывает, что список полный. Из оборванного вывода это пришлось бы угадывать.
Строки: `src/main/changes/scopes.ts:285-287`

### 2. Почему прежний файл, на месте которого теперь папка с нечитаемым файлом, остаётся без счёта?
Ответ: путь для git значит и всё, что под ним. Запрос этого имени снова наткнулся бы на закрытый файл.
Строки: `src/main/changes/scopes.ts:293-294`

### 3. Что будет, если сломан и объект git, и файл нельзя прочитать?
Ответ: чтение по путям снова кончится ошибкой, и она станет ответом: неполный список за полный не выдаётся.
Строки: `src/main/changes/scopes.ts:297-298`
