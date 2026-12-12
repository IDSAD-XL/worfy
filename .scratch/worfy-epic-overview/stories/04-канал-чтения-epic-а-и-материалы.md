# Code story — worfy-epic-overview 04: Канал чтения Epic-а и материалы — текст spec-а и Ticket-ов, ссылки, ADR-NNNN, папка Epic-а, watch

Kind: pr · Epic: worfy-epic-overview · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Текст spec-а не отдавал ни один канал: reader брал из spec-а только заголовок, `docs.read` отдаёт только `HANDOFF.md`
и ADR, `tickets.read` — только файлы Ticket-ов. Материалы Epic-а (черновик, разбор критика, ADR, заметки, прототипы)
worfy с Epic-ом не связывал, а watch корня Ticket-ов не видел файлов папки Epic-а вне `spec.md` и `issues/`. Обзору
Epic-а (Ticket-ы 05–09) нужен канал, который отдаёт всё это из того же источника, что reader workflow, и не читает
ничего за границей корня Ticket-ов и Workflow folder.

- Требование: [Что строить](../issues/04-канал-чтения-epic-а-и-материалы.md#что-строить)

## 2. Ссылка — от папки своего файла, граница — по тексту пути, до диска

Code: `src/shared/workflow/epic-materials.ts:230-239` · key lines: 232, 235, 236, 237, 238

```ts
export function locateLink(target: string, from: string, places: MaterialPlaces, paths: MaterialPathRules): { at: 'inside' | 'outside'; path: string | null } | { at: 'address' } {
  const scheme = SCHEME.exec(target)
  if (scheme) return scheme[1]!.toLowerCase() === 'file' ? { at: 'outside', path: null } : { at: 'address' }
  // A drive or a UNC path counts only as an absolute path of these rules (Windows), inside the boundary: `C:x` (the
  // drive's current folder) and a UNC path on POSIX are never resolved.
  if ((DRIVE.test(target) || DOUBLE_SEPARATOR.test(target)) && !paths.isAbsolute(target)) return { at: 'outside', path: null }
  if (DRIVE.test(target) && !/^[A-Za-z]:[\\/]/u.test(target)) return { at: 'outside', path: null }
  const path = paths.isAbsolute(target) ? paths.resolve(target) : paths.resolve(paths.dirname(from), target)
  return insideBoundary(places, path, paths) ? { at: 'inside', path } : { at: 'outside', path }
}
```

- Что делает: веб-адрес — не материал; `file:` — «not found». Путь с диском или UNC, который правила платформы не
  считают абсолютным (на POSIX, и `C:x` везде), — «not found» без разрешения. Остальное разрешается от папки файла со
  ссылкой (цель уже раскодирована: `%2e%2e` — это `..`) и сверяется с корнем Ticket-ов и Workflow folder.
- Почему здесь: Ticket называет новый чистый модуль `src/shared/workflow/epic-materials.ts`; правило «от папки самого
  файла» и «абсолютный путь — только внутри корня Ticket-ов и Workflow folder» записано в spec-е («Решено советником»,
  «Ссылки»).
- Без него: ссылка `../../../outside/secret.md` или `\\host\share\x.md` дошла бы до чтения с диска.
- Требование: [Что строить, п. 2](../issues/04-канал-чтения-epic-а-и-материалы.md#что-строить)
- Риски и пробелы test-ов: правила Windows проверены через `path.win32` на POSIX, не на Windows; двойное кодирование
  (`%252e`) остаётся именем файла внутри границы.

## 3. Тексты — из commit-а, на котором прочитана модель

Code: `src/main/ipc/epic.ts:62-69` · key lines: 66, 67, 68

```ts
async function readingOf(root: string, deps: EpicDeps, sha: string | null = null): Promise<Reading> {
  const layout = await deps.layout(root)
  if (layout.failed) throw new Error(layoutFailure(layout))
  const places: MaterialPlaces = { mode: layout.mode, ticketsRoot: layout.ticketsRoot, workflowFolder: layout.workflowFolder }
  const source = await resolveSource(layout.root, layout, { details: false, ...(deps.git === undefined ? {} : { git: deps.git }) })
  if (source.kind === 'ref') return { layout, places, ref: sha === null ? source : { ...source, sha }, allowed: [] }
  return { layout, places, ref: null, allowed: await workflowPlaces(layout, { home: deps.home }) }
}
```

- Что делает: источник выбирает `resolveSource` reader-а (ADR-0107): commit main в Full mode, диск в Silent mode или
  когда main не находится. `sha` — commit модели workflow (`readEpic` передаёт `model.source.sha`), чтобы факты
  `epic-status` и тексты были из одного commit-а. С диска читаются только места `workflowPlaces`.
- Почему здесь: brief и Ticket требуют «тот же источник, что reader workflow», без второго reader-а; почему именно
  commit модели, а не самый новый main, — не записано, это решение реализации.
- Без него: Full mode отдавал бы правку из checkout-а (mutant «Full читает диск» — 3 contract test-а красные).
- Требование: [Что строить, п. 1](../issues/04-канал-чтения-epic-а-и-материалы.md#что-строить)
- Риски и пробелы test-ов: случай, когда модель hub-а ещё на старом commit-е, а main уже ушёл, test-ом не покрыт.

## 4. Найден ли материал — symlink наружу не файл

Code: `src/main/ipc/epic.ts:179-186` · key lines: 181, 182, 184

```ts
async function found(reading: Reading, planned: readonly PlannedMaterial[], git: RefGitRunner | undefined): Promise<boolean[]> {
  const { ref } = reading
  if (ref === null) return Promise.all(planned.map(async (each) => each.inside && each.path !== null && (await onDisk(reading, each.path)) !== null))
  const rels = planned.map((each) => (each.inside && each.path !== null ? repoPathOf(reading, each.path) : null))
  const asked = [...new Set(rels.filter((rel): rel is string => rel !== null))]
  const files = asked.length === 0 ? new Set<string>() : new Set(await refTree(ref, '', asked, git).files(''))
  return rels.map((rel) => rel !== null && files.has(rel))
}
```

- Что делает: с диска материал проверяет `resolveProjectFile` (как у `tickets.read` и `shell.openInEditor`): symlink
  наружу и путь к share отказаны. Из commit-а — один `git ls-tree` по нужным путям; `files` берёт только обычные файлы,
  symlink (`120000`) не файл.
- Почему здесь: Ticket называет `resolveProjectFile` и `workflowPlaces` в «Где в коде»; почему граница у commit-а
  проверяется по списку файлов, а не по диску, — не записано.
- Без него: ссылка `link-out.md` в папке Epic-а на файл вне Project-а показывалась бы как найденная.
- Требование: [Что строить, п. 2](../issues/04-канал-чтения-epic-а-и-материалы.md#что-строить)
- Риски и пробелы test-ов: symlink, который ведёт внутрь границы, в commit-е тоже «not found»; test-а на это нет.

## 5. Watch материалов вне папки Epic-а — новые встают до закрытия старых

Code: `src/main/ipc/epic.ts:393-407` · key lines: 395, 399, 404, 405, 406

```ts
    const watchOutside = (): Promise<void> =>
      (rebuilding = rebuilding.then(async () => {
        const read = await readEpic(root, epic, this.deps).catch(() => null)
        if (read === null || entry.closed) return
        const byFolder = new Map<string, Set<string>>()
        for (const material of read.materials) {
          if (!material.found || material.path === null || liesIn(epicDir, material.path, paths)) continue
          const folder = paths.dirname(material.path)
          byFolder.set(folder, (byFolder.get(folder) ?? new Set()).add(material.path))
        }
        const next: (() => Promise<void>)[] = []
        for (const [folder, files] of byFolder) next.push(await this.watchFolder(folder, reading.allowed, (path) => files.has(path), report))
        const old = outer.splice(0, outer.length, ...next)
        for (const stop of entry.closed ? [...old, ...outer.splice(0)] : old) await stop()
      }).catch((error: unknown) => console.warn(`[epic] watching the materials of ${epic} failed`, error)))
```

- Что делает: папка Epic-а смотрится целиком; для материала вне неё — его папка, но только сам файл. После смены
  `spec.md` или Ticket-а набор пересчитывается по одному за раз, и новые watch встают раньше, чем закрываются старые.
- Почему здесь: Ticket требует watch материалов открытого обзора на время, пока обзор открыт; порядок «сначала новые»
  — из отладки: при закрытии старых до открытия новых правка в промежутке терялась (contract test краснел через раз).
- Без него: правка черновика Product Session в открытом обзоре не давала бы события.
- Требование: [Что строить, п. 3](../issues/04-канал-чтения-epic-а-и-материалы.md#что-строить)
- Риски и пробелы test-ов: в Full mode с диска не смотрится ничего — событие только смена commit-а main
  (`onMainRefMoved`); test на Windows-путь watch-а не запускался.

## 6. Вызовы одного окна, Project-а и Epic-а — по очереди

Code: `src/main/ipc/epic.ts:325-337` · key lines: 326, 327, 332

```ts
  private enqueue<T>(key: string, job: () => Promise<T>): Promise<T> {
    const before = this.queues.get(key) ?? Promise.resolve()
    const run = before.then(job)
    const settled = run.then(
      () => undefined,
      () => undefined,
    )
    this.queues.set(key, settled)
    void settled.then(() => {
      if (this.queues.get(key) === settled) this.queues.delete(key)
    })
    return run
  }
```

- Что делает: `epic.watch`, `epic.unwatch` и уход окна (`drop`) по одному ключу идут друг за другом: unwatch во время
  старта ждёт его и закрывает всё, что старт открыл; второй `epic.watch` сначала закрывает первый. Плюс второй
  страж — `adopt`: watch, открытый после закрытия записи, закрывается сразу.
- Почему здесь: review PR #2811, раунд 1 — счётчик `LinkSafeWatch` показал `{started: 1, closed: 0}` после unwatch во
  время старта, а два `epic.watch` по одному ключу оставляли watch без владельца.
- Без него: каждое такое окно оставляло бы открытый watch, который шлёт `epic.changed` без подписчика.
- Требование: [Что строить, п. 3](../issues/04-канал-чтения-epic-а-и-материалы.md#что-строить)
- Риски и пробелы test-ов: за очередью `adopt` не достижим, и его mutant выжил; он остаётся вторым стражем.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/epic-materials.test.ts test/contract/epic-read.test.ts` — exit 0, 33 test-а.
- Все test-ы модулей, которые импортируют тронутые файлы (22 файла, 868 test-ов), — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, красные: граница всегда «внутри» — 4 unit test-а; Full mode читает диск — 3 contract test-а; watch
  папки Epic-а молчит — 1; без раскодирования `%2e%2e` — 2; watch папки материала сообщает о соседях — 1; без очереди
  — 1; без очереди и без `adopt` — 3; без проверки NUL — 2; `changedAt` без `--first-parent` — 1. Выжил один: `adopt`
  выключен при включённой очереди.

## Проверить себя

1. Почему ссылка `C:/data/secret.md` в spec-е на Mac — «not found», а не файл с таким именем в папке Epic-а?
   - Ответ: путь с буквой диска, который правила POSIX не считают абсолютным, отказан до разрешения.
   - Строки: `src/shared/workflow/epic-materials.ts:235`
2. Откуда в Full mode берётся текст spec-а, если в checkout-е он изменён и не закоммичен?
   - Ответ: из git objects commit-а main, на котором прочитана модель workflow; диск в Full mode не читается.
   - Строки: `src/main/ipc/epic.ts:66`, `src/main/ipc/epic.ts:67`
3. Что сделает канал с файлом папки Epic-а, который — symlink на файл вне Project-а, в Silent mode?
   - Ответ: покажет его материалом «not found»: `resolveProjectFile` отказывает, и файл не читается.
   - Строки: `src/main/ipc/epic.ts:181`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> CI fix (head fc855f751, test-only, checked by the orchestrator on the delta since df174b74c — one file, test/contract/epic-read.test.ts, 6+/3-): run 48178536682 was red on two tests of the PR's own test file, both deterministic: (1) two `waitFor` limits written as bare numbers (test/contract/test-timeout-scale.test.ts:91) now go through `ms()` of test/time-scale.ts, unchanged in value; (2) on Windows the Full-mode test compared the main commit's text with the CRLF working-tree fixture (epic-read.test.ts:188); it now expects the blob of the commit (`git cat-file blob <main>:<spec>`). No source change. The round 2 verdict (2811-r2) stands for the code.
> Implementer's runs: test-timeout-scale, epic-read and epic-materials by name (40 tests) exit 0; pnpm typecheck 0; pnpm lint 0; story-check on the new head 0.
>
> Review depth: medium — the ticket's review depth; CI fix checked by the orchestrator on the delta
> Review tokens: not measured

Code: `test/contract/test-timeout-scale.test.ts:91-91` · key lines: 91

```ts
  it('no file under test/ and no configuration of the run writes a limit as a bare number', () => {
```
