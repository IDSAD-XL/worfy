# Code story — worfy-polish 541: Epic overview и Review mode не теряют место и считают верно

Kind: pr · Epic: worfy-polish · Ticket: 541 · PR: - · Language: ru

## 1. Что было не так

Открытый PDF возвращался на первую страницу при любом изменении Epic-а, а одно неудачное чтение убирало весь Epic overview. В Review mode
плашка считала новые commit-ы не с той стороны списка. После смены base без push комментарий к удалённой строке вставал под чужую
строку с тем же номером и так уходил на GitHub.

- Требование: [Что получает человек](../issues/541-epic-overview-and-review-mode-keep-their-place.md#что-получает-человек)

## 2. Версия PDF

Code: `src/main/ipc/epic.ts:212-217` · key lines: 215

```ts
    for (const path of pdfs) {
      const real = await onDisk(reading, path)
      const info = real === null ? null : await stat(real).catch(() => null)
      if (info !== null) versions.set(path, `${info.size}-${info.mtimeMs}`)
    }
    return versions
```

- Что делает: у PDF на диске версия — его размер и время изменения. В Full mode (ветка ниже этого фрагмента) версия — blob файла в commit-е main.
- Почему здесь: пункт 1 ticket-а просит открывать PDF заново, только когда изменился сам файл. Прежний ответ `epic.read` об этом ничего не говорил.
- Без него: окно не отличает изменение PDF от изменения любого другого файла Epic-а.
- Требование: [Что делаем](../issues/541-epic-overview-and-review-mode-keep-their-place.md#что-делаем)
- Риски и пробелы test-ов: запись тех же байтов на диск меняет время, и PDF откроется заново. Test-ы идут над настоящим git и настоящими файлами, но без окна приложения.

## 3. Когда PDF открывается заново

Code: `src/renderer/epic-overview/MaterialsTab.tsx:157-184` · key lines: 160, 184

```tsx
  const refused = useRef(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (refused.current) setAttempt((count) => count + 1)
  }, [read])
  useEffect(() => {
    if (elsewhere) return
    let live = true
    let opened: string | null = null
    void invoke('epic.pdf.open', { projectId, epic, path: material.path }).then((result) => {
      if (!result.ok) {
        if (!live) return
        refused.current = true
        setState({ error: result.error })
        return
      }
      opened = result.value.token
      if (live) setState({ page: result.value })
      // Closed before main answered: main stops serving the PDF at once.
      else void invoke('epic.pdf.close', { token: opened })
    })
    return () => {
      live = false
      refused.current = false
      setState(null)
      if (opened !== null) void invoke('epic.pdf.close', { token: opened })
    }
  }, [projectId, epic, material.path, material.version, elsewhere, attempt])
```

- Что делает: среди причин открыть PDF заново теперь версия файла, а не новое чтение Epic-а. `attempt` растёт, только если main отказал: тогда следующее чтение спрашивает ещё раз.
- Почему здесь: ticket называет `PdfView`. Именно этот effect закрывал просмотрщик и просил новый.
- Без него: пока идёт работа, просмотрщик пропадает и открывается с первой страницы.
- Требование: [Что делаем](../issues/541-epic-overview-and-review-mode-keep-their-place.md#что-делаем)
- Риски и пробелы test-ов: test видит, что элемент `<webview>` остался тем же. Место и zoom внутри PDF в приложении не проверены.

## 4. Неудачное чтение

Code: `src/renderer/epic-overview/EpicOverview.tsx:479-480` · key lines: 480

```tsx
        if (result.ok) setState({ key, read: result.value })
        else setState((before) => ({ key, ...(before?.key === key && before.read !== undefined ? { read: before.read } : {}), error: failureReason('epic.read', result.error) }))
```

- Что делает: ошибка ложится рядом с прошлым удачным чтением того же открытия. Вид остаётся, причина стоит строкой над вкладками.
- Почему здесь: ticket называет `useEpicRead`.
- Без него: вместо обзора одна строка об ошибке, а после удачного чтения он открывается с первой вкладки.
- Требование: [Что делаем](../issues/541-epic-overview-and-review-mode-keep-their-place.md#что-делаем)
- Риски и пробелы test-ов: Epic, которого больше нет, тоже остаётся на экране, со строкой о причине.

## 5. Сколько новых commit-ов

Code: `src/renderer/pr-review/ReviewMode.tsx:243-244` · key lines: 244

```tsx
      const at = commits.findIndex((commit) => sameCommit(commit.sha, draftCommit))
      setNewCommits({ of: commitsFor, count: at < 0 ? null : at })
```

- Что делает: число новых commit-ов равно месту commit-а черновика в списке.
- Почему здесь: ticket называет `commitsFor`. И git, и чтение GitHub отдают список от нового к старому.
- Без него: начал на предпоследнем из пяти, плашка пишет «3 new commits» вместо «1».
- Требование: [Что делаем](../issues/541-epic-overview-and-review-mode-keep-their-place.md#что-делаем)
- Риски и пробелы test-ов: stub в test-ах отдавал обратный порядок и скрывал ошибку, теперь он отдаёт порядок main. Ответ настоящего GitHub не проверялся.

## 6. Та же ли это удалённая строка

Code: `src/shared/ipc/pr-review.ts:227-236` · key lines: 228, 234

```ts
export function oldLinesChanged(comment: ReviewComment, kept: string, hunks: readonly DiffHunk[]): boolean {
  if (comment.side !== 'LEFT' || (comment.start_side ?? 'LEFT') !== 'LEFT' || kept.trim() === '') return false
  const first = comment.start_line ?? comment.line
  const texts = kept.split(/\r?\n/u)
  return hunks.some((hunk) =>
    hunk.lines.some((line) => {
      const was = line.kind === 'add' || line.oldLine === null || line.oldLine < first || line.oldLine > comment.line ? undefined : texts[line.oldLine - first]
      return was !== undefined && was.trimEnd() !== line.text.trimEnd()
    }),
  )
```

- Что делает: сравнивает удалённые строки diff-а с текстом, который хранится с комментарием. Комментарий к новой стороне и комментарий без такого текста не сравниваются.
- Почему здесь: одно правило нужно и экрану (`review-comments.tsx`), и Submit (`pr-review-submit.ts`), ticket просит обе проверки.
- Без него: head прежний, номер строки в diff-е есть, и ничто не говорит, что под номером другая строка.
- Требование: [Что делаем](../issues/541-epic-overview-and-review-mode-keep-their-place.md#что-делаем)
- Риски и пробелы test-ов: агент не хранит текста старой стороны, поэтому его комментарий там по-прежнему стоит по номеру.

## 7. Пустая строка и неизвестные строки

Code: `src/renderer/pr-review/review-comments.tsx:427-437` · key lines: 437

```tsx
    const stored = draft?.anchors[placed.index]?.text ?? ''
    const code = stored !== '' ? stored : codeOfComment(comment, key)
    putPopover({
      id: boxKey(placed),
      key,
      path: comment.path,
      side: lineSideOf(comment.side),
      startLine: comment.start_line ?? comment.line,
      endLine: comment.line,
      code: code ?? '',
      known: code !== null,
```

- Что делает: popover помнит, известен ли текст строк. Пустой текст теперь значит «строка пустая», а не «строки не прочитаны».
- Почему здесь: пункт 5 ticket-а. Кнопка Suggest change пряталась по пустому `code`, а у двух разных случаев он одинаковый.
- Без него: заменить или убрать добавленную пустую строку предложением нельзя.
- Требование: [Что делаем](../issues/541-epic-overview-and-review-mode-keep-their-place.md#что-делаем)
- Риски и пробелы test-ов: у комментария не на строке diff-а кнопки по-прежнему нет: его строк никто не знает.

## 8. Второе окно

Code: `src/main/ipc/pr-review.ts:87-91` · key lines: 89

```ts
    defineHandler(prReviewDiscard, async ({ projectId, repo, number }, { event }) => {
      const answer = await access.drafts().discard(access.root(projectId), repo, number)
      access.changed?.({ projectId, repo, number }, event.sender)
      return answer
    }),
```

- Что делает: после Discard остальные окна читают черновик заново. То же у Viewed, Submit и Start review.
- Почему здесь: ticket называет этот файл. Сохранение и удаление комментария уже сообщали о себе так же.
- Без него: второе окно показывает отброшенный черновик и активный Finish review до Refresh.
- Требование: [Что делаем](../issues/541-epic-overview-and-review-mode-keep-their-place.md#что-делаем)
- Риски и пробелы test-ов: Start review в ticket-е не назван. Без него после Discard и нового ревью в первом окне второе осталось бы без черновика.

## 9. Что сознательно не меняли

- Текст и картинка в Materials читаются заново при каждом изменении, но старое стоит до нового ответа, и место не теряется.
- Комментарии после force-push остаются на commit-е черновика.

## 10. Как проверено

- Каждый новый test красный на коде main и зелёный с исправлением; mutant-ы красные.
- Test-ы затронутых модулей, проверка типов, eslint по изменённым файлам и `check-feature-docs` — exit 0.
- Gate fast, e2e, окно приложения и Windows не запускались.

## Проверить себя

### 1. Почему PDF, который main отказался показать, всё-таки спрашивается при следующем чтении Epic-а?
Ответ: места в нём ещё нет, терять нечего, а причина отказа могла уйти без изменения самого файла.
Строки: `src/renderer/epic-overview/MaterialsTab.tsx:160`

### 2. Почему head PR-а не выдаёт смену base?
Ответ: смена base не трогает ветку PR-а. Меняется только старая сторона diff-а, поэтому сравнивается её текст.
Строки: `src/shared/ipc/pr-review.ts:228`

### 3. Почему ошибку в счёте commit-ов не видели test-ы?
Ответ: stub отдавал список от старого к новому, а main отдаёт наоборот. На commit-е ровно в середине списка оба счёта совпадают.
Строки: `src/renderer/pr-review/ReviewMode.tsx:244`
