# Code story — worfy-memory 04: Раздел Settings → Claude memory: список по репозиториям, поиск, тип, кто записал, размер индекса

Kind: pr · Epic: worfy-memory · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Ticket 01 научил main читать Claude memory, но человек её по-прежнему не видел: в worfy не было ни раздела, ни IPC.
Ревью Ticket-а 01 оставило этому разделу, первому потребителю чтения, шесть замечаний: файл, удалённый во время
чтения, ронял весь список; запись читалась целиком без предела; symlink-и пропускались; ключ frontmatter со значением
на следующей строке давал null; имя папки считалось после NFC, а runtime кодирует путь как есть.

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

## 5. Папка в Finder — по пути, который нашёл main

Code: `src/main/ipc/claude-memory.ts:40-48` · key lines: 41, 42, 44

```ts
    defineHandler(claudeMemoryReveal, async ({ projectId, root }) => {
      const repo = (await deps.repos(projectId)).find((each) => resolve(each.path) === resolve(root))
      if (repo === undefined) throw new Error(`${root} is not a repository of the Project`)
      const [memory] = await readClaudeMemory([repo.path], deps.claude)
      if (!memory!.exists) throw new Error(`the memory folder does not exist yet: ${memory!.dir}`)
      const failure = await deps.openFolder(memory!.dir)
      if (failure) throw new Error(failure)
      return { path: memory!.dir }
    }),
```

- Что делает: окно присылает только Project и корень репозитория; main проверяет, что это репозиторий Project-а,
  сам находит папку памяти и открывает её, если она есть. Канал `local`, как `projects.removal.reveal`.
- Почему здесь: бриф просил взять существующий `shell.openInEditor`, но он отказывает в пути вне Project-а, а папка
  памяти лежит в Claude home; новый канал не принимает путь из окна вовсе.
- Без него: кнопка Open in Finder либо не работала бы, либо открывала бы путь, присланный окном.
- Требование: [Готово, когда, п. 4](../issues/04-раздел-settings-claude-memory.md#готово-когда)
- Риски и пробелы test-ов: `shell.openPath` в test-е заменён fake-ом; настоящий Finder не открывался.

## 6. Чтение файла памяти, которое выдерживает папку под записью

Code: `src/main/claude-home/memory.ts:312-335` · key lines: 319, 322, 323, 325, 327

```ts
async function readCapped(realDir: string, file: string): Promise<CappedText | null> {
  let real: string
  try {
    real = await realpath(join(realDir, file))
  } catch {
    return null
  }
  if (!insideFolder(realDir, real)) return null
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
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

- Что делает: файл открывается один раз, время берётся у открытого файла — удалённый между двумя вызовами больше не
  роняет список. Читается не больше 256 KB с отметкой `truncated`, без разрыва буквы. Symlink читается, только если
  ведёт внутрь папки.
- Почему здесь: замечания ревью Ticket-а 01 (`memory.ts:289-291`, `266-268`, `279`), которые бриф переносит в этот
  Ticket.
- Без него: раздел показал бы пустоту при записи runtime в ту же минуту, а symlink наружу дал бы прочитать чужой файл.
- Требование: [Что строить, п. 2](../issues/04-раздел-settings-claude-memory.md#что-строить)
- Риски и пробелы test-ов: гонку test создаёт подменой `node:fs/promises`, а не настоящим runtime.

## 7. Имя папки — путь как есть, как у runtime

Code: `src/main/claude-home/registry.ts:55-59` · key lines: 56

```ts
export function projectDirName(cwd: string): string {
  const name = cwd.replace(/[^a-zA-Z0-9]/g, '-')
  if (name.length <= MAX_DIR_NAME) return name
  return `${name.slice(0, MAX_DIR_NAME)}-${Math.abs(hash32(cwd)).toString(36)}`
}
```

- Что делает: кодирует путь без NFC, как `eU` в Claude Code 2.1.332: разложенная буква (NFD) — буква и `-`. Реестр
  transcript-ов сверяет папку с обеими формами корня (`rootSpellings` в `dirMatch`), так что Session с cwd в NFD
  под корнем в NFC по-прежнему находится.
- Почему здесь: замечание ревью Ticket-а 01 о `registry.ts:52`; spec, Q13 — одна функция для transcript-ов и памяти.
- Без него: репозиторий с NFD в пути искал бы память и transcript-ы не в той папке.
- Требование: [Решения по реализации](../spec.md#решения-по-реализации)
- Риски и пробелы test-ов: `claudeConfigKey` по-прежнему нормализует путь вне git в NFC; как runtime поступает там,
  не проверено.

## 8. Как проверено

Все 71 файл unit и contract test-ов, которые читают `claude-home/registry`, `claude-home/memory`, `renderer/settings`
и новые модули, плюс `link-access` и `ipc` — exit 0 (2278 passed). `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast
— exit 0, `[gate] green`. Одиннадцать мутантов (symlink наружу, предел 256 KB, блок frontmatter, NFC, формы корня,
порог near, байты вместо знаков, поиск по тексту, проверка репозитория и папки в reveal, фильтр по типу) — все
красные.

## Проверить себя

1. Почему Open in Finder не берёт путь папки из окна, хотя окно его показывает?
   Ответ: окну не доверяют; main сам проверяет, что корень — репозиторий Project-а, и сам находит папку.
   Строки: `src/main/ipc/claude-memory.ts:41-44`
2. Почему удалённая во время чтения запись больше не роняет весь список?
   Ответ: время берётся у уже открытого файла, а не вторым вызовом по пути; любой сбой даёт null, и запись пропускается.
   Строки: `src/main/claude-home/memory.ts:322-323`
3. Почему индекс из 12 000 букв кириллицы не даёт предупреждения?
   Ответ: порог считается в знаках UTF-16: 12 000 меньше 80 % от 25 000, хотя байт там 24 000.
   Строки: `src/shared/claude-memory.ts:30`
