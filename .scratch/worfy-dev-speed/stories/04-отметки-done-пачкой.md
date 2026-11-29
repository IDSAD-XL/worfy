# Code story — worfy-dev-speed 04: Отметки done пачкой — один documents PR на Wave или раз в час

Kind: pr · Epic: worfy-dev-speed · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

`land` открывал documents PR (PR, который пишет `Status: done`, строки Evidence и шаг review Code story в файлы
Ticket-ов) на каждый свой запуск, а Orchestrator запускает `land` на каждый PR отдельным state-файлом. Поэтому за
месяц вышло 366 PR `land-docs/` — 47 % всех merged PR, каждый со своим run-ом CI.

- Требование: [Что сделать](../issues/04-отметки-done-пачкой.md#что-сделать)

## 2. После merge — запись в очередь машины, под замком main branch

Code: `harness/bin/land:1667-1688` · key lines: 1670, 1673, 1677, 1685

```js
    try {
        q = readQueue(qf)
        if (entries.length || (q && again.some((p) => isHeld(q, p))))
            await underLock(st, async () => {
                const was = readQueue(qf) || { prs: [], docs: [] }
                q = { ...was, ...Object.fromEntries(QUEUE_FIELDS.map((k) => [k, st[k] === undefined ? null : st[k]])), common: git(["rev-parse", "--path-format=absolute", "--git-common-dir"], st.repo) }
                for (const e of entries) if (!q.prs.some((x) => x.number === e.number)) q.prs.push(e)
                for (const p of again.filter((x) => isHeld(q, x))) {
                    const i = q.prs.findIndex((x) => x.number === p.number)
                    try {
                        q.prs[i] = { ...queueEntry(file, st, p), queued: q.prs[i].queued }
                        rebuilt.push(p.number)
                    } catch (e) {
                        waits(p, e)
                    }
                }
                fs.mkdirSync(path.dirname(qf), { recursive: true })
                save(qf, q)
                for (const e of entries) st.prs.find((p) => p.number === e.number).queued = { at: e.queued, queue: qf }
                if (entries.length) log(`docs queue ${qf}: queued ${entries.map((e) => `#${e.number}`).join(", ")}, pending ${q.prs.length}`)
                for (const n of rebuilt) log(`docs queue ${qf}: #${n} built again from ${file}, no longer held`)
            })
