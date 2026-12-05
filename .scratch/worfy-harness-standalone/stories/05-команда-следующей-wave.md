# Code story — worfy-harness-standalone 05: Конец Wave: отчёт печатает готовую команду следующей Wave

Kind: pr · Epic: worfy-harness-standalone · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

`wave-brief` в разделе `## Next wave` печатал только список готовых Ticket-ов (`ready (…): 03, 04`). Готовой команды
`/worfy:epic-wave tickets NN, NN of epic X` не было ни в brief, ни в отчёте Wave. Без приложения Autopilot-а нет, и
человек набирал команду сам.

- Требование: [Что происходит](../issues/05-команда-следующей-wave.md#что-происходит)

## 2. Строка следующей Wave

Code: `harness/bin/wave-brief:335-355` · key lines: 336, 337, 338, 348, 351, 352, 353

```js
function nextLine() {
    if (ready.length) return `/worfy:epic-wave tickets ${ready.map((t) => t.num).sort((a, b) => a - b).map(pad2).join(", ")} of epic ${epic}`
    if (!tickets.length) return "no command: the epic has no tickets yet"
    if (done === tickets.length) return "no command: every ticket of the epic is done"
    const nums = (list) => cut([...new Set(list)].sort((a, b) => a - b).map(pad2).join(", "), 400)
    if (!open.length) {
        const left = tickets.filter((t) => t.state !== "done").map((t) => t.num)
        return `no command: no ticket is left to start — the epic is done when ${nums(left)} ${left.length > 1 ? "are" : "is"} done`
    }
    // A held ticket waits for its blockers that are not done; an open blocker that is not in work is held itself, so
    // the line names what it waits for in turn. When no chain ends at a ticket in work or at a Blocked by that does not
    // read, every held ticket waits for another held one: a cycle, which only a fix of Blocked by frees.
    const blockers = open.filter((t) => t.blockedParsed).flatMap((t) => t.blockedNums.filter((n) => stateOf.has(n) && stateOf.get(n) !== "done"))
    const outside = blockers.filter((n) => stateOf.get(n) !== "open" || inWork.has(n))
    const unreadBlocked = open.filter((t) => !t.blockedParsed)
    const parts = []
    if (outside.length) parts.push(`wait for ${nums(outside)} to be done`)
    if (unreadBlocked.length) parts.push(`fix Blocked by of ${nums(unreadBlocked.map((t) => t.num))}`)
    else if (!outside.length) parts.push(`fix Blocked by of ${nums(blockers)} (cycle)`)
    return `no command: no ticket is ready — ${parts.join("; ")}`
}
```

- Что делает: при готовых Ticket-ах возвращает команду в форме, которую принимает `epic-wave`
  (`step-1-preflight.md`: номера из двух цифр и больше, через запятую и пробел), номера по возрастанию. Команда не
  обрезается, чтобы строку можно было вставить целиком. Без готовых Ticket-ов возвращает строку `no command:` с тем,
  чего ждать: у Epic-а ещё нет Ticket-ов; все Ticket-ы done; ничего не осталось начать — какие ещё в работе; иначе —
  блокирующие Ticket-ы, которые claimed, blocked или в работе, и Ticket-ы с нечитаемым `Blocked by`; при цикле
  блокировок — `fix Blocked by of … (cycle)`.
- Почему здесь: Ticket называет `harness/bin/wave-brief` и его раздел `## Next wave` в «Где в коде»; списки `ready`,
  `open`, `inWork` и `stateOf` этот скрипт уже считает для того же раздела.
- Без него: человек сам собирает команду из списка номеров, а без готовых Ticket-ов видит только `ready: none` без
  ответа, чего ждать.
- Требование: [Что строить](../issues/05-команда-следующей-wave.md#что-строить)
- Риски и пробелы test-ов: открытый блокирующий Ticket, который сам ждёт (не в работе), в строку не попадает — строка
  называет то, чего ждёт он. Цикл узнаётся, только когда ни одна цепочка не кончается Ticket-ом в работе или
  нечитаемым `Blocked by`; цикл рядом с такой цепочкой строка не называет. Общих файлов в «Где в коде» строка не
  проверяет: это делает `epic-wave` при запуске Wave.

## 3. Ticket, влитый с отметкой done в очереди, — done для зависящих

Code: `harness/bin/wave-brief:106-108` · key lines: 108

```js
// A ticket merged by land with its `ticket done` still in the docs queue (donePending) is done for the tickets it
// blocks, as epic-status and the preflight of epic-wave count it; its own line still shows the state its file says.
const stateOf = new Map(tickets.map((t) => [t.num, t.donePending !== undefined && t.donePending !== null ? "done" : t.state]))
```

- Что делает: `epic-status --json` даёт `donePending` Ticket-у, чей PR `land` влил, а `ticket done` ещё ждёт в
  очереди документов. Для Ticket-ов, которые он блокирует, такой Ticket считается done; его собственная строка в
  `## Waiting` показывает состояние из файла, как раньше.
- Почему здесь: так считает `epic-status` (его строка Stage) и preflight `epic-wave`; найдено ревью, раунд 1.
- Без него: после merge, пока очередь не сброшена, зависящий Ticket выпадает из команды, и строка говорит «wait for
  01», хотя 01 уже влит.
- Требование: [Что строить](../issues/05-команда-следующей-wave.md#что-строить)
- Риски и пробелы test-ов: test кладёт файл очереди в `<HARNESS_HOME>/gate/state`; путь через `CLAUDE_GATE_STATE`
  проверяет test `epic-status`, не этот.

## 4. Строка в разделе `## Next wave`

Code: `harness/bin/wave-brief:398-400` · key lines: 400

```js
    say("## Next wave")
    say(ready.length ? `ready (open, not in work, every blocker done): ${cut(ready.map((t) => pad2(t.num)).join(", "), 400)}` : "ready: none")
    say(nextLine())
```

- Что делает: команда (или строка `no command:`) идёт сразу после списка готовых Ticket-ов, до строк о Ticket-ах,
  которые ждут.
- Почему здесь: Ticket просит строку именно в разделе `## Next wave`.
- Без него: функция есть, но brief её не печатает.
- Требование: [Готово, когда](../issues/05-команда-следующей-wave.md#готово-когда)
- Риски и пробелы test-ов: строка не входит в списки, которые `render` укорачивает до 12 000 байт; при тысячах
  готовых Ticket-ов brief обрежется в конце, по строке, как и раньше.

## 5. Отчёт Wave показывает строку

Code: `harness/skills/epic-wave/step-5-report.md:120-125` · key lines: 121, 122, 123

```md
gets one more line next to the decision log: `Wave brief: <run folder>/wave-brief.txt`, or the
brief itself in a session with a human. Under it, in both cases, goes the line of the brief's `## Next
wave` section that starts with `/worfy:epic-wave` or `no command:`, word for word, as
`Next wave: <that line>`: the ready command of the next wave, with the numbers of the tickets that are
open, not in work and have every blocker done, for the owner to paste, or what the next wave waits for when no ticket
is ready. Then stop. The next wave comes from worfy Autopilot or the
```

- Что делает: в обоих путях конца Wave — brief в файл (без человека) и brief в отчёт (с человеком) — отчёт несёт
  строку `Next wave: …` слово в слово из brief.
- Почему здесь: Ticket называет `step-5-report.md` местом отчёта Wave.
- Без него: в Wave без человека brief лежит в файле, и команду пришлось бы искать там.
- Требование: [Что строить](../issues/05-команда-следующей-wave.md#что-строить)
- Риски и пробелы test-ов: `agents-text.test.sh` проверяет это предложение раздела 5; переименование метки
  `Next wave:` делает его красным.

## 6. Как проверено

- `bash harness/bin/tests/wave-brief.test.sh` — exit 1 до правки (6 красных), exit 0 после; раунд 1 ревью — exit 1
  до правки (4 красных), exit 0 после (53 проверки).
- `bash harness/bin/tests/agents-text.test.sh` — exit 1 до правки текста (1 красная), exit 0 после;
  `epic-wave-ship-ticket.test.sh`, `harness/hooks/tests/session-hooks.test.sh` — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0.
- Мутанты красные: пять в первом раунде, пять в раунде 1 ревью (без `donePending`, без ветки «нет Ticket-ов», без
  `(cycle)`, без сортировки номеров, метка `Upcoming:` вместо `Next wave:`).

## Проверить себя

### 1. Почему при Ticket-е 03, который ждёт открытого 02, строка не называет 02?

Ответ: 02 открыт и не в работе — он сам ждёт; строка называет только блокирующие Ticket-ы, которые claimed, blocked
или в работе, а если таких нет и все `Blocked by` читаются — это цикл, и строка просит исправить `Blocked by`.

Строки: `harness/bin/wave-brief:347-353`

### 2. Ticket 01 влит, его отметка done ещё в очереди документов. Попадёт ли 02 с `Blocked by: 01` в команду?

Ответ: да: `stateOf` считает Ticket с `donePending` done для тех, кого он блокирует.

Строки: `harness/bin/wave-brief:108`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Narrow check of a CI fix (not a review round), head 1e0318c49 (rebased on main a44c2844b), delta 0e4551880..1e0318c49 checked by me. CI run 47471600602 on the round-2 head was red on harness/bin/tests/plugin-neutral.test.sh (linux-tests 3/4, windows harness-scripts 1/2): «bare ticket numbers» in three lines of harness/bin/tests/wave-brief.test.sh (:160, :210, :357), the literal expected commands `/worfy:epic-wave tickets 06, 07 of epic e`, `… 02 of epic q`, `… 03 of epic mr`. The fix changes only that test file: two helpers, `wave_cmd` (printf of the command form) and `has_cmd` (`grep -qxF` of that exact whole line in the `## Next wave` section), replace the three literal checks — the same exact whole-line match as before; the regex form check and the one-line count stay. No exception added; wave-brief and step-5-report.md unchanged. A mutant (numbers joined by «,» without a space) is red in two checks.
>
> Implementer's checks: plugin-neutral.test.sh exit 1 before (3 lines), exit 0 after (38 passed); wave-brief.test.sh exit 0 (53); agents-text.test.sh exit 0 (661); pnpm install --frozen-lockfile exit 0; pnpm lint exit 0; story-check exit 0. The round-2 verdict stands.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: not measured
