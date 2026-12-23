# Code story — worfy-polish 327: Review mode после push автора: набранный комментарий не сохраняется, новый не написать

Kind: pr · Epic: worfy-polish · Ticket: 327 · PR: - · Language: ru

## 1. Что было не так

После push автора Save открытого popover-а молча ничего не делал, Close и уход PR из inbox выбрасывали набранный текст, а
draft без комментариев оставлял PR без «+» и без Discard.

- Требование: [Что происходит](../issues/327-review-mode-после-push-автора.md#что-происходит)

## 2. Почему комментарий нельзя сохранить

Code: `src/renderer/pr-review/review-comments.tsx:393-399` · key lines: 394, 396, 397

```ts
  const whyNot = (on: string | null): string | null => {
    if (draft === null || draftCommit === null || on === null) return 'The review draft is gone: discarded, or not read. Copy your text before you cancel'
    if (draft.state === 'submitted') return 'This review is submitted already. Copy your text before you cancel: Start a new review takes it'
    if (submitPending(draft)) return TEXTS_LOCKED
    if (!sameCommit(on, draftCommit)) return `The review is on ${short(draftCommit)} now, and your comment on the lines of ${short(on)}. Copy your text, cancel, and write it on the new lines`
    return canChange ? null : 'The pull request is being read: try again in a moment'
  }
```

- Что делает: popover помнит commit, на строках которого открыт. Draft на том же commit-е — комментарий сохраняется на него, какой бы head ни пришёл. Иначе причина показывается в popover-е, текст остаётся.
- Почему здесь: `review-comments.tsx` назван в «Где в коде».
- Без него: Save молчал бы, как раньше, или popover исчезал бы вместе с draft-ом.
- Требование: [Что делаем](../issues/327-review-mode-после-push-автора.md#что-делаем)
- Риски и пробелы test-ов: если строки уже нет в новом diff-е, popover стоит там, где был; место на экране проверено только чтением кода.

## 3. Main не берёт комментарий на строках другого commit-а

Code: `src/main/github/pr-review-draft.ts:461-467` · key lines: 462

```ts
    return this.change(root, repo, pr, (draft) => {
      if (draft !== null && !sameCommit(draftCommitOf(draft), input.head))
        throw new ReviewDraftRefusal(
          `The review draft is on ${draftCommitOf(draft).slice(0, 7)} now, not on ${input.head.slice(0, 7)} whose lines this comment is on: copy its text and write it on the lines of the review`,
        )
      return putComment(draft ?? newReviewDraft(repo, pr, input.head), input)
    })
```

- Что делает: `head` теперь значит commit, чьи строки комментируются. Draft на другом commit-е отказывает с причиной.
- Почему здесь: в «Где в коде» файла нет. Он нужен, потому что пустой draft теперь переезжает сам: другое окно worfy могло бы сохранить комментарий со строками старого commit-а.
- Без него: комментарий ушёл бы на GitHub на другую строку без предупреждения.
- Требование: [Готово, когда](../issues/327-review-mode-после-push-автора.md#готово-когда)
- Риски и пробелы test-ов: два окна проверены на уровне каналов, не в приложении.

## 4. Пустой draft переезжает под lock-ом файла

Code: `src/main/github/pr-review-draft.ts:511-517` · key lines: 512, 515, 516

```ts
      const left = this.left.get(file) ?? []
      const due = (draft: ReviewDraft): boolean => input.restart === true && emptyReview(draft) && ![draftCommitOf(draft), ...left].some((commit) => sameCommit(commit, input.head))
      // Asked again of the draft each time it is applied: a comment or an agent may have come into the file meanwhile.
      if (current.draft !== null && due(current.draft)) {
        this.left.set(file, [...left, draftCommitOf(current.draft)])
        return this.change(root, repo, pr, (draft) => (draft === null || due(draft) ? { ...newReviewDraft(repo, pr, input.head), viewed: draft?.viewed ?? {} } : draft), { now: true })
      }
```

- Что делает: `prReview.start` с `restart` начинает draft заново на новом head, если в нём ничего нет. Отметки Viewed остаются, GitHub повторно не читается. На commit, с которого draft уже ушёл, main его не возвращает: так просит окно, которое ещё не прочитало новый head.
- Почему здесь: решение должен принимать main: пара Discard и Start review из окна удалила бы комментарий, который агент или другое окно записали между ними.
- Без него: писать комментарии к PR после push было бы нельзя.
- Требование: [Что делаем](../issues/327-review-mode-после-push-автора.md#что-делаем)
- Риски и пробелы test-ов: draft с остановленным агентом, который ничего не написал, не переезжает: для него остаётся Discard. Покинутые commit-ы main помнит до перезапуска worfy; если автор вернул ветку назад force push-ем, тоже остаётся Discard.

## 5. Когда Review mode просит об этом

Code: `src/renderer/pr-review/ReviewMode.tsx:279-290` · key lines: 279, 281, 282

```tsx
  const stale = local && draft !== null && moved && emptyReview(draft) && !lineComments.open && finishing === null
  useEffect(() => {
    if (!stale || subject === null || typedSummary(projectId, repo, number) !== undefined) return
    void invoke('prReview.start', { projectId, repo, number, head: subject.headOid, files: [], restart: true }).then((answer) => {
      if (!answer.ok) {
        setNotice(failureReason('prReview.start', answer.error))
        return
      }
      takeAnswer(answer.value)
      draftChanged()
    })
  }, [stale, subject, draftCommit, generation, projectId, repo, number, takeAnswer])
```

- Что делает: просит, когда приходит новый head. Открытый popover, диалог Finish review и набранный Summary переезд задерживают.
- Почему здесь: `ReviewMode.tsx` назван в «Где в коде».
- Без него: draft переехал бы из-под комментария, который человек пишет.
- Требование: [Что делаем](../issues/327-review-mode-после-push-автора.md#что-делаем)
- Риски и пробелы test-ов: после отказа новая попытка — по Refresh или на следующем head.

## 6. Одно правило для всех выходов

Code: `src/renderer/pr-review/review-store.ts:99-106` · key lines: 100, 102

```ts
export function leaveReviewMode(): boolean {
  if (useReviewMode.getState().unsaved) {
    sayUnsaved()
    return false
  }
  closeReviewMode()
  return true
}
```

- Что делает: с набранным текстом Review mode не закрывается и говорит об этом. Так ведут себя Escape, Close, ← Inbox и выбор другого PR в колонке.
- Почему здесь: store не назван в «Где в коде»; правило лежит в нём, потому что выходы есть и в `ReviewMode.tsx`, и в `PrInboxView.tsx`.
- Без него: у каждой кнопки было бы своё поведение.
- Требование: [Что делаем](../issues/327-review-mode-после-push-автора.md#что-делаем)
- Риски и пробелы test-ов: смена Project-а сюда не входит: там текст по-прежнему теряется.

## 7. PR ушёл из списка

Code: `src/renderer/pr-inbox/PrInboxView.tsx:779-786` · key lines: 781, 784

```tsx
  const [reviewed, setReviewed] = useState<PrInboxRow | null>(null)
  if (reviewing && reviewed !== current.row) setReviewed(current.row)
  const kept = !reviewing && unsaved && reviewed !== null && reviewOpenOn(reviewOpen, snapshot.projectId, reviewed) ? (listed.find((row) => reviewOpenOn(reviewOpen, snapshot.projectId, row)) ?? reviewed) : null
  useEffect(() => {
    if (!reviewGone) return
    if (unsaved && reviewOpen !== null) sayUnsaved(`${reviewOpen.repo}#${reviewOpen.number} left the list. Save or cancel the comment you are writing: Review mode closes then`)
    else closeReviewMode()
  }, [reviewGone, unsaved, reviewOpen])
```

- Что делает: пока текст не сохранён, Review mode остаётся на последней прочитанной строке PR. Сохранён или отменён — закрывается.
- Почему здесь: `PrInboxView.tsx` назван в «Где в коде».
- Без него: `ReviewMode` размонтировался бы вместе с popover-ом.
- Требование: [Что делаем](../issues/327-review-mode-после-push-автора.md#что-делаем)
- Риски и пробелы test-ов: проверены уход одного PR, последнего PR, очистка и повтор поиска, notification о другом PR.

## 8. Как проверено

- На прежнем коде 21 test первой версии красный, exit 1; четыре test-а после review красные до своей правки; на новом exit 0, с `--repeats 9` тоже.
- 31 mutant красный. Пять сначала выжили, test-ы дополнены; лишний счётчик попыток убран.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. e2e и настоящее окно не запускались.

## Проверить себя

### 1. Почему переезд пустого draft-а решает main, а не окно?
Ответ: draft мог получить комментарий или агента после того, как окно его прочитало. Main проверяет это под lock-ом файла в момент записи.
Строки: `src/main/github/pr-review-draft.ts:511-517`

### 2. На какой commit ляжет комментарий, начатый до push?
Ответ: на commit draft-а, на строках которого открыт popover, а не на новый head.
Строки: `src/renderer/pr-review/review-comments.tsx:393-399`

### 3. Что задерживает переезд пустого draft-а?
Ответ: открытый popover, открытый диалог Finish review и Summary, набранный и не отправленный.
Строки: `src/renderer/pr-review/ReviewMode.tsx:279-290`
