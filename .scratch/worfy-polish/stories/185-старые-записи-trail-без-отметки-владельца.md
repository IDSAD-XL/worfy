# Code story — worfy-polish 185: Старая запись trail даёт право менять путь проверок без отметки владельца

Kind: pr · Epic: worfy-polish · Ticket: 185 · PR: - · Language: ru

## 1. Что было не так

`land` требует отметку владельца (commit status `owner`) только у записи trail, которую PR добавляет и которая сейчас попадает в путь
проверок. Запись, которая пришла в trail раньше, чем её путь попал в `verification.paths`, отметки не имела никогда. Она без срока
разрешала PR-ам Ticket-а менять этот путь.

- Требование: [Что происходит](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-происходит)

## 2. Какой commit внёс запись в trail

Code: `harness/lib/ticket-trail.cjs:242-257` · key lines: 247, 249, 251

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
        for (const e of here) added[e] = { sha: c.sha, at: c.at }
        left = left.filter((e) => !here.includes(e))
    }
```

- Что делает: идёт по версиям файла Ticket-а от новой к старой и для каждой записи находит commit, после которого она есть в trail, а
  до него её нет. Запись, которой нет на вершине, и граница shallow clone — «прочитать нельзя», а не ответ.
- Почему здесь: ticket называет `harness/lib/ticket-trail.cjs` среди файлов; там же `trailPaths`, которым читается каждая версия.
- Без него: `land` не знает, в какой день запись пришла, и не может сравнить её с тогдашним списком путей.
- Требование: [Что строить, пункты 1 и 4](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-строить)
- Риски и пробелы test-ов: переименованный файл Ticket-а вносит все записи заново. Настройка `log.showSignature` отключена, но test на
  подписанный commit не написан.

## 3. Был ли путь путём проверок в тот день

Code: `harness/bin/land:1203-1223` · key lines: 1207, 1211

```js
function globsAt(profile, ms) {
    const dir = field(profile, "_resolved", "dir")
    if (typeof dir !== "string" || !dir) return null
    if (!profileCommits) {
        const r = run([GIT, []], ["-c", "log.showSignature=false", "-c", "log.follow=false", "log", "--format=%H %cI", "--", "profile.json"], dir)
        if (r.code !== 0) log(`the history of the profile in ${dir} could not be read (exit ${r.code}): ${firstLine(r.err)}`)
        profileCommits = (r.code === 0 ? r.out.split("\n") : []).map((l) => l.trim().split(" ")).filter((c) => c.length === 2).map(([sha, at]) => ({ sha, ms: Date.parse(at) }))
    }
    const c = profileCommits.find((x) => x.ms <= ms)
    if (!c) return null
    if (!globsOfCommit.has(c.sha)) {
        let globs = null
        try {
            const r = run([GIT, []], ["show", `${c.sha}:./profile.json`], dir)
            const paths = r.code === 0 ? field(JSON.parse(r.out), "verification", "paths") : null
            if (Array.isArray(paths)) globs = paths.map(normalizeGlob).filter((g) => g !== null)
        } catch {}
        globsOfCommit.set(c.sha, globs)
    }
    return globsOfCommit.get(c.sha)
}
```

- Что делает: берёт `verification.paths` из версии `profile.json` в git Harness home на день записи. Нет git, папки или такого старого
  commit-а — `null`, то есть «неизвестно».
- Почему здесь: ticket называет `verificationOf` и `verified` в `harness/bin/land`; истории списка в репозитории нет, а `profile-set`
  делает commit каждой записи в Harness home.
- Без него: обычный Ticket, чья запись была путём проверок с первого дня, ждал бы ответа GitHub или отметки владельца.
- Требование: [Что строить, пункт 1](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-строить)
- Риски и пробелы test-ов: defaults Harness истории не имеют и сюда не входят. Правка `profile.json` руками считается с commit-а, в
  котором она лежит.

## 4. Был ли PR записи с отметкой владельца

Code: `harness/bin/land:1228-1235` · key lines: 1231, 1232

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
- Риски и пробелы test-ов: отметка засчитывается PR-у целиком. Ответ GitHub проверен только на stub-е.

## 5. Какие пути спрашиваются и что их подтверждает

Code: `harness/bin/land:1244-1262` · key lines: 1248, 1254, 1257

```js
function predating(st, { profile, list, ref, root, touched, trail, outside }) {
    const repos = field(profile, "_resolved", "repos")
    if (!trail || !trail.ticket || !trail.trail || !ticketsRoot(st) || (Array.isArray(repos) && repos.length > 1)) return null
    const on = (p, globs) => isVerificationPath(p, globs, { root }) || isVerificationParent(p, globs, { root })
    const asked = touched.filter((p) => !outside.includes(p) && on(p, list))
    if (!asked.length) return null
    const { epic, nn, path: file } = trail.ticket
    const entriesOf = (p) => trail.trail.filter((e) => namedByTrail(p, [e], { root }))
    const { added, reason } = trailAdded({ repo: st.repo, ref, file, heading: field(profile, "tickets", "trail_section"), entries: asked.flatMap(entriesOf), git: GIT })
    if (reason) throw unread(`the trail entries of ${epic} ${nn} cannot be dated: ${reason}`)
    const counts = (p, { sha, at }) => on(p, globsAt(profile, Date.parse(at)) || []) || broughtByMarked(st, sha)
    const paths = asked.filter((p) => {
        const came = entriesOf(p).map((e) => added[e])
        if (came.some((c) => counts(p, c))) return false
        log(`${p} of ${file}: in the trail since ${came.map((c) => `${short(c.sha)} (${c.at})`).join(", ")}, not known to be a verification path then, and no owner's mark on its PR`)
        return true
    })
    return paths.length ? { file, ticket: `${epic} ${nn}`, paths } : null
}
```

- Что делает: из путей проверок PR-а берёт те, что есть в нынешнем списке и названы trail-ом. Путь подтверждён, если хотя бы одна его
  запись пришла, когда он был в списке, или пришла с PR-ом с отметкой.
- Почему здесь: ticket называет `verificationOf` и `verified` в `harness/bin/land`.
- Без него: список дня и отметка PR-а ни на что не влияют.
- Требование: [Что строить, пункты 1 и 3](../issues/185-старые-записи-trail-без-отметки-владельца.md#что-строить)
- Риски и пробелы test-ов: Ticket-ы вне репозитория и Project из нескольких репозиториев не спрашиваются, их ответ прежний.

## 6. Где PR ждёт

Code: `harness/bin/land:1310-1312` · key lines: 1310

```js
            const old = owner ? null : predates()
            if (old) throw new Wait(`verification path ${old.paths.join(", ")}: trail entry of ${name} predates its verification path — the owner's mark`)
            notes.push(`${touched.join(", ")} (trail of ${name})`)
