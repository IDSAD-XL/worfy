# Code story — worfy-polish 349: Agent review: после выхода из worfy черновик не пишет «Agent is writing» без конца

Kind: pr · Epic: worfy-polish · Ticket: 349 · PR: - · Language: ru

## 1. Что было не так

Отметку `writing` в черновике снимает watch Agent review, а он живёт только в памяти. После выхода или падения worfy отметка оставалась на
диске: полоса говорила «Agent is writing the review…», Finish review ждал агента, которого нет.

- Требование: [Что происходит](../issues/349-agent-review-после-выхода-из-worfy.md#что-происходит)

## 2. Кого не трогать

Code: `src/main/github/pr-review-agent.ts:134-139` · key lines: 135, 136, 137

```ts
    const { sessionId } = agent
    if (this.begun.has(sessionId) || [...this.watches.values()].some((watch) => watch.sessionId === sessionId)) return read
    if (this.inTurn(sessionId)) {
      await this.follow(pull, sessionId, true)
      return read
    }
```

- Что делает: черновик, чья Session запускается сейчас или под watch-ем, отдаёт как есть. Session, продолженную человеком и занятую ходом, снова берёт под watch.
- Почему здесь: ticket назвал файл и велел не трогать идущий Agent review.
- Без него: чтение в первые секунды останавливало бы review, который только начался.
- Требование: [Что делаем](../issues/349-agent-review-после-выхода-из-worfy.md#что-делаем)
- Риски и пробелы test-ов: Session другой копии worfy или Terminal здесь не видны, их черновик станет `stopped`.

## 3. Отметка меняется, только если она всё та же

Code: `src/main/github/pr-review-agent.ts:142-146` · key lines: 144, 145

```ts
      answer = await this.deps.drafts.changeNow(root, repo, number, (draft) => {
        if (draft === null) throw new Error('the draft is gone')
        if (draft.state !== 'draft' || draft.agent?.sessionId !== sessionId || draft.agent.state !== 'writing') return draft
        return { ...draft, agent: { ...draft.agent, state: 'stopped' } }
      })
```

- Что делает: под lock-ом файла ставит `stopped`, если там та же Session и `writing`; иначе оставляет черновик как есть.
- Почему здесь: между чтением и записью файл меняют другое окно, новый Agent review и script агента.
- Без него: `stopped` затёр бы отметку нового Agent review или `done`.
- Требование: [Что делаем](../issues/349-agent-review-после-выхода-из-worfy.md#что-делаем)
- Риски и пробелы test-ов: гонка в test-е разыграна подменой файла между чтением и записью, а не двумя процессами.

## 4. Session известна до отметки

Code: `src/main/github/pr-review-agent.ts:106-108` · key lines: 107

```ts
      begun = view.sessionId
      this.begun.add(begun)
      const marked = await this.deps.drafts.setAgent(root, repo, number, { head, agent: { sessionId: view.sessionId, state: 'writing' } })
```

- Что делает: запоминает id новой Session до того, как он попадёт в черновик; `finally` забывает его, когда watch уже стоит или старт не удался.
- Почему здесь: `start` пишет отметку раньше, чем `follow` ставит watch, а Session до первого хода idle.
- Без него: чтение между отметкой и watch-ем приняло бы новый review за брошенный.
- Требование: [Что делаем](../issues/349-agent-review-после-выхода-из-worfy.md#что-делаем)
- Риски и пробелы test-ов: test читает черновик ровно в этих точках, а не наугад по времени.

## 5. Через проверку идут оба чтения экрана

Code: `src/main/ipc/pr-review.ts:60-63` · key lines: 62

```ts
    defineHandler(prReviewDraft, async ({ projectId, repo, number }) => {
      const root = access.root(projectId)
      return settledOf(access, { projectId, root, repo, number }, await access.drafts().draft(root, repo, number))
    }),
```

- Что делает: ответ `prReview.draft` проходит через `settled`; `prReview.start` устроен так же.
- Почему здесь: файл назван в «Где в коде»; при входе в Review mode экран читает черновик обоими каналами.
- Без него: ответ одного канала вернул бы на экран `writing`, который другой уже снял.
- Требование: [Что делаем](../issues/349-agent-review-после-выхода-из-worfy.md#что-делаем)
- Риски и пробелы test-ов: сам экран проверен прежними test-ами на `stopped`, настоящее приложение не запускалось.

## 6. Как проверено

`test/contract/pr-review-agent.test.ts` с `--repeats 9` — exit 0; test-ы черновика, Submit и Review mode — exit 0; `pnpm lint` и
`pnpm typecheck` — exit 0. 12 mutant-ов красные. gate fast не запускался: полный run делает CI.

- Требование: [Готово, когда](../issues/349-agent-review-после-выхода-из-worfy.md#готово-когда)

## Проверить себя

### 1. Session нового Agent review idle, пока не начался первый ход. Почему чтение в этот момент не останавливает review?
Ответ: её id запомнен до записи отметки, а потом Session держит watch. До проверки, занята ли Session ходом, дело не доходит.
Строки: `src/main/github/pr-review-agent.ts:134-139`

### 2. Окно прочитало черновик, а до записи агент сказал `done`. Что останется в файле?
Ответ: `done`. Условие проверяется ещё раз на том, что лежит в файле под lock-ом, и черновик возвращается без изменений.
Строки: `src/main/github/pr-review-agent.ts:142-146`
