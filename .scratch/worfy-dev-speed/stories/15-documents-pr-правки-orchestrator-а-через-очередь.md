# Code story — worfy-dev-speed 15: Documents PR — правки документов Orchestrator-а идут через очередь `land`, сброс не на каждый Ticket

Kind: pr · Epic: worfy-dev-speed · Ticket: 15 · PR: - · Language: ru

## 1. Что было не так

Очередь отметок `done` работала, но documents PR оставалось почти столько же, сколько PR с кодом: в окне Ticket-а 10
(2026-11-30 … 12-07) 170 из 363 merge-ей — документы. Сброс шёл в конце каждой Wave и через 60 min (`LAND_DOCS_AGE_S`),
и две трети сбросов несли один PR; собственные правки Orchestrator-а в `.scratch/` (новые Ticket-ы, trail, повторный
`block`) шли отдельными PR вне очереди.

- Требование: [Что сделать](../issues/15-documents-pr-правки-orchestrator-а-через-очередь.md#что-сделать)

## 2. `--docs-add`: правка уходит в очередь, checkout возвращается к HEAD

Code: `harness/bin/land:2150-2174` · key lines: 2151, 2153, 2160, 2163, 2169, 2171, 2174

```js
        const rel = path.relative(path.join(top, root), abs)
        if (rel.startsWith("..") || path.isAbsolute(rel)) fail(`--docs-add: ${p} is outside the tickets root ${root}: only the files of the tickets root go through the docs queue; commit it by a PR of its own`)
        const file = path.relative(top, abs).split(path.sep).join("/")
        const base = blobAt(top, "HEAD", file)
        files.push({ path: rel.split(path.sep).join("/"), bytes: bytes.toString("base64"), base: base === null ? null : base.toString("base64"), file, abs })
    }
    fs.mkdirSync(path.dirname(qf), { recursive: true })
    logFile = qf.replace(/\.json$/, "") + ".log"
    log(`land --docs-add ${files.map((f) => f.file).join(" ")} -C ${dir}`)
    let line
    await underLock(peek, async () => {
        const q = readQueue(qf)
        q.edits_made = (q.edits_made || 0) + 1
        const a = { id: `a${q.edits_made}`, reason, files: files.map(({ path, bytes, base }) => ({ path, bytes, base })), queued: now() }
        q.edits = [...editsOf(q), a]
        save(qf, q)
        line = `docs queued: ${a.id} ${a.files.map((f) => f.path).join(", ")} (${reason}); the checkout's copies are back to HEAD; ${pendingOf(q)}`
        log(line)
    })
    // the bytes are in the queue: the checkout's copies go back to HEAD
    for (const f of files)
        if (f.base === null) {
            git(["rm", "-q", "--cached", "--ignore-unmatch", "--", f.file], top)
            fs.rmSync(f.abs, { force: true })
        } else git(["checkout", "-q", "HEAD", "--", f.file], top)
