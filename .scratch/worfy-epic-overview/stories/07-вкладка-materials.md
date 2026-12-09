# Code story — worfy-epic-overview 07: Вкладка Materials — список по видам, открытие на месте, две колонки, «Ask about this», плитки результатов

Kind: pr · Epic: worfy-epic-overview · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Обзор Epic-а получал от канала `epic.read` список материалов, но вкладка Materials говорила «Nothing here yet».
Материал открывался только снаружи, через `shell.openInEditor`. У Library был фильтр только по виду результата, по
Epic-у фильтра не было.

- Требование: [Что происходит](../issues/07-вкладка-materials.md#что-происходит)

## 2. Ссылка внутри материала ведёт только на найденный материал

Code: `src/renderer/epic-overview/materials.ts:153-162` · key lines: 154, 158, 159

```ts
export function materialFileLink(materials: readonly EpicMaterial[], path: string): (href: string) => string | null {
  const folder = normal(path).replace(/\/[^/]*$/u, '')
  return (href) => {
    const target = targetOf(href)
    if (target === '') return null
    const wanted = normal(isAbsolute(target) ? target : `${folder}/${target}`)
    const material = materials.find((each) => each.found && each.path !== null && normal(each.path) === wanted)
    return material?.path ?? null
  }
}
```

- Что делает: ссылка в открытом материале считается от папки самого материала и открывает только тот файл, который
  канал Ticket-а 04 нашёл внутри границы чтения. Любая другая ссылка показана как «(not found)» и ничего не открывает.
- Почему здесь: spec, «Решено советником», «Ссылки»: относительная ссылка считается от папки самого файла. Бриф
  велит не заводить второй reader.
- Без него: ссылка `../../../../elsewhere/x.md` из заметки открыла бы файл вне корня Ticket-ов и Workflow folder.
- Требование: [Что строить, п. 2](../issues/07-вкладка-materials.md#что-строить)
- Риски и пробелы test-ов: ссылки на файлы, которых нет среди материалов, но которые лежат внутри границы, тоже
  показаны как «(not found)». Так задумано, но человеку может быть непонятно.

## 3. Байты картинки и PDF — в той же границе чтения, что и текст

Code: `src/main/ipc/epic.ts:429-447` · key lines: 432, 437, 442, 443

```ts
export async function bytesOf(reading: Reading, path: string, max: number, git: RefGitRunner | undefined, cat: CatFileRunner = catFile): Promise<{ path: string; bytes: Buffer }> {
  const outside = (): Error => new Error(`${path} is outside the Tickets root and the Workflow folder`)
  const tooLarge = (): Error => new Error(`${path} is larger than ${max} bytes`)
  if (!paths.isAbsolute(path) || !insideBoundary(reading.places, paths.resolve(path), paths)) throw outside()
  const { ref } = reading
  if (ref !== null) {
    const resolved = paths.resolve(path)
    const rel = repoPathOf(reading, resolved)
    if (rel === null) throw outside()
    const listed = await (git ?? runGit)(ref.top, ['--literal-pathspecs', 'ls-tree', '-l', '-z', '--full-tree', ref.sha, '--', rel]).catch(() => '')
    // `<mode> <type> <oid> <size>\t<path>`, the size padded with spaces.
    const record = listed.split('\0').find((each) => each.slice(each.indexOf('\t') + 1) === rel && each.includes('\t'))
    const [mode, type, oid, size] = record === undefined ? [] : record.slice(0, record.indexOf('\t')).trim().split(/\s+/u)
    if (type !== 'blob' || mode === '120000' || oid === undefined || !/^[0-9a-f]+$/u.test(oid)) throw new Error(`${path} is no file of the main branch`)
    if (!(Number(size) <= max)) throw tooLarge()
    const [bytes] = parseCatFile(await cat(ref.top, `${oid}\n`), 1)
    if (bytes == null) throw new Error(`${path} is no file of the main branch`)
    if (bytes.length > max) throw tooLarge()
    return { path: resolved, bytes: Buffer.from(bytes) }
```

- Что делает: читает байты одного файла для каналов `epic.image` (картинка, до 4 МБ) и `epic.pdf.open` (PDF, до
  20 МБ). Путь должен лежать в корне Ticket-ов или Workflow folder. В Full mode файл берётся из commit-а main: symlink
  (`120000`) — не файл, размер известен из `ls-tree -l` до чтения байтов. В Silent mode путь проходит
  `resolveProjectFile`, как у текста. Вкладка делает из байтов картинки object URL для `<img>`.
- Почему здесь: бриф rework разрешил менять `src/main/ipc/epic.ts`; граница та же, что у `fileOf`, второго reader-а
  нет. Канал `epic.image` — `project`/`read`, поэтому окно Linked machine читает картинку на Machine Project-а.
- Без него: на месте показывались бы только картинки `evidence/`, а в окне Linked machine и они бы не грузились.
- Требование: [Что строить, п. 2](../issues/07-вкладка-materials.md#что-строить)
- Риски и пробелы test-ов: base64 через IPC — 4 МБ картинки дают около 5,3 МБ строки. Живое окно не проверялось.

## 4. PDF: схема отдаёт только открытый файл

Code: `src/main/epic/pdf-viewer.ts:117-123` · key lines: 119, 120, 122

```ts
  serve(url: string): Response {
    for (const viewer of this.open.values()) {
      if (withoutHash(url) !== viewer.src) continue
      return new Response(new Uint8Array(viewer.bytes), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
    }
    return notFound()
  }
```

- Что делает: обработчик схемы `worfy-pdf` на сессии in-memory partition `worfy-pdf-viewer` отдаёт байты PDF только
  по адресу открытого просмотрщика (`worfy-pdf://<token>/<имя>`), якорь `#page=2` — тот же адрес. Другой token, другое
  имя, закрытый просмотрщик и ушедшее окно получают 404. `<webview>` прикрепляется только на этом partition, по адресу,
  который ждёт его окно, без preload, Node, `allowpopups` и атрибута `plugins` (`pdfAttachRefusal`).
- Почему здесь: так предлагает «Итог» Ticket-а 01: по образцу просмотрщика прототипов, `webPreferences` главного окна
  не меняются.
- Без него: страница просмотрщика могла бы получить любой файл, который назовёт её адрес.
- Требование: [Готово, когда, п. 6](../issues/07-вкладка-materials.md#готово-когда)
- Риски и пробелы test-ов: показ PDF просмотрщиком Chromium по своей схеме не проверен — нужен e2e на собранном
  приложении. Сессия пропускает `chrome-extension:`, `chrome:`, `blob:`, `data:` и `about:` для самого просмотрщика:
  этот список выведен из «Итог» Ticket-а 01, а не из живого запуска.

## 5. Две колонки, а колонка материала стоит на месте

Code: `src/renderer/epic-overview/MaterialsTab.tsx:446-458` · key lines: 449, 450, 451, 453

```ts
  const two = beside !== null
  return (
    <div className="w-eo-mat w-eo-mat--open" data-testid="epic-overview-materials">
      <div className="w-eo-mat__columns" data-testid={two ? 'materials-columns' : undefined}>
        {two ? <BesideColumn projectId={projectId} read={read} beside={beside} share={share} onClose={() => setBeside(null)} /> : null}
        {two ? <SplitDivider share={share} min={LEAST} reset={HALF} onMove={setShare} onCommit={setShare} label="Width of the columns" title="Drag to change the width of the columns; double-click for half and half" /> : null}
        <div className={two ? 'w-eo-mat__column w-eo-mat__column--material' : 'w-eo-mat__column w-eo-mat__column--material w-eo-mat__column--alone'}>
          <MaterialViewer projectId={projectId} read={read} material={material} beside={beside} onBeside={setBeside} onClose={close} />
        </div>
      </div>
    </div>
  )
}
```

- Что делает: рядом с материалом встаёт spec или полный текст Ticket-а, между ними divider кита. Одно дерево служит
  и одной колонке, и двум, поэтому колонка материала при открытии и закрытии соседней не монтируется заново и не
  читается второй раз.
- Почему здесь: Ticket, «Что строить», п. 3: ширина колонок меняется, закрытие колонки возвращает одну. Почему
  divider взят из `session/SplitDivider.tsx`, не записано.
- Без него: при каждом «Beside the spec» материал читался бы заново и на миг показывал «Reading…».
- Требование: [Что строить, п. 3](../issues/07-вкладка-materials.md#что-строить)
- Риски и пробелы test-ов: ширина проверена клавишей; перетаскивание мышью покрыто только test-ами самого divider-а.

## 6. «Ask about this» пишет путь в поле ввода и ничего не отправляет

Code: `src/renderer/epic-overview/ask-about.ts:35-44` · key lines: 38, 41, 42, 43

```ts
export async function askAboutFile(projectId: string, path: string): Promise<string | null> {
  // A read-only screen (worfy-link ticket 25) shows the Orchestrator without an input field.
  const readOnly = readOnlyNow()
  if (readOnly !== null) return readOnly
  const node = await orchestratorNode(projectId)
  if (typeof node !== 'string') return `The Orchestrator could not be opened: ${node.refused}`
  const key = draftKey('chat', projectId, node)
  keepDraft(key, withReference(readDraft(key), path))
  return (await openOrchestrator(projectId)) ?? null
}
```

- Что делает: дописывает путь файла в черновик поля ввода Orchestrator-а и показывает разговор с ним. Ничего не
  отправляется: вопрос человек пишет и отправляет сам.
- Почему здесь: Ticket оставляет выбор «вложение или ссылка» implementer-у по `attach-files.ts`. Вложение там — байты
  `File`, который человек вставил сам. У обзора есть только путь, поэтому передаётся ссылка.
- Без него: человеку пришлось бы копировать путь руками.
- Требование: [Что строить, п. 4](../issues/07-вкладка-materials.md#что-строить)
- Риски и пробелы test-ов: на экране только для чтения кнопка возвращает подсказку и ничего не пишет; test-а на это
  нет.

## 7. Library по Epic-у

Code: `src/shared/results/library.ts:61-63` · key lines: 62

```ts
export function matchesEpic(result: Result, epic: string | null): boolean {
  return epic === null || result.origin.epic === epic
}
```

- Что делает: оставляет результаты одного Epic-а; `null` оставляет все. Поле «Epic» в Library и «View all in
  Library» из обзора идут через это правило вместе с фильтром по виду и поиском.
- Почему здесь: Ticket называет `src/shared/results/library.ts`; правило «связь добавляет тот Epic, что идёт вторым» —
  решение владельца в spec-е.
- Без него: «View all in Library» открывал бы все результаты Project-а.
- Требование: [Что строить, п. 6](../issues/07-вкладка-materials.md#что-строить)
- Риски и пробелы test-ов: нет.

## 8. Что сознательно не меняли

- `epic.material`: текст по-прежнему только текст; байты читают новые каналы `epic.image` и `epic.pdf.open`.
- `webPreferences` главного окна в `src/main/window.ts`: в файле добавлена только ветка `will-attach-webview` для
  partition PDF.
- `src/shared/ipc/shell.ts`, `src/main/ipc/shell.ts`: запасные действия идут через существующий `shell.openInEditor`.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на 46 файлах test-ов, которые импортируют тронутые модули, — exit 0, 1480 test-ов.
- До реализации новые test-ы были красными: первый раунд — 6 test-ов в четырёх файлах; переделка — attach-policy и
  `epic-pdf-viewer` (4 test-а и ненайденный модуль), `epic-read` (3), вкладка на старом коде (7).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, красные: `matchesEpic` всегда `true` — 4 test-а; «Ask about this» не пишет черновик — 2; ссылка материала
  ведёт и на ненайденный файл — 1; без проверки атрибута `plugins`; схема отдаёт PDF по любому адресу; без предела
  размера в Full mode; без проверки расширения настоящего файла; вкладка не закрывает просмотрщик PDF.
- После ревью high: ветки PDF в `installWebPolicy` проверены в `test/contract/web-policy.test.ts`; главный фрейм не
  уходит на `data:`, `chrome:` и другой файл того же token; guest чужого окна остановлен; файл больше 4 МБ отказан до
  `git cat-file`; картинка с чужой сигнатурой отказана (`bytesArePicture`). Mutant каждой из этих проверок красный.

## Проверить себя

1. Почему `docs/product/look.png` из commit-а main показан, а symlink `docs/link-out.png` на файл снаружи — нет?
   - Ответ: байты читаются в той же границе, что и текст; в commit-е symlink имеет mode `120000` и файлом не считается.
   - Строки: `src/main/ipc/epic.ts:442`
2. Что окажется в поле ввода Orchestrator-а после «Ask about this», если там уже был текст?
   - Ответ: прежний текст, а на новой строке путь файла в обратных кавычках; ничего не отправлено.
   - Строки: `src/renderer/epic-overview/ask-about.ts:42`
3. Почему открытие колонки spec-а не читает материал второй раз?
   - Ответ: колонка материала стоит на том же месте дерева в обоих режимах, React её не монтирует заново.
   - Строки: `src/renderer/epic-overview/MaterialsTab.tsx:452`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> PR #2828 (worfy-epic-overview 07), head a563aba3f, rebase onto main ef05a46c1 checked by the orchestrator (range-diff: 5 commits, 2 unchanged, 3 changed only by the conflict resolutions).
> - src/renderer/epic-overview/EpicOverview.tsx mounts all five tabs (TicketsTab from main, MaterialsTab, WorkTab); the empty-tab placeholder is gone with its last user; test/unit/epic-overview-view.test.tsx walks Spec, Tickets, Materials, Work; docs/features/epic-frames.md keeps both the Tickets and the Materials paragraphs and main's e2e line.
> - Implementer's run on the new head: typecheck, lint, story-check exit 0; 20 test files, 567 tests, exit 0.
>
> Review depth: high — PDF viewer webview (delta check of a rebase by the orchestrator)
> Review tokens: not measured
