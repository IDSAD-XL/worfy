# Code story — worfy-polish 485: Окна: клик по уведомлению удалённой Session, «File not found», комментарий, удалённый в другом окне

Kind: pr · Epic: worfy-polish · Ticket: 485 · PR: - · Language: ru

## 1. Что было не так

Шесть мест, где окно молчало или показывало устаревшее. Клик по уведомлению удалённой Session поднимал окно, и больше ничего. «File not found» и chip молчавшей Linked machine стояли, хотя картинка уже была. Popover держал комментарий, которого нет. Story в Silent mode теряла anchor, если папка названа не так, как репозиторий на GitHub, а story по PR могла взять Ticket чужого репозитория.

- Требование: [Что происходит и что делаем](../issues/485-windows-leftovers.md#что-происходит-и-что-делаем)

## 2. Уведомление, которое ничего не открыло, говорит почему

Code: `src/renderer/canvas/overlays/NotificationTarget.tsx:172-173` · key lines: 172, 173

```tsx
      if (projects === undefined) sayNotOpened(NO_PROJECTS)
      else sayGone(root !== null && !projects.projects.some((each) => sameProjectRoot(each.path, root)) ? PROJECT_GONE : SESSION_NOT_FOUND)
```

- Что делает: когда ожидание Session кончилось, показывает один из трёх toast-ов: список Project-ов не загрузился, Project-а нет, Session не нашлась.
- Почему здесь: ticket называет `NotificationTarget.tsx`; раньше на этом месте заметка молча выбрасывалась.
- Без него: человек щёлкнул бы по уведомлению и не узнал, почему ничего не открылось.
- Требование: [Что происходит и что делаем](../issues/485-windows-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: закрытую Session окно не отличает от удалённой, поэтому текст называет обе возможности.

## 3. Спросить ещё раз

Code: `src/renderer/canvas/nodes/ask-again.ts:20-28` · key lines: 22, 23, 24

```ts
    const wait = (): void => {
      timer = setTimeout(() => {
        void imageFailure(src).then((status) => {
          if (over) return
          hear.current(status)
          wait()
        })
      }, everyMs)
    }
```

- Что делает: через `everyMs` после прошлого ответа спрашивает main, почему картинка не показывается, и передаёт ответ, если вопрос ещё нужен.
- Почему здесь: правило нужно двум окнам из ticket-а: матрице Evidence и картинке на Canvas; интервал у каждого свой.
- Без него: обе картинки ждали бы, пока окно откроют заново.
- Требование: [Что происходит и что делаем](../issues/485-windows-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящая Linked machine не проверялась; время в test-ах условное.

## 4. Только файл из папки

Code: `src/renderer/canvas/nodes/EvidencePreview.tsx:70-73` · key lines: 70, 72

```tsx
  useAskAgain(shownCommit === null && reason !== null && (reason !== FAILURE.ok || redrawn !== src) ? src : null, FOLDER_RETRY_MS, (status) => {
    if (reason === FAILURE.ok) setRedrawn(src)
    setFailure(status === 'ok' || src === null ? null : { src, reason: FAILURE[status] })
  })
```

- Что делает: спрашивает о файле, который читается из папки Project-а и не загрузился. Ответ «ok» убирает причину, и картинка рисуется.
- Почему здесь: ticket называет `EvidencePreview.tsx` и случай «commit-а нет».
- Без него: «File not found» стоял бы до нового открытия матрицы.
- Требование: [Что происходит и что делаем](../issues/485-windows-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: файл, который main отдаёт, а окно не рисует, пробуется ещё только один раз: если он дописывался дольше 5 секунд, нужно открыть матрицу заново.

## 5. Machine молчит, а связь есть

Code: `src/renderer/canvas/nodes/ImageNode.tsx:64-64` · key lines: 64

```tsx
  useAskAgain(plate === 'unreachable' && there ? src : null, SILENT_RETRY_MS, (status) => setFailed((current) => (status === 'ok' || current === null ? null : { ...current, status })))
```

- Что делает: пока Machine в списке на связи, а картинка не пришла, спрашивает её раз в 30 секунд.
- Почему здесь: ticket называет `ImageNode.tsx`. Обрыв связи даёт событие, а молчание — нет.
- Без него: chip «Linked machine is not reachable» стоял бы до перезагрузки окна.
- Требование: [Что происходит и что делаем](../issues/485-windows-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: картинка может появиться на полминуты позже самой Machine.

## 6. Комментарий удалён или изменён не здесь

Code: `src/renderer/pr-review/review-comments.tsx:528-533` · key lines: 528, 530, 531, 532

```tsx
    if (lost === null || open === null || own.current > 0) return
    const text = `The comment on ${whereOf(lost.comment)} was deleted or changed elsewhere.`
    if (holdsText(open)) offerCopy({ key: `pr-review-comment-lost:${open.text}`, text: `${text} Your text was not saved.`, label: 'Copy your text' }, open.text)
    else showToast({ kind: 'info', key: 'pr-review-comment-lost', text })
    setEditing(null)
    putPopover(null)
```

- Что делает: закрывает popover и говорит об этом toast-ом; если текст был набран, у toast-а есть кнопка «Copy your text». Изменения самого этого окна не считаются, а когда они закончились, черновик проверяется ещё раз.
- Почему здесь: ticket просит закрыть popover в `review-comments.tsx` и не терять набранный текст молча.
- Без него: человек правил бы удалённый комментарий и получил отказ только на Save.
- Требование: [Что происходит и что делаем](../issues/485-windows-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на другом commit-е PR-а popover остаётся, как и раньше: там причину говорит Save.

## 7. Остальные окна узнают

Code: `src/main/ipc/pr-review.ts:208-211` · key lines: 209, 210

```ts
export const tellOtherWindows: NonNullable<PrReviewDraftsAccess['changed']> = (pull, by) =>
  toEveryWindow((client) => {
    if (client !== by) emit(client, prReviewChanged, pull)
  })
```

- Что делает: шлёт `prReview.changed` всем окнам, кроме того, где комментарий сохранили или удалили.
- Почему здесь: файла в пункте ticket-а нет: без события другое окно не знает, что черновик изменился, и закрывать popover не по чему.
- Без него: popover закрылся бы только после нового чтения черновика по другой причине.
- Требование: [Что происходит и что делаем](../issues/485-windows-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: событие идёт окнам этой машины; два настоящих окна вместе не запускались.

## 8. Папка репозитория по имени на GitHub

Code: `src/main/stories/code.ts:220-227` · key lines: 223, 224, 227

```ts
  const found = new Map<string, string>()
  for (const folder of layout.repos.length > 0 ? layout.repos.map((one) => one.path) : [layout.root]) {
    for (const slug of await remotes(folder)) {
      const key = slug.toLowerCase()
      if (sameRepo(repo, slug) && !found.has(key)) found.set(key, folder)
    }
  }
  return found.size === 1 ? [...found.values()][0]! : null
```

- Что делает: если среди папок Profile-а такого имени нет, ищет его среди `origin` clone-ов и отдаёт папку, когда репозиторий один.
- Почему здесь: ticket называет `code.ts` и `PR: <имя на GitHub>#N` при другом имени папки.
- Без него: у story в Silent mode не было бы anchor-а, и код рядом с шагами не открывался бы.
- Требование: [Что происходит и что делаем](../issues/485-windows-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: одно имя у двух владельцев anchor-а не даёт: выбрать не по чему.

## 9. Ticket своего репозитория или никакого

Code: `src/main/stories/by-button.ts:197-201` · key lines: 199, 200

```ts
  const repoOf = (named: string | null): StoryRepo | null => {
    if (single) return repoNamed(repos, named)
    if (named === null) return clone(clones[0]!)
    return clones.some((one) => one?.toLowerCase() === named.toLowerCase()) ? clone(named) : repoNamed(repos, named)
  }
```

- Что делает: сверяет имя из строки `PR:` со всеми clone-ами Profile-а. Имя clone-а, которого нет на GitHub, не подходит ни к одному PR.
- Почему здесь: ticket называет `by-button.ts` и просит лучше не найти Ticket, чем взять чужой.
- Без него: из нескольких clone-ов на GitHub один — и любой Ticket с тем же номером PR считался бы его.
- Требование: [Что происходит и что делаем](../issues/485-windows-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: не удалось прочитать список clone-ов — story строится без Ticket-а.

## 10. Что сознательно не меняли

- Session, которая ещё загружается: ожидание прежнее, 10 секунд, и открывается она без toast-а.
- Файл Evidence из commit-а: он не меняется, поэтому main о нём повторно не спрашивают.
- «Move to line» для комментария, удалённого в другом окне, по-прежнему кончается отказом main.

## 11. Как проверено

- На базе новые test-ы красные; с исправлением зелёные, по десять раз каждый. Команды с exit code — в разделе «Готово, когда» ticket-а.
- 27 mutant-ов, все красные. typecheck, eslint изменённых файлов и `check-feature-docs` — exit 0.
- gate fast, e2e и окно Electron не запускались.

## Проверить себя

### 1. Почему toast не говорит «Session удалена»?
Ответ: окно знает только, что Session не нашлась за время ожидания; она могла быть и закрыта.
Строки: `src/renderer/canvas/overlays/NotificationTarget.tsx:172-173`

### 2. Почему свой Delete не вызывает toast «deleted or changed elsewhere»?
Ответ: пока идёт изменение этого окна, счётчик `own` больше нуля, и эффект ничего не делает.
Строки: `src/renderer/pr-review/review-comments.tsx:528-533`

### 3. Что будет со story по PR #12, если Ticket с `PR: lib#12` относится к clone-у без GitHub?
Ответ: этот Ticket не берётся: `lib` есть среди clone-ов, но среди репозиториев GitHub его нет.
Строки: `src/main/stories/by-button.ts:197-201`
