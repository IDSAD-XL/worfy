# Code story — worfy-polish 185: Старая запись trail даёт право менять путь проверок без отметки владельца

Kind: pr · Epic: worfy-polish · Ticket: 185 · PR: - · Language: ru

## 1. Что было не так

`land` требует отметку владельца (commit status `owner`) только у записи trail, которую PR добавляет и которая сейчас попадает в путь
проверок. Запись, которая пришла в trail раньше, чем её путь попал в `verification.paths`, отметки не имела никогда. Она без срока
разрешала PR-ам Ticket-а менять этот путь.

- Требование: [Что происходит](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-происходит)

## 2. Какой commit внёс запись в trail

Code: `harness/lib/ticket-trail.cjs:245-260` · key lines: 250, 252, 254

```js
    for (const c of commits) {
        if (!left.length) break
        const after = trailOf(c.change.after)
        const before = after && trailOf(c.change.before)
        if (!after || !before) return unread(`a version of ${file} at ${c.sha.slice(0, 8)} could not be read`)
        const gone = left.find((e) => !after.includes(e))
        if (gone !== undefined) return unread(`the trail of ${file} at ${c.sha.slice(0, 8)} does not name ${gone}`)
        const here = left.filter((e) => !before.includes(e))
        // the history of a shallow clone ends at a commit that shows every file as new: what came before is not there
        if (here.length && c.root) {
            const shallow = call("rev-parse", "--is-shallow-repository")
            if (shallow.error || shallow.status !== 0 || shallow.stdout.trim() !== "false") return unread(`the history of ${file} ends at ${c.sha.slice(0, 8)}: the clone is shallow`)
        }
        for (const e of here) added[e] = c.sha
        left = left.filter((e) => !here.includes(e))
    }
```

- Что делает: идёт по версиям файла Ticket-а от новой к старой и для каждой записи находит commit, после которого она есть в trail, а
  до него её нет. Запись, которой нет на вершине, и граница shallow clone — «прочитать нельзя», а не ответ.
- Почему здесь: ticket называет `harness/lib/ticket-trail.cjs` среди файлов; там же `trailPaths`, которым читается каждая версия.
- Без него: `land` не знает, какой PR внёс запись, и не может спросить его отметку.
- Требование: [Что строить, пункты 1 и 4](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-строить)
- Риски и пробелы test-ов: переименованный файл Ticket-а вносит все записи заново. Настройка `log.showSignature` отключена, но test на
  подписанный commit не написан.

## 3. Был ли PR записи с отметкой владельца

Code: `harness/bin/land:1202-1209` · key lines: 1205, 1206

```js
function broughtByMarked(st, sha) {
    if (markedCommits.has(sha)) return true
    const list = ghJson(st, ["api", `repos/{owner}/{repo}/commits/${sha}/pulls`], `the PR of ${short(sha)}`)
    const merged = (Array.isArray(list) ? list : []).filter((p) => p && p.merged_at && field(p, "base", "ref") === st.branch && SHA.test(field(p, "head", "sha") || ""))
    const yes = merged.length > 0 && merged.every((p) => ownerMarked(statuses(st, p.head.sha)))
    if (yes) markedCommits.add(sha)
    return yes
}
```

- Что делает: спрашивает у GitHub PR-ы commit-а, оставляет слитые в эту base branch и требует `owner` success на head каждого. Пустой
  список — «нет». Ответ «да» хранится до конца run-а.
- Почему здесь: ticket называет `OWNER_MARK` в `harness/bin/land`; отметка стоит на head PR-а, а не на commit-е base branch.
- Без него: запись, которую владелец разрешил щелчком, снова ждала бы щелчка на каждом PR-е Ticket-а.
- Требование: [Что строить, пункт 1](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-строить)
- Риски и пробелы test-ов: отметка засчитывается PR-у целиком. Ответ GitHub проверен только на stub-е. PR, слитый руками с
  `--rebase`, читается по commit-ам: предел назван в `shortcut:` у `trailAdded`.

## 4. Какие пути спрашиваются и что их подтверждает

Code: `harness/bin/land:1217-1244` · key lines: 1219, 1228, 1238