```

- Что делает: с отметкой на head история не читается. Без неё PR ждёт с причиной из ticket-а.
- Почему здесь: ticket называет `verified`; это же условие читают `land --check` и проход `land`.
- Без него: PR сливается, как до правки.
- Требование: [Готово, когда](../issues/185-старые-записи-trail-без-отметки-владельца.md#готово-когда)
- Риски и пробелы test-ов: `land --verification` даёт поле `predates`, но строки о нём в виде PR нет: `src/main/github/owner-mark.ts` вне
  trail-а.

## 7. Что сознательно не меняли

Guard правки путей проверок, приложение worfy, ADR-0115, тексты `epic-wave`. Путь 2 ticket-а (отметка на каждом PR-е с путём проверок)
не взят: он остановил бы PR-ы, которые сегодня сливаются по своему trail-у.

## 8. Как проверено

- `bash harness/bin/tests/land-verification.test.sh` — exit 0, 111 passed; до правки — exit 1, 16 failed.
- `node scripts/vitest-electron.mjs test/unit/ticket-trail.test.ts` — exit 0.
- Остальные shell test-ы `land` — exit 0. 18 мутантов, 17 красных; зелёный назван в «Итог» ticket-а.

## Проверить себя

1. Запись пришла в trail 10 ноября, а путь попал в список 20 ноября. Что пропустит PR, который меняет этот путь?
   - Ответ: отметка `owner` на head этого PR-а или отметка на PR-е, который внёс запись.
   - Строки: `harness/bin/land:1254`
2. Почему shallow clone не даёт ответа «запись внесена в первом commit-е»?
   - Ответ: на границе shallow clone каждый файл выглядит новым, и настоящий commit записи может быть раньше.
   - Строки: `harness/lib/ticket-trail.cjs:251`
3. Почему у обычного Ticket-а нет вызова GitHub?
   - Ответ: список того дня читается из git Harness home, и путь в нём уже есть.
   - Строки: `harness/bin/land:1211`
