# Code story — worfy-memory 04: Раздел Settings → Claude memory: список по репозиториям, поиск, тип, кто записал, размер индекса

Kind: pr · Epic: worfy-memory · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Ticket 01 научил main читать Claude memory, но человек её по-прежнему не видел: в worfy не было ни раздела, ни IPC.
Ревью Ticket-а 01 оставило этому разделу, первому потребителю чтения, замечания: файл, удалённый во время чтения,
ронял весь список; запись читалась целиком без предела; symlink-и пропускались; ключ frontmatter со значением на
следующей строке давал null; `.claude/settings.json` репозитория не входил в порядок файлов setting-а.

- Требование: [Что строить](../issues/04-раздел-settings-claude-memory.md#что-строить)

## 2. Раздел — место в Settings, а показывает отдельный компонент

Code: `src/renderer/settings/ClaudeMemorySection.tsx:17-22` · key lines: 19, 21

```tsx
export default function ClaudeMemorySection(): ReactElement {
  const project = activeProject(useProjects())
  if (windowMachine() !== null) return <p className="w-setting-row__description">Claude memory is shown in worfy on the Machine of the Project: it is that machine’s.</p>
  if (project === undefined) return <p className="w-setting-row__description">Open a Project to see its Claude memory.</p>
  return <ClaudeMemoryPanel key={project.id} projectId={project.id} onSessionOpened={closeSettings} />
}
```

- Что делает: раздел (order 46, сразу после Assistant) только ставит `ClaudeMemoryPanel` для активного Project-а;
  весь список, поиск, фильтр и индекс — в панели, которой нужен лишь `projectId`. Окно на Project другой машины
  получает строку вместо списка.
- Почему здесь: Q10 — отдельный компонент, первое место — Settings рядом с Assistant → Memory; «Linked Machine» в
  «Решено советником» — память той машины, на которой открыт worfy.
- Без него: панель была бы привязана к Settings, и вкладка Context Project-а потребовала бы переделки.
- Требование: [Готово, когда, п. 1–2](../issues/04-раздел-settings-claude-memory.md#готово-когда)
- Риски и пробелы test-ов: панель в другом месте, кроме Settings, не ставилась; test монтирует её отдельно.

## 3. Кто записал: щелчок открывает Session

Code: `src/renderer/claude-memory/ClaudeMemoryPanel.tsx:66-70` · key lines: 66, 68

```tsx
  const session = entry.originSessionId !== null && sessionIdSchema.safeParse(entry.originSessionId).success ? entry.originSessionId : null
  const openWriter = (id: string): void => {
    openSession({ nodeId: sessionNodeId(id), projectId, external: { sessionId: id } })
    onSessionOpened?.()
  }
```

- Что делает: Session из `originSessionId` открывается тем же действием, что поиск в Command palette — transcript в
  Session view; раздел затем закрывает окно Settings. Id, который не похож на id Session, остаётся текстом.
- Почему здесь: бриф велит взять существующее действие открытия Session; проверка id — та же схема, по которой main
  принимает id Session (`sessionIdSchema`).
- Без него: владелец видел бы id, но не мог бы открыть Session одним щелчком (история 4).
- Требование: [Готово, когда, п. 3](../issues/04-раздел-settings-claude-memory.md#готово-когда)
- Риски и пробелы test-ов: transcript ищется в папках Project-а; Session второго репозитория Project-а из нескольких
  репозиториев в настоящем приложении не открывалась.

## 4. Предупреждение о пределе — по знакам

Code: `src/shared/claude-memory.ts:28-32` · key lines: 30

```ts
export function indexWarning(index: IndexMeasure): 'over' | 'near' | null {
  if (index.overLines || index.overChars) return 'over'
  if (index.lines >= INDEX_LINE_LIMIT * INDEX_NEAR_SHARE || index.chars >= INDEX_CHAR_LIMIT * INDEX_NEAR_SHARE) return 'near'
  return null
}
```

- Что делает: `over` — когда runtime уже режет индекс, `near` — от 80 % любого из двух пределов; знаки — длина
  строки UTF-16, как их считает main.
- Почему здесь: spec, «Размер индекса» и Q13 — знаки после trim, не байты. Порог 80 % не записан, выбран здесь.
- Без него: индекс на кириллице получал бы предупреждение вдвое раньше (история 22).
- Требование: [Готово, когда, п. 4–6](../issues/04-раздел-settings-claude-memory.md#готово-когда)
- Риски и пробелы test-ов: порог 80 % владелец не утверждал.

## 5. Папка в Finder — по пути, который нашёл main, и только показ

Code: `src/main/ipc/claude-memory.ts:42-49` · key lines: 43, 44, 47

```ts
    defineHandler(claudeMemoryReveal, async ({ projectId, root }) => {
      const repo = (await deps.repos(projectId)).find((each) => resolve(each.path) === resolve(root))
      if (repo === undefined) throw new Error(`${root} is not a repository of the Project`)
      const [memory] = await readClaudeMemory([repo.path], deps.claude)
      if (!memory!.exists) throw new Error(`the memory folder does not exist yet: ${memory!.dir}`)
      await deps.showFolder(memory!.dir)
      return { path: memory!.dir }
    }),
```

- Что делает: окно присылает только Project и корень репозитория; main проверяет, что это репозиторий Project-а,
  сам находит папку памяти и показывает её в Finder (`shell.showItemInFolder`), если она есть. Канал `local`, как
  `projects.removal.reveal`.
- Почему здесь: бриф просил взять существующий `shell.openInEditor`, но он отказывает в пути вне Project-а, а папка
  памяти лежит в Claude home. Показ, а не `shell.openPath` — по ревью round 1: папку может назвать
  `autoMemoryDirectory` из настроек репозитория, и `openPath` запустил бы папку вида `X.app`.
- Без него: кнопка Show in Finder либо не работала бы, либо открывала бы путь, присланный окном, или запускала бы
  bundle.
- Требование: [Готово, когда, п. 4](../issues/04-раздел-settings-claude-memory.md#готово-когда)
- Риски и пробелы test-ов: Electron `shell` в test-е — stand-in; настоящий Finder не открывался.

## 6. Чтение файла памяти, которое выдерживает папку под записью

Code: `src/main/claude-home/memory.ts:313-338` · key lines: 317, 325, 326, 330, 331

```ts
async function readCapped(realDir: string, file: string): Promise<CappedText | null> {
  let real: string
  try {
    real = await realpath(join(realDir, file))
    if (!insideFolder(realDir, real) || !(await stat(real)).isFile()) return null
  } catch {
    return null
  }
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    // shortcut: a FIFO swapped in for the file between the stat and the open still holds the read, open with
    // O_NONBLOCK once such a swap is seen in a memory folder.
    handle = await open(real, 'r')
    const info = await handle.stat()
    if (!info.isFile()) return null
    const buffer = Buffer.alloc(Math.min(info.size, MEMORY_READ_CAP))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    const truncated = info.size > MEMORY_READ_CAP
    const text = new TextDecoder('utf-8').decode(buffer.subarray(0, bytesRead), { stream: truncated })
    return { text, truncated, mtimeMs: info.mtimeMs }
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}
```

- Что делает: symlink читается, только если ведёт внутрь папки, и только обычный файл: FIFO, socket и устройство
  отсекаются по `stat` до `open`. Время берётся у открытого файла — удалённый между двумя вызовами больше не роняет
  список. Читается не больше 256 KB с отметкой `truncated`, без разрыва буквы.
- Почему здесь: замечания ревью Ticket-а 01 (`memory.ts:289-291`, `266-268`, `279`), которые бриф переносит в этот
  Ticket; `stat` до `open` — ревью round 1 этого PR.
- Без него: раздел показал бы пустоту при записи runtime в ту же минуту, symlink наружу дал бы прочитать чужой файл, а
  symlink на FIFO навсегда держал бы чтение и поток пула.
- Требование: [Что строить, п. 2](../issues/04-раздел-settings-claude-memory.md#что-строить)
- Риски и пробелы test-ов: гонку удаления test создаёт подменой `node:fs/promises`; подмену файла на FIFO между `stat`
  и `open` test не создаёт (`shortcut:` в коде).

## 7. Файлы setting-а `autoMemoryDirectory` — в порядке runtime

Code: `src/main/claude-home/memory.ts:135-141` · key lines: 136

```ts
export async function autoMemoryDirectorySetting(root: string, configDir: string): Promise<string | undefined> {
  for (const file of [join(root, '.claude', 'settings.local.json'), join(root, '.claude', 'settings.json'), join(configDir, 'settings.json')]) {
    const value = await settingValue(file)
    if (value !== undefined) return value
  }
  return undefined
}
```

- Что делает: берёт первый `autoMemoryDirectory` из `.claude/settings.local.json` репозитория, затем из его
  `.claude/settings.json`, затем из `settings.json` пользователя. Из этих файлов не берётся ничего, кроме этой строки.
- Почему здесь: ревью round 1 — runtime в trusted workspace (Session SDK — такой) читает local, затем project, затем
  user; прежний текст «settings.json не читается» был взят из устаревшего описания схемы.
- Без него: при папке, заданной в `.claude/settings.json` репозитория, раздел показывал бы и открывал другую папку,
  чем та, куда пишет runtime.
- Требование: [Решено советником, путь к папке](../spec.md#решено-советником)
- Риски и пробелы test-ов: managed policy и flag settings, которые runtime читает раньше, по-прежнему не читаются.

## 8. Как проверено

Все unit и contract test-ы, которые читают `claude-home`, `usage`, `work-track`, `flight-recorder`, `gate/state`,
`renderer/settings` и новые модули, плюс `link-access` и `ipc` — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.
Gate fast — exit 0. Мутанты round 1 (одиннадцать) и round 2 (девять: NFC, `stat` до `open`, project settings и их
порядок, `..\` и другой диск в `insideFolder`, `openPath` вместо показа, раскладка Project-а и запасной корень) — все
красные. Имя папки (`projectDirName`) осталось с NFC, как в `main`: Claude Code 2.1.332 хранит пути в NFC.

## Проверить себя

1. Почему Show in Finder не берёт путь папки из окна и не открывает папку?
   Ответ: окну не доверяют — main сам проверяет репозиторий и находит папку; а показ вместо открытия не запускает
   папку-bundle, которую может назвать setting репозитория.
   Строки: `src/main/ipc/claude-memory.ts:43-47`
2. Почему symlink на FIFO внутри папки больше не вешает чтение?
   Ответ: `stat` реального пути требует обычный файл до `open`, а `open` FIFO ждал бы писателя.
   Строки: `src/main/claude-home/memory.ts:317`
3. Почему индекс из 12 000 букв кириллицы не даёт предупреждения?
   Ответ: порог считается в знаках UTF-16: 12 000 меньше 80 % от 25 000, хотя байт там 24 000.
   Строки: `src/shared/claude-memory.ts:30`

## 9. Что нашёл review и что осталось

> VERIFIED: round 2 (narrow, one reviewer) at 64210ac11. All round-1 findings are fixed; one low.
>
> - `src/main/ipc/claude-memory.ts:64`: [low] the ticket item says the folder "opens in Finder"; `showItemInFolder(memory.dir)` opens the parent `~/.claude/projects/<name>/` with `memory` selected. `showItemInFolder(join(dir, 'MEMORY.md'))` when the index exists would open inside the folder, equally safe.
>
> Round-1 findings, each mutated once (restored from a copy): NFC dropped → claude-home-registry.test.ts:159 and claude-memory.test.ts:420 red; the NFD → `-caf-` case back (claude-home-registry.test.ts:158); link-root fixture named from NFC (claude-home-link-root.test.ts:293); stat before open removed → claude-memory.test.ts:438 red (FIFO read hangs); `openPath` back → claude-memory-app.test.ts:97 red; project settings skipped / local and project swapped / user first → claude-memory.test.ts:460 (and :168) red; appRepos covered by test/unit/claude-memory-app.test.ts; win32 `..\` branch removed → claude-memory.test.ts:487 red. `git diff origin/main...HEAD -- src/main/claude-home/registry.ts` is only a doc comment.
>
> Holds: the autoMemoryDirectory order matches Claude Code 2.1.332 for worfy's Sessions (SDK Sessions are non-interactive, so local and project settings count; worfy sets no ignore-persisted-trust; settingSources user, project, local at options.ts:842,862,893); `showItemInFolder` selects, never launches (as projects.ts:503); the FIFO time-of-check shortcut needs write access to the memory folder and costs one stuck read, commented with its limit; no expectation weakened (the removed "file manager failure" case is moot with showItemInFolder).
>
> Ran (temporary HOME, HARNESS_HOME): 64 unit+contract files — exit 0 (1789 passed, 7 skipped); `pnpm typecheck`, `pnpm lint`, story-check at 64210ac11, evidence-check --changed — exit 0; 7 mutants, 7 red. Not verified: Finder/Explorer on a real `.app` value; Windows.

Code: `src/main/ipc/claude-memory.ts:64-64` · key lines: 64

```ts
  showFolder: async (path) => (await import('electron')).shell.showItemInFolder(path),
```
