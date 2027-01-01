# Code story — worfy-mobile 26: Poll и карточки ответа в чате

Kind: pr · Epic: worfy-mobile · Ticket: 26 · PR: - · Language: ru

## 1. Что было не так

Раунд вопросов (poll) стоял в чате телефона одной строкой «открой чат на компьютере», а разрешение и вопрос — строкой «Waits for you», которая вела на другую страницу. Ответить прямо в чате было нельзя.

- Требование: [Готово, когда](../issues/26-poll-и-карточки-ответа-в-чате.md#готово-когда)

## 2. Одни правила ответа у окна и у телефона

Code: `src/shared/polls/draft.ts:24-35` · key lines: 26, 28, 30, 34

```ts
export function givenTo({ n, options }: PollQuestion, { picks, words }: FilledIn): GivenAnswer | null {
  const pick = picks[n]
  if (pick === 'yes' || pick === 'no') return { kind: pick }
  const option = pick === undefined ? undefined : options[pick]
  if (option !== undefined) return { kind: 'option', letter: option.letter, label: option.label }
  const text = words[n] ?? ''
  return text.trim() === '' ? null : { kind: 'own', text }
}

/** The draft as the answers of the whole round, the questions left out among them. */
export const answersOf = ({ questions }: Pick<Round, 'questions'>, draft: FilledIn): PollAnswer[] =>
  questions.map((question) => ({ n: question.n, title: question.title, given: givenTo(question, draft) }))
```

- Что делает: превращает заполненное в ответы раунда. Нажатая кнопка важнее своих слов, пустые слова ответом не считаются.
- Почему здесь: Ticket велит строить карточку на `src/shared/polls/`. Правила раньше лежали в `src/renderer/polls/`, который телефон брать не может.
- Без него: у телефона была бы вторая копия правил, и текст его ответа окно могло бы прочитать иначе.
- Требование: [Готово, когда](../issues/26-poll-и-карточки-ответа-в-чате.md#готово-когда)
- Риски и пробелы test-ов: не найдены; старые test-ы poll-а в окне прошли без изменения ожиданий.

## 3. Отвечать можно только на раунд, который назвал компьютер

Code: `mobile/src/data/polls.ts:49-56` · key lines: 54, 55

```ts
export function isAsked(asked: string, round: Pick<Round, 'questions'>): boolean {
  const words = roundInWords(round)
  // The topic of a Product Session stands before them.
  const own = /(?:^|: )(\d+ questions?: .*)$/s.exec(asked)?.[1] ?? asked
  // Masked as one text there and as the message here, a value may be hidden in one of the two alone: then the count has to do.
  if (`${own}${words}`.search(PLACEHOLDER) !== -1) return own.slice(0, own.indexOf(':')) === words.slice(0, words.indexOf(':'))
  return own.endsWith('\u2026') ? words.startsWith(own.slice(0, -1)) : own === words
}
```

- Что делает: сверяет раунд из чата со словами того, что компьютер показывает ждущим. Слова могут быть обрезаны многоточием.
- Почему здесь: телефон читает чат с конца, поэтому не всегда отличит раунд от его копии, которую агент процитировал.
- Без него: у процитированного раунда могла бы ожить кнопка «Send answers».
- Требование: [Готово, когда](../issues/26-poll-и-карточки-ответа-в-чате.md#готово-когда)
- Риски и пробелы test-ов: если в заголовке вопроса скрыто значение (Masking), сравнивается только число вопросов.

## 4. Перед отправкой чат читается ещё раз

Code: `mobile/src/data/chats.ts:861-876` · key lines: 861, 863, 871, 872, 874

```ts
      const leave = hold(open)
      try {
        let problem = await readAgain(open)
        let round: Round | null = null
        const { computer } = open.place
        const view = viewOf(computer)
        if (problem === '' && view !== undefined) {
          look(open)
          const line = open.view.lines.find((one) => one.kind === 'poll' && one.anchor === anchor)
          // What else became of it, its card says.
          if (line?.kind === 'poll' && line.stands.is === 'open') {
            const can = pollCan(line.round, { view, home: home.get().get(computer) ?? NO_HOME, asked: open.asking, chat: open.view, busy: drafts.get(open.place).sent !== null })
            problem = can.send ? '' : can.why || NOT_SENT
            if (can.send) ({ round } = line)
          }
        }
```

- Что делает: держит чат открытым, даже если человек ушёл со страницы (`hold`), дочитывает его и отправляет ответ, только если раунд всё ещё открыт и на него можно отвечать. Иначе карточка сама говорит «Already answered», а заполненное остаётся на виду.
- Почему здесь: Ticket требует «Already answered», когда на компьютере ответили раньше.
- Без него: агент получил бы два ответа на один раунд.
- Требование: [Готово, когда](../issues/26-poll-и-карточки-ответа-в-чате.md#готово-когда)
- Риски и пробелы test-ов: между чтением и отправкой остаётся короткое окно. Если на компьютере ответят именно тогда, уйдут оба ответа. Убрать его можно только проверкой на стороне компьютера.

## 5. Что сознательно не меняли

Новых каналов нет: ответ уходит тем же `agent.send` с `answerText: true`, что и из окна. «Open again» из окна (ответить после обычного сообщения) на телефоне нет: компьютер такой раунд ждущим уже не показывает. Head чата не тронут, его меняет Ticket 20.

## 6. Как проверено

`mobile/test/chats.test.ts`, `polls.test.ts`, `chat-lines.test.ts` и `demo-chats.test.ts` с `--repeats 9`: 125 тестов, exit 0. Текст ответа в test-е читает код окна (`src/renderer/polls/read-polls`). Три нарочные ошибки (без проверки «раунд открыт», без `isAsked`, без дочитывания) делают test-ы красными. `PollTest` в Simulator проходит раунд из пяти вопросов от варианта до отправки. Не проверено: настоящий iPhone и VoiceOver вслух.

- Требование: [Готово, когда](../issues/26-poll-и-карточки-ответа-в-чате.md#готово-когда)

## Проверить себя

1. Агент процитировал в чате чужой раунд вопросов. Почему на телефоне на него нельзя ответить?
   - Ответ: ответ уходит только в раунд, слова которого совпали с тем, что компьютер показывает ждущим. Цитаты в этом списке нет.
   - Строки: `mobile/src/data/polls.ts:49-56`
2. Человек заполнил раунд на телефоне, а на компьютере уже ответили. Что произойдёт по «Send answers»?
   - Ответ: телефон дочитает чат, увидит, что раунд не открыт, и ничего не отправит. Карточка покажет ответ с компьютера и отдельно то, что не ушло.
   - Строки: `mobile/src/data/chats.ts:861-876`
3. Человек нажал вариант, а в поле остались его слова. Что станет ответом?
   - Ответ: вариант. Слова считаются, только пока ни одна кнопка не нажата.
   - Строки: `src/shared/polls/draft.ts:24-31`
