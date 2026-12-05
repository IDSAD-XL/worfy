# Code story — worfy-harness-standalone 05: Конец Wave: отчёт печатает готовую команду следующей Wave

Kind: pr · Epic: worfy-harness-standalone · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

`wave-brief` в разделе `## Next wave` печатал только список готовых Ticket-ов (`ready (…): 03, 04`). Готовой команды
`/worfy:epic-wave tickets NN, NN of epic X` не было ни в brief, ни в отчёте Wave. Без приложения Autopilot-а нет, и
человек набирал команду сам.

- Требование: [Что происходит](../issues/05-команда-следующей-wave.md#что-происходит)

## 2. Строка следующей Wave

Code: `harness/bin/wave-brief:333-350` · key lines: 334, 335, 339, 344, 346, 348

```js
function nextLine() {
    if (ready.length) return `/worfy:epic-wave tickets ${ready.map((t) => pad2(t.num)).join(", ")} of epic ${epic}`
    if (done === tickets.length) return "no command: every ticket of the epic is done"
    const nums = (list) => cut([...new Set(list)].sort((a, b) => a - b).map(pad2).join(", "), 400)
    if (!open.length) {
        const left = tickets.filter((t) => t.state !== "done").map((t) => t.num)
        return `no command: no ticket is left to start — the epic is done when ${nums(left)} ${left.length > 1 ? "are" : "is"} done`
    }
    // A held ticket waits for its blockers that are not done; an open blocker that is not in work is held itself, so
    // the line names what it waits for in turn — unless every blocker is such a ticket (a cycle), then all of them.
    const blockers = open.filter((t) => t.blockedParsed).flatMap((t) => t.blockedNums.filter((n) => stateOf.has(n) && stateOf.get(n) !== "done"))
    const outside = blockers.filter((n) => stateOf.get(n) !== "open" || inWork.has(n))
    const parts = []
    if (blockers.length) parts.push(`wait for ${nums(outside.length ? outside : blockers)} to be done`)
    const unreadBlocked = open.filter((t) => !t.blockedParsed)
    if (unreadBlocked.length) parts.push(`fix Blocked by of ${nums(unreadBlocked.map((t) => t.num))}`)
    return `no command: no ticket is ready — ${parts.join("; ")}`
}
```

- Что делает: при готовых Ticket-ах возвращает команду в форме, которую принимает `epic-wave`
  (`step-1-preflight.md`: номера из двух цифр и больше, через запятую и пробел). Команда не обрезается, чтобы строку
  можно было вставить целиком. Без готовых Ticket-ов возвращает строку `no command:` с тем, чего ждать: все Ticket-ы
  done; ничего не осталось начать — какие ещё в работе; иначе — блокирующие Ticket-ы, которые claimed, blocked или в
  работе, и Ticket-ы с нечитаемым `Blocked by`.
- Почему здесь: Ticket называет `harness/bin/wave-brief` и его раздел `## Next wave` в «Где в коде»; списки `ready`,
  `open`, `inWork` и `stateOf` этот скрипт уже считает для того же раздела.
- Без него: человек сам собирает команду из списка номеров, а без готовых Ticket-ов видит только `ready: none` без
  ответа, чего ждать.
- Требование: [Что строить](../issues/05-команда-следующей-wave.md#что-строить)
- Риски и пробелы test-ов: открытый блокирующий Ticket, который сам ждёт (не в работе), в строку не попадает — строка
  называет то, чего ждёт он; при цикле из одних открытых Ticket-ов строка называет их всех. Оба случая покрыты
  test-ами. Общих файлов в «Где в коде» строка не проверяет: это делает `epic-wave` при запуске Wave.

## 3. Строка в разделе `## Next wave`

Code: `harness/bin/wave-brief:393-395` · key lines: 395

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

## 4. Отчёт Wave показывает строку

Code: `harness/skills/epic-wave/step-5-report.md:120-125` · key lines: 121, 122, 123

```md
gets one more line next to the decision log: `Wave brief: <run folder>/wave-brief.txt`, or the
brief itself in a session with a human. Under it, in both cases, goes the line of the brief's `## Next
wave` section that starts with `/worfy:epic-wave` or `no command:`, word for word, as
`Next wave: <that line>`: the ready command of the next wave, with the numbers of the tickets that are
open and have every blocker done, for the owner to paste, or what the next wave waits for when no ticket
is ready. Then stop. The next wave comes from worfy Autopilot or the
```

- Что делает: в обоих путях конца Wave — brief в файл (без человека) и brief в отчёт (с человеком) — отчёт несёт
  строку `Next wave: …` слово в слово из brief.
- Почему здесь: Ticket называет `step-5-report.md` местом отчёта Wave.
- Без него: в Wave без человека brief лежит в файле, и команду пришлось бы искать там.
- Требование: [Что строить](../issues/05-команда-следующей-wave.md#что-строить)
- Риски и пробелы test-ов: текст skill-а проверяет только чтение модели; shell test этого абзаца нет.

## 5. Как проверено

- `bash harness/bin/tests/wave-brief.test.sh` — exit 1 до правки (6 красных), exit 0 после (50 проверок).
- `bash harness/bin/tests/agents-text.test.sh`, `bash harness/bin/tests/epic-wave-ship-ticket.test.sh`,
  `bash harness/hooks/tests/rules-hooks.test.sh`, `bash harness/hooks/tests/session-hooks.test.sh` — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0.
- Пять мутантов `nextLine` красные: номера через `,` без пробела; без `|| inWork.has(n)`; без запасного списка при
  цикле; без части `fix Blocked by`; без ветки «все done».

## Проверить себя

### 1. Почему при Ticket-е 03, который ждёт открытого 02, строка не называет 02?

Ответ: 02 открыт и не в работе — он сам ждёт; строка называет только блокирующие Ticket-ы, которые claimed, blocked
или в работе, и называет всех лишь при цикле.

Строки: `harness/bin/wave-brief:344-346`

### 2. Почему команду не обрезают, как список `ready (…)`?

Ответ: обрезанная команда — уже не та команда, которую принимает `epic-wave`; строку вставляют целиком.

Строки: `harness/bin/wave-brief:334`
