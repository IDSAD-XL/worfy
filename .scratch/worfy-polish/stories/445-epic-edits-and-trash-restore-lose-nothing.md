# Code story — worfy-polish 445: Правки Epic-а и Restore из Trash ничего не теряют

Kind: pr · Epic: worfy-polish · Ticket: 445 · PR: - · Language: ru

## 1. Что было не так

Restore стирал запись Trash сразу, а `layout.json` писался через 250 мс или позже: crash в этот промежуток оставлял заметку без единой копии. Правка раздела
в файле не в UTF-8 уходила в docs PR с испорченным остальным текстом. «Save» стирал правку, если main возвращался к прежней версии файла. Сообщение, убранное
из очереди Orchestrator-а, больше нельзя было отправить.

- Требование: [Что происходит и что делаем](../issues/445-epic-edits-and-trash-restore-lose-nothing.md#что-происходит-и-что-делаем)

## 2. Layout пишется до того, как изменение принято

Code: `src/main/layout/store.ts:446-462` · key lines: 449, 451, 458

```ts
    if (options.saveFirst === true) {
      try {
        // No later write tries again, as after a failed flush: a file busy for a moment on Windows is waited out here.
        this.write(this.file(projectId), next, (from, to) => moveWhenFree(from, to))
      } catch (error) {
        throw new Error(`The Canvas could not be saved, so nothing was changed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
    }
    entry.layout = next
    entry.revision += 1
    if (options.saveFirst === true) {
      LayoutStore.stopTimers(entry)
      entry.dirty = false
    } else {
      entry.dirty = true
      this.schedule(projectId, entry)
    }
```

- Что делает: с `saveFirst` сначала пишет файл. Запись не удалась — `apply` бросает ошибку с причиной, а Layout в памяти, revision и слушатели не тронуты.
- Почему здесь: ticket требует удалять запись Trash только после записи Layout. Ошибка до изменения не требует отката, который увидели бы окна.
- Без него: `flush` пишет ошибку только в console, и Restore не узнал бы, что Node на диске нет.
- Требование: [Что происходит и что делаем](../issues/445-epic-edits-and-trash-restore-lose-nothing.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: каждый Restore пишет файл сразу. Занятый на Windows `layout.json` он ждёт до пяти раз по 100 мс в main process, потом отказывает; ожидание проверено с подменённой платформой, не на Windows.

## 3. Restore узнаёт файл, который уже вернул прошлый Restore

Code: `src/main/layout/trash.ts:354-360` · key lines: 357, 358

```ts
    const bring = (name: string, to: string): 'away' | 'taken' | 'free' => {
      const place = placeOf(to, this.deps.dataDirOf(projectId))
      const from = join(dir, name)
      if (place === 'taken' && placeOf(from, this.deps.dataDirOf(projectId)) === 'free') return 'free'
      back.push({ from, to })
      return place
    }
```

- Что делает: файл уже на месте, а в записи его нет — перенос не нужен. Файл есть и там и там — отказ.
- Почему здесь: файлы Card и картинки возвращаются раньше Layout, и crash между ними оставляет запись без файлов.
- Без него: после такого crash-а Restore отказывает: «A Card with id … exists again; delete it before restoring», а Node, который можно удалить, нет.
- Требование: [Что происходит и что делаем](../issues/445-epic-edits-and-trash-restore-lose-nothing.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test копирует папку данных в моменты до записи Layout, после неё и перед удалением записи. Момент между переносом папки Card и её данных отдельно не снят. Очистка при старте (`trashedNodes`) щадит картинку, только если в записи нет её копии: вторую копию она удаляет, как обещает отказ.

## 4. Порядок Restore

Code: `src/main/layout/trash.ts:376-389` · key lines: 383, 385, 388

```ts
    const done: { from: string; to: string }[] = []
    try {
      for (const move of back) {
        mkdirSync(join(move.to, '..'), { recursive: true })
        this.move(move.from, move.to)
        done.push(move)
      }
      this.deps.layout.apply(projectId, { op: 'create', node }, screen, { saveFirst: true })
    } catch (error) {
      for (const { from, to } of done.reverse()) this.move(to, from)
      throw error
    }
    this.fs.removeTree(dir)
    return summaryOf(label, entry)
