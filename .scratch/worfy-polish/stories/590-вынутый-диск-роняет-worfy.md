# Code story — worfy-polish 590: Вынутый внешний диск с Project-ом роняет worfy на Mac

Kind: pr · Epic: worfy-polish · Ticket: 590 · PR: - · Language: ru

## 1. Что было не так

Project лежит на внешнем диске, диск выдернули — на Mac обрывался весь процесс worfy со всеми Session-ами. chokidar держит
`fs.watch` на каждом файле, а libuv завершает процесс, когда исчезает диск такого файла. Watch папки это переживает.

- Требование: [Что известно](../issues/590-вынутый-диск-роняет-worfy.md#что-известно)

## 2. За файлом следим через его папку

Code: `src/main/workflow/folder-watch.ts:79-90` · key lines: 80, 83, 86

```ts
export const watchFolder: NodeWatch = (path, recursive, onEvent, onError) => {
  if (statSync(path).isDirectory()) return watchWithNode(path, recursive, onEvent, onError)
  const file = basename(path)
  return watchWithNode(
    dirname(path),
    false,
    (name, event) => {
      if (name === null || name === file) onEvent(name, event)
    },
    onError,
  )
}
```

- Что делает: папку отдаёт системе как есть. Для файла открывает watch его папки и пропускает только события с именем этого файла.
- Почему здесь: ticket требует, чтобы на Mac не было watch на отдельном файле. Через эту функцию проходят все watch-и нового модуля, в том числе за файлом, на который ведёт ссылка.
- Без него: Ticket-ссылка на файл снова открыла бы watch файла, и вынутый диск оборвал бы процесс.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: test вынимает образ диска ExFAT. Настоящий внешний и сетевой диск не проверены.

## 3. Корень Ticket-ов: один watch вместо сотен

Code: `src/main/workflow/folder-watch.ts:119-137` · key lines: 121, 122, 128, 131

```ts
  const entryChanged = async (path: string): Promise<void> => {
    const kind = await nodeWatchFs.kind(path).catch(() => null)
    if (kind === 'file') files.add(path)
    else if (!files.delete(path) || kind !== null) watch.changed(path)
  }
  const links = new LinkSafeWatch({
    root,
    allowed: [root],
    paths: nativePath,
    fs: { ...nodeWatchFs, watch: watchFolder },
    enter: cares,
    wanted: cares,
    linksComeByRename: true,
    onChange: (path) => {
      if (underRoot(path)) void entryChanged(path)
      else watch.changed(path)
    },
    onError: (error) => watch.failed(error),
  })
```

- Что делает: следит за корнем Ticket-ов целиком и за папками, куда ведут ссылки. Файл прямо в корне отсеивает: Epic-ом бывает только папка.
- Почему здесь: `link-safe-watch.ts` уже умел один рекурсивный watch и ссылки, на Windows он работает давно. Ticket просит отбирать события папки самим и не увеличивать число чтений.
- Без него: лог, который пишется прямо в `.scratch/`, вызывал бы чтение всех Ticket-ов при каждой записи.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: правка Ticket-а в миг, когда система пересоздаёт поток событий, видна только со следующим изменением. Test-а на это нет.

## 4. В папке git-а важны только ветки

Code: `src/main/workflow/folder-watch.ts:161-168` · key lines: 163, 165, 167

```ts
function isRef(path: string, event?: WatchEvent): boolean {
  const [top, second, third, ...deeper] = path.split(sep)
  if (top === 'packed-refs') return second === undefined
  // git writes `<ref>.lock` and renames it; no ref has such a name.
  if (top === 'refs') return (second === 'heads' || second === 'remotes') && !path.endsWith('.lock')
  // Index and logs of a worktree change on every git call.
  return top === 'worktrees' && (third === undefined ? event !== 'change' : third === 'HEAD' && deeper.length === 0)
}
```

- Что делает: из событий папки git-а оставляет ветки, `packed-refs`, появление worktree-а и его HEAD.
- Почему здесь: прежний фильтр chokidar пропускал то же самое. Папка сообщает обо всём, поэтому отбор теперь свой.
- Без него: каждый `git add` в worktree-е вызывал бы чтение веток.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: пробелов не найдено; двенадцать действий git прогнаны на обоих способах слежения.

## 5. Папку удалили целиком — слышит только верхняя

Code: `src/main/workflow/folder-watch.ts:96-106` · key lines: 102, 102

```ts
function watchPlace(path: string, inside: string, onEvent: () => void, onError: (error: unknown) => void, watchPath: NodeWatch = watchFolder): { close: () => void } {
  const own = ownName(path)
  return watchPath(
    path,
    false,
    (name, event) => {
      if (name === null || name === own || (name === inside && event !== 'change')) onEvent()
    },
    onError,
  )
}
```

- Что делает: сообщает, что пропала или вернулась сама папка либо один названный элемент в ней. Остальное содержимое не интересует.
- Почему здесь: замер показал, что после удаления Project-а watch-и его `.scratch` и `.git` молчат: macOS сообщает о самой верхней папке. chokidar узнавал об этом от watch-ей на файлах.
- Без него: удалённый Project оставался бы на экране до минутного взгляда.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: удаление папки над Project-ом находит только минутный взгляд.

## 6. Минутный взгляд видит и Workflow folder

Code: `src/main/workflow/watch.ts:735-754` · key lines: 739, 743, 748

```ts
  private followFolder(): void {
    const { root, folderLookMs } = this.options
    if (folderLookMs === undefined) return
    const look = async (before: ReadonlyMap<string, string | null>): Promise<void> => {
      const places = [...new Set([root, this.layout?.workflowFolder ?? root])]
      const now = new Map(await Promise.all(places.map(async (path) => [path, await folderIdentity(path)] as const)))
      if (this.closed) return
      // Without a layout yet, the first read is still to come.
      if (this.layout !== null && places.some((path) => before.has(path) && before.get(path) !== now.get(path))) {
        if (!this.layout.failed) {
          // The branches too: what is read from a commit is not read again for a change of the folder alone.
          this.schedule('checkout')
          this.schedule('branches')
        } else if (now.get(root) !== null) this.retryFailedLayout()
      }
      this.folderTimer = setTimeout(() => void look(now), folderLookMs)
      this.folderTimer.unref?.()
    }
    void look(new Map())
  }
```

- Что делает: раз в минуту сравнивает папку Project-а и Workflow folder с теми, что были при прошлом взгляде. Любая изменилась — просит чтение.
- Почему здесь: ticket называет Workflow folder среди мест, которые выбирает человек. В Silent mode она может лежать на вынутом диске, а папка Project-а — на системном.
- Без него: пропажу Workflow folder на Mac больше никто бы не заметил, и после возврата диска Ticket-ы не перечитались бы.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: test переносит папку, а не вынимает диск.

## 7. Что сознательно не меняли

Windows и Linux следят как раньше. Cards и `~/.claude` по-прежнему держит chokidar: они на системном диске. Если папку данных
worfy или папку Claude перенесли на внешний диск, его пропажа всё ещё завершит worfy.

## 8. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9 test/contract/unplugged-disk.test.ts`: exit 0. До правки процесс завершался с SIGABRT.
- `node scripts/vitest-electron.mjs --repeats 9 test/contract/folder-watch.test.ts`: exit 0. Одна таблица изменений даёт одинаковое число чтений у папок и у chokidar.
- Двенадцать намеренных поломок: одиннадцать нашли test-ы. Двенадцатая показала лишнее условие, оно убрано.
- `types.sh`, eslint по изменённым файлам, `node scripts/check-feature-docs.mjs`: exit 0.

## Проверить себя

### 1. Почему нельзя просто поймать ошибку watch-а файла, когда диск исчез?
Ответ: Ошибки нет: libuv обрывает весь процесс. Поэтому файл не отдают системе вовсе, а следят за его папкой.
Строки: `src/main/workflow/folder-watch.ts:79-90`

### 2. Зачем следить за папкой Project-а, если уже есть рекурсивный watch на `.scratch`?
Ответ: Когда удаляют всю папку, macOS сообщает только о самой верхней, и watch внутри неё молчит.
Строки: `src/main/workflow/folder-watch.ts:96-106`

### 3. Что было бы с Silent Project-ом, если бы минутный взгляд смотрел только на папку Project-а?
Ответ: Workflow folder на вынутом диске пропала бы незаметно, и после возврата её Ticket-ы никто бы не перечитал.
Строки: `src/main/workflow/watch.ts:735-754`