```js
function predating(st, { profile, list, ref, root, touched, trail, outside }) {
    if (!trail || !trail.ticket || !trail.trail || !ticketsRoot(st)) return null
    const asked = touched.filter((p) => !outside.includes(p) && (isVerificationPath(p, list, { root }) || isVerificationParent(p, list, { root })))
    if (!asked.length) return null
    const { epic, nn, path: file } = trail.ticket
    const answer = (paths, reason) => ({ file, ticket: `${epic} ${nn}`, paths, reason })
    const entriesOf = (p) => trail.trail.filter((e) => namedByTrail(p, [e], { root }))
    const { added, reason } = trailAdded({ repo: st.repo, ref, file, heading: field(profile, "tickets", "trail_section"), entries: asked.flatMap(entriesOf), git: GIT })
    if (reason) return answer(asked, `the trail entries of ${epic} ${nn} cannot be dated: ${reason}`)
    // each commit is asked of once here, whatever the answer: true, false or why there is none
    const marks = new Map()
    const marked = (sha) => {
        if (!marks.has(sha))
            try {
                marks.set(sha, broughtByMarked(st, sha))
            } catch (e) {
                if (!(e instanceof Wait)) throw e
                marks.set(sha, e.message)
            }
        return marks.get(sha)
    }
    const paths = asked.filter((p) => !entriesOf(p).some((e) => marked(added[e]) === true))
    if (!paths.length) return null
    const shas = (p) => [...new Set(entriesOf(p).map((e) => added[e]))]
    const unknown = paths.flatMap(shas).map((sha) => marks.get(sha)).find((m) => typeof m === "string") || null
    if (!unknown) for (const p of paths) log(`${p} of ${file}: in the trail since ${shas(p).map(short).join(", ")}, with no owner's mark on its PR`)
    return answer(paths, unknown)
}
```

- Что делает: из путей проверок PR-а берёт те, что есть в списке и названы trail-ом. Путь подтверждён, если хотя бы одна его запись
  пришла с PR-ом с отметкой. Каждый commit спрашивается один раз за чтение, любой ответ запоминается в `marks`; нет ответа — причина.
- Почему здесь: ticket называет `verificationOf` и `verified` в `harness/bin/land`.
- Без него: отметка PR-а записи ни на что не влияет.
- Требование: [Что строить, пункты 1 и 3](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-строить)
- Риски и пробелы test-ов: Ticket-ы вне репозитория не спрашиваются, их ответ прежний.

## 5. Где PR ждёт

Code: `harness/bin/land:1292-1295` · key lines: 1292, 1293

```js
            const old = owner ? null : predates()
            if (old && old.reason) throw unread(old.reason)
            if (old) throw new Wait(`verification path ${old.paths.join(", ")}: trail entry of ${name} predates its verification path — the owner's mark`)
            notes.push(`${touched.join(", ")} (trail of ${name})`)
```

- Что делает: с отметкой на head история не читается. Без неё PR ждёт с причиной из ticket-а, а при нечитаемой истории — с причиной ошибки.
- Почему здесь: ticket называет `verified`; это же условие читают `land --check` и проход `land`.
- Без него: PR сливается, как до правки.
- Требование: [Готово, когда](../issues/185-старые-записи-trail-без-отметки-владельца.md#готово-когда)
- Риски и пробелы test-ов: причина ожидания одна для «отметки нет» и «PR-а нет»; commit записи назван в журнале `land`.

## 6. Что значит «PR добавляет запись»

Code: `harness/bin/land:1165-1172` · key lines: 1167, 1170

```js
    for (const file of paths) {
        if (!file.startsWith(`${tickets}/`) || !/\.md$/i.test(file)) continue
        const now = at(head, file).filter(covers)
        if (!now.length) continue
        const [before, main] = [at(base, file), at(tip, file)]
        const added = now.filter((g) => !before.includes(g) || !main.includes(g))
        if (added.length) out.push({ file, ticket: ticketOfFile(field(profile, "tickets", "path"), file), paths: added })
    }
```

- Что делает: запись добавлена, если её нет в trail-е fork point-а или в trail-е вершины base branch.
- Почему здесь: ticket называет `trailExtensions`.
- Без него: PR, который перенёс строку, возвращал на main запись, которую main убрал, и отметки не ждал.
- Требование: [Что строить, пункт 1](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-строить)
- Риски и пробелы test-ов: PR, который правит файл Ticket-а и ещё не знает об убранной записи, ждёт отметки и без переноса строки;
  rebase снимает ожидание.

## 7. Что видит кнопка владельца

Code: `harness/bin/land:2366-2369` · key lines: 2367

```js
        const owner = statuses(st, head)[OWNER_MARK]
        const old = owner && owner.state === "success" ? null : predates()
        const noTicket = touched.length && trail && !trail.ticket ? { reason: trail.reason, paths: touched } : null
        return say(0, { head, state: v.state, owner: owner ? owner.state : null, needsOwner: added.length > 0 || noTicket !== null || old !== null, added, noTicket, predates: old, unknown: null })
