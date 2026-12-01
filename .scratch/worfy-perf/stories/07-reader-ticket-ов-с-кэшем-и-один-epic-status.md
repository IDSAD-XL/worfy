# Code story — worfy-perf 07: Reader Ticket-ов с кэшем по mtime и один epic-status на все ref-ы

Kind: pr · Epic: worfy-perf · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Reader workflow на каждое изменение заново читал и разбирал каждый файл Ticket-а: на heavy-user fixture это ~500
файлов на правку одного. Ветки worktree читались одним процессом `epic-status --json --ref <branch>` на ветку. Тикет
приписывает эти запуски `stages.ts`, но в коде их делает `readBranches` в `reader.ts`; stages берут готовую модель у
workflow hub.

- Требование: [Что происходит](../issues/07-reader-ticket-ов-с-кэшем-и-один-epic-status.md#что-происходит)

## 2. `epic-status`: несколько `--ref` за один запуск

Code: `harness/bin/epic-status:815-824` · key lines: 815, 818, 819, 821, 824

```js
            if (JSON_REFS.length > 1) {
                const slices = JSON_REFS.map((ref) => {
                    const t = treeOf(ref)
                    if (t !== null) return jsonSlice(t, B(ref))
                    return `{"ref":${jsonRaw(B(ref))},"error":${jsonRaw(B(`epic-status: no such ref: ${ref}`))}}`
                })
                out(`{"refs":[${slices.join(",")}]}\n`)
                finish(0)
            }
            tree = treeOf(JSON_REF)
```

- Что делает: при двух и больше `--ref` печатает одну строку `{"refs":[…]}` — на каждый ref тот же объект, что печатает
  один `--ref`, или `{"ref","error"}` для ref-а, которого нет. Один `--ref` идёт прежним путём (строка 824).
- Почему здесь: тикет называет `harness/bin/epic-status` в «Где в коде» и требует несколько `--ref` с ответом по
  ref-у; общие проверки (Silent mode, root вне git) стоят выше и срабатывают один раз на запуск.
- Без него: reader мог бы прочитать ветки только отдельными процессами.
- Требование: [Что строить, пункт 2](../issues/07-reader-ticket-ов-с-кэшем-и-один-epic-status.md#что-строить)
- Риски и пробелы test-ов: на Windows проверит CI; ref с переводом строки в имени теряет его в метке (так же, как
  при одном `--ref`).

## 3. Reader разбирает ответ и узнаёт старый скрипт

Code: `src/main/workflow/reader.ts:200-211` · key lines: 201, 204, 206

```ts
  const list = typeof json === 'object' && json !== null ? (json as { refs?: unknown }).refs : undefined
  if (!Array.isArray(list) || list.length !== refs.length) return null
  return list.map((entry: unknown, n): RefAnswer => {
    const error = typeof entry === 'object' && entry !== null ? (entry as { error?: unknown }).error : undefined
    if (typeof error === 'string') return { ok: false, error: new EpicStatusError({ code: 'failed', message: `epic-status failed for ${refs[n]}: ${error}` }) }
    try {
      return { ok: true, snapshot: snapshotOf(entry) }
    } catch (failure) {
      return { ok: false, error: failure }
    }
  })
}
```

- Что делает: ответ без списка `refs` — это скрипт до этого тикета (он берёт последний `--ref`), и функция отвечает
  null; ошибка одного ref-а становится ошибкой только его ветки.
- Почему здесь: Harness на машине может быть старше worfy; почему не запоминать «старый скрипт» между чтениями — not
  recorded.
- Без него: со старым Harness все ветки, кроме последней, получили бы чужой snapshot.
- Требование: [Что строить, пункт 2](../issues/07-reader-ticket-ов-с-кэшем-и-один-epic-status.md#что-строить)
- Риски и пробелы test-ов: со старым скриптом каждое чтение двух и больше веток тратит один лишний процесс.

## 4. Один запуск на все устаревшие ветки

Code: `src/main/workflow/reader.ts:844-857` · key lines: 844, 847, 848

```ts
  const together = stale.length > 1 && run.refs ? await run.refs(root, stale.map((worktree) => worktree.branch)).catch(() => null) : null
  const fresh =
    together !== null
      ? stale.map((worktree, n) => settle(worktree, together[n]!))
      : await inPool(
          stale.map((worktree) => async (): Promise<[string, BranchSnapshot]> => {
            try {
              return settle(worktree, { ok: true, snapshot: parseEpicStatus(await run(root, worktree.branch)) })
            } catch (error) {
              return settle(worktree, { ok: false, error })
            }
          }),
          concurrency,
        )
```

- Что делает: две и больше ветки с новым head — один запуск; одна ветка, runner без `refs` или старый скрипт — по
  одной, как раньше. Если запуск с несколькими ref-ами упал целиком (скрипт упал на Ticket-е одной ветки, `git
  cat-file` не сработал, timeout), ветки читаются по одной: каждая получает свою ошибку и своё время повтора, и одна
  плохая ветка не валит остальные (ревью PR, раунд 1).
- Почему здесь: `readBranches` — единственное место, где запускается `epic-status --ref` для веток (его зовут
  `watch.ts` и `readWorkflow`); `stages.ts` в тикете назван, но процессов не запускает.
- Без него: 5 веток — 5 процессов.
- Требование: [Готово, когда, пункт 3](../issues/07-reader-ticket-ов-с-кэшем-и-один-epic-status.md#готово-когда)
- Риски и пробелы test-ов: один запуск читает ветки подряд, а не по четыре сразу; предел 60 s теперь на все ветки
  вместе, а после timeout-а запуска ветки ещё раз читаются по одной. На 5 ветках не замерялось.

## 5. Кэш разбора Ticket-а по пути, mtime и размеру

Code: `src/main/workflow/reader.ts:563-593` · key lines: 569, 570, 571, 573, 580, 593

```ts
  const factsOf = async (path: string): Promise<TicketFacts | null> => {
    if (cache === null || fs.stat === undefined) {
      const markdown = await read(path)
      return markdown === null ? null : ticketFacts(markdown, headings)
    }
    // The link check comes first, as for a read: a stat through a link to a share would contact that host.
    if (await away(path)) return null
    const now = await fs.stat(path)
    const kept = now === null ? null : cache.get(scratch, headingsKey, path, now)
    if (kept !== null) {
      seen.set(path, { ...now!, facts: kept })
      return kept
    }
    const markdown = await fs.readText(path)
    if (markdown === null) return null
    const facts = ticketFacts(markdown, headings)
    // Stamped before the read: a write between the two leaves an older stamp, and the next read parses the file again.
    if (now !== null) seen.set(path, { ...now, facts })
    return facts
  }

  const tickets = await Promise.all(
    snapshot.tickets.map(async (ticket): Promise<Ticket> => {
      const path = issueFiles.get(ticket.epic)?.get(`${ticket.num}:${ticket.slug}`)
      const facts = path ? await factsOf(path) : null
      if (facts === null) return { ...ticket, files: [], filesListed: false, fromBranch: null, manualChecks: [], evidence: [] }
      // The version makes an edit of the text alone a change of the Ticket, so the focused Ticket reads it again.
      return { ...ticket, files: facts.files, filesListed: facts.filesListed, fromBranch: null, manualChecks: facts.manualChecks, evidence: facts.evidence, version: facts.version }
    }),
  )
  cache?.keep(scratch, headingsKey, seen)
```

- Что делает: файл с тем же mtime и размером берёт разбор из кэша без чтения; остальные читаются и разбираются. Кэш
  root-а заменяется тем, что видело это чтение (`keep`), поэтому удалённый Ticket уходит.
- Почему здесь: тикет требует кэш по пути, mtime и размеру. Проверка ссылки на share стоит до `stat`, как до чтения:
  `stat` через такую ссылку тоже обратился бы к хосту (worfy-windows 19).
- Без него: правка одного Ticket-а из 500 читала и разбирала все 500.
- Требование: [Что строить, пункт 1](../issues/07-reader-ticket-ов-с-кэшем-и-один-epic-status.md#что-строить)
- Риски и пробелы test-ов: правка, после которой mtime и размер остались прежними, не будет видна до следующей правки.
  Ticket-ы из git-объектов main (ADR-0107) не кэшируются. Кэш root-а Project-а, который закрыли, живёт до перезапуска.

## 6. Что сознательно не меняли

`src/main/workflow/stages.ts` и `src/main/workflow/watch.ts` не тронуты: процессов `epic-status` stages не запускают, а
`watch.ts` получает batch через `readBranches`. Файлы budget test-а не правились (правило Wave 2). Файла сценария
`tickets-and-stages` в `test/perf/known/` не было.

## 7. Как проверено

Сначала красные: shell test нескольких `--ref` (старый скрипт печатал объект последнего ref-а), contract test stages
(5 процессов вместо одного), четыре contract test-а reader-а. После правки: `bash harness/bin/tests/epic-status.test.sh`
— exit 0; test-ы модулей reader, stages, watch (47 файлов) — exit 0; `pnpm test:perf` — exit 0, `tickets-and-stages`
p99 4,2 → 7 ms, max 18,9 → 7,9 ms; `pnpm typecheck`, `pnpm lint` — exit 0; gate fast — exit 0. Шесть mutant-ов
(проверка размера, вытеснение, batch, возврат к одиночным запускам, `--ref` в скрипте, ошибка ref-а) — все красные.

## Проверить себя

1. Скрипт Harness на машине — версии до этого тикета, у Project-а сдвинулись 3 ветки. Сколько процессов
   `epic-status` запустит reader и что получат ветки?
   - Ответ: четыре: один со всеми `--ref` (ответ без `refs`, отброшен), потом по одному на ветку; каждая ветка получит
     свой snapshot.
   - Строки: `src/main/workflow/reader.ts:200-201`
2. Ticket удалили, а через минуту файл с тем же именем, размером и mtime вернули с другим текстом. Почему reader
   покажет новый текст?
   - Ответ: чтение после удаления не видело файл, и `keep` заменил кэш root-а без него; вернувшийся файл читается
     заново.
   - Строки: `src/main/workflow/reader.ts:563-593`
3. Одна ветка из пяти ссылается на ref, которого в git уже нет. Что будет с остальными четырьмя?
   - Ответ: прочитаются: скрипт отдаёт для этого ref-а запись `error`, и упавшей помечается только его ветка.
   - Строки: `harness/bin/epic-status:815-824`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Rebase onto origin/main after #2493 (worfy-perf 12) landed, checked by the orchestrator with `git range-diff` at 978e87a69. Only one conflict, in `harness/bin/epic-status`, and one follow-up commit; no other change to the reviewed work.
>
> - `harness/bin/epic-status:539-559`: both sides kept. #2493's `extra` argument (the `lines` and `own` fields of `--with-lines`) now goes through this PR's `jsonSlice(tree, ref, extra = "")`, after `tickets`; `jsonDump(tree, ref, extra)` prints the slice and the newline. The `--with-lines` call (`:837`) is the one #2493 merged, so its output is unchanged; the run with several `--ref` calls `jsonSlice(t, B(ref))` without `extra` (`:818`), and `--with-lines` with any `--ref` is still refused with exit 2 (`:710`).
> - `harness/bin/tests/epic-status.test.sh` merged without a conflict: #2493's node join of the `--with-lines` lines and this PR's section on several `--ref` are both there.
> - 978e87a69 only moves the line numbers of the Code story (`harness/bin/epic-status:806-815` → `815-824`); story-check was exit 2 before it, exit 0 after.
>
> Ran (implementer, macOS, exit codes): epic-status.test.sh 0, session-hooks.test.sh 0, guard-cache.test.sh 0, `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts test/contract/workflow-stages.test.ts` 0 (143 passed, 1 skipped), `pnpm typecheck` 0, `pnpm lint` 0, story-check 0, evidence-check 0.
>
> Rounds 1–2 and the eval (main 16/17; the two weak cases do not read epic-status) stand.

Code: `harness/bin/epic-status:539-559` · key lines: 539

```
// The --json object of `tree`, labelled `ref`, with `extra` after "tickets", without the newline.
function jsonSlice(tree, ref, extra = "") {
    const label = jsonRaw(ref)
    const epics = tree.exists ? tree.epics() : []
    const specs = tree.readFiles(
        epics.filter((n) => tree.hasFile(n, "spec.md")),
        "spec.md",
    )
    const specJson = (n) => {
        if (!specs.has(n)) return ""
        const s = specStatusOf(specs.get(n))
        return `,"specStatus":${s.status === null ? "null" : jstr(s.status)},"acceptedAt":${s.acceptedAt === null ? "null" : jstr(s.acceptedAt)}`
    }
    const e = epics.map((n) => `{"epic":${jsonRaw(n)},"hasSpec":${tree.hasFile(n, "spec.md")},"hasMap":${tree.hasFile(n, "map.md")}${specJson(n)}}`)
    const t = rows(tree, null).map((r) => ticketJson(r, ref))
    return `{"ref":${label},"epics":[${e.join(",")}],"tickets":[${t.join(",")}]${extra}}`
}

function jsonDump(tree, ref, extra = "") {
    out(jsonSlice(tree, ref, extra) + "\n")
}
```

Code: `harness/bin/epic-status:806-815` · key lines: 806

```
                        if (tab < 0) continue
                        const [mode, type, oid] = rec.slice(0, tab).split(" ")
                        const p = rec.slice(tab + 1)
                        if (type !== "blob" || mode === "120000" || !p.startsWith(prefix)) continue
                        entries.push([p.slice(prefix.length), oid])
                    }
                }
                return refTree(entries, scratchGit)
            }
            if (JSON_REFS.length > 1) {
```
