# Code story — worfy-mobile 16: Правила чата без React — общий код

Kind: pr · Epic: worfy-mobile · Ticket: 16 · PR: - · Language: ru

## 1. Что было не так

Правила, по которым события Session-а становятся строками чата, лежали в папке окна, `src/renderer/session/`. React, DOM и Node им не нужны, но телефон берёт код только из `src/shared/`, поэтому взять их не мог. Текст ответа на Ticket лежал в файле Project panel.

- Требование: [Что строить](../issues/16-правила-чата-без-react-общий-код.md#что-строить)

## 2. Перенос меняет только import-ы

Code: `src/shared/chat/fold.ts:10-18` · key lines: 10, 11, 15

```ts
import { typedText, type MessageAttachment } from '../agent/attachments'
import type { AgentEvent } from '../agent/events'
import { hookSide, hookTool } from '../agent/hook-calls'
import { shownNotice } from '../agent/quoting-notices'
import { visibleLines } from '../visible'
import { stepText } from './agent-status'
import { NO_APPROVALS, type ApprovedCalls, type SubagentApprovals } from './approved-calls'
import { INTERRUPT_NOTICE } from './history'
import { quoteAnchor } from './quote-comments'
```

- Что делает: `fold` стоит в `src/shared/chat/` и берёт общий код из соседних папок. Так же перенесены `history`, `line-ends`, `asking`, `agent-status`, `approved-calls` и `quote-comments`.
- Почему здесь: папку и список файлов называет ticket. Семь файлов import-ируют друг друга, поэтому переезжают вместе.
- Без него: телефону понадобилась бы копия этих правил.
- Требование: [Готово, когда](../issues/16-правила-чата-без-react-общий-код.md#готово-когда)
- Риски и пробелы test-ов: код тот же, поэтому дефекты, если они там были, переехали вместе с ним. В настоящем Hermes файлы не запускались: проверены только их регулярные выражения.

## 3. Окно берёт row-window прямо

Code: `src/renderer/session/Transcript.tsx:40-40` · key lines: 40

```ts
import { DRAW_ALL_UP_TO, FIRST_DRAWN, RowHeights, rowWindow, spanOf, stepOf } from './row-window'
```

- Что делает: берёт расчёт видимых строк из `row-window.ts`, который остался в окне. Эта строка была такой и раньше; из `fold.ts` ушёл повторный экспорт тех же имён.
- Почему здесь: ticket оставляет `row-window` в окне.
- Без него: повторный экспорт в `fold.ts` тянул бы в общий код файл из `src/renderer`.
- Требование: [Что строить](../issues/16-правила-чата-без-react-общий-код.md#что-строить)
- Риски и пробелы test-ов: через `fold` эти имена брал только `session-history-tail.test.tsx`; теперь он берёт их из `row-window`.

## 4. Текст ответа на Ticket

Code: `src/shared/chat/ticket-answer.ts:34-44` · key lines: 37, 38, 43

```ts
export function ticketAnswerMessage(ticket: AnsweredTicket, words: string, running: boolean, said: 'words' | 'choice' = 'words'): string {
  const question = ticket.question ?? null
  const lines = [
    `The owner answers Ticket ${ticket.epic} ${nn(ticket.num)} «${ticket.title}», which waits for them.`,
    question !== null && question.trim() !== '' ? `Its question: ${question}` : `Its Blocked reason: ${ticket.blockedReason ?? 'none given'}`,
    'Write this answer into the Ticket and set the Ticket back to open.',
    CLOSE_LINE,
  ]
  if (running) lines.push(RUN_LINE)
  return `${lines.join('\n')}\n\n${said === 'choice' ? "The owner's choice" : "The owner's words"}:\n${words}`
}
```

- Что делает: складывает сообщение Orchestrator-у из ответа человека. Рядом стоит `ticketActionDoneMessage` для кнопки «Done».
- Почему здесь: ticket переносит этот текст из `needs-you.ts`. Имя файла ticket не называет, оно выбрано при работе. Остальное в `needs-you.ts` решает, что показать в Project panel, и осталось там.
- Без него: телефон писал бы Orchestrator-у своими словами, и тексты со временем разошлись бы.
- Требование: [Что строить](../issues/16-правила-чата-без-react-общий-код.md#что-строить)
- Риски и пробелы test-ов: функции перенесены дословно; их текст по-прежнему держит `project-panel-needs-you.test.tsx`.

## 5. Test по import-ам

Code: `test/unit/shared-chat-imports.test.ts:71-93` · key lines: 73, 74, 84

```ts
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    for (const { fileName } of [...source.referencedFiles, ...source.typeReferenceDirectives, ...source.libReferenceDirectives]) foreign.push(`${named(root, file)} references ${fileName}`)
    if (rules.has(file)) for (const name of globalsOf(source)) foreign.push(`${named(root, file)} takes the global ${name}`)
    const names: string[] = []
    const visit = (node: ts.Node): void => {
      const name = importOf(node)
      if (name !== null) names.push(name)
      ts.forEachChild(node, visit)
    }
    visit(source)
    for (const name of names) {
      const target = name.startsWith('.') ? fileOf(file, name) : null
      const taken = target === null ? PACKAGES.includes(name) : /^src\/shared\/.*\.(?:ts|mjs|json)$/.test(named(root, target))
      if (!taken) foreign.push(`${named(root, file)} imports ${name}`)
      else if (target !== null && !seen.has(target)) {
        seen.add(target)
        waiting.push(target)
      }
    }
  }
  return foreign.sort()
}
```

- Что делает: идёт от каждого файла `src/shared/chat/` по всем import-ам и называет то, что ведёт за пределы `src/shared/` или в пакет, кроме `zod`. Называет и строки `/// <reference …>`, а в самих правилах чата — десять глобальных имён окна и Node, например `localStorage` и `process`.
- Почему здесь: ticket требует test по import-ам. Правило ESLint `worfy/process-boundary` уже запрещает общему коду Electron, Node и окно, но React и другие пакеты пропускает.
- Без него: React мог бы попасть в правила чата через общий модуль, и заметила бы это только сборка приложения.
- Требование: [Готово, когда](../issues/16-правила-чата-без-react-общий-код.md#готово-когда)
- Риски и пробелы test-ов: в модулях, которые правила import-ируют, глобальные имена test не проверяет. `document` и `window` не пропускает проверка типов `tsconfig.node.json`, а остальные имена из типов Node, например `URL`, не запрещает никто.

## 6. Что сознательно не меняли

Комментарии в перенесённых файлах остались прежними, хотя часть их называет файлы окна (`store.ts`, `session.css`): ticket допускает там только import-ы и строку про `row-window`. По той же причине `history.ts` по-прежнему отдаёт дальше `INTERRUPT_NOTICE`, а `quote-comments.ts` — имена из `src/shared/agent/quoted-message.ts`. Это не следы старого места: так было и раньше. `ROW_ESTIMATE`, высота строки в окне, осталась в `fold.ts`. `work-rows` ждёт Ticket 25.

## 7. Как проверено

`shared-chat-imports.test.ts` был красным до переноса и зелёный после. Проверка типов четырёх проектов и `pnpm lint` — exit code 0. `node scripts/hermes-check.mjs` на каждом из восьми файлов и на всём `src/shared/` — exit code 0. Остальные команды и числа `test:perf` стоят в «Итог» Ticket-а. Gate fast, весь `pnpm test` и e2e не запускались.

- Требование: [Готово, когда](../issues/16-правила-чата-без-react-общий-код.md#готово-когда)

## Проверить себя

1. Почему повторный экспорт `row-window` нельзя было оставить в `fold.ts`?
   - Ответ: `row-window` остаётся в окне, и общий модуль import-ировал бы код из `src/renderer`. Test по import-ам назвал бы такую строку.
   - Строки: `test/unit/shared-chat-imports.test.ts:82-85`
2. Зачем test-у идти по import-ам дальше самих файлов `src/shared/chat/`?
   - Ответ: React может прийти не прямо, а через другой общий модуль, который правила берут. Проверка только восьми файлов этого не увидела бы.
   - Строки: `test/unit/shared-chat-imports.test.ts:86-89`
