# Code story — worfy-dev-speed 15: Documents PR — правки документов Orchestrator-а идут через очередь `land`, сброс не на каждый Ticket

Kind: pr · Epic: worfy-dev-speed · Ticket: 15 · PR: - · Language: ru

## 1. Что было не так

Очередь отметок `done` работала, но documents PR оставалось почти столько же, сколько PR с кодом: в окне Ticket-а 10
(2026-11-30 … 12-07) 170 из 363 merge-ей — документы. Сброс шёл в конце каждой Wave и через 60 min (`LAND_DOCS_AGE_S`),
и две трети сбросов несли один PR; собственные правки Orchestrator-а в `.scratch/` (новые Ticket-ы, trail, повторный
`block`) шли отдельными PR вне очереди.

- Требование: [Что сделать](../issues/15-documents-pr-правки-orchestrator-а-через-очередь.md#что-сделать)

## 2. `--docs-add`: правка уходит в очередь, checkout возвращается к HEAD

Code: `harness/bin/land:2164-2199` · key lines: 2165, 2170, 2172, 2183, 2185, 2193, 2196, 2199

```js
        const rel = path.relative(path.join(top, root), abs)
        if (rel.startsWith("..") || path.isAbsolute(rel)) fail(`--docs-add: ${p} is outside the tickets root ${root}: only the files of the tickets root go through the docs queue; commit it by a PR of its own`)
        const file = path.relative(top, abs).split(path.sep).join("/")
        const base = catBlob(top, `HEAD:${file}`)
        // a new file is in neither the checkout nor the main branch until the flush: whatever counts the files there (the
        // next free ticket number) would take its name again, so it goes only with --docs now
        if (base === null && !docsNow) fail(`--docs-add: ${p} is a new file: add it with --docs now, so it reaches the main branch in this run (queued, it would be in neither the checkout nor the main branch until the flush)`)
        // the bytes as git would keep them (its clean filters: CRLF of core.autocrlf back to LF), so they compare with the base
        bytes = catBlob(top, git(["hash-object", "-w", "--", file], top)) || bytes
        files.push({ path: rel.split(path.sep).join("/"), bytes: bytes.toString("base64"), base: base === null ? null : base.toString("base64"), file, abs })
    }
    fs.mkdirSync(path.dirname(qf), { recursive: true })
    logFile = qf.replace(/\.json$/, "") + ".log"
    log(`land --docs-add ${files.map((f) => f.file).join(" ")} -C ${dir}`)
    let line
    let refused = null
    await underLock(peek, async () => {
        const q = readQueue(qf)
        // one pending edit per file: a second one would start from HEAD again, and the merge could undo the first
        const taken = files.map((f) => [f, editsOf(q).find((a) => a.files.some((x) => x.path === f.path))]).find(([, a]) => a)
        if (taken)
            return (refused = `--docs-add: ${taken[0].path} is in the queued edit ${taken[1].id} (${taken[1].reason}) already: flush the queue first (land --docs-flush), or take that edit out (land --docs-drop ${taken[1].id})`)
        q.edits_made = (q.edits_made || 0) + 1
        const a = { id: `a${q.edits_made}`, reason, files: files.map(({ path, bytes, base }) => ({ path, bytes, base })), queued: now() }
        q.edits = [...editsOf(q), a]
        save(qf, q)
        line = `docs queued: ${a.id} ${a.files.map((f) => f.path).join(", ")} (${reason}); the checkout's copies are back to HEAD; ${pendingOf(q)}`
        log(line)
    })
    if (refused) fail(refused)
    // the bytes are in the queue: the checkout's copies go back to HEAD
    for (const f of files)
        if (f.base === null) {
            git(["rm", "-q", "--cached", "--ignore-unmatch", "--", f.file], top)
            fs.rmSync(f.abs, { force: true })
        } else git(["checkout", "-q", "HEAD", "--", f.file], top)
