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

## 3. Как показан материал: текст каналом, картинка Evidence по готовому адресу

Code: `src/renderer/epic-overview/MaterialsTab.tsx:105-115` · key lines: 107, 108, 109, 113

```ts
function MaterialBody({ projectId, read, material, view }: { projectId: string; read: EpicRead; material: EpicMaterial & { path: string }; view: MaterialView }) {
  const epic = read.overview.header.name
  const evidence = view.as === 'outside' && view.what === 'image' ? evidencePathOf(material.path, epic) : null
  const src = evidence === null ? null : evidenceFileAt(projectId, evidence, commitOf(read))
  const wanted = view.as === 'markdown' || view.as === 'code' || view.as === 'text' || view.as === 'svg'
  const answer = useMaterialText(projectId, read, material.path, wanted)
  const fileLink = useMemo(() => materialFileLink(read.materials, material.path), [read.materials, material.path])

  if (src !== null) return <EvidencePicture src={src} name={material.shown} />
  if (view.as === 'outside') {
    return <p className="w-eo__muted">{view.what === 'pdf' ? 'A PDF opens in the default app: worfy does not draw it here yet.' : 'This picture opens in the default app: worfy draws only the pictures of the Epic’s Evidence here.'}</p>
```

- Что делает: markdown, текст, код и SVG читаются каналом `epic.material`. Картинка из папки `evidence/` Epic-а
  берётся с адреса `worfy-image:`, который main уже отдаёт для Evidence, из commit-а, с которого прочитан обзор.
  Остальные картинки и PDF не читаются: у них есть кнопка «Open in default app».
- Почему здесь: `epic.material` отказывает бинарным файлам (`src/main/ipc/epic.ts`, `readMaterial`), а бриф запрещает
  трогать этот файл. Почему PDF не показан внутри, как предлагает «Итог» Ticket-а 01, сказано в «Итог» этого Ticket-а.
- Без него: картинки Evidence открывались бы только в чужой программе, а чтение байтов потребовало бы второго reader-а.
- Требование: [Что строить, п. 2](../issues/07-вкладка-materials.md#что-строить)
- Риски и пробелы test-ов: в окне Linked machine адрес Evidence идёт без метки Machine, и картинка, скорее всего, не
  загрузится. Тогда вкладка пишет «did not load». Живое окно не проверялось.

## 4. Две колонки, а колонка материала стоит на месте

Code: `src/renderer/epic-overview/MaterialsTab.tsx:378-390` · key lines: 381, 382, 383, 385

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

## 5. «Ask about this» пишет путь в поле ввода и ничего не отправляет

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

## 6. Library по Epic-у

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

## 7. Что сознательно не меняли

- `src/main/ipc/epic.ts`, `src/shared/ipc/epic.ts`: канал чтения остался прежним, так велел бриф.
- `src/main/window.ts`: третьего partition для PDF нет, PDF открывается снаружи.
- `src/shared/ipc/shell.ts`, `src/main/ipc/shell.ts`: запасные действия идут через существующий `shell.openInEditor`.

## 8. Как проверено

- `node scripts/vitest-electron.mjs` на 9 файлах test-ов, которые импортируют тронутые модули, — exit 0, 289 test-ов.
- До реализации новые test-ы были красными: 6 test-ов в четырёх файлах, файл вкладки не загружался.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, красные: `matchesEpic` всегда `true` — 4 test-а; «Ask about this» не пишет черновик — 2; ссылка материала
  ведёт и на ненайденный файл — 1.

## Проверить себя

1. Почему картинка `evidence/01.png` показана на месте, а `docs/product/look.png` — нет?
   - Ответ: первую отдаёт готовый адрес Evidence; вторую не читает ни один канал обзора, а `epic.material` отказывает
     бинарным файлам.
   - Строки: `src/renderer/epic-overview/MaterialsTab.tsx:107`
2. Что окажется в поле ввода Orchestrator-а после «Ask about this», если там уже был текст?
   - Ответ: прежний текст, а на новой строке путь файла в обратных кавычках; ничего не отправлено.
   - Строки: `src/renderer/epic-overview/ask-about.ts:42`
3. Почему открытие колонки spec-а не читает материал второй раз?
   - Ответ: колонка материала стоит на том же месте дерева в обоих режимах, React её не монтирует заново.
   - Строки: `src/renderer/epic-overview/MaterialsTab.tsx:384`
