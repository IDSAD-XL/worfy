# Code story — worfy-dev-speed 08: Ticket не ждёт «взгляда в Stable» — ручной пункт ждёт еженедельной Card владельца

Kind: pr · Epic: worfy-dev-speed · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Ticket, у которого код влит и открыт только ручной пункт «посмотреть в Mac Stable после обновления», по практике
Orchestrator-а получал `blocked` с `Waits: owner` и висел неделями. Списка всех непроверенных ручных пунктов закрытых
Ticket-ов для владельца одной командой не было.

- Требование: [Что сделать](../issues/08-ticket-не-ждёт-взгляда-в-stable.md#что-сделать)

## 2. Правило: взгляд владельца не держит Ticket, шаг владельца держит

Code: `harness/skills/epic-wave/SKILL.md:412-428` · key lines: 413, 414, 425, 426

```md
**A manual item that waits only for the owner's look does not block the ticket.** A manual item
whose `needs:` line names a Stable copy (`mac stable`, `windows stable`) and whose step is only the
owner's look is no stop for the owner: once the ticket's PR is merged, the ticket gets `done`, like
any other, when each of its other open items is one of these:
- a step of the orchestrator's own that prepares the owner's look (open a screen, switch a theme);
- a failed item whose rework ticket exists: that ticket carries it;
- an item of the implementer's (a test, a screenshot, a line of a document) without an Evidence
  line on the merged PR: the ticket's result section gets one line for it, `Item <n> — pending
  evidence, PR #<N> merged`;
- an old line about the owner's look without the manual mark: it gets the mark and its `needs:`
  line first, so that `epic-status --manual-open` and the Acceptance view show it.

No item turns invisible. The item stays `[ ]` until an `owner-check` line ticks it, and the weekly
Card (section 5) brings it to the owner. Still `blocked`, whatever its `needs:` line says: a step
the owner performs (sign-in, real accounts or data, consent, other people's work such as
colleagues' PRs), a question only the owner decides (money, deleted data, an irreversible step),
and an item without which the next ticket cannot start.
```

- Что делает: Orchestrator закрывает Ticket после merge, если открыт только взгляд владельца в Stable, а каждый
  другой открытый пункт — подготовка Orchestrator-а, `failed` с rework-Ticket-ом, пункт исполнителя с пометкой
  «pending evidence» в «Итог» или старая строка о взгляде, которая сначала получает ручную метку. Шаг, который
  выполняет владелец (вход, настоящие аккаунты, согласие, PR коллег), держит Ticket при любом `needs:`.
- Почему здесь: Ticket называет раздел 2 skill-а `epic-wave` и абзац о `blocked`. Абзац стоит после «Where the
  owner-stop status is written»: test `epic-wave-ship-ticket.test.sh` требует, чтобы тот шёл не дальше 20 строк от
  правила о `blocked`. Четыре вида других пунктов и шаг владельца записаны по решению Orchestrator-а в раунде 2 ревью.
- Без него: Ticket-ы снова копятся в `blocked` с причиной «owner's look in Mac Stable after the next update»; без
  строки о шаге владельца вход в настоящую Jira с `needs: mac stable` прошёл бы как взгляд.
- Требование: [Что сделать, п. 1](../issues/08-ticket-не-ждёт-взгляда-в-stable.md#что-сделать)
- Риски и пробелы test-ов: test проверяет только наличие предложений; отличить взгляд от шага владельца решает
  Orchestrator по тексту пункта, машинной проверки нет.

## 3. `epic-status --manual-open`: какие пункты попадают в список

Code: `harness/bin/epic-status:534-538` · key lines: 535, 537

```js
        const r = parse(t.epic, t.file, text)
        if (!r || r.state !== "done") continue
        for (const it of parseDoneSection(Buffer.from(text, "latin1").toString("utf8"), headings))
            if (it.manual && !it.checked && itemState(it).state === "not-verified") items.push({ t: r, it })
    }
```

- Что делает: берёт только Ticket-ы `done` и только их ручные пункты `[ ]` в состоянии `not-verified` по тому же
  разбору, что `ticket evidence`; текст файла читается байтами и переводится в UTF-8 перед разбором.
- Почему здесь: Ticket называет `harness/bin/epic-status` и состояние `not-verified` по `lib/evidence.cjs`.
- Без него: еженедельную Card пришлось бы собирать вручную по 100+ пунктам.
- Требование: [Что сделать, п. 2](../issues/08-ticket-не-ждёт-взгляда-в-stable.md#что-сделать)
- Риски и пробелы test-ов: пункт `failed` в список не входит, а Acceptance view его показывает — решение записано в
  «Итог» для подтверждения владельцем. Заголовок раздела и метку из Profile-а test проверяет stub-ом Profile-а с `## Acceptance` и `(hand)`.

## 4. Что сознательно не меняли

`lib/evidence.cjs` только читается. `--manual-open` не читает ветки (`--ref` — exit 2): список нужен по main-ветке
после fast-forward. Строку `rules-review-depth.md` Profile-а worfy меняет Orchestrator после merge; точный текст — в
«Итог» Ticket-а.

## 5. Как проверено

`bash harness/bin/tests/epic-status.test.sh` — до правки 7 FAIL, после exit 0 (66 passed; четыре мутанта раунда 1 красные);
`bash harness/bin/tests/agents-text.test.sh` — до правки 9 FAIL, на тексте раунда 1 — 8 FAIL, после exit 0 (541 passed);
`bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0; `bash harness/bin/tests/plugin-neutral.test.sh` exit 0;
`pnpm lint` exit 0, `pnpm typecheck` exit 0.

## Проверить себя

1. Почему пункт с `owner-check fail` не попадает в `--manual-open`?
   - Ответ: список берёт только `not-verified`; у `failed` пункта есть rework-Ticket, и проверять его несёт тот Ticket.
   - Строки: `harness/bin/epic-status:537`
2. Ticket `claimed` с открытым ручным пунктом «в Stable» — попадёт ли он в еженедельную Card?
   - Ответ: нет, в список идут только Ticket-ы `done`; открытый Ticket ещё в работе Wave.
   - Строки: `harness/bin/epic-status:535`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Review round 2 of PR #2400 (worfy-dev-speed/08), head cc29aab686c90ce24aeba00a1b944b48a45da5e9, depth medium (one reviewer). All five round-1 items are fixed: section 2 keeps a ticket blocked on any step the owner performs (sign-in, real accounts or data, consent, other people's work) whatever its needs: line says; the wider rule is written in section 2; the five rewritten owner-look lines parse as manual (`needs: mac stable`) and show in `epic-status --manual-open` (109 lines); executor items without Evidence carry «pending evidence, PR #N merged»; product-session 08 closed with MERGED PR #1648, item 14 listed; section 5 matches the command; the four round-1 mutants are killed. Exactly 12 blocked → done moves; blocked 12, none with the «look … Stable after the next update» reason; integrations 11, multi-repo-ticket 08, acceptance 10 stay blocked.
>
> Noted (low): product-session 29 «Итог» line 113 says item 4 needs no owner look, while lines 110–111 say the snapshot needs a human look before `scrub:`.
>
> Checked: epic-status.test.sh 66, agents-text.test.sh 541, plugin-neutral.test.sh 37, epic-wave-ship-ticket.test.sh 650 — all exit 0; story-check exit 0.
>
> Review depth: medium — ticket 08 has no Risk mark
> Review tokens: 81516