```

- Что делает: проверяет, что каждый файл (после symbolic link-ов) лежит в корне тикетов очереди, запоминает его байты так,
  как их хранит git (`git hash-object`: CRLF от `core.autocrlf` снова LF), и базу — тот же файл на `HEAD` checkout-а, — и
  под замком `main` кладёт их одной правкой `a<k>` в очередь. Новый файл без `--docs now` и файл, который уже держит
  правка в очереди, — exit 1, ничего не поставлено. Потом копии в checkout-е возвращаются к `HEAD`, новый файл (с
  `--docs now`) удаляется и из индекса.
- Почему здесь: Ticket, п. 1 — команда `land`, которая кладёт файлы `.scratch/` в ту же очередь; `harness/bin/land`
  назван в «Где в коде». Возврат к `HEAD`: `git merge --ff-only` отказывает, если в checkout-е лежит неотправленная
  правка того же файла, даже с теми же байтами (проверено руками перед правкой) — а после сброса Orchestrator
  перематывает `main`.
- Без него: правка Orchestrator-а — отдельный documents PR, как 57 правок `.scratch/` окна.
- Требование: [Что сделать, п. 1](../issues/15-documents-pr-правки-orchestrator-а-через-очередь.md#что-сделать)
- Риски и пробелы test-ов: пока очередь не сброшена, правки нет ни в checkout-е, ни на `main`; правка, нужная до
  следующего merge, идёт с `--docs now`. Новый файл в очереди занял бы номер, который следующий Ticket (или rework
  Ticket `/worfy:owner-check`) счёл бы свободным, — поэтому только с `--docs now`. Вторая правка того же файла начиналась
  бы с `HEAD` и при слиянии могла бы отменить первую — поэтому отказ. Ветка `path.isAbsolute(rel)` (другой диск Windows)
  на Mac не проверяется.

## 3. Сброс сливает правку с тем, что успело попасть на `main`

Code: `harness/bin/land:2086-2111` · key lines: 2090, 2093, 2099, 2101

```js
function applyEdit(st, a, tree, root) {
    for (const f of a.files) {
        const target = plainTarget(tree, [...root.split("/"), ...f.path.split("/")], `${f.path} of the edit ${a.id}`)
        // the main branch's bytes as git keeps them (a checkout may have turned LF into CRLF: core.autocrlf)
        const cur = catBlob(tree, `HEAD:${root}/${f.path}`)
        const base = f.base === null ? null : Buffer.from(f.base, "base64")
        let bytes = Buffer.from(f.bytes, "base64")
        if (cur === null ? base !== null : base === null || !cur.equals(base)) {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), "land-edit-"))
            try {
                fs.writeFileSync(path.join(dir, "main"), cur || "")
                fs.writeFileSync(path.join(dir, "base"), base || "")
                fs.writeFileSync(path.join(dir, "edit"), bytes)
                const r = spawnSync(GIT, ["merge-file", "-p", "main", "base", "edit"], { cwd: dir, windowsHide: true, maxBuffer: 64 << 20 })
                log(`git merge-file ${f.path} of the edit ${a.id} — exit ${r.status}`)
                if (r.status !== 0)
                    throw new Wait(`${f.path} changed on ${st.branch} since it was queued, and the two do not merge: drop the edit with land --docs-drop ${a.id} and add it again`, "red")
                bytes = r.stdout
            } finally {
                fs.rmSync(dir, { recursive: true, force: true })
            }
        }
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, bytes)
    }
}
```

- Что делает: файл, который `main` не менял с постановки в очередь (или новый с обеих сторон), получает байты правки как
  есть — так проходит и картинка. Файл `main` берётся из git (`HEAD:<path>`), а не из worktree: при `core.autocrlf`
  в worktree лежит CRLF, и вся правка стала бы конфликтом (так упал Windows CI первого раунда). Иначе `git merge-file` сливает правку с файлом `main` над базой; конфликт — `Wait` red,
  правка удерживается, поверх чужого изменения ничего не пишется.
- Почему здесь: правки пишутся в worktree documents PR до `ticket done` (п. 1: один PR несёт и отметки, и правки), а
  Ticket-ы меняет и сам implementer в своём PR (статус, «Итог»). Почему именно `git merge-file`, а не отказ при любом
  изменении — не записано в Ticket-е; так правка соседней строки не теряется.
- Без него: снимок файла, сделанный до merge-а чужого PR, затёр бы его изменение на `main`.
- Требование: [Что сделать, п. 1](../issues/15-documents-pr-правки-orchestrator-а-через-очередь.md#что-сделать)
- Риски и пробелы test-ов: бинарный файл, который `main` тоже изменил, не сливается и удерживается; это сознательно.

## 4. Удержанная правка — как удержанная запись

Code: `harness/bin/land:1988-1995` · key lines: 1989, 1990, 1994

```js
                const own = !d.pr ? q.prs.filter((p) => (e.entries || []).includes(p.number)) : []
                const ownEdits = !d.pr ? editsOf(q).filter((a) => (e.edits || []).includes(a.id)) : []
                if (own.length || ownEdits.length) {
                    // the entries' and edits' own documents: they stay in the queue, held back with the reason, and the rest go on
                    for (const p of [...own, ...ownEdits]) {
                        p.held = { reason: e.message, kind: e.kind, at: now() }
                        heldNow.add(key(p))
                        const line = `${p.id ? `docs edit ${p.id} (${p.reason})` : `docs of #${p.number} (${p.epic} ${p.ticket})`} held: ${e.message}`
```

- Что делает: ожидание, которое назвало правку (`Wait.edits` — конфликт, symbolic link, находка `evidence-check` в её
  файле), удерживает только её с причиной `docs edit a<k> (<reason>) held: …`; documents PR остальных записей идёт дальше.
- Почему здесь: так уже устроены записи PR (Ticket worfy-dev-speed 04); правка — ещё один вид записи той же очереди.
- Без него: одна несливаемая правка держала бы отметки `done` всех Ticket-ов очереди.
- Требование: [Что сделать, п. 1](../issues/15-documents-pr-правки-orchestrator-а-через-очередь.md#что-сделать)
- Риски и пробелы test-ов: удержанная правка сама не проходит — её убирает `land --docs-drop a<k>`, файлы остаются в
  `<queue>.dropped/a<k>/`.

## 5. `--due` и порог 4 h

Code: `harness/bin/land:2056-2064` · key lines: 2056, 2057, 2059, 2062

```js
            const q = due ? readQueue(qf) : null
            if (q && allOf(q).length && !flushDue(qf) && !docsPrOpen(qf)) {
                // not due: no documents PR; an entry or edit held back is still a wait of its kind, with its line
                const held = allOf(q).filter((p) => p.held)
                res = {
                    lines: [`docs queue: not due — ${pendingOf(q)}; the flush is due at ${T.docsAge / 60} min`, ...held.map((p) => `${p.id ? `docs edit ${p.id} (${p.reason})` : `docs of #${p.number} (${p.epic} ${p.ticket})`} held: ${p.held.reason}`)],
                    results: held.map((p) => ({ status: "waits", kind: p.held.kind })),
                }
            } else res = await flushDocs(qf)
```

- Что делает: с `--due` сброс открывает documents PR, только если запись (или правка) не удержана и старше
  `LAND_DOCS_AGE_S`, или очередь держит открытый documents PR; иначе строка `docs queue: not due — …`, строки
  удержанных записей и правок и их ожидания (тогда не `LAND=green`). Удержанные не считаются в «oldest»
  (`harness/bin/land:1822-1825`). Порог по умолчанию — 14400 s (`harness/bin/land:297`).
- Почему здесь: Ticket, п. 2 — сброс в конце Wave только по старой записи или в последней Wave Epic-а; порог — по замеру
  в «Итог» (4 h — 20–24 % documents PR против 35–37 % при 1 h).
- Без него: каждая Wave давала бы свой documents PR, как раньше.
- Требование: [Что сделать, п. 2](../issues/15-documents-pr-правки-orchestrator-а-через-очередь.md#что-сделать)
- Риски и пробелы test-ов: замер — модель на истории merge-ей, а не прогон; итог покажет пункт 3 «Готово, когда» через
  7 дней после merge.

## 6. Как проверено

`land-docs-queue.test.sh` — exit 0 (56 проверок: `--docs-add`, вне корня тикетов, новый файл без `--docs now`, второй
`--docs-add` того же файла, слияние, checkout с `core.autocrlf`, удержание, `--docs-drop a<k>`, `--due` с одними
удержанными), и с `core.autocrlf true` во всём git (`GIT_CONFIG_*`) — тоже exit 0; `land-docs-hold.test.sh`,
`land.test.sh`, `land-check`, `land-epic-story`, `land-stage`, `land-story`, `skill-blocks`, `plugin-neutral`,
`epic-wave-ship-ticket`, `epic-status`, `agents-text` — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
53 mutant-а новых условий в копии `harness/`: 52 убиты (два из них — по лимиту 240 s: test-файл зависает), один
(фильтр `docs` в `--docs-drop`) эквивалентен — неоткрытый documents PR пересобирается из очереди при следующем сбросе.

## Проверить себя

1. Почему `--docs-add` возвращает файлы checkout-а к `HEAD`, хотя их байты уже в очереди?
   - Ответ: иначе после сброса `git merge --ff-only` на `main` отказал бы из-за локальной правки тех же файлов.
   - Строки: `harness/bin/land:2194-2199`
2. Что будет с правкой, если после постановки в очередь `main` изменил ту же строку того же файла?
   - Ответ: `git merge-file` вернёт конфликт, правка будет удержана red, ничего не запишется поверх `main`.
   - Строки: `harness/bin/land:2099-2102`