```

- Что делает: под замком main branch читает `docs-queue-<key>.json`, кладёт туда запись каждого merged PR (один раз
  на номер), пишет файл через rename и отмечает в state-файле `prs[].queued`. Documents PR в этом запуске не
  открывается. Запись хранит текст verdict-а и байты Epic story: к сбросу файлы Orchestrator-а могут исчезнуть. Запись
  этого state-файла, придержанную сбросом (`held`), запуск собирает заново из state-файла, возраст записи остаётся.
- Почему здесь: Ticket велит класть очередь рядом с `main-red-<key>.json` под тем же замком, что держит `land`;
  `common` — git common dir, по нему `epic-status` находит очередь своего репозитория.
- Без него: каждый merge снова открывал бы свой documents PR, а красную запись нельзя было бы исправить без правки
  JSON руками.
- Требование: [Что сделать, п. 1](../issues/04-отметки-done-пачкой.md#что-сделать)
- Риски и пробелы test-ов: без ключа реестра gate очереди нет — `land` открывает documents PR сразу и пишет об этом
  строку; это проверяет случай `no key`. Два `land` одновременно разделяет только замок main branch.

## 3. Записи уходят только после merge documents PR

Code: `harness/bin/land:1736-1748` · key lines: 1738, 1740, 1741

```js
                if (!(d.result && d.result.status === "empty")) {
                    const v = prView(q, d.pr)
                    if (v.state === "CLOSED") {
                        // its tickets are not done on the main branch: the entries stay, the next flush opens a new PR
                        q.closed = [...(q.closed || []), d.pr]
                        q.docs = []
                        save(qf, q)
                        const line = `documents PR #${d.pr} was closed without a merge: ${list} are back in the docs queue, pending ${q.prs.length}`
                        log(line)
                        lines.push(line)
                        results.push({ status: "waits", kind: "waits" })
                        return
                    }
```

- Что делает: `land --docs-flush` открывает один documents PR на все записи тем же путём, что раньше
  (`openDocsPr` с очередью вместо state-файла). PR, закрытый без merge, снимается, его записи остаются в очереди, и
  следующий сброс откроет новую ветку и новый PR. Записи удаляются из очереди только после merge (строка
  `harness/bin/land:1784`).
- Почему здесь: не записано
- Без него: закрытый PR потерял бы отметки done его Ticket-ов, а записи, снятые при открытии PR, пропали бы при
  красном CI.
- Требование: [Что сделать, п. 2](../issues/04-отметки-done-пачкой.md#что-сделать)
- Риски и пробелы test-ов: весь сброс идёт под замком main branch, merge-и других `land` ждут его (обычно секунды,
  при `mergeable UNKNOWN` до 60 s).

## 4. Красная запись не держит остальные

Code: `harness/bin/land:1760-1774` · key lines: 1762, 1765, 1766, 1773

```js
            } catch (e) {
                if (!(e instanceof Wait)) throw e
                const own = !d.pr && e.entry !== undefined ? q.prs.find((p) => p.number === e.entry) : null
                if (own) {
                    // the entry's own documents: it stays in the queue, held back with the reason, and the rest go on
                    own.held = { reason: e.message, kind: e.kind, at: now() }
                    heldNow.add(own.number)
                    q.docs = []
                    save(qf, q)
                    const line = `docs of #${own.number} (${own.epic} ${own.ticket}) held: ${e.message}`
                    log(line)
                    lines.push(line)
                    results.push({ status: "waits", kind: e.kind })
                    continue
                }
```

- Что делает: ожидание, которое `openDocsPr` пометил номером записи (её `ticket`, её Code story, её extra-файлы),
  придерживает только эту запись: `held` с причиной, строка `docs of #N (<epic> NN) held: …`, и сброс идёт дальше
  без неё. Каждый сброс пробует её снова; `--watch` ради одной придержанной записи не сбрасывает;
  `land --docs-drop <N>` убирает запись из очереди (не ту, что уже в открытом documents PR).
- Почему здесь: review round 1 — одна красная запись давала exit 2 сбросу всех Ticket-ов машины.
- Без него: Epic story, отличная от той, что в main, держала бы `Blocked by` всех Epic-ов.
- Требование: [Что сделать, п. 2](../issues/04-отметки-done-пачкой.md#что-сделать)
- Риски и пробелы test-ов: красный `docs_check` и `evidence-check` не называют запись и держат весь сброс, как
  раньше; запись после `--docs-drop` не ставится в очередь снова — её Ticket закрывает Orchestrator.

## 5. `--watch` сбрасывает очередь, когда самой старой записи час

Code: `harness/bin/land:2095-2108` · key lines: 2098, 2101

```js
            if (!qf) await landDocs(file, st, madeThisRun)
            else {
                // a documents PR a run with --docs now (or before the docs queue) left in the state file goes on as it was
                await driveDocs(file, st)
                queued = await queueDocs(file, st, qf)
                // --watch flushes the queue once its oldest entry is an hour old, and drives on the documents PR it opened
                if (watch && (flushDue(qf) || flushed.results.some((r) => r.status === "waits")))
                    try {
                        flushed = await flushDocs(qf)
                    } catch (e) {
                        if (!(e instanceof Wait)) throw e
                        flushed = { lines: [`docs queue waits: ${e.message}`], results: [{ status: "waits", kind: e.kind }] }
                    }
            }
```

- Что делает: в каждом проходе `--watch` сначала ведёт documents PR, который state-файл уже держит (запуск с
  `--docs now`), потом ставит записи в очередь и сбрасывает её, если самой старой не придержанной записи не меньше
  `LAND_DOCS_AGE_S` (3600 s), а потом ведёт открытый сбросом documents PR до merge.
- Почему здесь: Ticket называет 60 min и `--watch`; без `--watch` запуск очередь не сбрасывает.
- Без него: в часы без конца Wave очередь росла бы до ручного сброса; documents PR из state-файла с `--docs now`
  ждал бы вечно.
- Требование: [Что сделать, п. 3](../issues/04-отметки-done-пачкой.md#что-сделать)
- Риски и пробелы test-ов: возраст считается по часам машины; test сдвигает время записи, а не часы.

## 6. Между merge и сбросом Ticket виден как merged, а не застрявший

Code: `harness/bin/epic-status:150-158` · key lines: 154, 156

```js
        let q = null
        try {
            q = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"))
        } catch {}
        if (!q || typeof q.common !== "string" || !Array.isArray(q.prs) || real(q.common) !== mine) continue
        for (const p of q.prs)
            if (p && typeof p.epic === "string" && /^\d+$/.test(String(p.ticket)) && Number.isInteger(p.number)) found.set(`${B(p.epic)}/${Number(p.ticket)}`, p.number)
    }
    return found
```

- Что делает: `epic-status` читает очереди папки состояния gate-а, берёт только очередь своего репозитория (по git
  common dir) и даёт Ticket-у не в `done` строку `merged (done pending #N)`, а в `--json` — поле `donePending`.
  `land --epic-story` считает такой Ticket закрытым, поэтому Epic story последней Wave пишется.
- Почему здесь: Ticket называет `harness/bin/epic-status` и проверку «Ticket stayed claimed» Autopilot-а.
- Без него: Ticket между merge и сбросом выглядел бы `claimed`, и Autopilot продолжал бы его как застрявший.
- Требование: [Что сделать, п. 4](../issues/04-отметки-done-пачкой.md#что-сделать)
- Риски и пробелы test-ов: очередь, которую нельзя прочитать, молча не считается — статус остаётся тем, что в файлах.

## 7. Autopilot не останавливается на отметке в очереди

Code: `src/shared/autopilot/cycle.ts:468-473` · key lines: 472

```ts
  const next = [...new Set([...readyNums(state, tickets), ...resumedTickets(tickets, state.epic, resumeOf(state, state.included ?? []))])].sort((a, b) => a - b)
  // Nothing ready while a done mark of the Epic waits in the docs queue of `land` (donePending, worfy-dev-speed ticket
  // 04): the documents PR of the flush has not merged yet. The run waits for it as for a Ticket in work, so a workflow
  // change checks again; the settle time-out ends it with `wave-unfinished`.
  if (next.length === 0 && tickets.some((ticket) => ticket.epic === state.epic && donePending(ticket))) return stay({ ...state, phase: 'settling', holding: [] })
  if (next.length === 0) return nothingReady(state, tickets, [finished])
```

- Что делает: Ticket с `donePending` не в работе и закрывает своих dependants (`closed` в
  `src/shared/workflow/waves.ts:67`): следующая Wave идёт, её раздел 1 сбрасывает очередь. Если готового нет, а
  отметка Epic-а ещё в очереди, run ждёт в `settling` merge-а documents PR вместо стопа `no-ready-wave`; по таймауту —
  `wave-unfinished`.
- Почему здесь: review round 1 — run останавливался с ложной причиной, dependant терял номер Wave.
- Без него: при documents PR, ждущем CI, run кончался `no-ready-wave`.
- Требование: [Что сделать, п. 4](../issues/04-отметки-done-пачкой.md#что-сделать)
- Риски и пробелы test-ов: старт run-а без готового Ticket-а по-прежнему стоп `no-ready-wave`, даже если отметка в
  очереди.

## 8. Как проверено

- `bash harness/bin/tests/land-docs-queue.test.sh` — exit 0, 32 случая; `land-docs-hold.test.sh` — exit 0, 27.
  Новые случаи round 2 на `land` round 1 — 19 FAIL.
- `bash harness/bin/tests/epic-status.test.sh` — exit 0, 73; `agents-text.test.sh` — exit 0, 547.
- `pnpm exec vitest run test/unit/autopilot-cycle.test.ts test/unit/waves.test.ts test/unit/done-pending-path.test.ts`
  — exit 0.
- Mutation testing: 20 мутантов round 1 и 35 мутантов round 2, все убиты (список — в «Итог» Ticket-а).

## Проверить себя

1. Почему закрытый без merge documents PR не теряет отметки done?
   - Ответ: записи уходят из очереди только после merge; при закрытом PR снимается лишь сам PR, записи остаются.
   - Строки: `harness/bin/land:1740`, `harness/bin/land:1741`
2. Почему одна красная Epic story не держит отметки других Ticket-ов?
   - Ответ: ожидание с номером записи придерживает только её, и сброс продолжает без неё.
   - Строки: `harness/bin/land:1762`, `harness/bin/land:1773`
3. Как `epic-status` не путает Ticket-ы двух репозиториев с одной машиной?
   - Ответ: берёт только очередь, чей `common` совпадает с git common dir его репозитория.
   - Строки: `harness/bin/epic-status:154`
