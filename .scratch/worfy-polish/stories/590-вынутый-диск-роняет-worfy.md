# Code story — worfy-polish 590: Вынутый внешний диск с Project-ом роняет worfy на Mac

Kind: pr · Epic: worfy-polish · Ticket: 590 · PR: - · Language: ru

## 1. Что было не так

Project лежит на внешнем диске, диск выдернули — на Mac обрывался весь процесс worfy со всеми Session-ами. chokidar держит
`fs.watch` на каждом файле, а libuv завершает процесс, когда исчезает диск такого файла. Watch папки это переживает.

- Требование: [Что известно](../issues/590-вынутый-диск-роняет-worfy.md#что-известно)

## 2. За файлом следим через его папку

Code: `src/main/workflow/folder-watch.ts:92-103` · key lines: 93, 96, 99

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
- Почему здесь: ticket требует, чтобы на Mac не было watch на отдельном файле. Через эту функцию проходят все watch-и нового модуля, в том числе за файлом, на который ведёт ссылка, и watch открытого обзора Epic-а.
- Без него: Ticket-ссылка на файл снова открыла бы watch файла, и вынутый диск оборвал бы процесс.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: test вынимает образ диска ExFAT. Настоящий внешний и сетевой диск не проверены.

## 3. Один способ для Ticket-ов и для обзора Epic-а

Code: `src/main/workflow/folder-watch.ts:106-108` · key lines: 106, 107

```ts
export function foldersOnly(options: Omit<LinkSafeWatchOptions, 'fs' | 'linksComeByRename'>, watchPath: NodeWatch = watchFolder): LinkSafeWatch {
  return new LinkSafeWatch({ ...options, fs: { ...nodeWatchFs, watch: watchPath }, linksComeByRename: true })
}
```

- Что делает: берёт готовый `LinkSafeWatch`, один рекурсивный watch плюс watch на цель каждой ссылки, и подменяет в нём способ открыть watch: только папки.
- Почему здесь: `link-safe-watch.ts` давно работает на Windows. Обзор Epic-а звал его и на Mac, поэтому `spec.md`, который сам ссылка на файл, тоже ронял процесс.
- Без него: было бы две копии одной настройки, и вторую легко забыть, как и случилось с обзором.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: для обзора test проверяет, что открыты только папки; диск при открытом обзоре не вынимали.

## 4. Файл прямо в корне Ticket-ов — не Epic

Code: `src/main/workflow/folder-watch.ts:165-172` · key lines: 167, 171

```ts
  const entryChanged = async (path: string): Promise<void> => {
    const kind = await nodeWatchFs.kind(path).catch(() => null)
    const had = kinds.get(path)
    if (kind === null) kinds.delete(path)
    else kinds.set(path, kind)
    // A file that came, changed or went is no change; one in the place of an Epic is.
    if (kind === 'file' ? had !== undefined && had !== 'file' : kind !== null || had !== 'file') watch.changed(path)
  }
```

- Что делает: помнит, что лежало прямо в корне. Файл, который появился, изменился или пропал, чтения не просит. Файл на месте бывшей папки Epic-а просит.
- Почему здесь: рекурсивный watch сообщает обо всём подряд. Ticket просит отбирать события самим и не увеличивать число чтений.
- Без него: лог, который пишется прямо в `.scratch/`, вызывал бы чтение всех Ticket-ов при каждой записи.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: временный файл, созданный в корне и сразу удалённый, стоит одного лишнего чтения.

## 5. В папке git-а важны только ветки

Code: `src/main/workflow/folder-watch.ts:215-222` · key lines: 217, 219, 221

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

## 6. Папку удалили целиком — слышит только верхняя

Code: `src/main/workflow/folder-watch.ts:114-124` · key lines: 120, 120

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

## 7. Минутный взгляд видит и Workflow folder

Code: `src/main/workflow/watch.ts:739-761` · key lines: 743, 744, 748

```ts
  private followFolder(): void {
    const { root, folderLookMs } = this.options
    if (folderLookMs === undefined) return
    const look = async (before: ReadonlyMap<string, string | null>): Promise<void> => {
      const places = [...new Set([root, this.layout?.workflowFolder ?? root])]
      const [found] = await Promise.all([Promise.all(places.map(async (path) => [path, await folderIdentity(path)] as const)), this.lookForMissed()])
      const now = new Map(found)
      if (this.closed) return
      // The Workflow folder is known only since the layout is: one that is gone at its first look went since the read.
      const changed = (path: string): boolean => (before.has(path) ? before.get(path) !== now.get(path) : before.size > 0 && now.get(path) === null)
      // Without a layout yet, the first read is still to come.
      if (this.layout !== null && places.some(changed)) {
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

- Что делает: раз в минуту сравнивает папку Project-а и Workflow folder с теми, что были при прошлом взгляде. Любая изменилась — просит чтение. Заодно ищет потерянные изменения, о них следующий шаг.
- Почему здесь: ticket называет Workflow folder среди мест, которые выбирает человек. В Silent mode она может лежать на вынутом диске, а папка Project-а — на системном.
- Без него: пропажу Workflow folder на Mac больше никто бы не заметил, и после возврата диска Ticket-ы не перечитались бы.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: test переносит папку, а не вынимает диск.

## 8. Событие потерялось — изменение найдёт взгляд

Code: `src/main/workflow/watch.ts:774-784` · key lines: 777, 779, 782

```ts
  private async lookForMissed(): Promise<void> {
    for (const what of ['checkout', 'branches'] as const) {
      const watcher = what === 'checkout' ? this.ticketsWatcher : this.refsWatcher
      const read = watcher instanceof FolderWatch ? this.stampsRead.get(watcher) : undefined
      if (!(watcher instanceof FolderWatch) || read === undefined) continue
      const now = await watcher.stamps()
      // A read that began meanwhile, or is asked for already, has it or will.
      const asked = what === 'checkout' ? this.dirtyCheckout : this.dirtyBranches
      if (now !== read && !asked && this.stampsRead.get(watcher) === read) this.schedule(what)
    }
  }
```

- Что делает: сравнивает время и размер всех Ticket-ов и веток с теми, что были перед последним чтением. Разница без события просит чтение.
- Почему здесь: у macOS один поток событий на процесс, и он пересоздаётся при включении любого watch папки. Событие этого мига не приходит никогда. Замеры «чтений столько же» держатся тем, что отметка снимается перед каждым чтением.
- Без него: Ticket, закрытый в миг открытия другого Project-а, оставался бы на экране открытым до следующей правки.
- Требование: [Что делаем](../issues/590-вынутый-диск-роняет-worfy.md#что-делаем)
- Риски и пробелы test-ов: test глушит `fs.watch` целиком. Настоящая потеря проверена отдельным замером, не test-ом.

## 9. Что сознательно не меняли

Windows и Linux следят как раньше. Cards и `~/.claude` по-прежнему держит chokidar: они на системном диске. Если папку данных
worfy или папку Claude перенесли на внешний диск, его пропажа всё ещё завершит worfy.

## 10. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9 test/contract/unplugged-disk.test.ts`: exit 0. До правки процесс завершался с SIGABRT.
- `node scripts/vitest-electron.mjs --repeats 9 test/contract/folder-watch.test.ts`: exit 0. Одна таблица изменений даёт одинаковое число чтений у папок и у chokidar.
- Замер на настоящем `WorkflowWatcher` с 40 watch-ами, которые включаются рядом: из 160 записей после взгляда не прочитанных ноль.
- Намеренные поломки: в первом круге 12, во втором 18, каждую находит test. Две сначала прошли: одна показала лишнее условие, оно убрано; для второй дописан шаг test-а.
- `types.sh`, eslint по изменённым файлам, `node scripts/check-feature-docs.mjs`: exit 0.

## Проверить себя

### 1. Почему нельзя просто поймать ошибку watch-а файла, когда диск исчез?
Ответ: Ошибки нет: libuv обрывает весь процесс. Поэтому файл не отдают системе вовсе, а следят за его папкой.
Строки: `src/main/workflow/folder-watch.ts:92-103`

### 2. Зачем следить за папкой Project-а, если уже есть рекурсивный watch на `.scratch`?
Ответ: Когда удаляют всю папку, macOS сообщает только о самой верхней, и watch внутри неё молчит.
Строки: `src/main/workflow/folder-watch.ts:114-124`

### 3. Что было бы с Silent Project-ом, если бы минутный взгляд смотрел только на папку Project-а?
Ответ: Workflow folder на вынутом диске пропала бы незаметно, и после возврата её Ticket-ы никто бы не перечитал.
Строки: `src/main/workflow/watch.ts:739-761`
