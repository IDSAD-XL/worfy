# Code story — worfy-dev-speed 16: Причины REJECTED первого круга review — разбор окна и правка самой частой

Kind: pr · Epic: worfy-dev-speed · Ticket: 16 · PR: - · Language: ru

## 1. Что было не так

Повторный замер (Ticket 10) дал 54.6 % REJECTED в первом круге review при цели ≤ 25 %. Скрипт считал только долю: что
именно возвращают reviewer-ы, он не разбирал. База 41 % считалась по verdict-файлам, замер — по verdict-комментариям,
так что часть роста могла быть разницей источников. Нужны таблица «вид первой находки → число PR», оба источника в
одной строке и одна правка самой частой причины до PR.

- Требование: [Что сделать, пп. 1–3](../issues/16-причины-rejected-первого-круга-review.md#что-сделать)

## 2. Вид первой находки и линзы одного REJECTED

Code: `scripts/dev-speed.mjs:432-451` · key lines: 437, 438, 443, 446, 447, 449

```js
export function rejectionReason(body) {
  const finding = firstFinding(body)
  if (finding === null) return null
  const found = findVerdict(body)
  const lenses = lensesOf(found.text)
  if (/^(?:NARROW:[ \t]*)?REJECTED[*_`]*\s*[:—–-]?\s*gate\s+3\b/i.test(found.line)) return { kind: 'gate', lenses }
  return { kind: finding === '' ? 'unstated' : findingKind(finding), lenses }
}