```

- Что делает: файлы на место, Node в `layout.json`, и только потом удаление записи. Отказ возвращает файлы в запись.
- Почему здесь: `trash.ts` назван в ticket-е; порядок задан его пунктом 1.
- Без него: запись исчезает раньше, чем Node попал на диск.
- Требование: [Что происходит и что делаем](../issues/445-epic-edits-and-trash-restore-lose-nothing.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: crash перед удалением записи оставляет Node на Canvas и запись в Trash; второй Restore отказан. Запись Card или картинки, чьи файлы уже вернулись, он при этом убирает; запись заметки уйдёт через три дня.

## 5. Файл прочитан с потерей, если его текст не даёт тот же blob

Code: `src/main/ipc/epic.ts:340-340` · key lines: 340

```ts
export const isWhole = (text: string, blob: string): boolean => blobId(text, blob) === blob
```

- Что делает: считает git blob от прочитанного текста и сравнивает с blob-ом main. Байты не UTF-8 стали U+FFFD, и blob другой.
- Почему здесь: ticket называет `main-ref.ts`, но blob известен в `mainFiles`, и правка в `main-ref.ts` не понадобилась. Поиск U+FFFD не подходит: исправный файл может содержать этот символ.
- Без него: Full mode не отличает испорченный текст от целого.
- Требование: [Что происходит и что делаем](../issues/445-epic-edits-and-trash-restore-lose-nothing.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test-ы на Latin-1, BOM, CRLF и настоящий U+FFFD. Файл в UTF-16 содержит NUL и отказан раньше как не текст.

## 6. Причина read only, но Undo остаётся

Code: `src/main/ipc/epic.ts:368-376` · key lines: 368, 372, 373

```ts
  const reason = readOnly ?? (main !== null && !main.utf8 ? NOT_UTF8 : null)
  if (edit !== null && edit.text !== main?.text) {
    return {
      text: edit.text,
      version: readOnly === null ? { kind: 'main', blob: edit.base, edit: editMark(edit) } : null,
      readOnly: reason,
      pending: main === null ? { base: edit.base, main: null, gone: true } : { base: edit.base, main: edit.base === main.blob ? null : { text: main.text, blob: main.blob } },
    }
  }
```

- Что делает: отдаёт причину, а версию оставляет, чтобы Undo убрал правку, сохранённую прежней версией worfy. Саму правку отказывает `editFull`.
- Почему здесь: через эту функцию идут и чтение, и ответы на правку, Undo и Discard.
- Без него: файл выглядит доступным для правки или испорченную правку нечем убрать.
- Требование: [Что происходит и что делаем](../issues/445-epic-edits-and-trash-restore-lose-nothing.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Undo хранит десять правок файла. Более длинную цепочку убирает Discard edit; он показан и для файла не в UTF-8.

## 7. Испорченная правка не уходит в Save

Code: `src/main/ipc/epic-edit.ts:296-306` · key lines: 297, 301, 305

```ts
  const current = open.filter((edit) => !moved.has(edit))
  const whole = (edit: StoredEdit): boolean => mains.get(edit.repoPath)?.utf8 === true
  return {
    save: {
      main: { ref: ref.ref, sha: ref.sha, fetchBranch: ref.fetchBranch },
      edits: current.filter(whole).map((edit) => ({ path: edit.repoPath, base: edit.base, text: edit.text })),
      conflicts: open.filter((edit) => moved.has(edit)).map((edit) => ({ path: edit.repoPath, base: edit.base, main: mains.get(edit.repoPath)?.blob ?? null })),
    },
    dropped: state.edits.filter(carried).map((edit) => edit.repoPath),
    notUtf8: current.filter((edit) => !whole(edit)).map((edit) => edit.repoPath),
  }
