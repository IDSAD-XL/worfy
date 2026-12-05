# Code story — worfy-polish 201: `stories.ask` через Link обрывается на 30 секундах

Kind: pr · Epic: worfy-polish · Ticket: 201 · PR: - · Language: ru

## 1. Что было не так

Вопрос к строке Code story держал один вызов `stories.ask` весь ответ модели. На Linked machine связь ждёт ответа 30
секунд, потом окно показывало «did not answer in time», а ответ там готовился дальше и терялся для окна.

- Требование: [Что происходит](../issues/201-stories-ask-через-link-обрывается-на-30-секундах.md#что-происходит)

## 2. main помнит, чем кончился вопрос, и отдаёт его конец по id

Code: `src/main/stories/ask.ts:306-330` · key lines: 309,312,326,328

```ts
    // Registered before the first wait, so a Stop pressed while the Vendor is asked what it can do is not lost.
    const stop = new AbortController()
    const outcome = this.answer(request, question, stop, onActivity)
    this.running.set(request.questionId, { stop, outcome })
    try {
      const ended = await outcome
      this.ended.set(request.questionId, ended)
      for (const id of [...this.ended.keys()].slice(0, Math.max(0, this.ended.size - ASK_ENDED_KEPT))) this.ended.delete(id)
      return ended
    } finally {
      this.running.delete(request.questionId)
    }
  }

  /**
   * The end of question `questionId` asked before, for a window whose wait for it the link gave up (worfy-polish 201):
   * the same outcome its ask() gives, while it runs or after it ended; null when no question under that id is known.
   * Nothing is asked again.
   */
  follow(questionId: string): Promise<StoryAskOutcome> | null {
    const run = this.running.get(questionId)
    if (run !== undefined) return run.outcome
    const ended = this.ended.get(questionId)
    return ended === undefined ? null : Promise.resolve(ended)
  }
```

- Что делает: идущий вопрос хранит рядом со Stop свой `Promise`; кончившийся оставляет итог в списке последних 20. `follow` отдаёт тот же `Promise` или сохранённый итог, неизвестный id — `null`.
- Почему здесь: Ticket называет `src/main/stories/ask.ts`; почему 20 — выбор автора, в «Итоге».
- Без него: окну, потерявшему ответ, нечего было бы ждать, кроме нового вопроса модели.
- Требование: [Что строить](../issues/201-stories-ask-через-link-обрывается-на-30-секундах.md#что-строить)
- Риски и пробелы test-ов: после перезапуска Linked machine или больше 20 вопросов итог забыт — окно получает `failed`.

## 3. Handler не задаёт второй вопрос

Code: `src/main/ipc/stories.ts:462-467` · key lines: 467

```ts
  defineHandler(storiesAsk, async ({ questionId, projectId, folder, story, about, code, question, key: madeKey, follow }, { event }) => {
    // Made before the first wait: under WORFY_AGENT=fake the asker's fake agent puts its release on globalThis when it
    // is made, and an e2e test releases the answer as soon as the progress bar shows.
    const answering = asker()
    // The link lost the answer to the window (worfy-polish 201): the end of the same question, and no second one.
    if (follow === true) return (await answering.follow(questionId)) ?? { status: 'failed' as const, reason: `The question ${questionId} is not known here: its answer is lost. Ask it again.` }
```

- Что делает: вызов с `follow: true` возвращается до чтения gh, git и workflow model: ждёт конец того же вопроса или отвечает `failed` со словами.
- Почему здесь: Ticket называет `src/main/ipc/stories.ts` и требует «второй вопрос модели не задаётся». Поле `follow` вместо нового канала — выбор автора, в «Итоге».
- Без него: повтор `stories.ask` после конца первого вопроса спросил бы модель заново.
- Требование: [Что строить](../issues/201-stories-ask-через-link-обрывается-на-30-секундах.md#что-строить)
- Риски и пробелы test-ов: Linked machine старой сборки не знает `follow` и спросит заново.

## 4. Окно ждёт тот же вопрос, а при потере связи возвращает поле

Code: `src/renderer/stories/LineQuestion.tsx:80-93` · key lines: 83,86,90

```tsx
    const input = { questionId, projectId, story, about, code, question: text, ...(key === undefined ? {} : { key }) }
    let result = await invoke('stories.ask', input)
    // The link stopped waiting, and the question goes on there: wait for the same one again, as long as the field is shown.
    while (!result.ok && LINK_NO_ANSWER.test(result.error) && live.current) result = await invoke('stories.ask', { ...input, follow: true })
    onBusy?.(false)
    if (!result.ok) {
      const machine = LINK_UNREACHABLE.exec(result.error)?.[1]
      setRun(
        machine === undefined
          ? { kind: 'failed', reason: failureReason('stories.ask', result.error) }
          : { kind: 'idle', lost: `The connection to ${machine} was lost, and the answer did not come. Ask again when ${machine} is back.` },
      )
      return
    }
```

- Что делает: на «did not answer in time» повторяет вызов с `follow`, пока поле на экране; полоса и Stop остаются. На «is unreachable» возвращает поле с текстом вопроса и строкой о потере связи.
- Почему здесь: Ticket называет `LineQuestion.tsx` и `LINK_NO_ANSWER`; текст английский, как прочие причины — выбор автора.
- Без него: ответ дольше 30 секунд на Linked machine никогда не доходил до окна.
- Требование: [Что строить](../issues/201-stories-ask-через-link-обрывается-на-30-секундах.md#что-строить)
- Риски и пробелы test-ов: Linked machine, которая держит связь и не отвечает, оставит полосу «отвечает» без конца; две настоящие Machine не проверены.

## 5. Что сознательно не меняли

Timeout Link-а (30 секунд) — как был. `story-build.ts` и `one-shot.ts` не тронуты; нового канала и события нет.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/story-ask.test.ts test/unit/line-question.test.tsx test/contract/stories-handler.test.ts` — до правки exit 1 (6 failed), после — exit 0.
- 25 файлов unit и contract test-ов stories и linked — exit 0; `pnpm typecheck` и `pnpm lint` — exit 0.
- 8 мутантов кода этого PR — каждый красный; после review ещё 3 (хранится 1 итог, хранится 19, двойной mount StrictMode) — красные.

## Проверить себя

1. Почему окно после «did not answer in time» не задаёт вопрос заново обычным `stories.ask`?
   - Ответ: вопрос на Linked machine идёт дальше; новый вызов без `follow` спросил бы модель второй раз. С `follow` handler только ждёт конец вопроса с тем же `questionId`.
   - Строки: `src/main/ipc/stories.ts:467`
2. Что увидит окно, если Stop нажат после того, как связь перестала ждать?
   - Ответ: `stories.stop` прерывает тот же вопрос, его `Promise` кончается `stopped`, и вызов с `follow` отдаёт окну `stopped`, даже если вопрос кончился между двумя вызовами — итог сохранён.
   - Строки: `src/main/stories/ask.ts:326-328`
3. Чем «is unreachable» отличается для окна от «did not answer in time»?
   - Ответ: второе — ждать дальше тот же вопрос; первое — связь пропала, ждать нечего: поле возвращается с текстом вопроса и строкой о потере связи.
   - Строки: `src/renderer/stories/LineQuestion.tsx:83-90`

## 7. Что нашёл review и что осталось

> VERIFIED (round 2, narrow; head 11ef5bfc7a4c21c38a70de8a257a38ea703fb803)
>
> PR #2583, worfy-polish/201: a question about a Code story line asked on a Linked machine no longer breaks at the 30 s Link timeout; `stories.ask` gets `follow: true`, the window repeats the call with the same questionId and the model is not asked again. Depth medium, two lenses.
>
> Round 1 (8d3fe3bfc): correctness VERIFIED (the follow call returns before gh/git and the model; questionId is a random UUID; the loop waits 30 s per call and ends when the field closes; Stop reaches the remote machine; memory bounded; Link access policy not bypassed; docs/features/code-stories.md matches the code). Tests REJECTED: the bound of 20 kept ends was held by no test (mutants "keep 1" and "keep 19" survived).
> Round 2 (11ef5bfc7, test files only): both mutants and the StrictMode mutant of LineQuestion.tsx are red; the new StrictMode test passed three runs.
>
> Act on: none
> Consider: none
> Noted (low, no ticket):
> - a Linked machine of an older build drops the unknown `follow` field and may ask the model again if its answer ended between the timeout and the repeat (ipc/stories.ts:467); before this PR the window showed an error, so no regression
> - `follow` finds a question by questionId only, not by projectId (ipc/stories.ts:467); the id is a random UUID made in the window
> - the window waits without an upper bound while the field is open, 30 s per call
> Dismissed: none
>
> Not checked by the review: two real Machines and an answer longer than 30 s (manual item 4, the owner's).
>
> Review depth: medium — the ticket
> Review tokens: 448k subagent tokens as reported (cumulative)