```

- Что делает: проверяет, что каждый файл (после symbolic link-ов) лежит в корне тикетов очереди, запоминает его байты и
  базу — тот же файл на `HEAD` checkout-а, — и под замком `main` кладёт их одной правкой `a<k>` в очередь. Потом копии в
  checkout-е возвращаются к `HEAD`, новый файл удаляется и из индекса.
- Почему здесь: Ticket, п. 1 — команда `land`, которая кладёт файлы `.scratch/` в ту же очередь; `harness/bin/land`
  назван в «Где в коде». Возврат к `HEAD`: `git merge --ff-only` отказывает, если в checkout-е лежит неотправленная
  правка того же файла, даже с теми же байтами (проверено руками перед правкой) — а после сброса Orchestrator
  перематывает `main`.
- Без него: правка Orchestrator-а — отдельный documents PR, как 57 правок `.scratch/` окна.
- Требование: [Что сделать, п. 1](../issues/15-documents-pr-правки-orchestrator-а-через-очередь.md#что-сделать)
- Риски и пробелы test-ов: пока очередь не сброшена, правки нет ни в checkout-е, ни на `main`; правка, нужная до
  следующего merge, идёт с `--docs now`. Ветка `path.isAbsolute(rel)` (другой диск Windows) на Mac не проверяется.

## 3. Сброс сливает правку с тем, что успело попасть на `main`

Code: `harness/bin/land:2075-2098` · key lines: 2081, 2087, 2089, 2090

```js
function applyEdit(st, a, tree, root) {
    for (const f of a.files) {
        const target = plainTarget(tree, [...root.split("/"), ...f.path.split("/")], `${f.path} of the edit ${a.id}`)
        const cur = fs.existsSync(target) ? fs.readFileSync(target) : null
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
```

- Что делает: файл, который `main` не менял с постановки в очередь (или новый с обеих сторон), получает байты правки как
  есть — так проходит и картинка. Иначе `git merge-file` сливает правку с файлом `main` над базой; конфликт — `Wait` red,
  правка удерживается, поверх чужого изменения ничего не пишется.
- Почему здесь: правки пишутся в worktree documents PR до `ticket done` (п. 1: один PR несёт и отметки, и правки), а
  Ticket-ы меняет и сам implementer в своём PR (статус, «Итог»). Почему именно `git merge-file`, а не отказ при любом
  изменении — не записано в Ticket-е; так правка соседней строки не теряется.
- Без него: снимок файла, сделанный до merge-а чужого PR, затёр бы его изменение на `main`.
- Требование: [Что сделать, п. 1](../issues/15-documents-pr-правки-orchestrator-а-через-очередь.md#что-сделать)
- Риски и пробелы test-ов: бинарный файл, который `main` тоже изменил, не сливается и удерживается; это сознательно.

## 4. Удержанная правка — как удержанная запись

Code: `harness/bin/land:1983-1990` · key lines: 1984, 1985, 1989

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

Code: `harness/bin/land:2051-2052` · key lines: 2051, 2052

```js
            const q = due ? readQueue(qf) : null
            if (q && allOf(q).length && !flushDue(qf) && !docsPrOpen(qf)) res = { lines: [`docs queue: not due — ${pendingOf(q)}; the flush is due at ${T.docsAge / 60} min`], results: [] }
```

- Что делает: с `--due` сброс открывает documents PR, только если запись (или правка) не удержана и старше
  `LAND_DOCS_AGE_S`, или очередь держит открытый documents PR; иначе строка `docs queue: not due — …` и `LAND=green`.
  Порог по умолчанию — 14400 s (`harness/bin/land:296`).
- Почему здесь: Ticket, п. 2 — сброс в конце Wave только по старой записи или в последней Wave Epic-а; порог — по замеру
  в «Итог» (4 h — 20–24 % documents PR против 35–37 % при 1 h).
- Без него: каждая Wave давала бы свой documents PR, как раньше.
- Требование: [Что сделать, п. 2](../issues/15-documents-pr-правки-orchestrator-а-через-очередь.md#что-сделать)
- Риски и пробелы test-ов: замер — модель на истории merge-ей, а не прогон; итог покажет пункт 3 «Готово, когда» через
  7 дней после merge.

## 6. Как проверено

`land-docs-queue.test.sh` — exit 0 (52 проверки: `--docs-add`, вне корня тикетов, слияние, удержание, `--docs-drop
a<k>`, `--due`); `land-docs-hold.test.sh`, `land.test.sh`, `land-check`, `land-epic-story`, `land-stage`, `land-story`,
`skill-blocks`, `plugin-neutral`, `epic-wave-ship-ticket`, `epic-status` — exit 0; `pnpm lint`, `pnpm typecheck` —
exit 0. 44 mutant-а новых условий в копии `harness/`: 43 убиты, один (фильтр `docs` в `--docs-drop`) эквивалентен —
неоткрытый documents PR пересобирается из очереди при следующем сбросе.

## Проверить себя

1. Почему `--docs-add` возвращает файлы checkout-а к `HEAD`, хотя их байты уже в очереди?
   - Ответ: иначе после сброса `git merge --ff-only` на `main` отказал бы из-за локальной правки тех же файлов.
   - Строки: `harness/bin/land:2169-2173`
2. Что будет с правкой, если после постановки в очередь `main` изменил ту же строку того же файла?
   - Ответ: `git merge-file` вернёт конфликт, правка будет удержана red, ничего не запишется поверх `main`.
   - Строки: `harness/bin/land:2087-2090`
