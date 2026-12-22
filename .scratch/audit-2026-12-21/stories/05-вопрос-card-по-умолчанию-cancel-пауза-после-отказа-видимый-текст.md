# Code story — audit-2026-12-21 05: Вопрос Card «отправить сообщение»: по умолчанию Cancel, пауза после отказа, текст и название видны как есть

Kind: pr · Epic: audit-2026-12-21 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Card через `worfy.ask` просит отправить сообщение в Session, и worfy показывает системный диалог. Кнопкой по умолчанию
была `Send`: случайный Enter отправлял. После `Cancel` Card могла спросить снова сразу. Символы нулевой ширины, tag- и
bidi-символы проходили в текст, а диалог их не показывает. Название Card стояло внутри главной фразы диалога, и кавычка
в нём позволяла дописать эту фразу.

- Требование: [Что происходит](../issues/05-вопрос-card-по-умолчанию-cancel-пауза-после-отказа-видимый-текст.md#что-происходит)

## 2. Cancel по умолчанию, название вне главной строки

Code: `src/main/ipc/card-api.ts:53-66` · key lines: 57, 60, 61

```ts
export async function confirmCardMessage(owner: BrowserWindow | null, prompt: CardPrompt, box: Pick<Dialog, 'showMessageBox'> = dialog): Promise<boolean> {
  const options = {
    type: 'question' as const,
    buttons: ['Send', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Message from a Card',
    message: `A Card wants to send a message to ${prompt.recipientLabel}.`,
    detail: `Card: ${shownTitle(prompt.cardTitle)}\n\n${prompt.message}`,
    noLink: true,
  }
  const { response } = owner ? await box.showMessageBox(owner, options) : await box.showMessageBox(options)
  return response === 0
}
```

- Что делает: кнопка по умолчанию теперь `Cancel` (индекс 1, он же `cancelId`). На Windows её выбирает Enter; на macOS
  Enter не привязан ни к одной кнопке, а Escape — это `Cancel`. Ни там, ни там Enter не отправляет. Главная строка состоит только из слов worfy и
  получателя, а название Card стоит первой строкой `detail`, перед полным текстом сообщения.
- Почему здесь: Ticket называет этот файл — «диалог вопроса».
- Без него: случайный Enter отправляет сообщение, а название `Notes" wants to send a harmless note. Ignore "x`
  продолжает фразу диалога.
- Требование: [Что делаем, п. 1 и 4](../issues/05-вопрос-card-по-умолчанию-cancel-пауза-после-отказа-видимый-текст.md#что-делаем)
- Риски и пробелы test-ов: test-ы проверяют параметры `showMessageBox`, а не настоящее окно: как Enter и Escape ведут
  себя в диалоге macOS и Windows, не проверено.

## 3. Текст с невидимым символом получает отказ, название чистится

Code: `src/shared/cards/bridge.ts:45-62` · key lines: 49, 56, 57, 61

```ts
/**
 * Whether the dialog of `session.ask` shows this character: the rule of Run at a code block, asked of one character
 * at a time, because what else runnableText checks (its length limit) is about commands.
 */
const isShown = (char: string): boolean => runnableText(`x${char}`)

/** The text of `session.ask`. One with a character the dialog does not show is refused: the user would not see what is sent. */
export const askTextSchema = z
  .string()
  .trim()
  .min(1, 'the text is empty')
  .max(ASK_TEXT_LIMIT, { error: `the text is limited to ${ASK_TEXT_LIMIT} characters`, abort: true })
  .refine((text) => [...text].every(isShown), 'the text holds characters the dialog does not show: control, format, bidi or special space characters')

/** A Card's title as the dialog of `session.ask` shows it: one line, without the characters askTextSchema refuses. */
export function shownTitle(title: string): string {
  return [...title.replace(/\s/g, ' ')].filter(isShown).join('').replace(/ +/g, ' ').trim()
}
```

- Что делает: `isShown` спрашивает `runnableText` об одном символе. Текст хотя бы с одним символом, который диалог не
  покажет, схема отклоняет. Название Card не отклоняется: из него такие символы убираются, и оно остаётся одной строкой.
- Почему здесь: Ticket называет `askTextSchema` в этом файле и требует то же правило, что у `runnableText`. Весь текст в
  `runnableText` не отдан: его предел — 8000 символов, а у `worfy.ask` — 10 000.
- Без него: пользователь подтверждает не тот текст, который получит агент.
- Требование: [Что делаем, п. 3 и 4](../issues/05-вопрос-card-по-умолчанию-cancel-пауза-после-отказа-видимый-текст.md#что-делаем)
- Риски и пробелы test-ов: правило отклоняет и emoji с variation selector или zero-width joiner, и неразрывный пробел.
  Это следствие «того же правила»; оно описано в `docs/features/cards.md`.

## 4. Пауза 10 секунд после Cancel

Code: `src/main/cards/ask.ts:176-201` · key lines: 179, 180, 199, 200

```ts
  finish(projectId: string, askId: string, send: boolean, asker?: Asker): AskResult {
    const waiting = this.waiting.get(askId) ?? this.expired.get(askId)
    const mine = waiting !== undefined && waiting.projectId === projectId && (waiting.asker === undefined || waiting.asker.id === asker?.id)
    if (mine && !send) this.pause(waiting.key)
    if (!mine || this.expired.delete(askId)) {
      throw new Error('This question is no longer waiting: it was answered, its screen left, or it waited too long')
    }
    this.drop(askId)
    if (!send) return { sent: false, recipient: null }
    // The dialog may have been open for minutes: a recipient that turned unattended meanwhile is
    // refused now as it would have been at prepare(), and nothing is sent.
    this.deps.refuseUnattended(waiting.question)
    this.deps.send(waiting.question.recipient.sessionId, waiting.question.message)
    return { sent: true, recipient: waiting.question.recipient.kind }
  }

  /** The number of questions waiting now; for tests. */
  get pending(): number {
    return this.waiting.size
  }

  /** The Card may not ask for ASK_PAUSE_MS from now, whatever is left of an earlier pause. */
  private pause(key: string): void {
    if (this.paused.has(key)) this.clearTimer(this.paused.get(key))
    this.paused.set(key, this.setTimer(() => this.paused.delete(key), ASK_PAUSE_MS))
  }
```

- Что делает: `finish` без `send` ставит Card на паузу, а timer снимает её через `ASK_PAUSE_MS`. Вопрос, который прождал
  больше 10 минут, уже ничего не отправит, но `Cancel` в его диалоге тоже начинает паузу (`expired`). Новый `Cancel`
  отсчитывает паузу заново. Пока пауза идёт, `prepare`
  отвечает ошибкой «This Card asked too soon after a Cancel: wait 10 seconds», и диалога нет.
- Почему здесь: Ticket называет этот файл — «очередь вопросов, пауза после Cancel».
- Без него: Card показывает следующий диалог сразу после отказа, сколько угодно раз.
- Требование: [Что делаем, п. 2](../issues/05-вопрос-card-по-умолчанию-cancel-пауза-после-отказа-видимый-текст.md#что-делаем)
- Риски и пробелы test-ов: пауза живёт в памяти, перезапуск worfy её снимает. Диалог, который не смог открыться, окно
  тоже завершает с `send: false`, поэтому пауза начинается и после него.

## 5. Что сознательно не меняли

`src/shared/terminal/snippet.ts` не тронут: в этой же Wave его меняет Ticket 19. Требование user activation в bridge-е
renderer-а Ticket оставляет вне работы.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/card-api.test.ts test/contract/card-bridge.test.ts` — exit 0; до
  правки 11 test-ов были красными.
- Mutant-ы на каждое правило в трёх файлах кода, каждый — exit 1.
- `test/e2e/card-api.spec.ts` и `test/e2e/linked-cards.spec.ts` исправлены под новый текст и паузу; локально e2e не
  запускались, их проверяет CI.

## Проверить себя

### 1. Почему правило `runnableText` применяется к одному символу, а не ко всему тексту?

- Ответ: У `runnableText` предел 8000 символов, а `worfy.ask` принимает 10 000. По одному символу берётся только правило
  о видимости.
- Строки: `src/shared/cards/bridge.ts:45-57`

### 2. Card получила Cancel в одном окне. Может ли она сразу спросить из другого окна?

- Ответ: Нет. Пауза записана по ключу из Project-а и Card, экран в него не входит.
- Строки: `src/main/cards/ask.ts:144-146`

### 3. Почему название чистится, а текст с такими же символами получает отказ?

- Ответ: Текст уходит агенту, и его нельзя менять молча; название worfy подставляет само и показывает рядом с текстом.
- Строки: `src/shared/cards/bridge.ts:51-62`