/** The kind of one finding's text (rejectionReason). */
function findingKind(text) {
  for (const [kind, rule] of KIND_RULES.slice(0, 2)) if (rule.test(text)) return kind
  const file = FILE_REF.exec(text.replace(/^\[[a-z]+\]\s*/i, ''))?.[1]
  if (file !== undefined) {
    if (/\.mdx?$/i.test(file) || /^docs\//.test(file)) return 'docs'
    if (/(?:^|\/)tests?\/|\.(?:test|spec)\.[cm]?[jt]sx?$|\.test\.sh$/.test(file)) return 'tests'
  }
  for (const [kind, rule] of KIND_RULES.slice(2)) if (rule.test(text)) return kind
  return 'code'
}
```

- Что делает: из текста verdict-комментария берёт первую находку (первый пункт Act on, иначе первый пункт списка до
  групп Consider / Noted / Dismissed / Low, иначе строку REJECTED) и относит её к одному виду: `gate 3` — среда, не
  находка; mutant и Windows — по словам; затем по файлу, который находка называет (Markdown или `docs/` — документ,
  файл test-а — test); затем по словам (нет test-а, перевод, «Итог», граница модулей); остальное — `code`. Наружу
  уходят только id вида и линз.
- Почему здесь: Ticket называет `scripts/dev-speed.mjs --review-reasons` и виды «test-ы, mutation, docs против кода,
  пути Windows, граница модулей, сам код». Почему mutant и Windows проверяются раньше файла: находка про mutant обычно
  называет файл кода, а не test-а, и иначе ушла бы в `code` — это решение implementer-а, в Ticket-е не записано.
- Без него: таблица п. 1 не строится, и правку п. 2 пришлось бы выбирать по впечатлению.
- Требование: [Что сделать, п. 1](../issues/16-причины-rejected-первого-круга-review.md#что-сделать)
- Риски и пробелы test-ов: правило — ключевые слова по одной строке; находка, где ошибка кода описана словами о
  документе, попадёт в `docs`. Fixture синтетическая, сверка с настоящими комментариями — ручная, по verdict-файлам
  PR #2440 … #2730 (в «Итог»).

## 3. Первый круг по verdict-файлам рядом с комментариями

Code: `scripts/dev-speed.mjs:485-509` · key lines: 492, 494, 495, 504, 506

```js
function verdictFiles(merged, folder) {
  const names = new Set(readdirSync(folder))
  let ticketPrs = 0
  let withFile = 0
  let withVerdict = 0
  let firstRejected = 0
  for (const pr of merged) {
    if (!isTicketPr(pr) || !Number.isInteger(pr.number)) continue
    ticketPrs++
    const name = `${pr.number}-r1.md`
    if (!names.has(name)) continue
    withFile++
    let found
    try {
      found = findVerdict(readFileSync(join(folder, name), 'utf8'))
    } catch {
      // A file that cannot be read has no verdict to count.
      continue
    }
    if (found === null) continue
    withVerdict++
    if (found.verdict === 'REJECTED') firstRejected++
  }
  return { ticketPrs, withFile, withVerdict, firstRejected, share: ratio(firstRejected, withVerdict) }
}
```

- Что делает: для тех же ticket PR окна, что и комментарии, ищет файл первого круга `<PR>-r1.md` в папке `--verdicts`
  и считает долю REJECTED по правилу вердикта `findVerdict`. PR без файла не входит в знаменатель; файл без строки
  вердикта считается только как файл.
- Почему здесь: п. 3 Ticket-а — «оба источника в одной строке таблицы `dev-speed.mjs`». Имя файла `<PR>-r<круг>.md` —
  то, как Orchestrator хранит вердикты; в Ticket-е оно не записано.
- Без него: база (файлы) и замер (комментарии) сравнивались бы по разным определениям. На окне Ticket-а 10 по файлам
  выходит 68.7 %, по комментариям 54.6 % — рост не от разницы источников.
- Требование: [Что сделать, п. 3](../issues/16-причины-rejected-первого-круга-review.md#что-сделать)
- Риски и пробелы test-ов: у 38 из 185 ticket PR окна нет файла первого круга; их доля по файлам не видна.

## 4. Правка самой частой причины: сценарий против своего состояния

Code: `harness/skills/ship-ticket/implementer-self-check.md:46-62` · key lines: 48, 49, 53, 59

```md
## 4. Scenarios against your own state

A mutant finds a condition no test holds; it cannot find a case the code never handles. Read your
diff for the state it keeps from one call or event to the next: a flag, a cache or a map, a
subscription or a watcher, a timer, a queue entry, a record written on one event and read on another
— at most 5, those that decide what the user sees or what runs first. For each, write one scenario
where it goes stale, and follow the code through it line by line:
- the thing comes back: reopened after it was done, resumed after a restart, shown again after it was
  hidden (a hidden view is not unmounted), switched away from and back;
- the order changes: a second event comes before the first is handled, two runs start in the same
  minute, the start-up step it relies on has not run yet;
- the input lacks what the code assumes: an event without the field, an empty or missing folder, a
  call that never answers (no time limit).

A scenario the code gets wrong is fixed before the PR, with a test that is red without the fix. Report
`{"where": "path:line", "scenario": "<one line>", "test": "<test file>"}`: the test that walks the
scenario; `"test": null` only when no test can, and `not_verified` says why.
```

- Что делает: добавляет к самопроверке implementer-а перед PR четвёртый раздел: для каждого состояния, которое дифф
  хранит между вызовами, пройти один сценарий, где оно устаревает, исправить с test-ом и отчитаться в
  `self_check.scenarios`.
- Почему здесь: Ticket разрешает правку в `implementer-self-check.md`, строке брифа `epic-wave` или правиле reviewer-а.
  Самый частый вид окна — `code`, 53 из 101; три прежних раздела уже ловят mutation и test-ы, документы и Windows.
  Сценарии в списке взяты из находок `code` окна (Ticket, открытый после Done; view, скрытый, а не размонтированный;
  два Schedule в одну минуту; событие без поля; вызов без предела времени).
- Без него: самопроверка ищет только то, что ловит mutant, а ошибку «код этот случай не обрабатывает» мутант не
  находит — такая находка приходит только из review, через новый круг CI.
- Требование: [Что сделать, п. 2](../issues/16-причины-rejected-первого-круга-review.md#что-сделать)
- Риски и пробелы test-ов: `harness/bin/tests/agents-text.test.sh` держит текст раздела и ключ `scenarios`, но не
  поведение агента; помогает ли раздел, покажет только замер через 7 дней после merge (п. 3 «Готово, когда»).

## 5. Что сознательно не меняли

`src/shared/flight-recorder/pr-facts.mjs` — только чтение, как велит Ticket: какой комментарий считается вердиктом
Gate, решает его `verdictComments`, скрипт вызывает её на каждом комментарии отдельно, чтобы взять текст первого.
Строку брифа `epic-wave` и правило reviewer-а не трогали: находки `code` — ошибки кода, не расхождение правил. Полный
замер не стал дороже: `--review-reasons` делает один вызов `gh`.

## 6. Как проверено

`node scripts/vitest-electron.mjs test/unit/dev-speed.test.ts` — до правки exit 1 (15 failed), после exit 0 (56
test-ов); 4 ручных мутанта — все красные; `bash harness/bin/tests/agents-text.test.sh` exit 0 (669 passed),
`plugin-neutral.test.sh` exit 0; unit и contract test-ы, читающие тронутые файлы, — exit 0; `pnpm lint` exit 0;
`pnpm typecheck` exit 0; `node scripts/check-personal.mjs` exit 0; `node scripts/check-feature-docs.mjs` exit 0.

## Проверить себя

1. Комментарий: «REJECTED», затем «Consider:» и пункт «no test». Какой вид получит PR и почему?
   - Ответ: `unstated`: пункты после группы Consider не блокируют, первой находки до неё нет, а строка REJECTED пуста.
   - Строки: `scripts/dev-speed.mjs:414-422`
2. Почему доля по verdict-файлам может быть выше, чем по комментариям, на тех же PR?
   - Ответ: знаменатель файлов — только PR, у которых есть файл первого круга; PR без файла не считаются вовсе.
   - Строки: `scripts/dev-speed.mjs:494-496`
3. Почему самая частая причина не закрывается мутантом из раздела 1 самопроверки?
   - Ответ: мутант ломает условие, которое уже есть в коде; находка `code` — случай, который код не обрабатывает вовсе,
     и его находит только пройденный сценарий.
   - Строки: `harness/skills/ship-ticket/implementer-self-check.md:48-52`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Ticket worfy-dev-speed 16 (reasons of first-round REJECTED verdicts, and a fix for the most frequent one). The first round is counted once per PR, from the first gate comment with a verdict, as before; the old `review` assertion (`test/unit/dev-speed.test.ts:207`) is intact. Only `scripts/dev-speed.mjs` and its test read the old table row. The «Итог» claim holds: the file-based denominator covers only PRs with a first-round verdict file, the same way the spec's baseline was counted. Self-check section 4 «Scenarios against your own state» is concrete (what counts as state, at most 5, three scenario classes, when `"test": null` is allowed), does not repeat earlier sections, and is English and worfy-neutral.
>
> Low findings (do not block):
> 1. `scripts/dev-speed.mjs:411-424, 441-449` — on a one-line `REJECTED: 1) … [high] …; 2) … mutant survives` the keywords are matched over the whole line, not the first finding; it can only lower the `code` count, so the chosen fix stands.
> 2. `scripts/dev-speed.mjs:362` — `\bwindows\b` also matches time windows; require OS signs (`win32`, `Windows path`, `windows-` job).
> 3. `scripts/dev-speed.mjs:411-421` — a list after the verdict line is taken even when it is not findings (e.g. a «Ran:» list).
>
> Commands: pnpm install --frozen-lockfile exit 0; vitest test/unit/dev-speed.test.ts 56 passed exit 0; 7 contract files reading the touched Harness files 615 passed exit 0; agents-text.test.sh 669 passed exit 0; plugin-neutral.test.sh exit 0; check-feature-docs.mjs exit 0; two reviewer mutants (last verdict instead of first; ignore the «Act on:» line text) both red.
>
> Review depth: medium — ticket worfy-dev-speed 16
> Review tokens: 107108

Code: `test/unit/dev-speed.test.ts:207-207` · key lines: 207

```ts
    expect(report.review).toEqual({ ticketPrs: 7, withVerdict: 3, firstRejected: 2, share: 2 / 3 })
```

Code: `scripts/dev-speed.mjs:411-424` · key lines: 411

```mjs
    const inline = ACT_ON.exec(lines[act])[1].trim()
    finding = inline !== '' ? inline : (lines.slice(act + 1).find((line) => LIST_ITEM.test(line)) ?? null)
  } else {
    for (const line of lines) {
      if (NOT_BLOCKING.test(line)) break
      if (LIST_ITEM.test(line)) {
        finding = line
        break
      }
    }
  }
  return (finding ?? head).replace(LIST_ITEM, '').split(/\bFix:/)[0].trim()
}

```

Code: `scripts/dev-speed.mjs:362-362` · key lines: 362

```mjs
]
```

Code: `scripts/dev-speed.mjs:411-421` · key lines: 411

```mjs
    const inline = ACT_ON.exec(lines[act])[1].trim()
    finding = inline !== '' ? inline : (lines.slice(act + 1).find((line) => LIST_ITEM.test(line)) ?? null)
  } else {
    for (const line of lines) {
      if (NOT_BLOCKING.test(line)) break
      if (LIST_ITEM.test(line)) {
        finding = line
        break
      }
    }
  }
```
