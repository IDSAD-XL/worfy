# Code story — worfy-polish 309: Выбор на щите Masking держится, пока сообщение не ушло, и действует на `/btw`

Kind: pr · Epic: worfy-polish · Ticket: 309 · PR: - · Language: ru

## 1. Что было не так

Выбор щита жил в состоянии компонента. Он пропадал вместе с полем, `reset()` после отправки снимал и выбор для следующего
сообщения, а `/btw` уходил без выбора. Во всех трёх случаях email мог уйти модели, хотя человек выбрал уровень с контактами.

- Требование: [Что происходит](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-происходит)

## 2. Выбор хранится рядом с черновиком

Code: `src/renderer/session/drafts.ts:117-130` · key lines: 120, 123, 124

```ts
function store(key: string): void {
  pending.delete(key)
  const text = known().get(key) ?? ''
  const masking = text === '' ? undefined : maskings.get(key)
  try {
    // The choices first: a storage too full for them keeps no newer text without them.
    if (masking === undefined) globalThis.localStorage.removeItem(MASKING_PREFIX + key)
    else globalThis.localStorage.setItem(MASKING_PREFIX + key, JSON.stringify(masking))
    if (text === '') globalThis.localStorage.removeItem(PREFIX + key)
    else globalThis.localStorage.setItem(PREFIX + key, text.slice(0, DRAFT_LIMIT))
  } catch (error) {
    console.error('[drafts] could not keep the draft of a message', error)
  }
}
```

- Что делает: пишет в `localStorage` выбор под тем же ключом, что и текст, и только пока текст есть.
- Почему здесь: `src/renderer/session/drafts.ts` назван в «Где в коде»; выбор пишется первым, чтобы при полном хранилище там не остался новый текст без своего уровня.
- Без него: после возврата на Node или перезапуска черновик ушёл бы по уровню Project-а.
- Требование: [Что делаем](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-делаем)
- Риски и пробелы test-ов: второе окно, открытое раньше, пишет свою пару «текст и выбор» поверх, как и раньше с одним текстом.

## 3. Выбор принадлежит своей Session

Code: `src/renderer/session/composer/masking-input.ts:179-187` · key lines: 179, 185

```ts
  const own = (choices: DraftMasking | null) => (choices !== null && (choices.sessionId === sessionId || choices.conversation === conversation) ? choices : null)
  const change = (next: (reveal: readonly string[]) => Partial<Pick<DraftMasking, 'override' | 'reveal'>>) => {
    if (sessionId === null) return
    setStored((now) => {
      const before = own(now)
      const reveal = before?.reveal ?? []
      return { ...before, reveal, sessionId, conversation: conversation ?? sessionId, ...next(reveal) }
    })
  }
```

- Что делает: `own` отдаёт выбор, только если совпал id Session или id её разговора; `change` записывает в него обоих.
- Почему здесь: файл назван в «Где в коде»; placeholder значит что-то только в таблице своей Session.
- Без него: «Send as is» из прежней Session открыл бы в новой другое значение с тем же номером.
- Требование: [Что делаем](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-делаем)
- Риски и пробелы test-ов: Session без единого хода после перезапуска получает другой id, и выбор к ней не возвращается: Node её id не хранит, это файлы Ticket-а 308.

## 4. Отправка забирает выбор сразу

Code: `src/renderer/session/composer/masking-input.ts:227-243` · key lines: 228, 235, 238, 239

```ts
    take: () => {
      setStored(null)
      setPreviewOf(null)
      return {
        choice: choice(),
        giveBack: ({ text, files }) => {
          if (text && preview) setPreviewOf(sessionId)
          // The draft's choices as they were, another Session's too: the message took the whole draft along.
          if (stored === null || !(text || files)) return
          setStored((now) => {
            // The person chose meanwhile, in another Session than the one of these choices.
            if (now !== null && now.sessionId !== stored.sessionId && now.conversation !== stored.conversation) return now
            return { ...stored, override: now?.override ?? stored.override, reveal: [...new Set([...(now?.reveal ?? []), ...(text ? stored.reveal : [])])] }
          })
        },
      }
    },
```

