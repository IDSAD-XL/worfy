# Code story — worfy-polish 181: `/btw` в Session worfy: короткий вопрос в сторону из поля ввода

Kind: pr · Epic: worfy-polish · Ticket: 181 · PR: - · Language: ru

## 1. Что было не так

`/btw`, набранный в поле ввода, уходил Claude Code обычным сообщением. В Claude Code 2.1.332 это команда экрана терминала, и
в Session SDK она отвечает отказом, а вопрос остаётся в разговоре. Ответа в сторону человек не получал.

- Требование: [Что происходит](../issues/181-btw-в-session-worfy.md#что-происходит)

## 2. Вопрос уходит control request-ом SDK

Code: `src/main/vendors/claude/side-question.ts:25-38` · key lines: 29

```ts
export function askSideQuestion(query: object, question: string): Promise<SideReply> | null {
  const ask = methodOf(query)
  if (ask === null) return null
  return Promise.resolve()
    .then(() => ask(question))
    .then(
      (reply): SideReply => {
        const read = replySchema.safeParse(reply)
        if (!read.success) return { answer: null, error: 'Claude Code gave no answer' }
        return read.data.synthetic ? { answer: null, error: read.data.response } : { answer: read.data.response, error: null }
      },
      (error: unknown): SideReply => ({ answer: null, error: error instanceof Error ? error.message : String(error) }),
    )
}
```

- Что делает: зовёт `askSideQuestion()` объекта query; текст самого Claude Code (`synthetic`) и отказ становятся ошибкой.
- Почему здесь: метод принадлежит SDK, а SDK знает только драйвер Claude; в типах 0.3.332 метода нет, поэтому он ищется на query.
- Без него: остаётся только текст `/btw`, который Session SDK не выполняет.
- Требование: [Что строить](../issues/181-btw-в-session-worfy.md#что-строить)
- Риски и пробелы test-ов: метод не объявлен в типах; ответ настоящего Claude Code проверяет ручной пункт.

## 3. Session отказывает словами или отдаёт ответ

Code: `src/main/agent/session.ts:717-724` · key lines: 722

```ts
  askAside(question: string): { refused: string } | { reply: Promise<SideReply> } {
    this.assertOpen()
    if (question.trim() === '') return { refused: SIDE_QUESTION_EMPTY }
    const handle = this.run?.handle ?? null
    if (handle === null) return { refused: NOT_RUNNING }
    const reply = handle.askAside?.(question.trim()) ?? null
    return reply === null ? { refused: NO_SIDE_QUESTIONS } : { reply }
  }
```

- Что делает: пустой вопрос, незапущенный агент и агент без вопросов в сторону отказаны; иначе возвращает обещание ответа.
- Почему здесь: Session держит живой handle; вопрос не меняет её состояния, очереди и событий.
- Без него: Codex и мёртвый процесс молчали бы, или вопрос ушёл бы сообщением.
- Требование: [Готово, когда](../issues/181-btw-в-session-worfy.md#готово-когда)
- Риски и пробелы test-ов: Codex в test-е — подставной handle без метода, а не настоящий app-server.

## 4. Канал отвечает сразу, ответ приходит событием

Code: `src/main/ipc/agent.ts:327-334` · key lines: 332

```ts
    defineHandler(agentSideQuestion, ({ sessionId, id, question }) => {
      const session = registry().get(sessionId)
      const asked = session.askAside(question)
      if ('refused' in asked) return { refused: asked.refused }
      // Under the Session's id of then: it may have changed meanwhile, as for its events.
      void asked.reply.then((reply) => clients((target) => emit(target, agentSideAnswer, { sessionId: session.id, id, ...reply })))
      return { refused: null }
    }),
```

- Что делает: спрашивает Session и шлёт ответ всем окнам с `id` того, кто спросил; наблюдателям ввода ничего не говорит.
- Почему здесь: ticket называет `src/main/ipc/agent.ts`; вызов через Link ждёт 30 с, а ответ бывает дольше.
- Без него: ответа нет, или Run Autopilot записал бы вопрос как вмешательство человека.
- Требование: [Где в коде](../issues/181-btw-в-session-worfy.md#где-в-коде)
- Риски и пробелы test-ов: обрыв связи с Linked machine теряет ответ; test-а на настоящий Link нет.

## 5. Поле ввода показывает вопрос отдельно от разговора

Code: `src/renderer/session/side-questions.ts:93-114` · key lines: 108

```ts
export async function askAside(key: string, of: SideQuestionOf, question: string, files: number, fieldEmpty: () => boolean): Promise<string | null> {
  if (question === '') return SIDE_QUESTION_EMPTY
  if (files > 0) return SIDE_QUESTION_ATTACHMENTS
  const id = crypto.randomUUID()
  try {
    ensureSideAnswers()
  } catch (error) {
    showSubscribeError('agent.sideAnswer', error)
    return 'The answer could not be shown in this window'
  }
  useSideQuestions.setState(({ asked }) => ({ asked: { ...asked, [key]: [...(asked[key] ?? []), { ...of, id, question, reply: null }] } }))
  // Shown before main answers: its answer to the question may come first.
  const result = await invoke('agent.sideQuestion', { sessionId: of.sessionId, id, question })
  const refused = result.ok ? result.value.refused : readableReason(failureReason('agent.sideQuestion', result.error))
  if (refused === null) return null
  if (!fieldEmpty() || (!result.ok && LINK_NO_ANSWER.test(result.error))) {
    settle(id, { answer: null, error: refused })
    return null
  }
  dismissSideQuestion(key, id)
  return refused
}
```

- Что делает: отказывает пустому вопросу и вопросу с файлами, иначе ставит «Answering…» и ждёт main; на отказ убирает вопрос и
  возвращает причину, и поле получает текст назад. Если в поле уже следующее сообщение или вызов через Link не ответил вовремя,
  вопрос остаётся над полем с причиной. Вопрос помнит свой разговор: другой разговор на том же Node его не показывает.
- Почему здесь: вопросы живут в памяти окна, вне журнала событий Session, поэтому в transcript не попадают.
- Без него: ответ негде показать, а на отказ main человек терял бы набранный вопрос.
- Требование: [Готово, когда](../issues/181-btw-в-session-worfy.md#готово-когда)
- Риски и пробелы test-ов: вид в двух темах не снят; перезагрузка окна убирает вопросы.

## 6. Test на байты настоящего SDK

Code: `test/contract/side-question-sdk.test.ts:72-77` · key lines: 75

```ts
  it('sends the control request side_question with the question, and no message of the user', async () => {
    const { sdk, lines } = sdkQuery({ subtype: 'success', response: { response: 'It is the parser.', synthetic: false } })
    expect(await askSideQuestion(sdk, 'What broke?')).toEqual({ answer: 'It is the parser.', error: null })
    expect(lines.find((line) => line.request?.subtype === 'side_question')?.request).toEqual({ subtype: 'side_question', question: 'What broke?' })
    expect(lines.filter((line) => line.type === 'user')).toEqual([])
  })
```

- Что делает: query настоящего SDK над подставным процессом; наружу уходит `side_question` и ни одного сообщения `user`.
- Почему здесь: метода нет в типах SDK, и только test заметит, что новая версия его убрала.
- Без него: обновление SDK сломало бы `/btw` молча.
- Требование: [Готово, когда](../issues/181-btw-в-session-worfy.md#готово-когда)
- Риски и пробелы test-ов: подставной процесс отвечает сам; поведение Claude Code он не доказывает.

## 7. Что сознательно не меняли

`QueryHandle` и manifest SDK: они держат только объявленные методы. События Session, transcript и поле Session Node на Canvas.

## 8. Как проверено

- 158 файлов unit и contract тронутых модулей — exit 0, 3434 passed, 11 skipped; `pnpm typecheck` и `pnpm lint` — exit 0.
- Доработка после review (раунд 1): 237 файлов — exit 0, 5239 passed, 13 skipped; 12 test-ов красные до неё; 27 мутантов красные.
- Раунд 3: 245 файлов — exit 0, 5484 passed, 22 skipped; 4 test-а красные до правки; 8 новых мутантов красные.
- Три новых файла test-ов до кода — exit 1, test поля после кода; 14 мутантов красные. Настоящий Claude Code не запускался.

## Проверить себя

1. Почему ответ приходит событием, а не результатом вызова?
   - Ответ: вызов через Link ждёт 30 секунд, а ответ на вопрос может идти дольше; вызов возвращает только отказ или его отсутствие.
   - Строки: `src/main/ipc/agent.ts:332`
2. Почему вопрос в сторону не виден Run-у Autopilot как вмешательство человека?
   - Ответ: обработчик не зовёт наблюдателей ввода: разговор Session вопроса не видит.
   - Строки: `src/main/ipc/agent.ts:329`
3. Что увидит человек, если Claude Code вместо ответа модели вернул свой текст об ошибке API?
   - Ответ: ошибку, а не ответ: такой текст помечен `synthetic`.
   - Строки: `src/main/vendors/claude/side-question.ts:34`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Head 00344e86f. Round 1 (95ed1ecb3): both lenses REJECTED: a typed question was lost when main refused, an answer of the earlier conversation stayed over the field of a new one on the same Node, seven important cases had no test. Round 2 (563023939): tests VERIFIED (12 of 12 mutants red), correctness REJECTED for one med: a refusal that comes after the next message is typed lost the question. Round 3 (00344e86f, narrow, the delta only): both VERIFIED; 7 of 7 mutants of the delta are red.
>
> What it does: `/btw <question>` in the input of a Session view goes to Claude Code as a side question and stays out of the conversation; the answer stands over the field, tied to its conversation. A refusal gives the text back to an empty field, else the question stays as a card with the reason.
>
> Known: `askSideQuestion()` of the SDK is not declared in its published types; a contract test holds it on the pinned version, and worfy refuses in words without it. The owner decides about it.
> Noted (low, no ticket): a timeout of the Link could replace an answer that already came (the order is nearly impossible); a question asked before the first turn is hidden after a Restart of the process.
> Not verified: the answer of the real Claude Code (the ticket's manual item); a real Link cut; both themes; Windows by hand (the CI jobs cover it).
>
> Review depth: medium — the ticket's line
> Review tokens: 430k subagent tokens of round 3 as reported (cumulative)
