# Code story — worfy-polish 220: Needs you: три вида вместо одного «Answer» — Question, Action и Waiting

Kind: pr · Epic: worfy-polish · Ticket: 220 · PR: - · Language: ru

## 1. Что было не так

Ticket с `Waits: owner` попадал в Needs you одним видом «Answer»: обрезанное название, `Blocked reason:` и пустое поле.
В `Blocked reason:` стояло состояние, а не вопрос, и владелец не знал, что писать. Часть таких Ticket-ов ничего от
владельца не ждала (релиз, дата), но стояла в Needs you и в счёте.

- Требование: [Что происходит](../issues/220-needs-you-три-вида-вопрос-действие-ожидание.md#что-происходит)

## 2. Harness не пишет блок на владельце без вопроса или действия

Code: `harness/bin/ticket:708-718` · key lines: 712, 717

```js
    const asks = questionArg !== null || actionArg !== null || optionArgs.length > 0
    if (asks && waitsArg !== "owner") refuse(`--question, --option and --action go only with --waits owner; nothing written`)
    if (questionArg !== null && actionArg !== null) refuse(`either --question or --action, not both: a block on the owner asks one thing; nothing written`)
    if (optionArgs.length && questionArg === null) refuse(`--option goes with --question; nothing written`)
    if (waitsArg === "owner" && !asks)
        refuse(
            `--waits owner needs --question "…?" (with --option lines, the recommended one marked "(recommended)") or --action "…": ` +
                `what the owner answers or does; nothing written`,
        )
    if (questionArg !== null && !questionArg.endsWith("?")) refuse(`--question is a question: it ends with ?, got "${questionArg}"; nothing written`)
}
```

- Что делает: до записи файла отказывает (exit 2) блоку `--waits owner` без `--question` и без `--action`, вопросу без
  «?», вопросу вместе с действием и `--option` без вопроса.
- Почему здесь: файл назван в «Где в коде»; `refuse` — уже существующий отказ с exit 2 и без записи.
- Без него: Orchestrator и дальше блокировал бы Ticket на владельце одной причиной, и Ask оставался бы «Answer» без вопроса.
- Требование: [Что строить, п. 6](../issues/220-needs-you-три-вида-вопрос-действие-ожидание.md#что-строить)
- Риски и пробелы test-ов: отказ действует и на `block --waits owner` без причины (только Waits у уже заблокированного
  Ticket-а); Ticket этого не говорит, выбор записан в «Итог».

## 3. epic-status отдаёт новые поля только тем, у кого они есть

Code: `harness/bin/epic-status:509-513` · key lines: 510, 511

```js
const asksJson = (a) =>
    a === null
        ? ""
        : `"question":${a.question === null ? "null" : jstr(a.question)},"options":[${a.options.map(jstr).join(",")}],` +
          `"action":${a.action === null ? "null" : jstr(a.action)},`
```

- Что делает: у Ticket-а с `Question:`, `Options:` или `Action:` добавляет в JSON `question`, `options` и `action`; у
  остальных не добавляет ничего.
- Почему здесь: файл назван в «Где в коде»; тесты `epic-status.test.sh` сравнивают JSON Ticket-а побайтно, и так же
  поступает `multiJson` рядом.
- Без него: worfy не узнал бы вопроса; а с полями у каждого Ticket-а сломались бы побайтные сравнения.
- Требование: [Что строить, п. 6](../issues/220-needs-you-три-вида-вопрос-действие-ожидание.md#что-строить)
- Риски и пробелы test-ов: не записано

## 4. Вид Ask-а и Waiting — одно чистое правило

Code: `src/shared/asks/asks.ts:99-112` · key lines: 100, 101, 109

```ts
export function ticketForm(ticket: Pick<Ticket, 'question' | 'action'>): TicketForm {
  if ((ticket.question ?? '').trim() !== '') return 'question'
  if ((ticket.action ?? '').trim() !== '') return 'action'
  return 'legacy'
}

/**
 * A Waiting Ticket: `blocked` with no `Waits:` line — it waits for a release, a date or the owner's later word, and
 * asks nothing now. It is no Ask and not counted; the tab Work lists it in its own folded section (Waiting.tsx).
 */
export const isWaiting = (ticket: Pick<Ticket, 'state' | 'waits'>): boolean => ticket.state === 'blocked' && (ticket.waits ?? '').trim() === ''

/** The Waiting Tickets of a list, in its order. */
export const waitingTickets = <T extends Pick<Ticket, 'state' | 'waits'>>(tickets: readonly T[]): T[] => tickets.filter(isWaiting)
```

- Что делает: вопрос важнее действия; без обоих — старый вид `legacy`. Waiting — `blocked` без строки `Waits:`.
- Почему здесь: файл назван в «Где в коде»; Ask-и Ticket-ов строит `asksOf` этого же модуля.
- Без него: хаб Ask-ов, панель и раздел Waiting решали бы вид каждый по-своему.
- Требование: [Что строить, п. 1–3, 5](../issues/220-needs-you-три-вида-вопрос-действие-ожидание.md#что-строить)
- Риски и пробелы test-ов: `Waits: team` или имя машины — не Waiting и не Ask; такой Ticket виден только в Pipeline.

## 5. Панель берёт вопрос целиком из модели workflow

Code: `src/renderer/project-panel/NeedsYou.tsx:166-170` · key lines: 166, 167

```tsx
  const form = ticket === undefined ? (ask.form ?? 'legacy') : ticketForm(ticket)
  const question = form === 'question' ? (ticket?.question ?? ask.text) : null
  const options = form === 'question' ? (ticket?.options ?? []) : []
  const action = form === 'action' ? (ticket?.action ?? ask.text) : null
  const place = action === null ? null : actionTarget(action)
```

- Что делает: вопрос, варианты и шаг идут из модели workflow; срезанный до 300 символов `Ask.text` — только запасной
  путь, пока Ticket-а нет в модели.
- Почему здесь: Ticket велит брать полный текст из модели, как `TicketAnswer` уже брал `blockedReason`.
- Без него: вопрос длиннее 300 символов показывался бы обрезанным с «…».
- Требование: [Что строить, п. 1](../issues/220-needs-you-три-вида-вопрос-действие-ожидание.md#что-строить)
- Риски и пробелы test-ов: перенос длинного вопроса держит CSS (`white-space: pre-wrap`); jsdom его не рисует, это
  проверит ручной пункт.

## 6. Команда «set aside» Autopilot-а несёт действие

Code: `src/shared/autopilot/continuation.ts:86-87` · key lines: 87

```ts
  // A block on the owner names the one step the owner takes (SET_ASIDE_ACTION): the Harness refuses `--waits owner` alone.
  const commands = nums.map((num) => `${tool} block ${epic} ${num} "stuck: ${short} after ${attempts} continuations" --waits owner --action "${SET_ASIDE_ACTION}"`)
```

- Что делает: команда, которую Autopilot просит выполнить Orchestrator-а для застрявшего Ticket-а, теперь называет шаг
  владельца.
- Почему здесь: не записано в Ticket-е; файла нет в «Где в коде». Это единственный код worfy, который сам составляет
  `ticket block … --waits owner`.
- Без него: после этого PR Harness отказывал бы этой команде, и застрявший Ticket оставался бы `claimed`.
- Требование: [Что строить, п. 6](../issues/220-needs-you-три-вида-вопрос-действие-ожидание.md#что-строить)
- Риски и пробелы test-ов: не записано

## 7. Ticket вида Waiting заканчивает Epic в очереди Autopilot-а

Code: `src/shared/autopilot/epic-queue.ts:50-50` · key lines: 50

```ts
const leftAside = (ticket: QueueTicket): boolean => ownersOwn(ticket) || (ticket.state === 'blocked' && (ticket.waits ?? '').trim() === '')
```

- Что делает: `epicOutcome` считает Ticket, заблокированный без строки `Waits:`, оставленным в стороне, как Ticket
  владельца; Epic, где остались только такие, кончается `waits-owner`, и run над очередью идёт дальше.
- Почему здесь: review round 1 нашёл, что без этого Waiting-Ticket останавливал весь run (ADR-0100, п. 2).
  `ownersOwn` не тронут: его читает и Acceptance.
- Без него: Epic, в котором остался только Ticket, ждущий релиза, останавливал бы run над очередью целиком.
- Требование: [Что строить, п. 3](../issues/220-needs-you-три-вида-вопрос-действие-ожидание.md#что-строить)
- Риски и пробелы test-ов: `Waits: team` и имя машины по-прежнему останавливают run; test-ы это закрепляют.

## 8. Что сознательно не меняли

11 Ticket-ов на main с `Waits: owner` не переписаны: по решению владельца это docs-PR Orchestrator-а. Группа Waits for
you вида Acceptance (`src/shared/acceptance/queue.ts`) кода не поменяла: Ticket без `Waits:` туда и так не попадал;
test это закрепляет. Глагол `ASK_VERBS` не расширен: вид идёт отдельным необязательным полем `form`, и старый worfy
на Linked машине читает новый список.

## 9. Как проверено

`bash harness/bin/tests/ticket-header.test.sh` — exit 0 (141). `node scripts/vitest-electron.mjs` по 149 файлам test-ов
затронутых модулей — exit 0; во втором раунде — по 46 файлам модулей очереди Autopilot-а и Needs you (1259 test-ов) —
exit 0. `pnpm typecheck` и `pnpm lint` — exit 0. Восемь мутантов (правило Waiting, отказ блока,
строки `- ` в epic-status, конец списка `Options:`, `Question:` вне заголовка, `statusFacts`, вопрос из `Ask.text`,
метка recommended) — каждый красный; `test/unit/epic-queue.test.ts` — exit 0.

## Проверить себя

1. Почему `epic-status --json` добавляет `question`, `options` и `action` не каждому Ticket-у?
   - Ответ: JSON Ticket-а без них должен остаться тем же байт в байт: тесты сравнивают его целиком, а читатель берёт
     отсутствие за «нет».
   - Строки: `harness/bin/epic-status:509-513`
2. Что увидит владелец у вопроса на 400 символов, если Ticket-а ещё нет в модели workflow?
   - Ответ: срезанный хабом текст на 300 символов с «…»: полный вопрос берётся только из модели.
   - Строки: `src/renderer/project-panel/NeedsYou.tsx:166-167`
3. Почему пришлось менять код Autopilot-а, которого нет в списке файлов Ticket-а?
   - Ответ: он сам составляет `ticket block … --waits owner`, а Harness теперь отказывает такому блоку без `--action`.
   - Строки: `src/shared/autopilot/continuation.ts:86-87`

## 10. Что нашёл review и что осталось

> VERIFIED: NARROW round 3 — skills that block on the owner's decision now pass --waits owner with the question and options
>
> Head a59f8ace2, checked by the orchestrator against the round-2 low (blocks needing the owner's decision went without --waits and would land in Waiting).
>
> The delta (6 files, +15/−8) changes only skill text and the story: max-review/SKILL.md section 8, epic-wave/step-3-findings-and-rework.md (gate rejection, leaf ticket in Autopilot), step-4-order-deploy-and-documents.md, step-4-local-merge-and-queue.md now block with `--waits owner --question "Rework or merge PR #<N> as is?" --option "Rework: …" --option "Merge as is"`; the CLI takes repeated --option (harness/bin/ticket:187-188, :707). ship-ticket/step-9-merge.md blocks a PR waiting for the serving machine with `--waits machine`, which keeps it a stop (not Waiting) — the behaviour it had before the Waiting rule. No code changed.
>
> Commands (implementer, exit 0): ticket-header.test.sh 141/0, epic-wave-ship-ticket.test.sh 755/0, plugin-neutral.test.sh 38/0, agents-text.test.sh 661/0, max-review.test.sh 80/0, review-depth.test.sh 105/0, harness-migrate contract test 54 passed, evidence-check --changed, story-check --head HEAD.
>
> Review depth: medium — ticket header (narrow round 3, by the orchestrator)
> Review tokens: not measured

Code: `harness/bin/ticket:187-188` · key lines: 187

```
    else if (a === "--option") optionArgs.push(valueOf("--option", argv[++i]))
    else if (a.startsWith("--option=")) optionArgs.push(valueOf("--option", a.slice(9)))
```