```

- Что делает: с отметкой на head история не читается и здесь; нечитаемая история даёт `needsOwner` с причиной, а не код 2.
- Почему здесь: пункт 3 «Что строить» называет `land --verification`.
- Без него: сбой `gh` убирал бы кнопку, которой этот PR и пропускается.
- Требование: [Что строить, пункт 3](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-строить)
- Риски и пробелы test-ов: вид PR, открытый после щелчка, полосы для такого PR-а уже не показывает.

## 8. Строка в виде PR

Code: `src/main/github/owner-mark.ts:76-79` · key lines: 77

```ts
const predatesLine = ({ file, ticket, paths, reason }: NonNullable<VerificationAnswer['predates']>): string =>
  reason == null
    ? `changes ${paths.join(', ')} by an entry of the trail of ${ticket ?? file} older than its verification path`
    : `changes ${paths.join(', ')} by the trail of ${ticket ?? file}, whose entry is not dated: ${reason}`
```

- Что делает: строка вида PR из поля `predates`.
- Почему здесь: `lookOf` — единственное место, которое читает ответ `land --verification`.
- Без него: кнопка есть, а что она разрешает, не сказано.
- Требование: [Что строить, пункт 3](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-строить)
- Риски и пробелы test-ов: нет.

## 9. Что сознательно не меняли

Guard правки путей проверок, тексты `epic-wave`. Запись не подтверждается по списку путей того дня (решение оркестратора). Путь 2 ticket-а (отметка на каждом PR-е с путём проверок)
не взят: он остановил бы PR-ы, которые сегодня сливаются по своему trail-у.

## 10. Как проверено

- `bash harness/bin/tests/land-verification.test.sh` — exit 0, 119 passed; до правки — exit 1, 16 failed.
- `node scripts/vitest-electron.mjs test/unit/ticket-trail.test.ts` — exit 0.
- Остальные shell test-ы `land` — exit 0. Мутанты — в «Итог» ticket-а.

## Проверить себя

1. Запись пришла в trail 10 ноября, а путь попал в список 20 ноября. Что пропустит PR, который меняет этот путь?
   - Ответ: отметка `owner` на head этого PR-а или отметка на PR-е, который внёс запись.
   - Строки: `harness/bin/land:1238`
2. Почему shallow clone не даёт ответа «запись внесена в первом commit-е»?
   - Ответ: на границе shallow clone каждый файл выглядит новым, и настоящий commit записи может быть раньше.
   - Строки: `harness/lib/ticket-trail.cjs:254`
3. Что происходит, если `gh` не ответил, а владелец открыл вид PR?
   - Ответ: `land` ждёт, но `land --verification` отвечает `needsOwner` с причиной, и кнопка есть: отметка на head пропускает PR без
     истории.
   - Строки: `harness/bin/land:2367`

## 11. Что нашёл review и что осталось

> VERIFIED
>
> Head 721f15546. Round 1 (a36a6c49c, three lenses): REJECTED by all three (3 high in the decision, med in the owner's button, the number of gh calls, one sentence, and surviving mutants). The Orchestrator then dropped the confirmation by "the list of that day": an entry is confirmed only by the owner's mark of the PR that brought it. Round 2 (1c1b0b9eb, narrow): the three lenses VERIFIED; the high scenarios wait now, 12 of 12 mutants red. Max review of the whole branch (1c1b0b9eb, two lenses on two models): VERIFIED by all four, only low. After it only sentences changed (721f15546: the ADR Amendment, the feature page, the ticket): the reviewer that named the false one read the first wording and found one claim unchecked (low) and one imprecise; both are corrected.
>
> MAX-REVIEW: VERIFIED
> Act on: none
> Consider: `allow` answers "refused" to a second click once the mark is on the head (both correctness reviewers); `ownerMarked` used twice by hand and the type of `predates` wider than the data (both simplification reviewers).
> Noted: the blob cache and the raw old side of `trailAdded`, the second request of `commits/<sha>/pulls` beside `culpritPr`, a fresh squash commit that GitHub has not tied to its PR yet makes the PR wait for one more run; the reason "added to the trail" for an entry main took out (a rebase clears it); the third wait reason is not in the epic-wave skill.
> Dismissed: the unreachable `gone` branch (it closes a moved ref between the two reads).
>
> Not verified: Windows by hand (the CI jobs cover it), a real click in the app.
>
> Review depth: max — the ticket's lines (high, then max-review)
> Review tokens: 1007k subagent tokens as reported (cumulative: 579k the three lenses, 428k max review)
