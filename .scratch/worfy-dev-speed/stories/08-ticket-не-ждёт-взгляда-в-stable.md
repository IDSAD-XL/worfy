# Code story — worfy-dev-speed 08: Ticket не ждёт «взгляда в Stable» — ручной пункт ждёт еженедельной Card владельца

Kind: pr · Epic: worfy-dev-speed · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Ticket, у которого код влит и открыт только ручной пункт «посмотреть в Mac Stable после обновления», по практике
Orchestrator-а получал `blocked` с `Waits: owner` и висел неделями. Списка всех непроверенных ручных пунктов закрытых
Ticket-ов для владельца одной командой не было.

- Требование: [Что сделать](../issues/08-ticket-не-ждёт-взгляда-в-stable.md#что-сделать)

## 2. Правило: взгляд владельца не держит Ticket

Code: `harness/skills/epic-wave/SKILL.md:412-418` · key lines: 414, 417

```md
**A manual item that waits only for the owner's look does not block the ticket.** A manual item
whose `needs:` line names a Stable copy (`mac stable`, `windows stable`), with no other open item
in the ticket, is no stop for the owner: the ticket gets `done` after its merge, like any other.
The orchestrator's own steps that prepare the owner's look (open a screen, switch a theme) go
with the item, and a failed item whose rework ticket exists is that ticket's: neither counts as
another open item. The item stays `[ ]` until an `owner-check` line ticks it, and the weekly Card
(section 5) brings it to the owner. Still `blocked`: a question only the owner decides (money,
```

- Что делает: Orchestrator закрывает такой Ticket после merge; пункт остаётся открытым до `owner-check`.
- Почему здесь: Ticket называет раздел 2 skill-а `epic-wave` и абзац о `blocked`. Абзац стоит после «Where the
  owner-stop status is written»: test `epic-wave-ship-ticket.test.sh` требует, чтобы тот шёл не дальше 20 строк от
  правила о `blocked`.
- Без него: Ticket-ы снова копятся в `blocked` с причиной «owner's look in Mac Stable after the next update».
- Требование: [Что сделать, п. 1](../issues/08-ticket-не-ждёт-взгляда-в-stable.md#что-сделать)
- Риски и пробелы test-ов: test проверяет только наличие предложений; что Orchestrator им следует, видно лишь по
  числу `blocked` Ticket-ов в следующих Wave.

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
  «Итог» для подтверждения владельцем. Профиль с иным заголовком раздела test проверяет только через значения по
  умолчанию (stub Profile-а отвечает exit 3).

## 4. Что сознательно не меняли

`lib/evidence.cjs` только читается. `--manual-open` не читает ветки (`--ref` — exit 2): список нужен по main-ветке
после fast-forward. Строку `rules-review-depth.md` Profile-а worfy меняет Orchestrator после merge; точный текст — в
«Итог» Ticket-а.

## 5. Как проверено

`bash harness/bin/tests/epic-status.test.sh` — до правки 7 FAIL, после exit 0 (64 passed);
`bash harness/bin/tests/agents-text.test.sh` — до правки 9 FAIL, после exit 0 (536 passed);
`bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0; `bash harness/bin/tests/plugin-neutral.test.sh` exit 0;
`pnpm lint` exit 0, `pnpm typecheck` exit 0.

## Проверить себя

1. Почему пункт с `owner-check fail` не попадает в `--manual-open`?
   - Ответ: список берёт только `not-verified`; у `failed` пункта есть rework-Ticket, и проверять его несёт тот Ticket.
   - Строки: `harness/bin/epic-status:537`
2. Ticket `claimed` с открытым ручным пунктом «в Stable» — попадёт ли он в еженедельную Card?
   - Ответ: нет, в список идут только Ticket-ы `done`; открытый Ticket ещё в работе Wave.
   - Строки: `harness/bin/epic-status:535`
