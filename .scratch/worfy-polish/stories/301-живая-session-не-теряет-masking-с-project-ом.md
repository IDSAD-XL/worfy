# Code story — worfy-polish 301: Живая Session не теряет Masking вместе с Project-ом

Kind: pr · Epic: worfy-polish · Ticket: 301 · PR: - · Language: ru

## 1. Что было не так

Masking Session-а искался по её папке в списке Project-ов. Project ушёл из списка — Session молча отправляла настоящие
значения. «Remove project…» не закрывал Session в git worktree вне корня, а Resume в папке без Project-а шёл без Masking.

- Требование: [Что происходит](../issues/301-живая-session-не-теряет-masking-с-project-ом.md#что-происходит)

## 2. Память живёт в самой Session

Code: `src/main/agent/session/masking.ts:69-83` · key lines: 76, 78, 80

```ts
/**
 * What a live Session remembers for its Masking settings (worfy-polish ticket 301). It lies in the Session's own masker,
 * so it ends with the Session and never reaches another one, a second Session of the same folder included; a restart of
 * the Session's process keeps it. Whoever reads the settings gives it along when a Session is meant (SessionMasking.settings).
 */
export interface MaskingMemory {
  /** The Project the Session's settings were last found in; null until one is. Written by SessionMasking.settings. */
  project: RememberedProject | null
  /** The Projects around `project` that masked the Session too since that one left the list. Written there as well. */
  around: readonly RememberedProject[]
  /** The Session's folder as a git worktree of `project`, for when the worktree is removed (projectOfFolder). */
  readonly worktrees: WorktreeMemory
  /** Whether the conversation has a table of masked values from before this Session: it was masked once. */
  readonly hadTable: boolean
}
```

- Что делает: описывает, что Session помнит для Masking: чей она была Project, какие Project-ы вокруг него её тоже маскировали, чем был её git worktree и была ли у разговора таблица скрытых значений до неё.
- Почему здесь: файла нет в «Где в коде»; его правка согласована с Orchestrator-ом: `settings(cwd)` получал только папку, а две Session в одной папке по ней не различить.
- Без него: настройки ушедшего Project-а достались бы каждой новой Session в этой папке.
- Требование: [Что делаем](../issues/301-живая-session-не-теряет-masking-с-project-ом.md#что-делаем)
- Риски и пробелы test-ов: Restart и смена модели память сохраняют; новая Session после Resume начинает с пустой, её закрывает признак таблицы.

## 3. Чьи настройки действуют

Code: `src/main/agent/app-registry.ts:108-132` · key lines: 117, 118, 123, 131

```ts
    settings: (cwd, memory) => {
      const projects = projectStore()
      const listed = projects.list()
      const settingsOf = ({ id }: { id: string }): MaskingSettings => projectMaskingSettings(projects.dataDir(id), id, store)
      const project = projectOfFolder(listed, cwd)
      if (memory !== undefined) {
        const former = memory.project
        // Asked while the Project is listed too: the Session's own memory learns its worktree while that stands.
        const own = projectOfFolder<{ id: string; path: string }>(former === null ? listed : [...listed, former], cwd, memory.worktrees)
        if (former !== null && own === former) {
          const around = project ?? projectForCwd(listed, former.path)
          if (around !== undefined && !memory.around.some(({ id }) => id === around.id)) memory.around = [...memory.around, { id: around.id, path: around.path }]
          return [former, ...memory.around].map(settingsOf).reduce(maskedByBoth)
        }
        // The Session's own memory of a removed worktree goes first: the app's may name a Project around by now.
        if (own !== undefined) {
          // An object of its own: the former Project is told from the listed one by it.
          memory.project = { id: own.id, path: own.path }
          memory.around = []
          return settingsOf(own)
        }
      }
      if (project !== undefined) return settingsOf(project)
      return memory?.hadTable === true ? DEFAULT_MASKING : null
    },
```

- Что делает: ищет Project в списке, а потом ещё раз — вместе с прежним Project-ом Session-и. Нашёлся прежний — действуют его настройки с диска вместе с настройками Project-ов вокруг него. Нет никакого, а таблица есть — default нового Project-а.
- Почему здесь: `appSessionMasking` назван в Ticket-е.
- Без него: после «Remove from list» следующее сообщение ушло бы с настоящими значениями.
- Требование: [Что делаем](../issues/301-живая-session-не-теряет-masking-с-project-ом.md#что-делаем)
- Риски и пробелы test-ов: прежний Project стоит в списке последним, поэтому добавленный снова на том же месте побеждает; своя память Session-и главнее общей, которая к тому времени может называть внешний Project. Настройки читаются с диска, а не из копии: правка после последнего сообщения действует. Файл настроек, который не читается, как и раньше, пропускает сообщение без Masking.

## 4. Project вокруг удалённого

Code: `src/main/agent/app-registry.ts:80-89` · key lines: 83, 84, 86

```ts
function maskedByBoth(one: MaskingSettings, other: MaskingSettings): MaskingSettings {
  const both = [one, other].map((each) => ({ mode: each.mode, on: enabledCategories(each.level, each.categories) }))
  return {
    level: LEVELS.indexOf(other.level) > LEVELS.indexOf(one.level) ? other.level : one.level,
    categories: Object.fromEntries(CATEGORIES.map((category) => [category, both.some(({ on }) => on.has(category))])),
    // Detect only holds when neither of them, with a category on, masks.
    mode: both.some(({ mode, on }) => mode !== 'detect' && on.size > 0) ? 'mask' : 'detect',
    ownWords: [...new Set([...(one.ownWords ?? []), ...(other.ownWords ?? [])])],
  }
}
```

- Что делает: складывает категории и свои слова двух Project-ов и называет более сильный из двух уровней — его показывает shield; Detect only остаётся, только если не маскирует ни один.
- Почему здесь: Ticket этот случай не называет; бриф просит маскировать, когда неясно, какие настройки действуют.
- Без него: удалили вложенный Project, а у внешнего Masking выключен — живая Session пошла бы без Masking.
- Требование: [Что делаем](../issues/301-живая-session-не-теряет-masking-с-project-ом.md#что-делаем)
- Риски и пробелы test-ов: такая Session может скрыть больше, чем просил каждый из двух по отдельности.

## 5. Своя память о worktree

Code: `src/main/projects/project-of-folder.ts:89-107` · key lines: 96, 99, 103

```ts
export function projectOfFolder<P extends Rooted>(projects: readonly P[], cwd: string, own: WorktreeMemory = foundWorktrees): P | undefined {
  const holds = projectForCwd(projects, cwd)
  if (holds !== undefined) return holds
  const folder = realpathOrSelf(cwd)
  const linked = projectForCwd(projects, claudeConfigKey(folder))
  if (linked !== undefined) {
    const git = gitRootOf(folder)
    if (git !== null && git.link !== null) own.set(cwd, { project: linked.path, folder, worktree: git.root, link: git.link })
    return linked
  }
  const found = own.get(cwd) ?? foundWorktrees.get(cwd)
  if (found === undefined) return undefined
  const movedLink = folder !== found.folder && existsSync(folder)
  if (movedLink || isAnotherRepository(found)) {
    own.delete(cwd)
    return undefined
  }
  return projects.find((project) => project.path === found.project)
}
```

- Что делает: с памятью вызывающего пишет только в неё, а общую читает, когда своя ничего не знает.
- Почему здесь: файл назван в Ticket-е; review PR-а нашёл, что поиск прежнего Project-а менял общую память.
- Без него: Session одного Project-а записала бы в общую память Project, которого в списке уже нет, и после удаления worktree внешний Project не находился бы ни для Masking других Session-ов, ни для «Remove project…».
- Требование: [Что делаем](../issues/301-живая-session-не-теряет-masking-с-project-ом.md#что-делаем)
- Риски и пробелы test-ов: правило 296 цело: в общей памяти worktree ушедшего Project-а другому Project-у не достаётся; внешний Project для Masking ищется по корню прежнего.

## 6. Linked machine читает с той же памятью

Code: `src/main/agent/client-events.ts:87-98` · key lines: 96

```ts
function linkedMasking(sessions: MaskedSessions & { masking: SessionMasking }, session: Session): LinkedMasking {
  const vendor = sessions.vendorOf(session)
  if (vendor === undefined) throw new Error('the Vendor of the Session is not known')
  const own = session.inputMasking()
  // Until a Codex thread has its id, the Session's table waits in memory: it is read there, and nothing is saved.
  const waiting: HistoryMasking['store'] = { table: () => PlaceholderTable.restore({ values: own?.masker.values(null) ?? {}, foreign: [] }), saveTable: () => undefined }
  const id = own?.id ?? null
  const store = id === null ? waiting : sessions.masking.store
  const named = { vendor, id: id ?? '' }
  const masker = historyMaskers({ settings: (cwd) => sessions.masking.settings(cwd, own?.masker.memory), store }, session.cwd)(named)
  return { masker, values: Object.values(store.table(named).snapshot().values) }
}
```

- Что делает: события живой Session-и для Linked machine маскируются по настройкам самой Session-и, с её памятью.
- Почему здесь: файла нет в «Где в коде»; его правка согласована с Orchestrator-ом по той же причине, что и шаг 2.
- Без него: ключ из вывода команды ушёл бы на Linked machine открытым, как только Project убрали из списка.
- Требование: [Что делаем](../issues/301-живая-session-не-теряет-masking-с-project-ом.md#что-делаем)
- Риски и пробелы test-ов: у закрытой Session-и памяти нет; её тексты с таблицей маскируются по default-у (`maskerOf` в том же файле).

## 7. «Remove project…» закрывает Session-ы Project-а

Code: `src/main/projects/remove.ts:253-268` · key lines: 256, 260, 261

```ts
async function closeInside(deps: ProjectRemovalDeps, project: ListedProject, others: readonly ListedProject[]): Promise<void> {
  const listed = deps.projects.list()
  const goes = (one: ListedProject): boolean => [project, ...others].some((each) => each.id === one.id)
  const staying = listed.filter((each) => !goes(each) && within(each.path, project.path))
  const closing = deps.sessions
    .list()
    .filter((session) => {
      const of = projectOfFolder(listed, session.cwd)
      return (of !== undefined && goes(of)) || (within(session.cwd, project.path) && !staying.some((each) => within(session.cwd, each.path)))
    })
    .map((session) => deps.sessions.close(session.sessionId))
  for (const result of await Promise.allSettled(closing)) {
    // Gone already: nothing holds the Profile then.
    if (result.status === 'rejected') console.warn('[projects] closing a Session of a Project being removed failed', result.reason)
  }
}
```

- Что делает: закрывает Session-ы, чья папка относится к удаляемому Project-у или к вложенным с тем же Profile, и те, чья папка лежит в корне по пути.
- Почему здесь: `closeInside` назван в Ticket-е.
- Без него: Session в worktree вне корня оставалась бы открытой, хотя `docs/features/projects.md` обещает её закрыть.
- Требование: [Что делаем](../issues/301-живая-session-не-теряет-masking-с-project-ом.md#что-делаем)
- Риски и пробелы test-ов: поиск по пути нужен папке-ссылке внутри корня, которая ведёт наружу; вложенный Project со своим Profile и его worktree остаются; удаление Demo project по-прежнему ищет по пути.

## 8. Что сознательно не меняли

- `src/main/agent/resume.ts`: правила Resume прежние, меняется только Masking.
- «Always mask» у Session-и без Project-а отказывает: список слов некому дать.
- Копия «Fork from here» начинает без таблицы и в папке без Project-а не маскируется.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts test/contract/projects-remove.test.ts --repeats 9` — exit 0.
- Те же test-ы на прежнем коде — exit 1: 12 красных и 1 красный; test-ы раунда 1 на коде первого раунда — exit 1, 5 красных; test-ы раунда 2 на коде раунда 1 — exit 1, 2 красных.
- 31 mutant: поиск по пути, настройки не держатся, default не берётся, одна память на все Session-ы, поиск прежнего Project-а в общей памяти и другие — все красные.
- Test-ы затронутых модулей, 57 файлов — exit 0. `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Человек добавил слово в список Project-а, не писал Session-и и убрал Project из списка. Скроется ли это слово?
Ответ: да: Session помнит, какой это был Project, а настройки и слова читаются с диска при каждом сообщении.
Строки: `src/main/agent/app-registry.ts:108-132`

### 2. Почему вторая Session, начатая в той же папке после удаления, не маскируется?
Ответ: память лежит в masker-е первой Session-и; у второй она пуста, а таблицы у нового разговора нет.
Строки: `src/main/agent/session/masking.ts:69-83`

### 3. На месте удалённого worktree теперь чужой репозиторий. Почему прежние настройки не действуют?
Ответ: прежний Project ищется по папке так же, как если бы он был в списке, а чужой репозиторий к нему не относится.
Строки: `src/main/agent/app-registry.ts:108-132`
