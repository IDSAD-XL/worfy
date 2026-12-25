# Code story — worfy-polish 454: Demo project создаётся и удаляется после обрыва

Kind: pr · Epic: worfy-polish · Ticket: 454 · PR: - · Language: ru

## 1. Что было не так

Запись о demo появлялась последним шагом создания, а исчезала после снятия Profile. Если worfy закрывался между ними, «Create demo project» отказывал из-за Profile, который создал сам, а «Remove the demo project» не признавал папку своей. Оба случая показаны красными test-ами.

- Требование: [Что происходит и что делаем](../issues/454-demo-project-after-a-cut.md#что-происходит-и-что-делаем)

## 2. Запись о создании до Profile

Code: `src/main/getting-started/demo.ts:475-478` · key lines: 476

```ts
  made.creatingBefore = deps.state.creatingDemo()
  deps.state.setCreatingDemo({ path: folder, content })
  await connectDemo(deps, folder)
  made.profile = DEMO_PROFILE
```

- Что делает: пишет папку и digest её содержимого в `getting-started.json`, затем подключает Project к Harness.
- Почему здесь: ticket просит запись до `project-connect`: Profile — первое, что мешает следующему созданию.
- Без него: после обрыва нечем подтвердить, что Profile `worfy-demo` создал этот же demo.
- Требование: [Что происходит и что делаем](../issues/454-demo-project-after-a-cut.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: demo, оборванный прежней версией worfy, записи не имеет; его Profile по-прежнему надо убрать вручную.

## 3. Остатки создания снимаются по двум подтверждениям

Code: `src/main/getting-started/demo.ts:378-392` · key lines: 380, 385, 386

```ts
async function clearUnfinished(deps: DemoDeps): Promise<void> {
  const creating = deps.state.creatingDemo()
  if (creating === null || !(await profileIsOurs(deps, { profile: DEMO_PROFILE, path: creating.path }))) return
  deps.progress?.('Removing what an unfinished creation left')
  const left: UnfinishedDemo = { path: creating.path, projectId: deps.projects.list().find((project) => namesFolder(project.path, creating.path))?.id ?? null }
  if (!existsSync(left.path)) return forget(deps, { ...left, profile: DEMO_PROFILE })
  // Nothing is deleted for a creation that the entry would refuse.
  if (await profileMissing(deps, left.path)) throw new Refusal(ENTRY_LEFT)
  const result = await deps.removeUnfinished(left, await untouched(deps, creating))
  if (result.removed) return
  throw new Refusal(
    result.reason ??
      `worfy was closed before it finished creating the demo in ${left.path}, and that folder changed since, or a Session or Terminal works in it. Nothing was removed: move what you need out of the folder and try again, or press Confirm to delete it.`,
  )
}
```

- Что делает: сверяет запись с gate registry. Если обе стороны называют одну папку, снимает Profile, строку списка и папку общим кодом удаления demo. Если в gate registry есть запись demo, а Profile уже нет, отказывает и говорит, что поправить.
- Почему здесь: ticket разрешает удалять только то, что подтверждено и записью, и Profile-ом.
- Без него: каждое следующее создание отказывало бы на занятом имени Profile.
- Требование: [Что происходит и что делаем](../issues/454-demo-project-after-a-cut.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: папка, оставшаяся от обрыва до Profile, не удаляется, и demo получает следующее имя. Обрыв внутри `project-connect`, между папкой Profile и gate registry, не распознаётся.

## 4. Что считается нетронутой папкой

Code: `src/main/getting-started/demo.ts:362-371` · key lines: 364, 366

```ts
async function untouched(deps: DemoDeps, creating: CreatingDemo): Promise<boolean> {
  try {
    if ((await contentOf(creating.path, creating.content))?.digest !== creating.content.digest) return false
    const status = await deps.git(['--no-optional-locks', 'status', '--porcelain'], creating.path)
    return status.code === 0 && status.stdout.trim() === ''
  } catch {
    // Not readable: it is not known to be only worfy's.
    return false
  }
}
```

- Что делает: сравнивает digest всей папки вместе с `.git` с записанным при создании, а index проверяет через `git status`. Число записей и размер сверяются раньше содержимого, поэтому большая папка целиком не читается. Любое отличие или ошибка чтения означает «спросить человека».
- Почему здесь: по ticket-у файлы человека не удаляются молча. Review показал, что прежнее сравнение с template пропускало работу внутри `.git`.
- Без него: файл, commit, stash или hook, появившийся в папке после обрыва, пропал бы без вопроса.
- Требование: [Что происходит и что делаем](../issues/454-demo-project-after-a-cut.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вопрос появится и для папки, в которой git сам переписал свои файлы. Ошибка в эту сторону безопасна.

## 5. Удаление без Profile

Code: `src/main/getting-started/remove.ts:167-170` · key lines: 168, 169

```ts
async function profileGone(deps: RemoveDeps, folder: string): Promise<boolean> {
  if (!holdsDemo(folder) || !(await profileMissing(deps, folder))) return false
  return (await deps.registeredRepos(DEMO_PROFILE)).length === 0 || (await profileIsOurs(deps, { profile: DEMO_PROFILE, path: folder }))
}
```

- Что делает: признаёт прежнее удаление оборванным, если Profile нет, ни одна запись gate registry с этим именем не называет другую папку, а в папке лежат git и Ticket demo.
- Почему здесь: ticket просит продолжать удаление без шага Profile. Проверка содержимого добавлена в этом ticket-е, потому что Profile подтвердить папку уже не может.
- Без него: «Remove the demo project» отказывал бы всегда.
- Требование: [Что происходит и что делаем](../issues/454-demo-project-after-a-cut.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: demo, из которого убран файл Ticket-а, удаляется только вручную. Если `project-connect` убит до gate registry, запись там остаётся: worfy её не правит, а следующее создание говорит, что убрать.

## 6. Demo, потерявший Profile

Code: `src/main/getting-started/demo.ts:260-275` · key lines: 261, 262, 265

```ts
async function reopen(deps: DemoDeps, record: DemoRecord): Promise<CreateDemoResult> {
  if (!(await profileIsOurs(deps, record)) || (await profileMissing(deps, record.path))) {
    await connectDemo(deps, record.path)
    const added = await deps.projects.add(record.path, { keepActive: true, localOnly: true })
    if (added.status === 'rejected') return { ok: false, reason: added.reason }
    await deps.openOrchestrator(added.project.id, { ...CHEAPER_SETTINGS, ...COST_SETTINGS[record.cost] })
  }
  if (deps.projects.find(record.projectId) !== undefined) {
    deps.projects.select(record.projectId)
    return { ok: true, projectId: record.projectId, path: record.path }
  }
  const added = await deps.projects.add(record.path, { localOnly: true })
  if (added.status === 'rejected') return { ok: false, reason: added.reason }
  if (added.project.id !== record.projectId) deps.state.setDemo({ ...record, projectId: added.project.id })
  return { ok: true, projectId: added.project.id, path: record.path }
}
```

- Что делает: пишет Profile для той же папки заново и открывает Orchestrator с моделью из записи.
- Почему здесь: ticket просит, чтобы `reopen` проверял Profile. Подключить заново безопаснее, чем удалить: из папки ничего не пропадает.
- Без него: worfy открывал бы Project, которого нет в Harness.
- Требование: [Что происходит и что делаем](../issues/454-demo-project-after-a-cut.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: с нечитаемым gate registry вызов теперь отвечает отказом с причиной.

## 7. Выход worfy

Code: `src/main/ipc/getting-started.ts:148-155` · key lines: 151

```ts
function quitSignal(): AbortSignal {
  if (quitting === undefined) {
    const controller = new AbortController()
    app.on('will-quit', () => controller.abort())
    quitting = controller
  }
  return quitting.signal
}
```

- Что делает: даёт `project-connect` demo сигнал, который срабатывает на `will-quit`.
- Почему здесь: ticket просит сделать так же, как у Add project.
- Без него: скрипт работал бы до самого конца процесса worfy, а после `will-quit` мог бы запуститься новый.
- Требование: [Что происходит и что делаем](../issues/454-demo-project-after-a-cut.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test проверяет, что сигнал передан и срабатывает; настоящий выход Electron не проверялся.

## 8. Вопрос доходит до окна

Code: `src/main/ipc/getting-started.ts:64-72` · key lines: 65, 71, 72

```ts
export function gettingStartedHandlers(
  createDemo: (confirm: ConfirmFolder) => Promise<CreateDemoResult> = (confirm) => appCreator().create(confirm),
  state: () => Pick<GettingStartedState, 'read' | 'setSection' | 'noticeSeen' | 'hintSeen'> = gettingStartedState,
  setCost: (cost: DemoCost) => Promise<GettingStartedSnapshot> = (cost) => appCostSwitch().set(cost),
  removeDemo: (confirm: ConfirmFolder) => Promise<RemoveDemoResult> = (confirm) => appRemover().remove(confirm),
): HandlerModule {
  return [
    defineHandler(gettingStartedCreateDemo, (_input, { event }) => createDemo((...asked) => confirmFolder(BrowserWindow.fromWebContents(event.sender), recreateConfirmation(...asked)))),
    defineHandler(gettingStartedRemoveDemo, (_input, { event }) => removeDemo((...asked) => confirmFolder(BrowserWindow.fromWebContents(event.sender), removeConfirmation(...asked)))),
```

- Что делает: передаёт созданию и удалению вопрос, который открывает системное окно с текстом этого действия.
- Почему здесь: в первой версии PR default export этого модуля терял `confirm`, и создание поверх изменённой папки отказывало всегда; это нашёл review.
- Без него: «Create the demo project again?» не открылось бы ни разу.
- Требование: [Что происходит и что делаем](../issues/454-demo-project-after-a-cut.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test берёт default export с подменённым `dialog`; настоящее окно Electron не проверялось.

## 9. Создание и удаление по очереди

Code: `src/main/getting-started/demo.ts:526-534` · key lines: 530

```ts
export class DemoQueue {
  private last: Promise<unknown> = Promise.resolve()

  run<T>(work: () => Promise<T>): Promise<T> {
    const task = this.last.catch(() => undefined).then(work)
    this.last = task
    return task
  }
}
```

- Что делает: запускает каждое следующее действие после конца предыдущего, чем бы оно ни кончилось.
- Почему здесь: review показал, что создание во время удаления отвечало ok по записи, которую удаление сейчас снимет.
- Без него: worfy открыл бы demo, папка которого уходит.
- Требование: [Что происходит и что делаем](../issues/454-demo-project-after-a-cut.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пока открыт вопрос удаления, создание ждёт ответа на него.

## 10. Как проверено

- `node scripts/vitest-electron.mjs` на трёх файлах test-ов demo с `--repeats 9`: exit 0.
- `pnpm typecheck`: exit 0; ESLint изменённых файлов: exit 0. После review добавлено 40 mutant-ов, все красные.

- Требование: [Готово, когда](../issues/454-demo-project-after-a-cut.md#готово-когда)

## Проверить себя

### 1. Почему одной записи `creatingDemo` мало, чтобы удалить папку?
Ответ: запись переживает и отказ, и ручную уборку, а в папке за это время может оказаться чужое; поэтому Profile должен назвать ту же папку.
Строки: `src/main/getting-started/demo.ts:380-380`

### 2. `project-connect` убит, когда Profile уже записан, а папку откат удалил. Что сделает следующее создание?
Ответ: запись осталась, потому что Profile ещё называет эту папку; следующий вызов снимет Profile и создаст demo.
Строки: `src/main/getting-started/demo.ts:434-436`

### 3. Почему нечитаемый gate registry не принимается за снятый Profile?
Ответ: `bin/profile` отвечает на него кодом 1, а продолжение разрешает только код 3 — «папка не зарегистрирована» или «Profile из её записи нет».
Строки: `src/main/getting-started/demo.ts:230-230`
