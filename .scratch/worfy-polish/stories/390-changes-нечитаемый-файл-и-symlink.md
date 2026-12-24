# Code story — worfy-polish 390: Changes: один нечитаемый файл не прячет остальные, закоммиченный файл не назван «uncommitted»

Kind: pr · Epic: worfy-polish · Ticket: 390 · PR: - · Language: ru

## 1. Что было не так

Три сбоя одного чтения. Закоммиченный файл, записанный заново с тем же текстом, назывался «uncommitted». Один новый файл без права чтения прятал весь список.
Новый symlink на папку выглядел пустым.

- Требование: [Что происходит](../issues/390-changes-один-файл-не-прячет-остальные-и-закоммиченный-не-uncommitted.md#что-происходит)

## 2. Что не закоммичено — по содержимому и режиму

Code: `src/main/changes/scopes.ts:287-292` · key lines: 289, 291

```ts
async function uncommittedPaths(context: ChangesContext): Promise<Set<string>> {
  const head = SHA.test(context.subject.headSha) ? context.subject.headSha : 'HEAD'
  const read = await context.git(context.subject.cwd, ['diff', '--raw', '--numstat', '-z', '--no-renames', '--no-abbrev', head, '--'])
  if (read.code !== 0) throw failed(`git diff ${head}`, read)
  return new Set((await withoutTouched(context, [head], parseDiffList(read.stdout))).map((file) => file.path))
}
```

- Что делает: читает diff против head-а ответа тем же способом, что и список файлов, и отдаёт пути, у которых отличается содержимое или режим.
- Почему здесь: ticket называет `uncommittedPaths` и просит `--numstat`, как у списка файлов (ADR-0110).
- Без него: `--name-only` называет и файл, у которого сменилось только время записи, и комментарий уходит агенту без commit-а.
- Требование: [Что делаем](../issues/390-changes-один-файл-не-прячет-остальные-и-закоммиченный-не-uncommitted.md#что-делаем)
- Риски и пробелы test-ов: смена одного режима проверена на тексте и на двоичном файле; на Windows режим берётся из index.

## 3. Двоичный файл, которого коснулись

Code: `src/main/changes/scopes.ts:242-254` · key lines: 243, 247, 251

```ts
async function withoutTouched(context: ChangesContext, revs: string[], files: ListedFile[]): Promise<ListedFile[]> {
  const asked = files.filter((file) => file.binary && file.status === 'M' && file.newBlob === null && file.path === file.path.normalize('NFC')).map((file) => file.path)
  const same = new Set<string>()
  const chunks = Array.from({ length: Math.ceil(asked.length / TOUCHED_PATHS) }, (_, index) => asked.slice(index * TOUCHED_PATHS, (index + 1) * TOUCHED_PATHS))
  await runPool(chunks, UNTRACKED_AT_ONCE, async (paths) => {
    const read = await context.git(context.subject.cwd, ['diff', '--patch', '--no-renames', ...revs, '--', ...paths])
    if (read.code !== 0) return
    const differ = parsePatch(read.stdout).map((patch) => patch.newPath)
    if (differ.some((path) => path === null || !paths.includes(path))) return
    for (const path of paths) if (!differ.includes(path)) same.add(path)
  })
  return files.filter((file) => !same.has(file.path))
}
```

- Что делает: берёт изменённые двоичные файлы без blob id на стороне рабочего дерева и спрашивает их patch; нет patch-а — файл прежний, и он уходит из списка.
- Почему здесь: ticket просит называть только файлы с другим содержимым, а `--numstat` двоичный файл с новым временем называет всё равно.
- Без него: закоммиченная картинка, записанная заново, осталась бы «uncommitted», а картинка из main — среди файлов Ticket-а.
- Требование: [Что делаем](../issues/390-changes-один-файл-не-прячет-остальные-и-закоммиченный-не-uncommitted.md#что-делаем)
- Риски и пробелы test-ов: сбой git и patch чужого файла оставляют файлы в списке, это держат test-ы. Имя не в NFC не спрашивается: на macOS git искал бы его в NFC и не нашёл, поэтому такой файл остаётся в списке, даже если сменилось только время.

## 4. Новый файл: прочитан или нет

Code: `src/main/changes/scopes.ts:197-204` · key lines: 198, 202

```ts
async function readNewFile(context: ChangesContext, path: string, options: ReadOptions): Promise<NewFile> {
  const link = await linkTarget(context, path)
  if (link !== null) return { additions: linkHunks(link).reduce((sum, hunk) => sum + hunk.lines.length, 0), deletions: 0, link }
  const read = await context.git(context.subject.cwd, ['diff', '--no-index', '--numstat', '-z', ...whitespace(options), '--', '/dev/null', path])
  const [entry] = parseNumstat(read.stdout)
  if (read.code !== 0 && !(read.code === 1 && entry)) throw failed(`git diff --no-index of ${path}`, read)
  return { additions: entry ? entry.additions : 0, deletions: entry ? entry.deletions : 0, link }
}
```

- Что делает: ссылку читает по её цели, файл — через `diff --no-index`; код 1 без записи считает сбоем, а не пустым файлом.
- Почему здесь: ticket называет эту функцию (прежнее имя — `untrackedCounts`): она бросала на коде 128, а код 1 всегда считала отличием.
- Без него: файл, который git не открыл, выглядел бы пустым (`+0`), как symlink на папку раньше.
- Требование: [Что делаем](../issues/390-changes-один-файл-не-прячет-остальные-и-закоммиченный-не-uncommitted.md#что-делаем)
- Риски и пробелы test-ов: код 128 и код 1 подставлены в test-е и проверяются на всех ОС; настоящий файл без права чтения — не на Windows и не от root.

## 5. Цель ссылки

Code: `src/main/changes/scopes.ts:177-182` · key lines: 179, 180

```ts
async function linkTarget(context: ChangesContext, path: string): Promise<Buffer | null> {
  const file = join(context.subject.cwd, path)
  if (!(await lstat(file)).isSymbolicLink()) return null
  const target = await readlink(file, { encoding: 'buffer' })
  return process.platform === 'win32' ? Buffer.from(target.toString('utf8').replaceAll('\\', '/')) : target
}
```

- Что делает: узнаёт ссылку через `lstat` и читает её текст, не открывая то, на что она указывает.
- Почему здесь: ticket просит показать цель так, как её показал бы git после `git add`, и не ходить по ссылке.
- Без него: git искал бы `/null` внутри папки, и ссылка была бы пустой.
- Требование: [Что делаем](../issues/390-changes-один-файл-не-прячет-остальные-и-закоммиченный-не-uncommitted.md#что-делаем)
- Риски и пробелы test-ов: test сравнивает строки, счёт и blob id с ответом самого git после `git add`. На Windows не проверялось: замена `\` на `/` — без test-а.

## 6. Blob id остальных файлов

Code: `src/main/changes/scopes.ts:215-233` · key lines: 221, 222, 225

```ts
async function untrackedBlobs(context: ChangesContext, read: ReadonlyMap<string, NewFile>): Promise<Map<string, string>> {
  const blobs = new Map<string, string>()
  const hashable: string[] = []
  // The names of the objects are as long as the head's: 64 digits in a repository of SHA-256.
  const algorithm = context.subject.headSha.length === 64 ? 'sha256' : 'sha1'
  for (const [path, { link }] of read) {
    if (link === null) hashable.push(path)
    else blobs.set(path, createHash(algorithm).update(`blob ${link.length}\0`).update(link).digest('hex'))
  }
  if (hashable.length === 0) return blobs
  const hashed = await context.git(context.subject.cwd, ['hash-object', '--no-filters', '--stdin-paths'], { input: `${hashable.map(stdinPath).join('\n')}\n` })
  if (hashed.code !== 0) return blobs
  const lines = hashed.stdout.split('\n')
  hashable.forEach((path, index) => {
    const blob = lines[index]?.trim()
    if (blob) blobs.set(path, blob)
  })
  return blobs
}
```

- Что делает: даёт `hash-object` только прочитанные файлы, а id ссылки считает из её цели.
- Почему здесь: ADR-0110 допускает одну форму `hash-object`, со списком путей на stdin; на первом пути, который не открылся, она кончается.
- Без него: один нечитаемый файл или ссылка на папку отнимали бы id у всех новых файлов.
- Требование: [Что делаем](../issues/390-changes-один-файл-не-прячет-остальные-и-закоммиченный-не-uncommitted.md#что-делаем)
- Риски и пробелы test-ов: файл, исчезнувший между двумя чтениями, всё ещё оставит этот ответ без id; следующее чтение их вернёт.

## 7. Что сознательно не меняли

- Файл, который уже в git и стал нечитаемым: `git diff` сам кончается кодом 128, список по-прежнему — ошибка. Ticket говорит о новых файлах.
- Суммы в шапке: файл без счёта в них 0, как двоичный.

## 8. Как проверено

- `node scripts/vitest-electron.mjs` на 20 файлах Changes, комментариев и Review mode — exit 0; новые test-ы с `--repeats 9` — exit 0; на коде main они красные, кроме test-а на смену режима.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 23 mutant-а красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему одного `--numstat` не хватило?
Ответ: для двоичного файла он печатает `-` и тогда, когда сменилось только время. Отличие видно только по patch-у: у прежнего файла он пуст.
Строки: `src/main/changes/scopes.ts:242-254`

### 2. Чем код 1 у нового файла отличается от кода 1 у файла, который исчез?
Ответ: у первого есть запись со счётом, у второго её нет — только сообщение в stderr. Без записи это сбой.
Строки: `src/main/changes/scopes.ts:197-204`

### 3. Почему ссылку нельзя отдать `hash-object`?
Ответ: он откроет то, на что она указывает: id будет чужого файла, а на папке он кончится и оставит без id все пути после неё.
Строки: `src/main/changes/scopes.ts:215-233`
