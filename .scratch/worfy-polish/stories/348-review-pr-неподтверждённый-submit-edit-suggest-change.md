# Code story — worfy-polish 348: Review pull request-а: неподтверждённый Submit виден, Edit не теряет текст, Suggest change не обрезает строки

Kind: pr · Epic: worfy-polish · Ticket: 348 · PR: - · Language: ru

## 1. Что было не так

После Submit, который GitHub не подтвердил, Review mode показывал черновик до Submit. Удаление соседнего комментария закрывало открытый
Edit или направляло Save в чужой комментарий. Suggest change обрывался на code fence внутри строк. Отметка `submitting`, не записанная на
полный диск, записывалась позже, хотя ответ был «Not submitted».

- Требование: [Что происходит](../issues/348-review-pr-неподтверждённый-submit-edit-suggest-change.md#что-происходит)

## 2. После неудачного Submit черновик читается заново

Code: `src/renderer/pr-review/review-store.ts:144-147` · key lines: 145, 146

```ts
export function submitFailed(): void {
  useFailedSubmits.setState((state) => ({ seq: state.seq + 1 }))
  draftChanged()
}
```

- Что делает: сообщает о каждом Submit, который не прошёл; открытый Review mode читает черновик снова, список PR — тоже.
- Почему здесь: через store сообщение получает и Review mode, который закрыли и открыли, пока Submit шёл; сам `review-store.ts` в «Где в коде» не назван.
- Без него: полоса звала бы черновик обычным, а Discard писал бы «Nothing was on GitHub».
- Требование: [Что делаем](../issues/348-review-pr-неподтверждённый-submit-edit-suggest-change.md#что-делаем)
- Риски и пробелы test-ов: ответ приходит от подставного bridge в jsdom; настоящее окно не проверялось.

## 3. Комментарий узнают по строкам и стороне

Code: `src/shared/ipc/pr-review.ts:180-187` · key lines: 183, 184

```ts
export function commentPlace(comments: readonly ReviewComment[], ref: ReviewCommentRef): number {
  let found = -1
  comments.forEach((comment, index) => {
    if (comment.path !== ref.path || comment.line !== ref.line || comment.side !== ref.side || comment.start_line !== ref.start_line || comment.body !== ref.body) return
    if (found === -1 || Math.abs(index - ref.index) < Math.abs(found - ref.index)) found = index
  })
  return found
}
```

- Что делает: находит комментарий по файлу, строкам, стороне и тексту; из полностью одинаковых берёт ближайший к прежнему месту.
- Почему здесь: одно правило для main (`locate`) и окна; `ReviewCommentRef` объявлен в этом же файле.
- Без него: при одинаковом тексте на двух строках Save менял бы соседний комментарий.
- Требование: [Что делаем](../issues/348-review-pr-неподтверждённый-submit-edit-suggest-change.md#что-делаем)
- Риски и пробелы test-ов: `start_line` в ticket-е не назван, добавлен для одинакового текста на строке и на диапазоне с тем же концом.

## 4. Закрывается только Edit удалённого комментария

Code: `src/renderer/pr-review/review-comments.tsx:418-424` · key lines: 419, 420, 424

```tsx
      const left = answer.value.draft?.payload.comments ?? []
      const gone = (open: PlacedComment | null): boolean => sameComment(open, placed) && commentPlace(left, refOf(placed)) === -1
      if (gone(editingNow.current) || (edited && sameComment(editingNow.current, placed))) {
        setEditing(null)
        putPopover(null)
      }
      setMoving((was) => (gone(was) ? null : was))
```

- Что делает: смотрит в ответ main: Edit и Move кончаются, когда их комментария в черновике больше нет.
- Почему здесь: `review-comments.tsx` назван в «Где в коде».
- Без него: место в списке сдвигается после первого удаления, и второе закрывало бы чужой popover вместе с текстом.
- Требование: [Что делаем](../issues/348-review-pr-неподтверждённый-submit-edit-suggest-change.md#что-делаем)
- Риски и пробелы test-ов: положение popover-а на экране в jsdom не видно; test проверяет, что блок комментария не создаётся заново.

## 5. Fence длиннее содержимого

Code: `src/renderer/pr-review/review-comments.tsx:91-95` · key lines: 93

```tsx
function suggestionBlock(code: string): string {
  const longest = (code.match(/`+/gu) ?? []).reduce((most, run) => Math.max(most, run.length), 0)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}suggestion\n${code}\n${fence}`
}
```

- Что делает: берёт fence на один backtick длиннее самого длинного ряда в строках, но не короче трёх.
- Почему здесь: `review-comments.tsx` назван в «Где в коде».
- Без него: блок кончился бы на fence самого файла, и принятая правка удалила бы остаток строк.
- Требование: [Что делаем](../issues/348-review-pr-неподтверждённый-submit-edit-suggest-change.md#что-делаем)
- Риски и пробелы test-ов: разбор проверен через `remark-parse`, не на GitHub.

## 6. Незаписанная отметка снимается

Code: `src/main/github/pr-review-draft.ts:661-666` · key lines: 661, 663

```ts
          if (this.pending.get(file)?.changes.includes(change) !== true) return { repo, pr, draft, problem: null }
          if (options.orDrop === true) {
            pending.changes.splice(pending.changes.lastIndexOf(change), 1)
            if (pending.changes.length === 0) this.drop(file)
            return { ...(await this.answer(file, repo, pr)), problem: `The review draft could not be written: ${messageOf(error)}` }
          }
```

- Что делает: сначала проверяет, что изменения и правда нет в файле; затем с `orDrop` убирает из очереди только его.
- Почему здесь: `pr-review-draft.ts` назван в «Где в коде», очередь живёт в нём.
- Без него: следующая запись сделала бы черновик `submitting` без комментария, убранного в диалоге.
- Требование: [Что делаем](../issues/348-review-pr-неподтверждённый-submit-edit-suggest-change.md#что-делаем)
- Риски и пробелы test-ов: полный диск — это подставленная ошибка `writeFile`, не настоящий диск.

## 7. Что сознательно не меняли

- Script `pr-review-draft` и skill Agent review ref не используют: script только добавляет комментарии. Формат файла черновика прежний.
- Отметка `submitted` и возврат после отказа GitHub по-прежнему ждут следующей записи: review уже на GitHub или отказ уже получен.

## 8. Как проверено

- До правки новые test-ы красные, exit 1; после — exit 0, с `--repeats 9` тоже.
- 21 mutant красный. Один сначала выжил, test исправлен.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. e2e и настоящее окно не запускались.

## Проверить себя

### 1. Почему отметка `submitting` снимается, а отметка `submitted` ждёт следующей записи?
Ответ: без `submitting` POST не уходит, значит черновик должен остаться прежним. При `submitted` review уже на GitHub, и файл должен это узнать.
Строки: `src/main/github/pr-review-draft.ts:661-666`

### 2. Удалён один из двух полностью одинаковых комментариев, другой открыт в Edit. Что с текстом?
Ответ: остаётся: такой комментарий в черновике ещё есть, поэтому Edit не закрывается.
Строки: `src/renderer/pr-review/review-comments.tsx:418-424`

### 3. В ответе на Submit нет черновика. Что покажет полоса?
Ответ: то, что сейчас в файле: Review mode читает черновик снова после любого неудачного Submit.
Строки: `src/renderer/pr-review/review-store.ts:144-147`
