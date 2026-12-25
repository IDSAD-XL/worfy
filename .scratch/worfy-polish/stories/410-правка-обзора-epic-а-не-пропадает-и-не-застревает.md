# Code story — worfy-polish 410: Несохранённая правка обзора Epic-а видна и убирается, даже если файла больше нет; второе окно не стирает правку первого

Kind: pr · Epic: worfy-polish · Ticket: 410 · PR: - · Language: ru

## 1. Что было не так

Правка раздела до Save лежит в папке данных worfy. Если файл на main за это время переименовали, текст нельзя было ни показать, ни убрать. А если один раздел правили два окна, второе заменяло текст первого без слова: версия называла только blob main, а он у обеих правок один.

- Требование: [Что происходит (Full mode)](../issues/410-правка-обзора-epic-а-не-пропадает-и-не-застревает.md#что-происходит-full-mode)

## 2. Что показать, когда файла на main нет

Code: `src/main/ipc/epic.ts:358-369` · key lines: 364, 362, 367

```ts
export function overMain(main: MainFile | null, edit: StoredEdit | null, readOnly: string | null): Pick<EpicFile, 'text' | 'version' | 'pending' | 'readOnly'> {
  if (edit !== null && edit.text !== main?.text) {
    return {
      text: edit.text,
      version: readOnly === null ? { kind: 'main', blob: edit.base, edit: editMark(edit) } : null,
      readOnly,
      pending: main === null ? { base: edit.base, main: null, gone: true } : { base: edit.base, main: edit.base === main.blob ? null : main },
    }
  }
  if (main === null) return { text: '', version: null, readOnly: readOnly ?? 'the main branch has no such file any more', pending: null }
  return { text: main.text, version: readOnly === null ? { kind: 'main', blob: main.blob, edit: null } : null, readOnly, pending: null }
}
```

- Что делает: отдаёт текст правки с пометкой `gone`, а в версию кладёт blob main и hash самой правки. Без правки и без файла показывать нечего, и редактировать тоже.
- Почему здесь: файл назван в ticket-е: здесь чтение бросало ошибку.
- Без него: текст оставался бы только в `epic-edits.json`, а два окна по-прежнему называли бы одну версию.
- Требование: [Что делаем](../issues/410-правка-обзора-epic-а-не-пропадает-и-не-застревает.md#что-делаем)
- Риски и пробелы test-ов: файл больше 1 MB тоже считается отсутствующим: его обзор не читает. Отдельного test-а на это нет.

## 3. Discard edit

Code: `src/main/ipc/epic-edit.ts:178-190` · key lines: 182, 186

```ts
async function discardFull(reading: Reading & { ref: MainRef }, dataDir: string, target: Target, git: RefGitRunner | undefined): Promise<EpicFile> {
  const { path } = await editable(reading, target)
  const state = readEpicEdits(dataDir)
  const { main, current } = await shownOf(reading, path, state, git)
  if (sawAnother(mainVersion(target), current)) throw changedEdit(target.path)
  if (current === null) throw new Error(`${target.path}: no unsaved edit to discard`)
  const after: EpicEdits = {
    edits: state.edits.filter((each) => each.path !== path),
    kept: [...state.kept, { mode: 'full', path, edit: current, at: new Date().toISOString() }],
  }
  writeEpicEdits(dataDir, after)
  return fullAnswer(path, main, null, after)
}
```

- Что делает: убирает правку целиком и кладёт её текст в прежние версии. Правку, которую окно не видело, не убирает.
- Почему здесь: файл назван в ticket-е. Одного Undo мало: worfy помнит десять версий, и после одиннадцатой правки шагами назад до чистого файла не дойти.
- Без него: долгую правку убрать было бы нельзя, а случайное нажатие стоило бы набранного текста.
- Требование: [Что делаем](../issues/410-правка-обзора-epic-а-не-пропадает-и-не-застревает.md#что-делаем)
- Риски и пробелы test-ов: после закрытия обзора вернуть правку из окна нельзя, хотя текст в папке данных ещё есть.

## 4. Правка поверх чужой правки

Code: `src/main/ipc/epic-edit.ts:136-143` · key lines: 140, 141, 142

```ts
  if (sawAnother(version, current) || (current !== null && version.blob !== current.base)) {
    // Another window kept, undid or discarded an edit since this one read the file. The edit goes over the text of now
    // only while its section is still the one that was read there.
    const now = current === null ? main : { text: current.text, blob: current.base }
    const section = now === null ? null : sectionText(now.text, target.heading)
    if (now === null || section === null || target.was === undefined || lf(section) !== lf(target.was)) throw changedEdit(target.path)
    base = now
  } else if (current !== null) base = { text: current.text, blob: current.base }
```

- Что делает: окно присылает раздел таким, каким его прочитало (`was`), и он сравнивается с тем, что лежит сейчас. Раздел тот же — правка ложится поверх нового текста; другой — отказ, и ничего не записано.
- Почему здесь: файл и строка сравнения названы в ticket-е; там же — «версия раздела».
- Без него: второе окно стирало бы текст первого. А отказ по всему файлу запретил бы двум окнам править разные разделы, что раньше работало.
- Требование: [Что делаем](../issues/410-правка-обзора-epic-а-не-пропадает-и-не-застревает.md#что-делаем)
- Риски и пробелы test-ов: без `was` (вызов не из этого окна) правка поверх чужой получает отказ. В Silent mode версия по-прежнему одна на весь файл.

## 5. Undo той же правки, что на экране

Code: `src/main/ipc/epic-edit.ts:161-175` · key lines: 165, 166

```ts
async function undoFull(reading: Reading & { ref: MainRef }, dataDir: string, target: Target, git: RefGitRunner | undefined): Promise<EpicFile> {
  const { path } = await editable(reading, target)
  const state = readEpicEdits(dataDir)
  const { main, current } = await shownOf(reading, path, state, git)
  if (sawAnother(mainVersion(target), current)) throw changedEdit(target.path)
  const at = state.kept.findLastIndex((each) => each.mode === 'full' && each.path === path)
  if (at === -1) throw new Error(`${target.path}: nothing to undo`)
  const previous = (state.kept[at] as Extract<KeptVersion, { mode: 'full' }>).edit
  const after: EpicEdits = {
    edits: [...state.edits.filter((each) => each.path !== path), ...(previous === null ? [] : [previous])],
    kept: state.kept.filter((_, index) => index !== at),
  }
  writeEpicEdits(dataDir, after)
  return fullAnswer(path, main, previous, after)
}
```

- Что делает: сверяет версию так же, как Done, и работает без файла на main.
- Почему здесь: файл и функция названы в ticket-е. Сверку Undo ticket прямо не просит; она следует из его заголовка: второе окно не стирает правку первого.
- Без него: Undo старого окна снимал бы новую правку другого, и текста не осталось бы нигде.
- Требование: [Что делаем](../issues/410-правка-обзора-epic-а-не-пропадает-и-не-застревает.md#что-делаем)
- Риски и пробелы test-ов: прежняя версия worfy на Linked machine hash не присылает, для неё Undo остаётся без сверки.

## 6. Место для таких правок в обзоре

Code: `src/renderer/epic-overview/GoneEdits.tsx:151-185` · key lines: 154, 177

```tsx
export function GoneEdits({ edits }: { edits: EpicRead['edits'] }) {
  const [discarded, setDiscarded] = useState<readonly Discarded[]>([])
  const [restored, setRestored] = useState<string | null>(null)
  const gone = edits.filter((each) => each.gone === true && !discarded.some((other) => other.path === each.path))
  if (gone.length + discarded.length === 0) return null
  return (
    <section className="w-eo-ed__gone" aria-label="Edits of files main no longer has">
      <ul className="w-eo-ed__gone-list">
        {gone.map((each) => (
          <GoneEdit
            key={each.path}
            path={each.path}
            shown={each.shown}
            version={edits}
            focus={each.path === restored}
            onDiscarded={(edit) => {
              setRestored(null)
              setDiscarded((all) => [...all, edit])
            }}
          />
        ))}
        {discarded.map((each) => (
          <DiscardedEdit
            key={each.path}
            edit={each}
            onBack={() => {
              setRestored(each.path)
              setDiscarded((all) => all.filter((other) => other !== each))
            }}
          />
        ))}
      </ul>
    </section>
  )
}
```

- Что делает: рисует над вкладками правки с `gone` и только что убранные, с «Undo» у вторых.
- Почему здесь: ни одна вкладка файл уже не показывает, поэтому место — над ними. Файла в списке ticket-а нет, он добавлен туда Implementer-ом.
- Без него: main отдавал бы текст, но увидеть его было бы негде.
- Требование: [Что делаем](../issues/410-правка-обзора-epic-а-не-пропадает-и-не-застревает.md#что-делаем)
- Риски и пробелы test-ов: в Electron окно не открывали: вид проверен в headless Chromium, поведение — в jsdom.

## 7. Отказ не теряет набранного

Code: `src/renderer/epic-overview/SectionEditor.tsx:160-170` · key lines: 165, 166

```tsx
    if (isStale(reason)) {
      const now = await invoke('epic.material', { projectId: target.projectId, epic: target.epic, path: file.path })
      busy.current = false
      if (now.ok) {
        keep(now.value)
        addClash(file.path, { heading: editing.heading, mine: text, disk: now.value })
        closeSection(file.path)
        target.onEdited()
        return
      }
    }
```

- Что делает: читает файл заново и ставит рядом набранный текст и новую версию. Это прежний путь Silent mode, теперь общий.
- Почему здесь: ticket просит «как в Silent mode»; второго механизма нет.
- Без него: отказ показывал бы одну строку ошибки, а повторный Done отказывал бы снова.
- Требование: [Что делаем](../issues/410-правка-обзора-epic-а-не-пропадает-и-не-застревает.md#что-делаем)
- Риски и пробелы test-ов: если файл исчез и правки уже нет, редактор остаётся открытым с текстом и причиной.

## 8. Файл прочитан заново, а раздел ещё открыт

Code: `src/renderer/epic-overview/edits-store.ts:182-192` · key lines: 185, 188, 189

```ts
export function fileRead(path: string, file: EpicFile): void {
  useEditedSections.setState(({ open, clashes }) => {
    const section = open[path]
    const same = section !== undefined && file.version !== null && lf(sectionText(file.text, section.heading) ?? '') === section.base
    const refused = clashes[path]
    return {
      open: same ? { ...open, [path]: { ...section, version: file.version! } } : open,
      clashes: refused === undefined ? clashes : { ...clashes, [path]: refused.map((each) => ({ ...each, disk: file })) },
    }
  })
}
```

- Что делает: после своего Done или Undo ставит рядом с каждым отказанным текстом новый файл, а открытому разделу даёт новую версию, если его собственный текст не менялся.
- Почему здесь: добавлено после review; файла в списке ticket-а нет.
- Без него: Undo одного раздела вёл бы к отказу на Done другого, хотя спорить там не о чем.
- Требование: [Что делаем](../issues/410-правка-обзора-epic-а-не-пропадает-и-не-застревает.md#что-делаем)
- Риски и пробелы test-ов: перечитывание обзора само версию открытого раздела не меняет: тогда Done решает main.

## 9. Что сознательно не меняли

- `epic-edits.json` остался прежним: hash считается при чтении, поэтому правки прежней версии worfy читаются.
- Правка не переезжает к новому имени файла сама: этого не просит ticket.
- «Save» остаётся рабочей, когда main изменил файлы после правок: она убирает правку, которую main уже влил. Неактивна она, только если у всех правок нет файла.

## 10. Как проверено

- Без исправления в `src/main/ipc` и в окне красных новых test-ов 21, с ним зелёные; изменённые файлы с `--repeats 9` — exit 0.
- 34 соседних файла test-ов — exit 0; `gate fast` (lint, typecheck, unit test-ы) до review — exit 0.
- 43 mutant-а до review и 17 после, все красные.
- После review: `epic-edit`, `epic-read`, `epic-save`, `epic-overview-edit`, `link-access` с `--repeats 9`, все test-ы обзора, `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

### 1. Почему Done второго окна иногда проходит, хотя правка файла уже другая?
Ответ: сравнивается раздел, а не файл. Если первое окно правило другой раздел, терять нечего, и новый текст ложится рядом.
Строки: `src/main/ipc/epic-edit.ts:136-143`

### 2. Зачем Discard кладёт убранный текст в прежние версии?
Ответ: чтобы Undo мог его вернуть. Файла на main нет, другой копии текста тоже.
Строки: `src/main/ipc/epic-edit.ts:178-190`

### 3. Что увидит человек, если файл исчез, а правки не было?
Ответ: ничего нового. Чтение откажет, как раньше: пометка `gone` есть только у правки.
Строки: `src/main/ipc/epic.ts:358-369`