```

- Что делает: в сообщение идут только правки целых файлов. Остальные возвращаются отдельным списком, и обзор их называет.
- Почему здесь: `toSave` собирает всё, что получает Orchestrator.
- Без него: Orchestrator запишет текст с U+FFFD, и сверка `git hash-object` совпадёт, потому что blob посчитан от того же текста.
- Требование: [Что происходит и что делаем](../issues/445-epic-edits-and-trash-restore-lose-nothing.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правка, испорченная раньше и уже отправленная, здесь не отзывается.

## 8. Последнее появление версии

Code: `src/main/ipc/epic-edit.ts:215-222` · key lines: 219, 221

```ts
  const hadSince = (edit: StoredEdit): boolean => {
    const changes = history.get(edit.repoPath) ?? []
    // The last time main had it: main may have come back to an earlier version (a docs PR reverted), and what it had
    // between the two is no merge of an edit made after.
    const since = changes.findLastIndex((change) => change.after === edit.base)
    const blob = blobId(edit.text, edit.base)
    return since !== -1 && changes.slice(since + 1).some((change) => change.after === blob)
  }
```

- Что делает: ищет текст правки только среди версий main после последнего появления той, на которой правка сделана.
- Почему здесь: ticket называет `findIndex` в этом месте.
- Без него: в истории B → X → B → Y правка X, сделанная на второй B, считается влитой и стирается.
- Требование: [Что происходит и что делаем](../issues/445-epic-edits-and-trash-restore-lose-nothing.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правка, сделанная до отката и не убранная раньше, теперь останется конфликтом. Она не теряется, но убирать её человеку.

## 9. Повтор только по слову человека

Code: `src/main/product/save-signal.ts:462-466` · key lines: 462, 463

```ts
      if (ask.again !== true && this.sentEdits.get(projectId) === print) return { kind: 'already', files, conflicts }
      if (await this.deps.unattended(projectId)) return { kind: 'autopilot', files, conflicts }
      await this.deps.send(projectId, overviewSaveMessage(save))
      this.sentEdits.set(projectId, print)
      return { kind: 'sent', files, conflicts }
```

- Что делает: те же правки отвечают `already`, пока вызов не скажет `again`. Проверка Autopilot-а стоит после, поэтому повтор ей подчиняется.
- Почему здесь: отпечаток отправленного живёт в `SaveSignal`; `product_save` получил тот же параметр.
- Без него: убранное из очереди сообщение не отправить до перезапуска.
- Требование: [Что происходит и что делаем](../issues/445-epic-edits-and-trash-restore-lose-nothing.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: worfy не знает, что сообщение убрали из очереди, поэтому первый ответ всегда `already`. Повтор при живом первом сообщении даст два.

## 10. Как проверено

- Новые test-ы до исправления: 14 из 15 красные; пятнадцатый проверяет, что BOM и CRLF по-прежнему целы.
- Шесть изменённых файлов test-ов с `--repeats 9` — exit 0; ещё 28 файлов соседних модулей — exit 0.
- 17 mutant-ов новых условий красные.
- Четыре замечания review: test-ы трёх красные без исправления, у четвёртого красный mutant; ещё 12 mutant-ов красные.
- После merge с `origin/main` test-ы Trash, картинок, правок Epic-а и профиля — exit 0.
- Windows, e2e и настоящий Orchestrator не проверялись; gate fast не запускался по указанию brief-а.

## Проверить себя

### 1. Почему запись Layout идёт до изменения в памяти, а не сразу после него?
Ответ: Неудачная запись тогда ничего не меняет: окнам нечего откатывать, а файлы Card возвращаются в запись Trash.
Строки: `src/main/layout/store.ts:446-453`

### 2. Worfy упал, когда папка Card уже вернулась, а `layout.json` ещё старый. Что сделает следующий Restore?
Ответ: Увидит, что папка на месте и из записи ушла, пропустит перенос и добавит Node.
Строки: `src/main/layout/trash.ts:355-359`

### 3. Почему сверка `git hash-object` в сообщении не остановила бы испорченный текст?
Ответ: Blob в сообщении посчитан от уже испорченного текста, поэтому он совпал бы. Сравнивать надо с blob-ом main.
Строки: `src/main/ipc/epic.ts:340-340`
