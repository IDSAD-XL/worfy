# Code story — worfy-polish 496: Agent review: конец хода, сбой хода и комментарий после конца видны человеку

Kind: pr · Epic: worfy-polish · Ticket: 496 · PR: - · Language: ru

## 1. Что было не так

Agent review, чей ход упал на Limits или был прерван, выглядело законченным. Ход короче 500 ms, наоборот, не кончался никогда: полоса так и писала
«Agent is writing the review…». А комментарий, который агент дописал после конца review, окно не показывало, и Submit удалял его из черновика молча.

- Требование: [Что происходит и что делаем](../issues/496-agent-review-end-and-late-comments.md#что-происходит-и-что-делаем)

## 2. Session говорит, чем кончился ход

Code: `src/main/agent/session.ts:1932-1934` · key lines: 1933

```ts
        const interrupted = event.interrupted || (this.interrupted && event.isError)
        this.turnEnds(interrupted ? TURN_INTERRUPTED : event.isError ? (event.error ?? 'The turn ended with an error') : null)
        this.emit({ ...event, interrupted })
```

- Что делает: на каждом `result` увеличивает счётчик законченных ходов и запоминает причину сбоя, `null` — сбоя нет. То же делают смерть процесса, ход, прерванный до старта агента, и ход, который кончился вместе с процессом при Restart.
- Почему здесь: ticket называет этот файл и просит брать конец хода из событий Session.
- Без него: после сбоя Session стоит `idle`, как после обычного хода, и отличить их нечем.
- Требование: [Что происходит и что делаем](../issues/496-agent-review-end-and-late-comments.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сбои играет поддельный агент; настоящий Claude Code не запускался.

## 3. Взгляд считает ходы, а не ловит busy

Code: `src/main/github/pr-review-agent.ts:485-490` · key lines: 487, 489

```ts
      const { count, failure: why } = session.turnsEnded
      // The Session counts its turns: one that began and ended between two looks was never seen busy.
      if (count !== entry.ended) {
        entry.turned = true
        failure = why
      }
```

- Что делает: сравнивает счётчик с тем, что был в начале review. Сдвинулся — ход был, и известно, чем он кончился. Со сбоем review получает `stopped`, без него `done`.
- Почему здесь: ticket называет `lookNow` местом обеих ошибок и просит общую правку. Ожидание фоновых задач осталось в `workOver`.
- Без него: ход между двумя взглядами не замечен, и review не кончается.
- Требование: [Что происходит и что делаем](../issues/496-agent-review-end-and-late-comments.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сбой до начала review не засчитывается, но test-а на это нет: Agent review всегда начинает новую Session.

## 4. Причина попадает в черновик одной строкой

Code: `src/main/github/pr-review-agent.ts:140-143` · key lines: 142

```ts
function markOf(sessionId: string, state: AgentReviewState, failure: string | null = null): { sessionId: string; state: AgentReviewState; reason: string | undefined } {
  const line = failure?.trim().split(/\r?\n/u, 1)[0] ?? ''
  return { sessionId, state, reason: line === '' ? undefined : journalReason(line, homedir()) }
}
```

- Что делает: берёт первую строку причины. `journalReason` пишет домашнюю папку как `~` и оставляет не больше 200 символов. Поле `reason` названо всегда, даже пустое.
- Почему здесь: `setAgent` сохраняет поля, которых новая отметка не назвала, поэтому старую причину надо стереть явно.
- Без него: новое review показывало бы причину прошлого сбоя.
- Требование: [Что происходит и что делаем](../issues/496-agent-review-end-and-late-comments.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: обрезка, `~` и стирание старой причины проверены; как длинная причина ложится в узкую полосу, глазами не смотрели.

## 5. За законченным review следят дальше

Code: `src/main/github/pr-review-agent.ts:555-560` · key lines: 557

```ts
    const works = IN_TURN.has(session.state) || session.backgroundTasks().length > 0
    const { count } = session.turnsEnded
    if (!works && count === entry.ended && !late.due) return
    entry.ended = count
    late.due = true
    const { draft, problem } = await this.deps.drafts.draft(pull.root, pull.repo, pull.number)
```

- Что делает: после `done` читает черновик, пока Session работает, и один раз после. Изменение уходит во все окна, отметка не пишется.
- Почему здесь: ticket просит, чтобы изменение после `done` дошло до открытого окна, а прежний watch на `done` снимался.
- Без него: дописанный комментарий не виден, пока черновик не прочитают заново.
- Требование: [Что происходит и что делаем](../issues/496-agent-review-end-and-late-comments.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: слежение кончается, когда Session закрыта. Правку файла без работы Session оно не видит, её ловит отказ Submit.

## 6. Человек продолжает остановленное review

Code: `src/main/github/pr-review-agent.ts:589-590` · key lines: 589

```ts
          if (draft?.agent?.sessionId !== entry.sessionId || draft.agent.reason === undefined || draft.state !== 'draft' || submitPending(draft)) throw LEAVE
          return { ...draft, agent: markOf(entry.sessionId, 'writing') }
```

- Что делает: когда Session review, остановившегося само, снова в ходе, возвращает в черновик `writing` и убирает причину. Конец этого хода отмечает review как обычно.
- Почему здесь: скрипт агента отказывает любому `stopped`, а ticket запрещает его менять. Остановку самого review от Stop и Take over отличает поле `reason`: после них его нет.
- Без него: после Limits и «continue» агент работал бы впустую, получая отказ со словами про Stop, которого никто не нажимал.
- Требование: [Что происходит и что делаем](../issues/496-agent-review-end-and-late-comments.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после перезапуска worfy это работает, только когда Review mode прочитал черновик при открытой Session.

## 7. Отметка возвращается с началом хода

Code: `src/main/github/pr-review-agent.ts:450-452` · key lines: 451

```ts
    entry.unobserve = this.deps.registry.observe((_sessionId, event) => {
      if (event.type === 'state') void this.look(key, pull, entry)
    })
```

- Что делает: смотрит на Session по событию её состояния. Запись отметки начинается в том же синхронном шаге, в котором сообщение уходит агенту.
- Почему здесь: взгляд раз в 500 ms мог бы прийти позже первой команды агента.
- Без него: первый комментарий нового хода мог бы получить отказ.
- Требование: [Что происходит и что делаем](../issues/496-agent-review-end-and-late-comments.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: запись занимает миллисекунды, а первая команда ждёт ответа модели. Если запись не удалась, её повторяет следующий взгляд, и команда до него получит отказ. С настоящим Claude Code не проверялось.

## 8. Submit не выбрасывает то, чего не показали

Code: `src/main/github/pr-review-submit.ts:425-433` · key lines: 426, 432

```ts
function refuseUnseen(draft: ReviewDraft, comments: readonly ReviewComment[], removed: readonly ReviewComment[] = []): void {
  const shown = [...comments, ...removed]
  const unseen = draft.payload.comments.filter((comment) => {
    const at = shown.findIndex((each) => sameComment(each, comment))
    if (at !== -1) shown.splice(at, 1)
    return at === -1
  })
  if (unseen.length > 0) throw new Refusal(unseenReason(unseen))
}
```

- Что делает: ищет в черновике комментарии, которых нет ни среди уходящих, ни среди убранных человеком. Есть хоть один — отказ с его местом.
- Почему здесь: ticket называет этот файл. Проверка идёт дважды, при первом взгляде и перед отметкой `submitting`: между ними проходят секунды.
- Без него: Submit записывает в черновик только показанное, и лишний комментарий пропадает.
- Требование: [Что происходит и что делаем](../issues/496-agent-review-end-and-late-comments.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на Submit, который GitHub не подтвердил, действует прежняя проверка тех же текстов.

## 9. Диалог называет убранное

Code: `src/renderer/pr-review/FinishReviewDialog.tsx:182-184` · key lines: 183

```tsx
    // Main refuses a comment of the draft it is not told of: one written since the dialog opened.
    const left = opened.comments.filter((each) => removed.has(each.index)).map((each) => each.comment)
    void invoke('prReview.submit', { projectId, repo, number, event, body: summary, comments, ...(left.length === 0 ? {} : { removed: left }), commit: opened.commit, head: headNow })
```

- Что делает: отправляет вместе с Submit список комментариев, убранных через Remove.
- Почему здесь: ticket просит, чтобы убранный комментарий отказа не давал, а знает о нём только диалог.
- Без него: любой Remove останавливал бы Submit.
- Требование: [Что происходит и что делаем](../issues/496-agent-review-end-and-late-comments.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверены вызов из диалога и ответ main процесса по отдельности, приложение целиком не запускалось.

## 10. Что сознательно не меняли

- Упавший ход сам не повторяется: ticket это исключает.
- `harness/bin/pr-review-draft` пишет, как раньше, в том числе в черновик, чей Submit GitHub не подтвердил.

## 11. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9` на изменённых файлах test-ов: exit 0. На 29 файлах затронутых модулей и их вызывающих: exit 0.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`: exit 0. Из 19 mutant-ов первого круга 18 красные, один поведения не меняет; 27 mutant-ов правки после review красные.

## Проверить себя

### 1. Почему для конца хода мало состояния `idle`?
Ответ: после сбоя и после Interrupt Session тоже стоит `idle`, а короткий ход кончается раньше, чем взгляд застанет `busy`. Счётчик ходов с причиной различает эти случаи.
Строки: `src/main/github/pr-review-agent.ts:485-490`

### 2. Окно уже получает поздние комментарии. Зачем ещё и отказ Submit?
Ответ: открытый диалог держит тексты, с которыми открылся, и комментарий, пришедший после этого, в нём не виден. Без отказа Submit удалил бы его из черновика.
Строки: `src/main/github/pr-review-submit.ts:425-433`

### 3. Почему после Limits сообщение в той же Session продолжает review, а после Stop нет?
Ответ: у review, остановившегося само, в черновике есть `reason`, и новый ход возвращает `writing`. Stop и Take over причину стирают: человек сам забрал review.
Строки: `src/main/github/pr-review-agent.ts:589-590`
