# Code story — worfy-project-panel 02: Правило «кого ждёт Ticket», список просьб и Stage → шаг — чистые функции

Kind: pr · Epic: worfy-project-panel · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

«Ticket ждёт человека» считалось по-разному в разных местах: карточка Project-а — любой blocked Ticket и ожидание
команды, уведомления — только владелец или Machine, у Acceptance и Pipeline — свои сравнения строк. Списка того, что ждёт
владельца в одном Project-е, не было вовсе: Project panel (следующие Ticket-ы Epic-а) не из чего строить.

- Требование: [Что происходит](../issues/02-кого-ждёт-ticket-и-список-просьб.md#что-происходит)

## 2. Одно правило «кого ждёт Ticket»

Code: `src/shared/asks/who-waits.ts:45-50` · key lines: 46, 48, 49

```ts
export function whoWaits(facts: WaitFacts): Waiter | null {
  if (facts.kind === 'queued' || facts.kind === 'done') return null
  const who = named(facts.waits)
  if (facts.blocked === true) return who === 'owner' || who === 'machine' ? who : 'team'
  return who
}
```

- Что делает: отвечает owner, machine, team, agent или `null`. Queued и Done — никто; blocked — человек из `Waits:`
  (владелец или Machine), иначе team; иначе — кого называет `Waits:`.
- Почему здесь: Ticket называет папку `src/shared/asks/` и файл `who-waits.ts`; ADR-0119, пункт 3, требует одно правило
  для всех мест. Почему blocked без человека — именно team, не записано: так прежняя карточка Project-а считала любой
  blocked Ticket.
- Без него: каждое место продолжало бы сравнивать строку `Waits:` по-своему, и число на карточке расходилось бы с
  уведомлениями.
- Требование: [Что строить](../issues/02-кого-ждёт-ticket-и-список-просьб.md#что-строить)
- Риски и пробелы test-ов: слова `Waits:` теперь читаются без регистра, а Harness регистр сохраняет. `Team` и `Agent`
  больше не имя Machine для уведомлений и ядра внимания, `Agent` выходит из точки Pipeline, `Owner` и `Team` поднимают
  порог stuck на Stage агентов с 2 до 24 часов. Test сверки с `main` идёт по словам в нижнем регистре и эти перемены
  не ловит.

## 3. Прежние места зовут это правило, каждое со своим смыслом

Code: `src/shared/ipc/project-pulse.ts:51-54` · key lines: 52, 53

```ts
export function waitsForPerson(ticket: { kind: string; blocked: unknown; waits: string | null }): boolean {
  const who = whoWaits({ kind: ticket.kind, blocked: ticket.blocked !== null, waits: ticket.waits })
  return who !== null && who !== 'agent'
}
```

- Что делает: карточка Project-а и точка Pipeline берут всех, кроме agent. Так же уведомления берут owner или Machine
  (`waits-notify.ts`), Acceptance — только owner (`queue.ts`), порог stuck — owner или team (`pipeline.ts`).
- Почему здесь: Ticket перечисляет эти файлы в «Где в коде» как прежние правила.
- Без него: правило было бы одно только на словах, а места жили бы по-старому.
- Требование: [Что строить](../issues/02-кого-ждёт-ticket-и-список-просьб.md#что-строить)
- Риски и пробелы test-ов: ядро внимания берёт правило через `waitsForPerson` из `waits-notify.ts`
  (`src/main/assistant/core/sources.ts`), сам он не правился.

## 4. Какие остановки Run-а и когда Product Session просят

Code: `src/shared/asks/asks.ts:253-264` · key lines: 253, 261, 262, 263

```ts
export const stopAsks = (reason: AutopilotStopReason): boolean => STOP_OUTCOMES[reason] === 'failed'

/**
 * Whether a Product Session waits for the owner (Q51): its turn ended, none of its Subagents and background tasks
 * works, the owner wrote nothing after the turn, and its Node is not archived. Without the second condition it would
 * ask while it waits for its own Subagent.
 */
export function productWaits(turn: ProductTurn): boolean {
  if (turn.archived || turn.turnEndedAt === null) return false
  if (turn.subagents > 0 || turn.background > 0) return false
  return turn.ownerMessageAt === null || turn.ownerMessageAt < turn.turnEndedAt
}
```

- Что делает: Resume от Run-а — только исход `failed` из `STOP_OUTCOMES`; Product Session просит, когда её ход кончен,
  ни Subagent, ни фоновая задача не работают, владелец после хода не писал и Node не в архиве.
- Почему здесь: spec, «Решено советником», называет правило `STOP_OUTCOMES` и три условия Product Session.
- Без него: просьба приходила бы о Run-е, который владелец остановил сам, и о Product Session, которая ждёт своего
  Subagent-а.
- Требование: [Что строить](../issues/02-кого-ждёт-ticket-и-список-просьб.md#что-строить)
- Риски и пробелы test-ов: счёт работающих Subagent-ов и фоновых задач даёт hub (Ticket 04); здесь он только читается.

## 5. «Sent» и «Not recorded yet»

Code: `src/shared/asks/asks.ts:271-278` · key lines: 273, 274, 278

```ts
export function answerSent(sent: TicketAnswerSent | undefined, ticket: Pick<Ticket, 'state' | 'statusAt' | 'blockedReason'>, now: number): AskSent | null {
  if (sent === undefined) return null
  if (sent.state !== ticket.state || sent.statusAt !== (ticket.statusAt ?? null) || sent.blockedReason !== (ticket.blockedReason ?? null)) return null
  return { at: sent.at, state: now - sent.at >= ANSWER_RECORD_MS ? 'not-recorded' : 'sent' }
}

/** How many Asks the owner owes: «N need you» on the Project card and on the Work tab. A «Sent» one is not counted. */
export const needYouCount = (asks: readonly Pick<Ask, 'sent'>[]): number => asks.filter((ask) => ask.sent?.state !== 'sent').length
```

- Что делает: ответ на Ticket читается «Sent», пока `Status:` (состояние и время) и `Blocked reason:` те же, что при
  отправке; через 24 часа — «Not recorded yet». В число «N need you» «Sent» не входит, «Not recorded yet» — входит.
- Почему здесь: ADR-0119, пункт 4, и spec, «Ответ на Ticket».
- Без него: просьба исчезала бы сразу после ответа и не вернулась бы, если Orchestrator его не записал.
- Требование: [Что строить](../issues/02-кого-ждёт-ticket-и-список-просьб.md#что-строить)
- Риски и пробелы test-ов: запись «Sent» в папку данных Project-а — дело hub-а (Ticket 04); здесь она приходит готовой.

## 6. Порядок списка

Code: `src/shared/asks/asks.ts:422-431` · key lines: 424, 430

```ts
  return drafts
    .map((draft, at) => ({ draft, at }))
    .sort((a, b) => rank(a.draft) - rank(b.draft) || bySince(a.draft, b.draft) || a.at - b.at)
    .map(({ draft }) => ({ ...draft, verb: ASK_VERB_OF[draft.kind], text: clip(draft.text) }))
}

/** The place of a kind in the list: the questions and permission requests of Sessions share the first. */
function rank(draft: Pick<Ask, 'kind'>): number {
  return draft.kind === 'permission' ? 0 : ASK_KINDS.indexOf(draft.kind)
}
```

- Что делает: виды идут в порядке таблицы spec-а; вопросы и запросы разрешения Session-ов — одна очередь, старшие
  первыми; внутри вида — по времени, без времени — последними; текст режется до 300 знаков.
- Почему здесь: spec задаёт порядок «Allow и Answer от Session-ов (старшие первыми) → Resume → Ticket-ы и Product
  Session → Review → Accept»; порядок внутри Resume и Review не записан, взят порядок строк таблицы.
- Без него: вопрос Session мог бы встать после просьбы о PR, а раскрыта в панели первая.
- Требование: [Что строить](../issues/02-кого-ждёт-ticket-и-список-просьб.md#что-строить)
- Риски и пробелы test-ов: порядок внутри одной Session, у которой и вопрос, и ошибка, test проверяет только через виды.

## 7. Что сознательно не меняли

`src/main/assistant/core/attention-core.ts`, `src/shared/pr-inbox/rows.ts` и `src/shared/flight-recorder/from-journal.ts`
не правились: своего правила «кого ждёт» в ядре внимания нет, группы PR и `STOP_OUTCOMES` берутся как есть. Hub просьб,
каналы и панель — Ticket-ы 04 и дальше.

- Требование: [Где в коде](../issues/02-кого-ждёт-ticket-и-список-просьб.md#где-в-коде)

## 8. Как проверено

`node scripts/vitest-electron.mjs` по 53 файлам unit и contract test-ов затронутых модулей — exit 0;
`pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Восемь мутантов правил, каждый красный в `test/unit/asks.test.ts`.

- Требование: [Готово, когда](../issues/02-кого-ждёт-ticket-и-список-просьб.md#готово-когда)

## Проверить себя

1. Почему blocked Ticket с `Waits: agent` получает team, а не agent?
   - Ответ: прежняя карточка Project-а считала любой blocked Ticket; если бы правило дало agent, точка Pipeline его бы потеряла
   - Строки: `src/shared/asks/who-waits.ts:48-49`
2. Ответ на Ticket отправлен, а Orchestrator заблокировал Ticket заново с той же причиной. Что видит владелец?
   - Ответ: время `Status:` поменялось, «Sent» снят, и просьба снова в числе
   - Строки: `src/shared/asks/asks.ts:273-274`
3. Run остановлен кнопкой Stop. Даст ли он просьбу Resume?
   - Ответ: нет, `user-stop` — исход `stopped`, а просьбу даёт только `failed`
   - Строки: `src/shared/asks/asks.ts:253`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of worfy-project-panel 02 (one rule of who a Ticket waits for, the Project's list of Asks, Stage → step), head 77eafa12f (rebased on main), lens correctness; the tests lens was VERIFIED in round 1.
>
> - Round-1 med fixed: «Итог» and the Code story (step 2) now say the Harness keeps the case of `Waits:` (harness/bin/ticket:196) and name what changes against main: `Team`/`Agent` give no notification and no `ticket-waits` item (a blocked Ticket gives a `workflow`/`blocked` item, sources.ts:178-190); `Agent` on a Ticket that is not blocked leaves the Project card count and the Pipeline dot; `Owner`/`Team` on an agent Stage raise the stuck threshold from 2 h to 24 h; Acceptance does not change. Every sentence checked against the code.
> - Range-diff: both round-1 commits are unchanged by the rebase; the new commits touch only the ticket, the Code story and test/unit/asks.test.ts. ADR-0119 is now in the base.
> - Three new tests (asks.ts:367 another Epic, :273 Status word, :326 empty last message) each go red on their mutant.
> - Evidence lines point to a51002889, an ancestor of the head.
>
> Low (not blocking): pipeline.ts:459 — the list of changes leaves out that `Waits: Owner`/`Team` on Queued, Check, Deploy and Closing without `stuck_after` now get a 24 h stuck threshold where main had none.
>
> Ran: pnpm install --frozen-lockfile exit 0; asks, acceptance-queue, pipeline, notify, assistant-attention-sources/core, contract project-pulse/pipeline-rules-agree/workflow-stages, project-pulse-line, pipeline-board, notification-ticket-click, sidebar-all-projects exit 0; pnpm typecheck exit 0; 3 mutants exit 1, restored.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 138439

Code: `harness/bin/ticket:196-196` · key lines: 196

```
    // One line of the header: no line breaks, no surrounding spaces.
```
