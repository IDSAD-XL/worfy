# Code story — worfy-polish 309: Выбор на щите Masking держится, пока сообщение не ушло, и действует на `/btw`

Kind: pr · Epic: worfy-polish · Ticket: 309 · PR: - · Language: ru

## 1. Что было не так

Выбор щита жил в состоянии компонента. Он пропадал вместе с полем, `reset()` после отправки снимал и выбор для следующего
сообщения, а `/btw` уходил без выбора. Во всех трёх случаях email мог уйти модели, хотя человек выбрал уровень с контактами.

- Требование: [Что происходит](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-происходит)

## 2. Выбор хранится рядом с черновиком

Code: `src/renderer/session/drafts.ts:122-135` · key lines: 125, 128, 129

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

## 3. Уровень — черновика, «Send as is» — Session

Code: `src/renderer/session/composer/masking-input.ts:247-254` · key lines: 248, 253, 254

```ts
  /** The placeholders sent as is, when they are of this Session: one of another table may stand for another value here. */
  const asIsHere = (now: DraftMasking | null): readonly string[] => (now !== null && isHere(now) ? now.reveal : [])
  const reveals = (next: (now: readonly string[]) => string[]) => {
    if (here !== null) setStored((now) => ({ levelOf: null, ...now, ...here, reveal: next(asIsHere(now)) }))
  }
  const levelHere = stored !== null && (stored.levelOf === null || isHere(stored.levelOf))
  const override = (levelHere || !empty ? stored?.override : null) ?? null
  const reveal: ReadonlySet<string> = new Set(asIsHere(stored))
```

- Что делает: `asIsHere` отдаёт placeholder-ы только той Session, в которой их выбрали; уровень действует в любой, если в поле что-то есть.
- Почему здесь: критерий Ticket-а разделяет их: текст написан под своим уровнем, а placeholder значит что-то только в таблице своей Session.
- Без него: «Send as is» прежней Session открыл бы в новой другое значение с тем же номером, а уровень пропал бы, и email ушёл бы модели.
- Требование: [Что делаем](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-делаем)
- Риски и пробелы test-ов: после перезапуска Session без хода «Send as is» не возвращается: значение остаётся скрытым.

## 4. Новая Session перенимает уровень вместе с текстом

Code: `src/renderer/session/composer/masking-input.ts:296-305` · key lines: 297, 301, 302, 304

```ts
    const written = wasEmpty.current && !empty && !comingBack.current
    wasEmpty.current = empty
    if (!empty) comingBack.current = false
    if (empty || sessionId === null || stored?.override === undefined) return
    if (written && !levelHere) setStored({ ...stored, override: undefined })
    else if (stored.levelOf === null || (!levelHere && takenFor.current !== sessionId)) {
      takenFor.current = sessionId
      setStored({ ...stored, levelOf: { sessionId, conversation: conversation ?? sessionId } })
    }
  }, [empty, sessionId, conversation, stored, levelHere, setStored])
```

- Что делает: есть что-то в поле — уровень становится уровнем этой Session; текст набран в поле, которое было пустым, — чужой уровень снимается.
- Почему здесь: по Ticket-у пустое поле начинает по Project-у, а написанный текст хранит свой уровень.
- Без него: уровень, выбранный в пустом поле, достался бы следующей Session, а стёртый и набранный заново текст терял бы свой.
- Требование: [Что делаем](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-делаем)
- Риски и пробелы test-ов: `takenFor` не даёт двум полям с разными Session передавать уровень друг другу без конца; без него test зависает, а не падает.

## 5. Отправка забирает выбор сразу

Code: `src/renderer/session/composer/masking-input.ts:344-363` · key lines: 345, 350, 352, 355, 357

```ts
    take: () => {
      setStored(null)
      setPreviewOf(null)
      return {
        choice: choice(),
        giveBack: ({ text, files, stands }) => {
          if (text && preview) setPreviewOf(sessionId)
          if (!text && !files) return
          comingBack.current = files && !stands
          const [hereThen, byProject] = [hereNow.current, projectNow.current]
          const standing = stands || (draft !== undefined && withFiles.has(draft))
          setStored((now) => {
            const level = levelBack({ now, back: override ?? undefined, chosenIn: stored?.levelOf ?? here, text, standing, here: hereThen, project: byProject })
            if (stored === null) return now === null ? null : { ...now, ...level }
            // Send as is chosen meanwhile in another Session than the one of these stays: one draft keeps one Session's.
            const same = now === null || now.reveal.length === 0 || sameSession(now, stored)
            return same ? { ...stored, ...level, reveal: [...new Set([...(now?.reveal ?? []), ...(text ? stored.reveal : [])])] } : { ...now, ...level }
          })
        },
      }
```

