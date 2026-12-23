# Code story — worfy-polish 354: Review pull request-а: текст, набранный во время Save, и Submit при открытом другом PR

Kind: pr · Epic: worfy-polish · Ticket: 354 · PR: - · Language: ru

## 1. Что было не так

Текст, дописанный во время Save, при следующем Save становился вторым комментарием. Submit одного PR закрывал Review mode другого.
Изменение, не записанное на полный диск, ждало следующего изменения или выхода. Диалог, открытый до ответа 502, не говорил, что review не
подтверждён.

- Требование: [Что происходит](../issues/354-review-pr-правка-во-время-save-и-чужой-submit.md#что-происходит)

## 2. Save заканчивает только свой popover

Code: `src/renderer/pr-review/review-comments.tsx:474-491` · key lines: 478, 479, 487, 491

```tsx
    const left = await save(open, input)
    const now = popoverNow.current
    if (left === null || now === null) return
    // `was` is made once for each opening: this popover, whatever was typed in it since Save.
    const same = now.was === open.was
    if (same && now.text.trim() === text) {
      setEditing(null)
      putPopover(null)
      setPicked(null)
      return
    }
    // More typed meanwhile, or this comment's Edit opened anew: it is on the comment as saved, and Save changes that one.
    // Any other popover is not this Save's, nor the Edit of a comment just like the one saved.
    if (!same && (edited === null || !sameComment(editingNow.current, edited) || commentPlace(left, refOf(edited)) !== -1)) return
    const saved: PlacedComment = { index: commentPlace(left, commentRefOf(edited?.index ?? left.length, input.comment)), comment: input.comment, by: 'person' }
    if (saved.index === -1) return
    setEditing(saved)
    putPopover({ ...now, id: boxKey(saved), text: same || holdsText(now) ? now.text : text, error: null, was: { ...now.was, text } })
```

- Что делает: узнаёт свой popover по объекту `was`, который создаётся один раз на открытие. Если в нём дописали, он становится Edit сохранённого комментария.
- Почему здесь: `review-comments.tsx` назван в «Где в коде».
- Без него: `editing` сброшен, а popover открыт, и следующий Save создаёт новый комментарий.
- Требование: [Что делаем](../issues/354-review-pr-правка-во-время-save-и-чужой-submit.md#что-делаем)
- Риски и пробелы test-ов: курсор в jsdom не виден; test проверяет, что поле — тот же элемент.

## 3. Submit закрывает только свой Review mode

Code: `src/renderer/pr-review/ReviewMode.tsx:320-335` · key lines: 320, 324, 335

```tsx
    submitEnded()
    // The person may have closed this Review mode while the Submit ran, and opened it again or on another PR: only this
    // PR's one ends, and asks for the comment being written in it.
    const now = useReviewMode.getState()
    const here = reviewOpenOn(now.open, projectId, row)
    const text =
      answer.outcome === 'already-submitted'
        ? `GitHub had this review of ${repo}#${number} already: it is marked submitted, nothing was posted again`
        : `Review sent to ${repo}#${number} · ${EVENT_WORDS[event]} · ${plural(posted, 'comment')}`
    showToast({ kind: 'success', key: `pr-review-submitted:${repo}#${number}`, text: here && now.unsaved ? `${text}. ${UNSAVED_LEFT}` : text })
    if (since !== null) {
      const copy = (): void => void globalThis.navigator?.clipboard?.writeText(since).catch((error: unknown) => console.error('[pr-review] copy failed', error))
      showToast({ kind: 'action', key: `pr-review-summary:${repo}#${number}`, text: `The summary you typed since is not in the review of ${repo}#${number}`, actions: [{ label: 'Copy it', run: copy }] })
    }
    refreshNow()
    if (here) endReviewMode()
```

- Что делает: смотрит, что открыто сейчас, а не когда нажали Submit; toast показывает всегда.
- Почему здесь: `ReviewMode.tsx` назван в «Где в коде».
- Без него: место чтения другого PR теряется.
- Требование: [Что делаем](../issues/354-review-pr-правка-во-время-save-и-чужой-submit.md#что-делаем)
- Риски и пробелы test-ов: ответ приходит от подставного bridge; настоящее окно не проверялось.

## 4. Незаписанное изменение пишется снова

Code: `src/main/github/pr-review-draft.ts:735-752` · key lines: 738, 747, 752

```ts
  private writeIn(file: string, pending: Pending, wait: number): void {
    if (pending.timer !== null) clearTimeout(pending.timer)
    pending.timer = null
    if (this.ended) return
    // A write that fails sets the next try itself.
    pending.timer = setTimeout(() => void this.exclusive(file, async () => this.write(file)).catch(() => undefined), wait)
    pending.timer.unref?.()
  }

  /** The changes of `file` were not written: the view is told, the log once for one reason, and the next try is set. */
  private notWritten(file: string, pending: Pending, error: unknown): void {
    // Written after all, discarded, or worfy quit meanwhile (flushSync): nothing waits.
    if (this.pending.get(file) !== pending) return
    const retry = this.options.retryMs ?? DRAFT_RETRY_MS
    const problem = `The review draft is not written yet: ${reasonOf(error)}. worfy tries again every ${retry / 1000} s, and when it quits`
    if (pending.problem !== problem) this.warn(`[pr-review] ${file} was not written: ${reasonOf(error)}`)
    pending.problem = problem
    this.writeIn(file, pending, retry)
```

- Что делает: после неудачной записи ставит следующую попытку через 5 секунд; после выхода timer не ставится.
- Почему здесь: очередь изменений живёт в `pr-review-draft.ts`. Константа лежит в `src/shared/ipc/pr-review.ts`: Review mode перечитывает черновик с той же паузой.
- Без него: при падении worfy показанный комментарий пропадает.
- Требование: [Что делаем](../issues/354-review-pr-правка-во-время-save-и-чужой-submit.md#что-делаем)
- Риски и пробелы test-ов: полный диск — подставленная ошибка `writeFile`.

## 5. Submit не отказывает из-за незаписанного изменения

Code: `src/main/github/pr-review-submit.ts:357-362` · key lines: 360

```ts
  private async read(root: string, repo: string, pr: number): Promise<ReviewDraft> {
    const read = await this.options.drafts.draft(root, repo, pr)
    // A problem beside the draft is a change not written yet: the mark `submitting` writes it, or nothing is posted.
    if (read.draft === null) throw new Refusal(`Not submitted: ${read.problem ?? `there is no review draft of ${repo}#${pr}`}`)
    return read.draft
  }
```

- Что делает: отказывает, только если черновика нет.
- Почему здесь: `problem` теперь стоит рядом с черновиком, пока изменение не записано; сам файл в «Где в коде» не назван.
- Без него: Submit отказывал бы до следующей попытки, хотя место на диске уже есть.
- Требование: [Что делаем](../issues/354-review-pr-правка-во-время-save-и-чужой-submit.md#что-делаем)
- Риски и пробелы test-ов: если диск всё ещё полон, отметка `submitting` не запишется, и POST не уйдёт; это проверяет test тикета 348.

## 6. Открытый диалог видит конец Submit

Code: `src/renderer/pr-review/FinishReviewDialog.tsx:110-117` · key lines: 110, 113, 114

```tsx
  if (!sending && current?.state === 'draft' && submitPending(current) !== opened.unfinished) {
    const next = openedOn(current, off, typedSummary(projectId, repo, number))
    setOpened(next)
    if (next.unfinished) setEvent(current.payload.event ?? 'COMMENT')
    setSummary(next.typed?.text ?? next.body)
    setAgentSummary(null)
    setRemoved(new Set())
  }
```

- Что делает: берёт новый черновик, только когда Submit запер тексты или освободил их; другие изменения черновика диалог не трогают.
- Почему здесь: `FinishReviewDialog.tsx` назван в «Где в коде».
- Без него: диалог предлагает Submit, который main отклонит.
- Требование: [Что делаем](../issues/354-review-pr-правка-во-время-save-и-чужой-submit.md#что-делаем)
- Риски и пробелы test-ов: набранный summary виден отдельным блоком под запертым; вид блока в окне не проверялся.

## 7. Неудачная запись не оставляет lock

Code: `src/main/github/pr-review-draft.ts:363-391` · key lines: 368, 372, 386

```ts
function lockTries(file: string): () => boolean {
  let refused = 0
  return () => {
    let lock: number | null = null
    try {
      lock = openSync(lockOf(file), 'wx')
    } catch (error) {
      if (!BUSY.has(codeOf(error) ?? '')) throw error
      refused = codeOf(error) !== 'EEXIST' && !lockThere(file) ? refused + 1 : 0
      if (refused >= REFUSED_TRIES) throw error
    }
    if (lock === null) {
      removeStale(file, Date.now())
      return false
    }
    try {
      try {
        writeFileSync(lock, `${process.pid}\n`)
      } finally {
        closeSync(lock)
      }
    } catch (error) {
      // Ours and empty (a full disk): left there, it would hold every writer until it goes stale.
      removeFile(lockOf(file))
      throw error
    }
    return true
  }
}
```

- Что делает: убирает созданный нами lock, если его текст не записался. EPERM и EACCES считает чужим lock-ом, только когда `.lock` есть.
- Почему здесь: повтор записи встречает lock снова и снова; тот же код исправлен в `harness/bin/pr-review-draft`.
- Без него: на полном диске каждая попытка ждала бы, пока пустой lock устареет, и держала чтение черновика и выход из worfy.
- Требование: [Что делаем](../issues/354-review-pr-правка-во-время-save-и-чужой-submit.md#что-делаем)
- Риски и пробелы test-ов: отказы диска и Windows подставлены в `openSync` и `writeFileSync`, настоящего полного диска не было.

## 8. Что сознательно не меняли

- Интервал записей и правило устаревшего lock-а прежние. `changeNow` без options значит то же, что раньше: изменение взято и ждёт.
- `pr-review-agent.ts` и `src/main/ipc/pr-review.ts` не тронуты.

## 9. Как проверено

- На коде тикета 348 новые test-ы красные: 15 красных, exit 1. На новом коде — exit 0, с `--repeats 9` тоже.
- 41 mutant красный (27 и 14 после review). Один сначала выжил, test дополнен.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. e2e и настоящее окно не запускались.

## Проверить себя

### 1. Человек нажал Save, потом Cancel и открыл Edit другого комментария. Что сделает ответ на Save?
Ответ: ничего: `was` другой, и комментарий в `editing` другой, поэтому popover остаётся как есть.
Строки: `src/renderer/pr-review/review-comments.tsx:474-491`

### 2. worfy выходит, пока запись идёт, и она не удалась. Останется ли timer?
Ответ: нет: `flushSync` записал изменения сам и поставил `ended`, поэтому `writeIn` ничего не ставит.
Строки: `src/main/github/pr-review-draft.ts:735-752`

### 3. Почему диалог не меняется, пока его собственный Submit идёт?
Ответ: main ставит отметку раньше ответа GitHub. Без проверки `sending` диалог назвал бы неподтверждённым Submit, который ещё идёт.
Строки: `src/renderer/pr-review/FinishReviewDialog.tsx:110-117`
