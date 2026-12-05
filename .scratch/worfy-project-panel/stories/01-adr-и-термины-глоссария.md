# Code story — worfy-project-panel 01: ADR-0119 — старт окна, панель Project-а, один расчёт просьб; термины глоссария

Kind: pr · Epic: worfy-project-panel · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Решения Epic-а жили только в spec-е. Окно всегда открывается на Canvas, правил «Ticket ждёт человека» два, а ядро
внимания Assistant-а считает свои пункты. Ticket-ы 02–11 строят расчёт просьб, панель и старт окна, и им нужно одно
записанное решение, а не толкование spec-а.

- Требование: [Что происходит](../issues/01-adr-и-термины-глоссария.md#что-происходит)

## 2. Один расчёт и граница с Assistant-ом

Code: `docs/adr/0119-window-start-and-project-panel.md:61-71` · key lines: 61, 62, 64, 68, 70

```md
   - **Одно правило «кого ждёт Ticket»**: owner, machine, team, agent или никто. Его зовут Acceptance, уведомления, ядро
     внимания Assistant-а, Pipeline и Needs you, и два прежних правила (`project-pulse.ts`, `waits-notify.ts`) уходят.
     Смысл каждого места остаётся своим: Needs you берёт только owner, точка Pipeline — всех, кроме agent.
   - **Кто переходит на расчёт.** Карточка Project-а в sidebar показывает «N busy» и одно число «N need you» — столько
     просьб в его Needs you, без отправленных («Sent»). Badge-и View button-ов берут число из того же расчёта; охват
     прежний: Acceptance и Schedules — все Project-ы, Pull requests и Pipeline — открытый.
   - **Граница с Assistant-ом** ([ADR-0114](0114-assistant-app-session.md)). Assistant напоминает и предлагает по всем
     Project-ам Machine; Project panel показывает открытое в одном Project-е и принимает ответ. Из ядра внимания расчёт
     берёт только item-ы источника `schedule` (Q41; `src/shared/assistant/attention.ts`), остальные Attention item-ы он
     не читает. Dismiss у Assistant-а закрывает его Attention item, но просьбу в Project panel не прячет: она уходит,
     только когда её предмет больше не ждёт владельца.
```

- Что делает: сводит два правила «кого ждёт Ticket» в одно и отделяет список просьб Project-а от пунктов Assistant-а.
- Почему здесь: файл назван в тикете; решения — Q41 и Q42 spec-а и его раздел «Решено советником». Что расчёт читает из
  ядра внимания только item-ы `schedule`, spec говорит словами Q41 («из первичных источников и item-ов Schedule»); прямо
  это записал Ticket.
- Без него: Ticket 04 мог бы собрать список из Attention item-ов, и Dismiss у Assistant-а прятал бы живую просьбу.
- Требование: [Решения по реализации](../spec.md#решения-по-реализации)
- Риски и пробелы test-ов: PR — только документы; правило проверит unit-test Ticket-а 02 «против прежних мест».

## 3. Ответ на Ticket во время Run-а против Pass и Fail

Code: `docs/adr/0119-window-start-and-project-panel.md:90-95` · key lines: 90, 92, 94

```md
   - **Чем это отличается от Pass и Fail.** Решение Q6 Epic-а `worfy-acceptance` остаётся: Pass и Fail во время Run-а
     неактивны: приёмку готовит сам Orchestrator, значит к ней он и так свободен (довод варианта (а) того решения).
     Ticket, который ждёт решения владельца, наоборот, появляется посреди Run-а
     ([`.scratch/worfy-acceptance/spec.md`](../../.scratch/worfy-acceptance/spec.md), строка 2026-12-03 у Q6), и пока
     ответа нет, Wave идёт без него. Ответ меняет Run, поэтому текст worfy просит только записать его в Ticket, а слова
     владельца уходят целиком: переспросить Orchestrator во время Run-а не может (spec, «Риски»).
```

- Что делает: объясняет, почему два похожих действия владельца во время Run-а ведут себя по-разному.
- Почему здесь: Q47 spec-а и строка 2026-12-03 у Q6 spec-а `worfy-acceptance`; довод «приёмку готовит Orchestrator» —
  из варианта (а) того решения.
- Без него: Ticket 07 мог бы сделать ответ на Ticket неактивным во время Run-а, как Pass и Fail, или наоборот.
- Требование: [Что строить](../issues/01-adr-и-термины-глоссария.md#что-строить)
- Риски и пробелы test-ов: поведение проверит component test Ticket-а 07 «ответ на Ticket во время Run-а».

## 4. Две новые записи в папке данных Project-а

Code: `docs/adr/0005-worfy-own-state-inventory.md:220-229` · key lines: 220, 222, 226, 228

```md
- 2026-12-04 — Epic `worfy-project-panel`, Ticket 01 ([ADR-0119](0119-window-start-and-project-panel.md), пункты 3–5):
  две новые записи в `<Project data folder>` в `WORFY_DATA_DIR`. Имена файлов и код записи — за Ticket-ом 04 (hub просьб).
  - «Sent» ответа на Ticket группы Waits for you: Ticket, его `Status:` и `Blocked reason:` в момент отправки и время.
    Запись появляется, когда ответ ушёл сообщением Orchestrator-у, и уходит, когда у Ticket-а поменялись `Status:` или
    `Blocked reason:`; через 24 часа без перемены просьба читается «Not recorded yet». Слов владельца там нет: они в
    сообщении Orchestrator-у, а в Ticket ответ записывает он сам (ADR-0002).
  - Dismiss остановленного Run-а: id Run-а, который кончился сбоем, и время щелчка. Просьба Resume этого Run-а больше не
    показывается; новый Run Project-а снимает её и без Dismiss.
  - Пишет только main, по действию человека в Project panel. В репозиторий Project-а файлы не попадают, на другие Machine
    не синхронизируются; Linked machine с доступом Full пишет их на той Machine, где Project, с Read only — нет (ADR-0066).
```

- Что делает: вносит две записи в инвентарь собственного состояния worfy.
- Почему здесь: файл назван в тикете; принятый текст ADR не переписывается, меняет его датированный Amendment. Что
  «Sent» хранит `Status:` и `Blocked reason:` на момент отправки, решил Ticket: иначе перемену не с чем сравнить.
- Без него: Ticket 04 писал бы файлы, которых нет в инвентаре ADR-0005.
- Требование: [Решения по реализации](../spec.md#решения-по-реализации)
- Риски и пробелы test-ов: имена файлов не названы — их выберет Ticket 04 вместе с кодом записи и contract test-ом.

## 5. Термин Project panel и чем он не «Needs you now»

Code: `CONTEXT.md:382-384` · key lines: 383

```md
**Project panel**:
Панель справа от разговора Orchestrator-а, на месте rail-а Session view, с вкладками Work, Context и Session. Work — разделы Needs you (Ask-и этого Project-а) и In work (что идёт: строки Ticket-ов с шагами Working → PR → Landing, сгруппированные по Epic-ам); Context — инструкции, которые читают агенты Project-а, и Claude memory; Session — прежние блоки rail-а, Binding и Subagents. Стоит только в Session view Orchestrator-а: у других Session и в других видах её нет ([ADR-0119](docs/adr/0119-window-start-and-project-panel.md)). Needs you панели — не группа «Needs you now» Assistant-а: та собирает срочные Attention item-ы всех Project-ов Machine, а Needs you — Ask-и одного Project-а, и Dismiss у Assistant-а Ask не прячет. In work панели — не группа In work вида Acceptance: там ручные пункты, изменение которых ещё не влито, а здесь вся работа Project-а, которая идёт.
_Avoid_: правая панель, sidebar (это левая колонка окна), rail (это Session-вкладка панели и колонка у других Session), inspector, dashboard
```

- Что делает: даёт имя панели и разводит её разделы с одноимёнными группами Assistant-а и Acceptance.
- Почему здесь: файл назван в тикете; раздел App выбран потому, что панель — часть окна; почему именно App, а не Agents,
  иначе не записано.
- Без него: Ticket-ы и код называли бы панель по-разному, а «Needs you» путался бы с «Needs you now».
- Требование: [Что строить](../issues/01-adr-и-термины-глоссария.md#что-строить)
- Риски и пробелы test-ов: смысл In work вида Acceptance сверен с `docs/features/acceptance.md`; test-а на глоссарий нет.

## 6. Что сознательно не меняли

Решение Q6 Epic-а `worfy-acceptance`, ADR-0114 и ADR-0066 — новый ADR говорит, почему. Feature pages не тронуты:
поведение пока прежнее, страницы — Ticket 12. Кода нет.

- Требование: [Где в коде](../issues/01-adr-и-термины-глоссария.md#где-в-коде)

## 7. Как проверено

`pnpm lint` — exit 0; `pnpm typecheck` — exit 0; `node scripts/vitest-electron.mjs test/unit/docs-adr-order.test.ts
test/unit/docs-remote-links.test.ts test/contract/docs.test.ts` — exit 0. Gate fast не запускался: так велит бриф,
полный набор test-ов идёт в CI.

- Требование: [Готово, когда](../issues/01-adr-и-термины-глоссария.md#готово-когда)

## Проверить себя

1. Почему ответ на Ticket во время Run-а уходит в очередь Orchestrator-а, а Pass во время Run-а неактивен?
   - Ответ: такие Ticket-ы появляются посреди Run-а, и без ответа Wave идёт без них; приёмку же готовит сам Orchestrator
   - Строки: `docs/adr/0119-window-start-and-project-panel.md:90-94`
2. Владелец нажал Dismiss у Attention item-а Assistant-а о вопросе Session. Что станет с просьбой в Project panel?
   - Ответ: она остаётся, пока Session ждёт ответа: Dismiss Assistant-а просьбу не прячет
   - Строки: `docs/adr/0119-window-start-and-project-panel.md:67-71`
3. Как worfy поймёт, что отправленный ответ на Ticket записан?
   - Ответ: по перемене `Status:` или `Blocked reason:` Ticket-а против значений, сохранённых в записи «Sent»
   - Строки: `docs/adr/0005-worfy-own-state-inventory.md:222-224`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of worfy-project-panel 01 (ADR-0119, the ADR-0005 Amendment, glossary terms), head fc5572eef, lens fidelity.
>
> All six round-1 points are fixed:
> 1. ADR-0119:26-27 names OWNER_CHECK_AUTOPILOT_HINT (render-template.ts:224; the refusal in launch.ts:500).
> 2. The «Sent» and Dismiss records belong to ticket 04 (the Asks hub) in the ADR-0005 Amendment (:221), the ticket's «Итог» and the Code story.
> 3. The worfy-schedules 05/06 caveat is gone; the `schedule` attention source is cited (src/shared/assistant/attention.ts:16).
> Lows fixed: ADR :129, :130-132, CONTEXT.md:383. No new false code facts; evidence lines on 677b041a7 point to a commit on the branch.
>
> Low (not blocking): the «Review r1 fixed…» paragraph sits in the middle of the «Решено по ходу» list in the ticket (issues/01:82).
>
> Ran: the three docs tests exit 0; evidence-check --changed exit 0; merge-base check of 677b041a7 exit 0 (round 1: check-personal exit 0).
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 255295

Code: `src/shared/assistant/attention.ts:16-16` · key lines: 16

```ts
export const ATTENTION_SOURCES = ['session', 'ticket-waits', 'pr-inbox', 'workflow', 'autopilot', 'health', 'limits', 'ci', 'rule', 'schedule', ...SOURCE_CHECK_KINDS] as const
```

Code: `CONTEXT.md:383-383` · key lines: 383

```md
Панель справа от разговора Orchestrator-а, на месте rail-а Session view, с вкладками Work, Context и Session. Work — разделы Needs you (Ask-и этого Project-а) и In work (что идёт: строки Ticket-ов с шагами Working → PR → Landing, сгруппированные по Epic-ам); Context — инструкции, которые читают агенты Project-а, и Claude memory; Session — прежние блоки rail-а, Binding и Subagents. Стоит только в Session view Orchestrator-а: у других Session и в других видах её нет ([ADR-0119](docs/adr/0119-window-start-and-project-panel.md)). Needs you панели — не группа «Needs you now» Assistant-а: та собирает срочные Attention item-ы всех Project-ов Machine, а Needs you — Ask-и одного Project-а, и Dismiss у Assistant-а Ask не прячет. In work панели — не группа In work вида Acceptance: там ручные пункты, изменение которых ещё не влито, а здесь вся работа Project-а, которая идёт.
```
