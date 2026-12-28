# Code story — worfy-polish 565: Needs you показывает и вопрос, и ручную проверку

Kind: pr · Epic: worfy-polish · Ticket: 565 · PR: - · Language: ru

## 1. Что было не так

Ticket ждал ответа владельца, и у него же была невыполненная ручная проверка. Правило «ждёт вас» отвечало на такой Ticket «нет», поэтому вопроса не было ни в Needs you, ни в Acceptance. Человек видел только «N checks are ready», а Ticket стоял.

- Требование: [Что делаем](../issues/565-needs-you-вопрос-и-ручная-проверка.md#что-делаем)

## 2. Кто ждёт вас сам

Code: `src/shared/acceptance/queue.ts:64-72` · key lines: 64, 72

```ts
export const asksQuestion = (ticket: Ticket): boolean => blockedOnOwner(ticket) && (ticket.question ?? '').trim() !== ''

/**
 * A Ticket of the group Waits for you: blocked on the owner, with a `Question:` or with no manual item that waits. One
 * with both has its row here and its items in the groups of checks (worfy-polish ticket 565). An `Action:` or a bare
 * `Blocked reason:` beside such an item is most often the check itself ("Open Acceptance and pass item 2"), so it gives no
 * row of its own. The Asks of the Project panel take the same Tickets (src/shared/asks/asks.ts).
 */
export const waitsForYou = (ticket: Ticket): boolean => asksQuestion(ticket) || (blockedOnOwner(ticket) && !(ticket.evidence ?? []).some(itemWaitsForOwner))
```

- Что делает: вопрос даёт Ticket-у свою строку, есть у него проверки или нет. Без вопроса всё как раньше: своя строка только у Ticket-а без ждущих проверок.
- Почему здесь: ticket называет эту функцию. Её же вызывают Needs you (`src/shared/asks/asks.ts`) и приём ответа (`src/main/asks/hub.ts`), поэтому они менялись вместе с ней.
- Без него: вопрос пропадает из обоих мест, а ответ на него main отклоняет.
- Требование: [Что делаем](../issues/565-needs-you-вопрос-и-ручная-проверка.md#что-делаем)
- Риски и пробелы test-ов: `Action:` рядом с проверкой строки не даёт: чаще всего это сама проверка. Шаг, который проверкой не является, останется невидимым.

## 3. Обе строки в очереди

Code: `src/shared/acceptance/queue.ts:110-114` · key lines: 110, 111, 114

```ts
      if (waitsForYou(ticket)) {
        const row: AcceptanceRow = { kind: 'ticket', ticket: ticketOf(project, ticket), ...(asksQuestion(ticket) ? { question: ticket.question! } : {}) }
        rows.get('waits')!.push({ order: [at, ticket.epic, ticket.num, 0], row })
      }
      if (waiting.length === 0) continue
```

- Что делает: кладёт строку вопроса в Waits for you и идёт дальше, к проверкам того же Ticket-а. Вместе со строкой уходит текст вопроса.
- Почему здесь: ticket просит в view Acceptance и строку вопроса, и строки проверок; место названо в ticket-е.
- Без него: строка Ticket-а появляется только вместо проверок, а не рядом с ними.
- Требование: [Что делаем](../issues/565-needs-you-вопрос-и-ручная-проверка.md#что-делаем)
- Риски и пробелы test-ов: worfy старой версии на Linked machine текста вопроса не присылает; тогда строка показывает `Blocked reason:`.

## 4. Приёмка с вопросом — ещё не приёмка

Code: `src/shared/acceptance/by-use.ts:167-174` · key lines: 169

```ts
function isAcceptance(ticket: Ticket, tickets: readonly Ticket[]): boolean {
  if (ticket.pr || (ticket.prs ?? []).length > 0 || ticket.branch || ticket.unreadBranch !== undefined) return false
  if ((ticket.state !== 'open' && !blockedOnOwner(ticket)) || asksQuestion(ticket)) return false
  if (REWORK.test(ticket.title) || REWORK.test(ticket.slug)) return false
  if (!ticket.blockedNums.every((num) => tickets.some((each) => each.num === num && done(each)))) return false
  const items = ticket.evidence ?? []
  return items.every((item) => item.manual || item.checked) && items.some(itemWaitsForOwner)
}
```

- Что делает: Epic, в котором приёмка ждёт ответа на вопрос, не предлагается принять по использованию.
- Почему здесь: ticket: отметка на проверке не снимает вопрос. Карточка из worfy-guided-acceptance 08 закрывает проверки, а за ними и Ticket.
- Без него: один щелчок закрыл бы Ticket вместе с вопросом, на который никто не ответил.
- Требование: [Что делаем](../issues/565-needs-you-вопрос-и-ручная-проверка.md#что-делаем)
- Риски и пробелы test-ов: карточка таких Epic-ов ждёт ответа, даже если проверки можно было бы закрыть отдельно.

## 5. Последний Pass не отвечает на вопрос

Code: `harness/skills/owner-check/record.cjs:91-91` · key lines: 91

```js
    if (t.state === "blocked" && t.question) return console.log(`note: ${e} ${n} is not closed: its Question: still waits for the owner's answer`)
```

- Что делает: skill записывает Pass, но Ticket с вопросом не закрывает и говорит почему.
- Почему здесь: ticket: отметка на проверке не снимает вопрос. Закрытие после последнего Pass живёт в этом файле.
- Без него: `ticket done` убирает из заголовка `Question:` и `Options:`, и вопрос пропадает.
- Требование: [Что делаем](../issues/565-needs-you-вопрос-и-ручная-проверка.md#что-делаем)
- Риски и пробелы test-ов: закрыть такой Ticket должен Orchestrator, когда запишет ответ; сам skill к нему не вернётся. Об этом следующий шаг.

## 6. Ответ после последнего Pass закрывает Ticket

Code: `src/renderer/project-panel/needs-you.ts:58-59` · key lines: 58, 59

```ts
const CLOSE_LINE =
  'Then, if the Ticket has no `PR:` and no `Branch:` line, every item of its done section is ticked, its blockers are done and this asks for no more work, close it with `ticket done`: no merge will.'
```

- Что делает: строка в сообщении с ответом и в сообщении Done: если в Ticket-е больше нечего делать и нет PR, Orchestrator выполняет `ticket done`.
- Почему здесь: ответ в Ticket записывает Orchestrator, и script в этот момент не запускается. То же исключение названо в `harness/skills/owner-check/SKILL.md`.
- Без него: Ticket остаётся `open` со всеми отмеченными пунктами, Epic не кончается, а `epic-status` предлагает сделанное.
- Требование: [Что делаем](../issues/565-needs-you-вопрос-и-ручная-проверка.md#что-делаем)
- Риски и пробелы test-ов: это просьба, а не код: test-ы держат её текст и то, что `ticket open`, а затем `ticket done` закрывают такой Ticket, но не то, что Orchestrator её выполнит.

## 7. Щелчок ведёт на вопрос

Code: `src/renderer/acceptance/useAcceptance.ts:313-313` · key lines: 313

```ts
  const found = target.item === undefined ? (rows.find(({ row }) => row.kind === 'ticket') ?? rows[0]) : rows.find(({ row }) => row.kind === 'item' && row.item.index === target.item)
```

- Что делает: если пункт не назван, выбирает строку самого Ticket-а, а без неё — первую проверку.
- Почему здесь: теперь у одного Ticket-а бывают две строки, и группа проверок стоит выше. Уведомление «is waiting for you» и строка Waits for you в sidebar пункта не называют.
- Без него: щелчок по ожиданию ответа открывает проверку.
- Требование: [Что делаем](../issues/565-needs-you-вопрос-и-ручная-проверка.md#что-делаем)
- Риски и пробелы test-ов: настоящий щелчок по системному уведомлению не проверялся.

## 8. Что сознательно не меняли

- Уведомления и Assistant считают по Ticket-у, и ключ ожидания прежний, поэтому второго уведомления после Update нет. После ответа Orchestrator ставит Ticket `open`, и проверка, которая ещё ждёт, переходит в In work, как у любого невлитого Ticket-а.

## 9. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9 -t <new tests> <10 changed test files>` — exit 0; пять своих mutant-ов красные.
- `bash harness/bin/tests/owner-check.test.sh` — exit 0, вместе с обратным порядком: сначала Pass, затем ответ.
- Проверка типов, eslint изменённых файлов, `node scripts/check-feature-docs.mjs` — exit 0.
- Не запускались gate fast, e2e, окно приложения и Windows.

## Проверить себя

### 1. Почему `Action:` рядом с ждущей проверкой не даёт своей строки?
Ответ: чаще всего это и есть сама проверка («Open Acceptance and pass item 2»), и одно дело считалось бы дважды.
Строки: `src/shared/acceptance/queue.ts:64-72`

### 2. Владелец поставил Pass последней проверке Ticket-а с вопросом. Почему Ticket не закрылся?
Ответ: закрытие стёрло бы вопрос без ответа, поэтому skill записывает Pass и оставляет Ticket ждать.
Строки: `harness/skills/owner-check/record.cjs:91`
