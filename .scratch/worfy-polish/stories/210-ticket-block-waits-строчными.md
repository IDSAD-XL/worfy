# Code story — worfy-polish 210: `ticket block --waits` пишет owner, team и agent строчными

Kind: pr · Epic: worfy-polish · Ticket: 210 · PR: - · Language: ru

## 1. Что было не так

`ticket block … --waits Team` записывал `Waits: Team`: значение только обрезалось по краям. `TICKETS.md` описывает три
слова строчными, и до worfy-project-panel 02 часть мест worfy сравнивала их строкой, так что `Team` считался именем Machine.

- Требование: [Что происходит](../issues/210-ticket-block-waits-строчными.md#что-происходит)

## 2. Три слова — строчными, имя Machine — как есть

Code: `harness/bin/ticket:195-204` · key lines: 202,203

```js
if (waitsArg !== null) {
    // One line of the header: no line breaks, no surrounding spaces.
    waitsArg = waitsArg.trim()
    if (!waitsArg || /[\r\n]/.test(waitsArg)) die("--waits needs one line: owner, team, agent or a machine name")
    if (cmd !== "block") die(`--waits goes only with block, not with ${cmd}`)
    // The three words are written in lower case: readers compare them as words, and `Team` read as a machine name
    // once. A machine name stays as given.
    const lower = waitsArg.toLowerCase()
    if (["owner", "team", "agent"].includes(lower)) waitsArg = lower
}
```

- Что делает: после обрезки и всех прежних отказов сравнивает значение с тремя словами без учёта регистра и, если оно
  совпало целиком, заменяет его строчным. Любое другое значение — имя Machine — остаётся как передано.
- Почему здесь: Ticket называет разбор `--waits` в `harness/bin/ticket` (строки 140-199); здесь же стоят отказы, и правка
  идёт после них, чтобы их тексты и коды выхода не изменились.
- Без него: `--waits Team` снова пишет `Waits: Team`.
- Требование: [Что строить](../issues/210-ticket-block-waits-строчными.md#что-строить)
- Риски и пробелы test-ов: совпадение только целым словом — `Agents` остаётся именем Machine; так проверено test-ом.

## 3. Описание формата

Code: `harness/bin/TICKETS.md:39-42` · key lines: 41,42

```md
- `Waits: owner | team | agent | <machine name>` — who the ticket waits for (`team` — other people,
  for example reviewers). `ticket block … --waits <who>` writes it; `claim`, `open` and `done`
  remove it together with `Blocked reason:`. `owner`, `team` and `agent` are written in lower case,
  whatever case they are passed in (`--waits Team` writes `Waits: team`); a machine name is written as given.
```

- Что делает: говорит, что три слова записываются строчными, а имя Machine — как передано.
- Почему здесь: Ticket называет `harness/bin/TICKETS.md` — описание строки `Waits:`.
- Без него: описание не говорит, что регистр меняется.
- Требование: [Что строить](../issues/210-ticket-block-waits-строчными.md#что-строить)
- Риски и пробелы test-ов: текст документа test-ом не проверяется.

## 4. Test: запись и прежние отказы

Code: `harness/bin/tests/ticket-header.test.sh:192-197` · key lines: 192,194,196

```bash
refused "empty --waits" "--waits needs a value" block wt 01 --waits ""
refused "blank --waits" "--waits needs one line: owner, team, agent or a machine name" block wt 01 --waits "   "
refused "--waits with a line break" "--waits needs one line: owner, team, agent or a machine name" block wt 01 --waits "Team
x"
refused "--waits Team with claim" "--waits goes only with block, not with claim" claim wt 01 --waits Team
refused "--waits Owner with open" "--waits goes only with block, not with open" open wt 01 --waits Owner
```

- Что делает: каждый отказ проверяет код выхода 1, прежний текст и то, что файл Ticket-а не изменился. Выше в том же блоке
  `waits_is` проверяет запись `Team`, `AGENT`, `Owner`, ` tEaM `, `Mac mini`, `Agents` и форму `--waits=Agent`.
- Почему здесь: Ticket называет `harness/bin/tests/ticket-header.test.sh` для нового случая.
- Без него: отказ со словом вместо имени Machine мог бы пройти незамеченным (так ловится мутант, где слово пропускает
  `--waits` с `claim`).
- Требование: [Готово, когда](../issues/210-ticket-block-waits-строчными.md#готово-когда)
- Риски и пробелы test-ов: Windows Git Bash локально не проверен — его проверяет CI.

## 5. Как проверено

- `bash harness/bin/tests/ticket-header.test.sh` до правки — exit 1, 6 из 124 красные; после — exit 0, 124 passed.
- Ещё 14 shell test-ов, которые запускают `ticket`, — exit 0; пять vitest-файлов, которые читают `ticket` или `TICKETS.md`, — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0; пять мутантов кода красные.

## Проверить себя

1. Почему понижение регистра стоит после проверки `cmd !== "block"`, а не до неё?
   - Ответ: отказы должны остаться прежними; слово в любом регистре всё равно отказывает с `claim` и `open`.
   - Строки: `harness/bin/ticket:199-203`
2. Что запишет `--waits Agents`, и почему?
   - Ответ: `Waits: Agents` — совпадение только целым словом, остальное — имя Machine.
   - Строки: `harness/bin/ticket:203`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Round 1 of worfy-polish 210 (`ticket block --waits` writes owner, team and agent in lowercase), head 0bc993d57, depth low, one lens (correctness with test coverage). No high or med finding. The refusals (empty, blank, multi-line `--waits`, `--waits` without `block`) stay before the lowercasing with their old texts and exit 1, and the ticket file is left as it was; whole-word match only (`Agents` is a Machine name, kept); `--waits=<who>` and `--waits <who>` give the same value (harness/bin/ticket:175-176). Old capitalised `Waits:` lines are read right by epic-status:351, wave-brief:289, ticket-card.ts:309 (display), who-waits.ts:34-37, pipeline.ts:459, epic-queue.ts:42, acceptance/queue.ts:58, project-pulse.ts:52 (case-insensitive).
>
> Noted (low): «Итог» (issues/210-*.md:64) says worfy already reads the three words case-insensitively — not everywhere: src/main/notify.ts:425-426,495 compares `waits === 'owner'` with case, so an old `Waits: Owner` line would make `waitsForPerson` (waits-notify.ts:52) raise a notification that `ticketRecipients('Owner')` sends to nobody. No such line exists in .scratch today; the new writer makes it impossible for new lines.
>
> Mutants: 2/2 red (`agent` dropped from the word list; no lowercasing — 6 checks fail). Commands (reviewer, head 0bc993d57): ticket-header.test.sh exit 0 (124/124); epic-status.test.sh exit 0 (87/87); wave-brief.test.sh exit 0 (45/45). Implementer: ticket-mark, ticket-evidence, tickets-root, multi-repo, silent-mode, owner-check … plugin-neutral .test.sh exit 0; pnpm lint exit 0; pnpm typecheck exit 0; story-check exit 0.
>
> Review depth: low — ticket «Кто:» line
> Review tokens: 70943

Code: `harness/bin/ticket:175-176` · key lines: 175

```
    else if (a.startsWith("--epic=")) epicArg = valueOf("--epic", a.slice(7))
    // --sha is checked by mark itself: a missing or short one is a usage error, exit 2.
```

Code: `src/main/notify.ts:425-426` · key lines: 425

```ts
  if (waits === 'owner') return { here: true, linked: 'all' }
  if (waits === 'team' || waits === 'agent') return { here: false, linked: [] }
```
