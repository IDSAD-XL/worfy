# Code story — worfy-polish 358: Terminal AI: ответ не забирает фокус и не стирает новую строку, панель не теряет слова, обрыв ssh не отключает функции

Kind: pr · Epic: worfy-polish · Ticket: 358 · PR: - · Language: ru

## 1. Что было не так

Ответ Terminal AI забирал фокус из поля, где человек уже печатал. После обрыва ssh функции отвечали «Terminal is busy» до перезапуска
Terminal-а. Ответ на старый вопрос стирал новую строку. Слова панели пропадали, когда Node уходил за край Canvas.

- Требование: [Что происходит](../issues/358-terminal-ai-фокус-altscreen-отмена-слова-панели.md#что-происходит)

## 2. Когда человек «никуда не ушёл»

Code: `src/renderer/canvas/nodes/terminal-focus.ts:6-9` · key lines: 8

```ts
export function focusIsNowhere(inside: Element | null): boolean {
  const active = document.activeElement
  return active === null || active === document.body || (inside !== null && active !== inside && active.contains(inside))
}
```

- Что делает: считает, что человек не в поле, если фокус ни на чём или на элементе вокруг этого Node. Щелчок по заголовку Terminal-а или по
  «Asking Claude…» ставит фокус на обёртку React Flow. Панель и Fix после ответа ведут фокус в Terminal по этому правилу.
- Почему здесь: правило одно для панели и Fix, поэтому вынесено из названных в ticket-е файлов в общий.
- Без него: после щелчка по заголовку фокус остался бы на обёртке, и Backspace отправил бы Terminal в корзину.
- Требование: [Что делаем](../issues/358-terminal-ai-фокус-altscreen-отмена-слова-панели.md#что-делаем)
- Риски и пробелы test-ов: проверено в jsdom, настоящие окна не запускались.

## 3. Щелчок по Fix забирает фокус из чужого поля

Code: `src/renderer/canvas/nodes/TerminalNode.tsx:574-576` · key lines: 575

```tsx
            onMouseDown={(event) => {
              if (event.currentTarget.closest('.w-terminal')?.contains(document.activeElement) === true) event.preventDefault()
            }}
```

- Что делает: оставляет фокус на месте, только если он уже внутри этого Terminal-а. Из другого поля фокус уходит на кнопку.
- Почему здесь: ticket велит возвращать фокус туда, где он был при нажатии; раньше после щелчка он оставался в чужом поле.
- Без него: после щелчка по Fix человек печатал бы дальше в чужом поле, и ответ всё равно забрал бы фокус.
- Требование: [Что делаем](../issues/358-terminal-ai-фокус-altscreen-отмена-слова-панели.md#что-делаем)
- Риски и пробелы test-ов: что кнопка получает фокус в Chromium, test не видит: он проверяет только, что действие по умолчанию не отменено.

## 4. Конец команды снимает alternate screen

Code: `src/main/terminal/osc.ts:402-404` · key lines: 404

```ts
        // The shell has its prompt back: a full-screen program that died without leaving the alternate
        // screen (ssh lost its connection) holds the Terminal no more.
        this.altScreen = false
```

- Что делает: считает экран свободным, как только своя shell сообщила о конце команды.
- Почему здесь: ticket называет `osc.ts`; здесь разбирается последовательность `D`.
- Без него: после обрыва ssh панель, Fix и Suggestion не работали бы до перезапуска Terminal-а.
- Требование: [Что делаем](../issues/358-terminal-ai-фокус-altscreen-отмена-слова-панели.md#что-делаем)
- Риски и пробелы test-ов: экран xterm.js остаётся alternate, поэтому строку для панели `terminal-line.ts` теперь читает с экрана, где стоит prompt.

## 5. Новая команда отменяет запрос панели

Code: `src/main/ipc/terminal-ai-request.ts:79-83` · key lines: 81

```ts
      deps.registry().onShellEvent((key, event) => {
        // A new command starts: the answer would replace a line typed after it.
        if (event.type === 'command-started') inFlight.get(key)?.abort.abort()
        void refresh(key).catch(() => undefined)
      })
```

- Что делает: на начало команды обрывает запрос этого Terminal-а; панель получает «Cancelled».
- Почему здесь: ticket называет `terminal-ai-request.ts`; Fix делает то же в своём обработчике.
- Без него: команда из старого ответа заменила бы строку, набранную после новой команды.
- Требование: [Что делаем](../issues/358-terminal-ai-фокус-altscreen-отмена-слова-панели.md#что-делаем)
- Риски и пробелы test-ов: пустой Enter команду не начинает и запрос не отменяет.

## 6. Слова привязаны к shell

Code: `src/renderer/canvas/nodes/terminal-request-draft.ts:46-55` · key lines: 49, 50, 53

```ts
export function claimRequestDraft(key: string, pid: number): boolean {
  const draft = drafts.get(key)
  if (draft === undefined) return false
  if (draft.pid !== null && draft.pid !== pid) {
    drafts.delete(key)
    return false
  }
  drafts.set(key, { ...draft, pid })
  return true
}
```

- Что делает: вернувшийся Node узнаёт, есть ли слова, набранные над той же shell. Слова другой shell удаляет.
- Почему здесь: ticket велит хранить слова в памяти renderer-а и стирать их после Restart; почему выбран pid, записано в «Итоге».
- Без него: после Restart, нажатого на другом экране, открылась бы панель со словами прошлой shell.
- Требование: [Что делаем](../issues/358-terminal-ai-фокус-altscreen-отмена-слова-панели.md#что-делаем)
- Риски и пробелы test-ов: слова теряются при перезагрузке окна, так и задумано.

## 7. Запрос, прерванный уходом Node

Code: `src/renderer/canvas/nodes/TerminalAiRequest.tsx:64-67` · key lines: 66, 67

```ts
      if (!pending.current) return
      pending.current = false
      void invoke('terminalAi.request.cancel', { projectId, nodeId })
      keepRequestDraft(draftKey, { message: REQUEST_CANCELLED })
```

- Что делает: отменяет запрос и записывает «Cancelled» рядом со словами, чтобы вернувшаяся панель это сказала.
- Почему здесь: ticket велит отменять запрос по-прежнему и сообщать об этом.
- Без него: человек вернулся бы к словам и ждал ответа, которого не будет.
- Требование: [Что делаем](../issues/358-terminal-ai-фокус-altscreen-отмена-слова-панели.md#что-делаем)
- Риски и пробелы test-ов: ответ, который пришёл в то же мгновение, стирает слова; это проверено отдельно.

## 8. Что сознательно не меняли

Слова пропадают, как раньше, если zsh ушла или Command request выключен. У Canvas и у tile Focus mode по-прежнему своя панель.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на test-ах Terminal-а и Terminal AI, exit 0; изменённые файлы с `--repeats 9`, exit 0.
- 19 mutant-ов первого круга и 9 второго, все красные. `pnpm lint` и `pnpm typecheck`, exit 0.
- gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Человек щёлкнул по заголовку этого же Terminal-а, пока шёл запрос. Куда пойдёт фокус после ответа?
Ответ: в Terminal. Фокус стоит на обёртке, внутри которой лежит панель, а это не поле. Обёртка другого Node панель не содержит, и с неё фокус не уйдёт.
Строки: `src/renderer/canvas/nodes/terminal-focus.ts:6-9`

### 2. Команду набрали на другом экране. Что станет с запросом панели?
Ответ: он отменится. Начало команды main узнаёт от shell, а не от экрана, и обрывает запрос этого Terminal-а.
Строки: `src/main/ipc/terminal-ai-request.ts:79-83`

### 3. Node был за краем Canvas, а Terminal перезапустили на другом экране. Вернутся ли слова?
Ответ: нет. У новой shell другой pid, и слова удаляются, когда Node снова подключается.
Строки: `src/renderer/canvas/nodes/terminal-request-draft.ts:46-55`