- Что делает: снимает выбор до ответа main; при отказе возвращает его тексту или файлам, не трогая выбранное за это время.
- Почему здесь: файл назван в «Где в коде»; прежний `reset()` после ответа не мог отличить ушедший выбор от нового.
- Без него: уровень для следующего сообщения снимался бы вместе с прежним.
- Требование: [Что делаем](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-делаем)
- Риски и пробелы test-ов: если в поле уже новый текст, а вернулся файл, уровень файла действует и на этот текст.

## 5. main принимает выбор вопроса и отказывает Linked machine

Code: `src/main/ipc/agent.ts:369-374` · key lines: 372, 373

```ts
    defineHandler(agentSideQuestion, ({ sessionId, id, question, masking: choice }, { event }) => {
      const session = registry().get(sessionId)
      // As agent.send: a Linked machine opens no value of the table and chooses no level.
      if (choice !== undefined && isRemoteCall(event)) throw new Error(MASKING_STAYS_HERE)
      const asked = session.askAside(question, choice)
      if ('refused' in asked) return { refused: asked.refused }
```

- Что делает: отклоняет выбор от Linked machine и передаёт его в `askAside` от окна этой Machine.
- Почему здесь: Ticket просит у `agent.sideQuestion` тот же запрет, что у `agent.send`.
- Без него: Linked machine могла бы открыть значение таблицы или выключить Masking вопроса.
- Требование: [Что делаем](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-делаем)
- Риски и пробелы test-ов: окно Linked machine щита не имеет; отказ проверен вызовом канала через link adapter.

## 6. «Send as is» открывается только агенту

Code: `src/main/agent/session.ts:875-879` · key lines: 877, 878

```ts
  private openedAside(text: string, reveal: MessageMasking['reveal']): string {
    if (this.masker === null) return text
    const id = this.maskingId()
    return this.masker.forDriver(text, [], id, { override: { level: 'off', mode: 'mask' }, reveal, maskedIn: { masker: this.masker, id } })
  }
```

- Что делает: открывает значения через `forDriver` на уровне Off: так к вопросу не добавляется строка для модели.
- Почему здесь: `askAside` назван в «Где в коде»; `src/main/agent/session/masking.ts` правит Ticket 308, поэтому взят его готовый метод.
- Без него: вопрос ушёл бы с placeholder-ом вопреки выбору или израсходовал бы строку для модели первого сообщения.
- Требование: [Что делаем](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-делаем)
- Риски и пробелы test-ов: что модель видит placeholder без пояснения, если `/btw` идёт раньше первого сообщения, было и до этого PR.

## 7. Что сознательно не меняли

- Поле Session Node на Canvas щита не имеет и отправляет как раньше.
- Vendor Orchestrator-а в `SessionView.tsx`: это Ticket 310.
- Preview для `/btw` по-прежнему показывает текст поля вместе с командой.

## 8. Как проверено

- Новые test-ы на прежнем коде — exit 1, красных 12; на новом с `--repeats 9` — exit 0.
- 98 файлов test-ов затронутых модулей и тех, кто ими пользуется, — exit 0.
- 24 mutant-а красные; три сначала выжили, для них добавлены test-ы о неудачной отправке. `pnpm lint`, `pnpm typecheck` — exit 0.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему выбор снимается до ответа main, а не после успешной отправки?
Ответ: иначе всё выбранное за время отправки неотличимо от ушедшего и снялось бы вместе с ним; при отказе выбор возвращается.
Строки: `src/renderer/session/composer/masking-input.ts:227-243`

### 2. Черновик остался, а на Node теперь другая Session. Почему она не получает «Send as is»?
Ответ: placeholder значит что-то только в таблице своей Session; в другой под тем же номером может быть другое значение.
Строки: `src/renderer/session/composer/masking-input.ts:179-187`

### 3. Почему значения для `/btw` открываются с уровнем Off?
Ответ: вопрос к этому месту уже замаскирован по выбору; уровень Off здесь лишь не даёт добавить строку для модели, которая нужна первому сообщению.
Строки: `src/main/agent/session.ts:875-879`
