# Code story — worfy-epic-overview 11: «Save» в Full mode — правки обзора уходят Orchestrator-у на docs PR

Kind: pr · Epic: worfy-epic-overview · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 10 несохранённая правка обзора в Full mode жила только в папке данных worfy (`epic-edits.json`) и
показывалась поверх main с пометкой «not in main yet». Дойти до main ей было нечем: сигнал сохранения Product Session
(`product_save`) видит только изменённые файлы `docs/product/` в checkout-е, а правок обзора в checkout-е нет — worfy туда
не пишет (ADR-0005, ADR-0107). Правка, которую main уже влил, оставалась в папке данных навсегда.

- Требование: [Что происходит](../issues/11-save-в-full-mode.md#что-происходит)

## 2. Сбор правок против самого нового main

Code: `src/main/ipc/epic-edit.ts:156-186` · key lines: 164, 171, 173, 175, 177, 181

```ts
async function toSave(reading: Reading & { ref: MainRef }, dataDir: string, git: RefGitRunner | undefined): Promise<{ save: OverviewSave; dropped: string[] }> {
  const { ref } = reading
  const state = readEpicEdits(dataDir)
  const mains = await mainFiles(
    ref,
    state.edits.map((edit) => edit.repoPath),
    git,
  )
  const moved = new Set(state.edits.filter((edit) => mains.get(edit.repoPath)?.text !== edit.text && mains.get(edit.repoPath)?.blob !== edit.base))
  const run = (args: readonly string[]): Promise<string> => (git ?? runGit)(ref.top, [...args])
  const history = moved.size === 0 ? new Map<string, MainChange[]>() : await mainChanges(run, ref.top, ref, [...new Set([...moved].map((edit) => edit.repoPath))])
  // Only main's versions after the one the edit was made on: a text main had before it (an edit back to an older text)
  // was never carried, and dropping it would lose the edit (review of PR #2836).
  const hadSince = (edit: StoredEdit): boolean => {
    const changes = history.get(edit.repoPath) ?? []
    const since = changes.findIndex((change) => change.after === edit.base)
    const blob = blobId(edit.text, edit.base)
    return since !== -1 && changes.slice(since + 1).some((change) => change.after === blob)
  }
  const carried = (edit: StoredEdit): boolean => mains.get(edit.repoPath)?.text === edit.text || (moved.has(edit) && hadSince(edit))
  const open = state.edits.filter((edit) => !carried(edit))
  if (open.length < state.edits.length) writeEpicEdits(dataDir, { edits: open, kept: state.kept })
  return {
    save: {
      main: { ref: ref.ref, sha: ref.sha, fetchBranch: ref.fetchBranch },
      edits: open.filter((edit) => !moved.has(edit)).map((edit) => ({ path: edit.repoPath, base: edit.base, text: edit.text })),
      conflicts: open.filter((edit) => moved.has(edit)).map((edit) => ({ path: edit.repoPath, base: edit.base, main: mains.get(edit.repoPath)?.blob ?? null })),
    },
    dropped: state.edits.filter(carried).map((edit) => edit.repoPath),
  }
}
```

- Что делает: читает все правки Project-а из той же папки данных, что Ticket 10, и сравнивает каждую с main. Правка,
  чей текст main несёт, уходит из папки данных — и та, что main несёт сейчас, и та, что main нёс раньше и потом изменил
  снова. Для второго случая история файла на main (`mainChanges`, первые родители, от старых к новым) просматривается
  только после изменения, которое дало версию правки (`base`): текст, который main имел до этой версии, не считается
  влитым (review PR #2836). Остальные правки делятся на правки к сохранению (main ещё на их версии) и конфликты (main
  изменил или удалил файл после версии правки).
- Почему здесь: Ticket называет `src/main/ipc/epic-edit.ts` как место списка правок папки данных; бриф велит не заводить
  второго хранилища правок. Проверка по истории main — решение реализации, в Ticket-е не записано: без неё влитая правка
  после следующего изменения файла в main выглядела бы конфликтом. Граница «после `base`» — из review PR #2836.
- Без него: «Save» нечего было бы отдавать, а влитая правка висела бы в папке данных и после нового изменения файла в
  main снова всплыла бы как «not in main yet» с двумя версиями. Без границы правка, которая возвращает раздел к старому
  тексту main, была бы молча удалена из папки данных и никуда не отправлена.
- Требование: [Что строить, п. 1, 3 и 4](../issues/11-save-в-full-mode.md#что-строить)
- Риски и пробелы test-ов: чтение (`epic.read`) правки не удаляет — до первого «Save», правки или «Undo» этого файла
  запись лежит в папке данных; файл main больше 1 MB `mainFiles` не отдаёт, и правка такого файла считается конфликтом.

## 3. Сообщение Orchestrator-у — тексты, версия main и проверка blob-а

Code: `src/main/product/save-signal.ts:382-413` · key lines: 388, 392, 398, 404, 405, 406, 409

```ts
export function overviewSaveMessage(save: OverviewSave): string {
  const { main, edits, conflicts } = save
  const ref = shortRef(main)
  const lines = [
    "Epic overview save request: the owner edited documents of this Project in worfy's Epic overview and pressed Save. The edits are kept in worfy's data folder, not in any checkout; their texts are below.",
    '',
    `Compared with ${ref} at ${main.sha}.`,
    'Edited files (the version of main each edit was made on, and the blob of its new text):',
    ...edits.map((edit) => {
      const notes = [...(edit.text.includes('\r\n') ? ['CRLF line endings'] : []), ...(edit.text !== '' && !edit.text.endsWith('\n') ? ['no newline at the end'] : [])]
      return `- ${edit.path}: made on ${edit.base}, new blob ${blobId(edit.text, edit.base)}${notes.map((note) => `, ${note}`).join('')}`
    }),
    '',
  ]
  if (conflicts.length > 0) {
    lines.push(
      'Changed in main after the version of the edit, do not save (worfy keeps these edits and shows the owner both versions; tell the owner):',
      ...conflicts.map((each) => `- ${each.path}: made on ${each.base}, main has ${each.main ?? 'no such file'}`),
      '',
    )
  }
  lines.push(
    "Save exactly these files with an ordinary docs PR: a branch from the main branch, a commit, a PR, green CI, merge. Do not touch the other changes of the working tree, and write nothing in the Project's folder outside that branch.",
    `Before writing a file, check that the main branch still has the version the edit was made on (\`git rev-parse ${ref}:<path>\` after a fetch prints it). When it does not, main changed the file after the edit: do not write over it, leave the file out and tell the owner.`,
    'Write each text below as the whole file. `git hash-object <path>` must then print the new blob given above; when it does not, the text came through changed: leave the file out and tell the owner.',
  )
  for (const edit of edits) {
    const fence = fenceFor(edit.text)
    lines.push('', `Text of ${edit.path}:`, fence, `${edit.text.endsWith('\n') ? edit.text.slice(0, -1) : edit.text}`, fence)
  }
  return lines.join('\n')
}
```

- Что делает: расширяет просьбу `product_save` за пределы `docs/product/`: путь каждой правки, blob main, на котором она
  сделана, blob нового текста и сам текст в блоке, чей забор длиннее любого ряда обратных кавычек текста. Конфликты —
  отдельным списком без текста. Orchestrator сверяет версию main перед записью и `git hash-object` после неё.
- Почему здесь: Ticket велит расширить сообщение `product_save` (п. 2) — оно живёт в `src/main/product/save-signal.ts`,
  который Ticket называет. Blob нового текста — решение реализации, не записано в Ticket-е: текст идёт через сообщение
  модели, и окончания строк или последний перевод строки могут измениться по дороге.
- Без него: Orchestrator не узнал бы ни текстов, ни версии main; текст, изменённый по дороге, ушёл бы в commit, и
  правка не ушла бы из папки данных — main нёс бы не её текст.
- Требование: [Что строить, п. 2 и 3](../issues/11-save-в-full-mode.md#что-строить)
- Риски и пробелы test-ов: что Orchestrator выполнит просьбу, проверяет только ручная приёмка Ticket-а 12; большие
  тексты (до 1 MB на файл) идут в одном сообщении.

## 4. Одна отправка на те же правки, без Autopilot-а

Code: `src/main/product/save-signal.ts:435-453` · key lines: 439, 447, 448, 449

```ts
  saveOverview(projectId: string, save: OverviewSave): Promise<OverviewSaveOutcome> {
    return this.serially(projectId, async () => {
      const files = save.edits.map((edit) => edit.path)
      const conflicts = save.conflicts.map((each) => each.path)
      if (files.length === 0) {
        this.sentEdits.delete(projectId)
        return { kind: 'nothing', files, conflicts }
      }
      // Not the commit of main: the same edits after a fetch are still the same request.
      const print = createHash('sha256')
        .update(JSON.stringify([save.edits, save.conflicts]))
        .digest('hex')
      if (this.sentEdits.get(projectId) === print) return { kind: 'already', files, conflicts }
      if (await this.deps.unattended(projectId)) return { kind: 'autopilot', files, conflicts }
      await this.deps.send(projectId, overviewSaveMessage(save))
      this.sentEdits.set(projectId, print)
      return { kind: 'sent', files, conflicts }
    })
  }
```

- Что делает: нет правок к сохранению — нет сообщения; те же правки второй раз — `already`; пока Autopilot ведёт
  Orchestrator-а — ничего не отправлено. Отправка — тот же `send`, что у `product_save` (`appSaveSignal`), в той же
  очереди Project-а.
- Почему здесь: правило «нет правок — нет сообщения, как у `product_save`» — Ticket, п. 5; повтор и Autopilot взяты у
  `product_save` того же класса, отдельной записи о них для «Save» нет.
- Без него: второе нажатие «Save» до merge попросило бы второй docs PR.
- Требование: [Что строить, п. 5](../issues/11-save-в-full-mode.md#что-строить)
- Риски и пробелы test-ов: отпечаток живёт в памяти — после перезапуска worfy те же правки отправятся снова.

## 5. Канал `epic.save`

Code: `src/main/ipc/epic-edit.ts:289-298` · key lines: 291, 296, 297

```ts
    defineHandler(epicSave, async ({ projectId }): Promise<EpicSaveAnswer> => {
      // The data folder is read and pruned in the Project's queue; the send, which may start the Orchestrator, after it.
      const collected = await serially(projectId, async () => {
        const { root, dataDir } = project(projectId)
        const reading = await newest(root, deps)
        return hasRef(reading) ? toSave(reading, dataDir, deps.git) : null
      })
      if (collected === null) return { kind: 'silent', files: [], conflicts: [], dropped: [] }
      return { ...(await signal().saveOverview(projectId, collected.save)), dropped: collected.dropped }
    }),
```

- Что делает: «Save» — вызов `project` и `write`: окно Linked machine без Full access получает отказ до handler-а
  (ADR-0066). Сбор и удаление влитых правок идут в очереди `epic.edit`/`epic.undo` Project-а, отправка — после неё.
  В Silent mode ответ `silent`: там «Done» и есть запись.
- Почему здесь: Ticket: «здесь — функция и канал», кнопку зовёт Ticket 12. Отправка вне очереди — решение реализации,
  не записано в Ticket-е: открытие Orchestrator-а может занять время, а правки не должны ждать его.
- Без него: Ticket-у 12 нечего было бы звать.
- Требование: [Что строить, п. 1](../issues/11-save-в-full-mode.md#что-строить)
- Риски и пробелы test-ов: настоящий Orchestrator в test-ах не участвует — сообщение принимает fake `send`.

## 6. Что сознательно не меняли

- `src/main/mcp/mind-map-server.ts` и `product_save`: сигнал Product Session правок обзора не отправляет — только нажатие
  «Save»; test проверяет, что `product_save` после «Save» по-прежнему отвечает `nothing`.
- `src/main/agent/node-sessions.ts`: отправка — существующий `send` сигнала сохранения.
- `src/main/ipc/epic.ts`: чтение правки не удаляет; пометка «not in main yet» гаснет при чтении, как и раньше.
- Renderer и feature page: кнопки ещё нет (Ticket 12), документация — Ticket 14.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/epic-save.test.ts test/contract/product-save-signal.test.ts` — сначала
  exit 1 (13 новых test-ов красные), после — exit 0.
- Все test-ы затронутых модулей (`epic-edit`, `epic-read`, `epic-returns`, `epic-save`, `product-save-signal`,
  `epic-overview-view`, `epic-overview-work`, `epic-returns-action`, `link-access` unit и contract, `ipc`,
  `mind-map-tools`, `node-sessions`, `reader-imports`) — exit 0, 304 test-а (после review PR #2836).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, все красные: без проверки истории main, blob всегда SHA-1, конфликт среди правок к сохранению, забор всегда
  из трёх кавычек, без удаления правки из папки данных; после review — поиск по всей истории main вместо истории после `base`, начало с изменения, которое увело файл с `base`.

## Проверить себя

1. Правку влили docs PR-ом, потом другой PR снова изменил этот файл в main. Почему «Save» не называет правку конфликтом?
   - Ответ: blob её текста есть в истории main по этому пути после изменения, которое дало версию правки, — main её
     нёс; такая правка уходит из папки данных в `dropped`. Тот же текст, бывший в main только до версии правки, не
     считается: это правка назад, и она остаётся конфликтом.
   - Строки: `src/main/ipc/epic-edit.ts:173`, `src/main/ipc/epic-edit.ts:175`
2. Зачем в сообщении blob нового текста, если сам текст там есть?
   - Ответ: текст идёт через сообщение модели и может измениться по дороге; Orchestrator сверяет `git hash-object` с
     этим blob-ом и не commit-ит изменённый текст — иначе main нёс бы не текст правки, и она не ушла бы из папки данных.
   - Строки: `src/main/product/save-signal.ts:392`, `src/main/product/save-signal.ts:406`
3. Почему отправка идёт после очереди правок Project-а, а не внутри неё?
   - Ответ: отправка может открыть Orchestrator-а и ждать; в очереди это задержало бы `epic.edit` и `epic.undo`. Папка
     данных читается и чистится в очереди, сообщение строится уже из собранного.
   - Строки: `src/main/ipc/epic-edit.ts:291`, `src/main/ipc/epic-edit.ts:297`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> PR #2836 (worfy-epic-overview 11), head 9174c1e90, rework r1 checked by the orchestrator on the delta (range-diff: three commits unchanged after the rebase, one new commit d4aa51f72).
> - The r1 finding is fixed: src/main/ipc/epic-edit.ts:166-175 counts an edit as carried by main only when its blob appears in main's changes after the change that produced the edit's base (`mainChanges`, oldest first, src/main/product/save-signal.ts:191); a base main never had keeps the edit as a conflict.
> - New test test/contract/epic-save.test.ts:229 (the edit back to an older text → `conflicts:[SPEC], dropped:[]`, edit kept), red against the old code per the implementer's run; two mutants red (whole history; boundary at `before === base`).
> - product_save unchanged: `pastHashes` is now private and built on `mainChanges`.
> - (low, not blocking) `findIndex` takes the first change producing `base`; a file that returned to `base` later in its history uses the earlier boundary. `changes.set(path, [...old, x])` copies the list per change (quadratic on a long history).
>
> Review depth: medium — ticket default (delta check by the orchestrator)
> Review tokens: not measured

Code: `src/main/ipc/epic-edit.ts:166-175` · key lines: 166

```ts
  const history = moved.size === 0 ? new Map<string, MainChange[]>() : await mainChanges(run, ref.top, ref, [...new Set([...moved].map((edit) => edit.repoPath))])
  // Only main's versions after the one the edit was made on: a text main had before it (an edit back to an older text)
  // was never carried, and dropping it would lose the edit (review of PR #2836).
  const hadSince = (edit: StoredEdit): boolean => {
    const changes = history.get(edit.repoPath) ?? []
    const since = changes.findIndex((change) => change.after === edit.base)
    const blob = blobId(edit.text, edit.base)
    return since !== -1 && changes.slice(since + 1).some((change) => change.after === blob)
  }
  const carried = (edit: StoredEdit): boolean => mains.get(edit.repoPath)?.text === edit.text || (moved.has(edit) && hadSince(edit))
```

Code: `src/main/product/save-signal.ts:191-191` · key lines: 191

```ts
/** The changes of each file on the first-parent history of main, oldest first, by path; the paths relative to `root`. */
```

Code: `test/contract/epic-save.test.ts:229-229` · key lines: 229

```ts
  it('an edit back to a text main had before the edit’s version is no merge: a conflict once main moves on, kept and not dropped', async () => {
```
