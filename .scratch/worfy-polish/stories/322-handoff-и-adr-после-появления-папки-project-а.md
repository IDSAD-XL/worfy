# Code story — worfy-polish 322: HANDOFF и ADR открываются сами, когда папка Project-а появилась после старта worfy

Kind: pr · Epic: worfy-polish · Ticket: 322 · PR: - · Language: ru

## 1. Что было не так

Папки Project-а нет, `fs.watch` отвечает `ENOENT`, и `DocsWatcher.start` падал. `DocsHub` забывал Project вместе с
подписчиками, поэтому после появления папки документы никто не открывал. Открывали документы снова только смена списка
Project-ов или view.

- Требование: [Что происходит](../issues/322-handoff-и-adr-после-появления-папки-project-а.md#что-происходит)

## 2. Watcher документов переживает отсутствие папки

Code: `src/main/docs/watch.ts:647-655` · key lines: 650, 651, 653

```ts
      try {
        watcher.watch()
      } catch (error) {
        if (!notThere(error)) throw error
        watcher.docs = { handoff: null, adrs: [], readError: `the folder ${watcher.options.root} is not there` }
        watcher.unread = true
        watcher.absent = true
        return watcher
      }
```

- Что делает: если папки нет, watcher стартует без watch, без timer-а и без чтения. `unread` не даёт принять это за «HANDOFF.md нет».
- Почему здесь: `DocsWatcher.start` назван в «Где в коде».
- Без него: подписчики терялись бы при каждом старте без папки, и отдавать документы после её появления было бы некому.
- Требование: [Что происходит](../issues/322-handoff-и-adr-после-появления-папки-project-а.md#что-происходит)
- Риски и пробелы test-ов: прочие ошибки `fs.watch` (нет доступа, кончились handle-ы) по-прежнему роняют старт.

## 3. WorkflowWatcher один раз говорит, что папки на месте

Code: `src/main/workflow/watch.ts:760-770` · key lines: 762, 764, 768, 769

```ts
  private async checkFolder(): Promise<void> {
    const refs = this.refs
    const found = await Promise.all(this.folders().map(folderIdentity))
    if (this.closed || this.refs !== refs) return
    if (found.includes(null)) return this.awaitFolder()
    if (refs !== null && found.at(-1) !== refs.id) return this.rewatchRefs()
    if (this.folderFound === null || this.awaitingFolder) return
    const say = this.folderFound
    this.folderFound = null
    projectFolderFound(this.options.root, say)
  }
```

- Что делает: после чтения смотрит на папку Project-а, Workflow folder и папку git. Чего-то нет — ищет (`awaitFolder`). Всё на месте и об этом ещё не сказано — говорит слушателям `there` или `back`.
- Почему здесь: Ticket просит узнавать о папке от `WorkflowWatcher` и второго поиска по времени не заводить.
- Без него: документам понадобился бы собственный поиск каждые 2 с.
- Требование: [Что делаем](../issues/322-handoff-и-adr-после-появления-папки-project-а.md#что-делаем)
- Риски и пробелы test-ов: об исчезновении папки worfy узнаёт на ближайшем чтении, как и в 312. Папка, которая пропала и вернулась между двумя чтениями, находкой не считается: такой случай видит сам watch документов.

## 4. Документы открываются заново там, где они лежат теперь

Code: `src/main/ipc/docs.ts:196-209` · key lines: 199, 200, 204, 206, 207

```ts
async function followFolder(root: string, found: FolderFound): Promise<void> {
  const layouts = projectLayouts()
  // The layout kept from before says that the folder is not there.
  if (found === 'back') layouts.forget(root)
  const open = projectStore().list().filter(({ id, path }) => resolve(path) === root && docsHub.projects.includes(id))
  for (const { id, path } of open) {
    if (found === 'there') {
      if ((await layouts.get(path)).failed) layouts.forget(path)
      else if (!(await docsHub.absent(id))) continue
    }
    const watchAgain = await docsHub.hold(id)
    await watchAgain(await docsSource(path).catch(() => undefined))
  }
}
```

- Что делает: сбрасывает layout, запомненный без папки, закрывает прежний watch (`hold`) и открывает новый по свежему `docsSource`. На `there` трогает только документы, открытые раньше папки.
- Почему здесь: `src/main/ipc/docs.ts` назван в «Где в коде»; `hold` уже умел закрыть watch, сохранить подписчиков и открыть его в другом месте.
- Без него: в Silent mode документы читались бы из Project root: пока папки не было, режим был неизвестен, а ответ держится в cache 30 с.
- Требование: [Что делаем](../issues/322-handoff-и-adr-после-появления-папки-project-а.md#что-делаем)
- Риски и пробелы test-ов: если `docsSource` не ответил, документы открываются на прежнем месте. Project, документы которого никто не открыл, пропускается.

## 5. Topic-и Mind map переходят к новому watcher-у

Code: `src/main/docs/watch.ts:768-774` · key lines: 771, 772

```ts
  takeTopics(before: DocsWatcher): void {
    if (this.options.productDir === undefined) return
    for (const [name, { last }] of before.topics) {
      this.topicReads(name).last ??= last
      if (!this.absent) this.scheduleTopic(name)
    }
  }
```

- Что делает: новый watcher знает те же topic-и и то, что о них сообщалось последним, и читает каждый снова.
- Почему здесь: в Ticket-е этого нет. Документы и Mind map делит один watch, и он теперь закрывается при возвращении папки.
- Без него: открытая Mind map осталась бы пустой до следующей правки её файлов.
- Требование: [Готово, когда](../issues/322-handoff-и-adr-после-появления-папки-project-а.md#готово-когда)
- Риски и пробелы test-ов: гонка с прежним watch-ем на Windows отдельным test-ом не воспроизведена; test показывает Mind map, спрошенную без папки.

## 6. Что сознательно не меняли

- Прежний поиск корня в самом `DocsWatcher` (`waitForRoot`): он работает, когда Windows сообщает, что корень пропал под watch-ем.
- Расписание повторов: 2 с для пропавшей папки, 10, 30, 60 с и дальше каждые 5 минут для режима.
- `stopRefsRetry()` в `awaitFolder` и `refsRetries = 0` в `watchRefs`: обе строки нужны, добавлены только test-ы.

## 7. Как проверено

- `test/contract/docs-folder-later.test.ts`: каналы `docs.*` и настоящий `WorkflowWatcher` рядом, Full mode, Silent mode и без Harness-а. На прежнем коде 15 из 16 test-ов первой версии красные, exit 1; на новом коде exit 0, с `--repeats 9` тоже.
- `test/contract/project-folder-later.test.ts`: два новых test-а на паузы, каждый красный без своей строки.
- 22 mutant-а, все красные. Три сначала выжили: сообщение на каждом чтении, чтение по новой метке без папки, `absent` без Harness-а. Test-ы дополнены.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Настоящий диск не проверялся.

## Проверить себя

### 1. Почему при возвращении папки watch документов открывается через `docsSource`, а не на прежнем месте?
Ответ: пока папки не было, режим был неизвестен, и место взято из запасного Full mode. В Silent mode документы лежат в Workflow folder.
Строки: `src/main/ipc/docs.ts:196-209`

### 2. Зачем нужен `there`, если папка никуда не пропадала?
Ответ: документы могли открыться до появления папки, а `WorkflowWatcher` стартовать после. Для него папка была всегда, и `back` он не скажет.
Строки: `src/main/ipc/docs.ts:196-209`

### 3. Папки нет, и документы не прочитаны. Почему HANDOFF Node не прячется?
Ответ: watcher помечен `unread`: это «не прочитано», а не «файла нет», и такое состояние слушателям не уходит.
Строки: `src/main/docs/watch.ts:647-655`