- Что делает: снимает выбор до ответа main; при отказе возвращает его только вместе с текстом или файлом, который вернулся.
- Почему здесь: файл назван в «Где в коде»; прежний `reset()` после ответа не мог отличить ушедший выбор от нового.
- Без него: уровень для следующего сообщения снимался бы вместе с прежним.
- Требование: [Что делаем](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-делаем)
- Риски и пробелы test-ов: файл виден только своему полю; файл другого поля того же черновика учтён через `withFiles`, на это есть test.

## 6. Возврат не ослабляет то, что уже в поле

Code: `src/renderer/session/composer/masking-input.ts:202-211` · key lines: 205, 206, 207, 208, 211

```ts
  const chosen = { override: now?.override, levelOf: now?.levelOf ?? null }
  // Chosen meanwhile in the empty field, for a Session that still has it: for the next message, not for this one.
  const meanwhile = chosen.override !== undefined && (chosen.levelOf === null || (here !== null && sameSession(chosen.levelOf, here)))
  if (standing || meanwhile) {
    const override = hidingBoth(chosen.override, back, project)
    return override === chosen.override ? chosen : { override, levelOf: standing || text ? null : chosenIn }
  }
  // A text takes its level to whichever Session has the draft; files alone leave it with the one it was chosen in.
  return { override: back, levelOf: text ? null : chosenIn }
}
```

- Что делает: если в поле что-то стоит или за это время в нём выбран уровень, берёт уровень, который скрывает всё, что скрыл бы любой из двух; иначе возвращает уровень ушедшего.
- Почему здесь: функция стоит рядом с `useInputMasking`, которую Ticket называет в «Где в коде»; review показал, что возврат уровня Off открывал уже набранный email.
- Без него: файл, отправленный при Off, вернулся бы после отказа, и следующий Enter отправил бы email открытым.
- Требование: [Что делаем](../issues/309-выбор-на-щите-masking-держится-и-действует-на-btw.md#что-делаем)
- Риски и пробелы test-ов: более слабый уровень, выбранный за время отправки для следующего сообщения, при отказе снимается: его придётся выбрать ещё раз.

## 7. main принимает выбор вопроса и отказывает Linked machine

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

## 8. «Send as is» открывается только агенту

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

## 9. Что сознательно не меняли

- Поле Session Node на Canvas щита не имеет и отправляет как раньше.
- Vendor Orchestrator-а в `SessionView.tsx`: это Ticket 310.
- Preview для `/btw` по-прежнему показывает текст поля вместе с командой.

## 10. Как проверено

- Новые test-ы на прежнем коде — exit 1, красных 12, ещё 6 для правила об уровне и 20 для замечаний review; на новом с `--repeats 9` — exit 0.
- 98 файлов test-ов затронутых модулей и тех, кто ими пользуется, — exit 0.
- 63 mutant-а: 62 красные, один не падает, а зависает (`takenFor`). `pnpm lint`, `pnpm typecheck` — exit 0.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему выбор снимается до ответа main, а не после успешной отправки?
Ответ: иначе всё выбранное за время отправки неотличимо от ушедшего и снялось бы вместе с ним; при отказе выбор возвращается.
Строки: `src/renderer/session/composer/masking-input.ts:344-363`

### 2. Черновик перешёл к другой Session. Почему уровень идёт за ним, а «Send as is» нет?
Ответ: без уровня текст ушёл бы менее скрытым, чем его писали; placeholder же в другой таблице под тем же номером может значить другое.
Строки: `src/renderer/session/composer/masking-input.ts:247-254`

### 3. Сообщение с файлом ушло при Off, человек набрал email, пришёл отказ. По какому уровню уйдёт следующее сообщение?
Ответ: по уровню Project-а, если он скрывает больше: возврат берёт всё, что скрыл бы любой из двух уровней.
Строки: `src/renderer/session/composer/masking-input.ts:202-211`

### 4. Почему значения для `/btw` открываются с уровнем Off?
Ответ: вопрос к этому месту уже замаскирован по выбору; уровень Off здесь лишь не даёт добавить строку для модели, которая нужна первому сообщению.
Строки: `src/main/agent/session.ts:875-879`
