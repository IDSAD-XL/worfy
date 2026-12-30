# Code story — worfy-polish 602: Accept by use: одно сообщение Orchestrator-у вместо двадцати

Kind: pr · Epic: worfy-polish · Ticket: 602 · PR: - · Language: ru

## 1. Что было не так

«Accept by use» отправляла каждый пункт epic-а отдельным сообщением: на большом epic это около двадцати ходов Orchestrator-а подряд и двадцать commit-ов. День после ночного Update считался днём
использования, хотя за компьютером никого не было. Pass на Ticket-е доработки мог отметить чужой пункт, если упавший переписали, а рядом остался пункт с тем же старым текстом.

- Требование: [Что получает человек](../issues/602-accept-by-use-одно-сообщение.md#что-получает-человек)

## 2. Все пункты щелчка — один файл и одно сообщение

Code: `src/main/actions/launch.ts:670-678` · key lines: 671, 673, 678

```ts
      if (this.autopilot?.running(projectId) === true) throw new Error(OWNER_CHECK_AUTOPILOT_HINT)
      const sent = choose(taken)
      if (sent.length === 0) throw new Error(refused[0] ?? 'No check is left to send')
      const file = lists.write(projectId, shared, sent)
      const text = textOf(file, sent)!
      // As in ownerCheck: a masked name or path would match nothing.
      const epics = [...new Set(sent.map(({ epic }) => epic))]
      session.keepUnmasked?.([...epics.flatMap((epic) => workflowIdentifiers(epic, this.deps.projectRoot(projectId), sent.filter((each) => each.epic === epic).map(({ num }) => ({ epic, num, slug: '' })))), file])
      const delivery = session.send(text)
```

- Что делает: после последнего ожидания ещё раз спрашивает об Autopilot, даёт вызвавшему выбрать, что уходит, пишет список в файл worfy и отправляет одно сообщение с его путём.
- Почему здесь: через `launch.ts` проходит каждое «Record owner check», и очередь `deciding` здесь же не даёт двум решениям пойти одновременно.
- Без него: двадцать пунктов — двадцать ходов. А если бы тексты шли в сообщении, агенту пришлось бы переписывать их в команду или в свой файл.
- Требование: [Что строить](../issues/602-accept-by-use-одно-сообщение.md#что-строить)
- Риски и пробелы test-ов: путь и имена Epic-а идут мимо Masking, иначе skill не нашёл бы файл; на это есть test. Что настоящая модель делает с `list.md`, test-ами не проверено.

## 3. Строка «владелец принял epic» уходит только со всеми

Code: `src/main/acceptance/by-use.ts:245-250` · key lines: 247, 249

```ts
        (taken) => {
          const isLine = ({ num, item }: { num: number; item: number }): boolean => line !== null && num === line.num && item === line.item
          const may = whole(taken.map(({ num, item, itemText }) => ({ num, item, text: itemText })))
          held = !may && taken.some(isLine)
          return may ? taken : taken.filter((each) => !isLine(each))
        },
```

- Что делает: прямо перед отправкой считает карточку заново. Fail — исключение, и не уходит ничего. Есть ещё одна открытая проверка — из списка убирается строка epic-а.
- Почему здесь: ticket называет это правило в `by-use.ts`: epic принимается, только когда приняты все остальные пункты.
- Без него: Orchestrator может открываться долго, и строка epic-а ушла бы вместе с проверкой, которую никто не видел.
- Требование: [Что строить](../issues/602-accept-by-use-одно-сообщение.md#что-строить)
- Риски и пробелы test-ов: skill проверяет то же ещё раз при записи, потому что сообщение может ждать в очереди.

## 4. Список записывает тот же record.cjs, по пункту

Code: `harness/skills/owner-check/record-list.cjs:22-33` · key lines: 24, 27, 30

```js
for (const { epic, num, item, text: seen } of list.items) {
    const nn = String(num).padStart(2, "0")
    const run = cp.spawnSync(process.execPath, [path.join(__dirname, "record.cjs"), root, epic, nn, String(item), "pass", list.platform, list.copy, list.sha, list.words === "" ? "-" : wordsFile, itemTextHash(seen), list.date, "list"], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] })
    const lines = `${run.stdout ?? ""}`.split(/\r?\n/)
    const refusal = lines.find((l) => l.startsWith("refused: "))?.slice(9)
    const outcome = run.status !== 0 ? "refused" : lines.some((l) => l.startsWith(`already recorded: ${epic} ${nn} item `)) ? "already recorded" : "recorded"
    count[outcome]++
    const why = refusal ?? (`${run.stderr ?? ""}`.trim().split("\n")[0] || run.error?.message || `exit ${run.status}`)
    console.log(`${epic} ${nn} item ${item}: ${outcome}${outcome === "refused" ? `: ${why}` : ""}`)
    if (outcome === "refused") console.log(`  the owner saw: ${seen.replace(/\s+/g, " ")}`)
    for (const l of lines) if (/^(?:note|closed|owner words): /.test(l)) console.log(`  ${l}`)
}
```

- Что делает: запускает `record.cjs` на каждый пункт списка и печатает его исход. Слова идут файлом, текст пункта — только как hash, дата — день щелчка из списка.
- Почему здесь: форма с одним пунктом остаётся как есть: ею пользуются Pass, Fail и старые сборки. Поэтому список стоит рядом, а не вместо.
- Без него: отказ по одному пункту останавливал бы остальные, а то же сообщение на другой день дало бы вторую строку с новой датой.
- Требование: [Что строить](../issues/602-accept-by-use-одно-сообщение.md#что-строить)
- Риски и пробелы test-ов: на пункт уходит несколько процессов node, поэтому `list.md` просит timeout 600000. Test гоняет 20 пунктов с кавычками, backtick-ами и переводом строки в bash и zsh.

## 5. Закрытый пункт в списке — отказ

Code: `harness/skills/owner-check/record.cjs:105-106` · key lines: 105

```js
if (mode === "list" && (first.it.checked || itemState(first.it).state === "verified") && !first.it.evidence.some((x) => x.kind === "owner-check" && x.ref === ref))
    stop(`item ${itemArg} of ${epic} ${nn} is closed already`)
```

- Что делает: в списке пункт, который уже отмечен или подтверждён другой строкой, отклоняется. Своя строка этого же сообщения отказом не считается: это повтор.
- Почему здесь: ticket называет «уже закрыт» среди отказов, которые список должен пережить.
- Без него: под настоящей проверкой владельца встала бы строка «accepted by use, not checked».
- Требование: [Что строить](../issues/602-accept-by-use-одно-сообщение.md#что-строить)
- Риски и пробелы test-ов: форма с одним пунктом ведёт себя как раньше: там владелец смотрел на этот пункт сам.

## 6. Pass доработки узнаёт упавший пункт по словам Fail-а

Code: `harness/skills/owner-check/record.cjs:59-61` · key lines: 59, 60

```js
    if (same.length === 1 && failRef && !checks(same[0]).some((line) => line.ref.endsWith(mark)) && !fails(same[0]).includes(failRef)
        && (!fails(same[0]).length || items.some((x) => fails(x).includes(failRef))))
        return { why: `the one item of ${e} ${n} that has its text now is not the one that failed: that one has other words by now, or is gone` }
```

- Что делает: остался один пункт с нужным текстом — он принимается, только если у него есть строка Fail, и у другого пункта нет строки именно этого Fail. Слова Fail-а берутся из цитаты в Ticket-е доработки.
- Почему здесь: ticket просит отдельный признак: правило «только пункт со строкой Fail» ломало доработку, написанную руками.
- Без него: упавший пункт переписали, и Pass отмечал его близнеца, которого никто не проверял.
- Требование: [Что строить](../issues/602-accept-by-use-одно-сообщение.md#что-строить)
- Риски и пробелы test-ов: доработка без цитаты идёт по-старому. Если цитату потом поправили, хватает любой строки Fail у пункта.

## 7. Фокус старта — не день использования

Code: `src/main/acceptance/stable-builds.ts:112-128` · key lines: 115, 121, 123

```ts
export function followUse(windows: UseWindows, use: () => void, now: () => number = Date.now): void {
  let started = false
  windows.on('browser-window-focus', () => {
    if (started) use()
    started = true
  })
  let handled: string | null = null
  windows.on('browser-window-created', (_event, window) => {
    window.webContents.on('input-event', (_input, { type }) => {
      if (!BY_HAND.has(type)) return
      const today = dayOf(now())
      if (today === handled) return
      handled = today
      use()
    })
  })
}
```

- Что делает: пропускает первый фокус за запуск. Дальше день засчитывает фокус, клавиша, щелчок или прокрутка.
- Почему здесь: ticket просит не считать фокус самого старта и считать первое действие человека; `index.ts` подписывается до первого окна.
- Без него: ночной Update перезапускал worfy, окно брало фокус, и день считался, хотя никого не было.
- Требование: [Что строить](../issues/602-accept-by-use-одно-сообщение.md#что-строить)
- Риски и пробелы test-ов: test-ы идут на заменителе окон. Если система отдаст фокус при старте дважды, второй раз день засчитает.

## 8. Что сознательно не меняли

- Pass и Fail, канал `actions.ownerCheck` и всё, что идёт по Link: там по-прежнему один пункт.
- Orchestrator на Codex получает по сообщению на пункт: какой версии там Harness, в момент щелчка неизвестно.

- Требование: [Что строить](../issues/602-accept-by-use-одно-сообщение.md#что-строить)

## 9. Как проверено

- 17 mutant-ов, каждый краснеет в test-ах своего модуля; список — в «Итоге» ticket-а.
- `bash harness/bin/tests/owner-check.test.sh`: exit 0. С прежним `record.cjs` краснеют четыре новых случая.
- Test приложения записывает файл, а настоящий `record-list.cjs` его читает и пишет строки: форма у обеих сторон одна.

- Требование: [Готово, когда](../issues/602-accept-by-use-одно-сообщение.md#готово-когда)

## Проверить себя

1. Почему worfy пишет список в файл, а не кладёт его в сообщение блоком JSON?
   - Ответ: из сообщения агенту пришлось бы переписать тексты самому, и опасные слова прошли бы через его команду. Файл пишет worfy, а читает script.
   - Строки: `src/main/actions/launch.ts:673-678`
2. Сообщение пролежало в очереди до следующего дня, и его записали дважды. Почему вторая запись не добавит строк?
   - Ответ: дата строки — день щелчка из списка, а не день записи. Строка получается та же, и `record.cjs` видит, что она уже есть.
   - Строки: `harness/skills/owner-check/record-list.cjs:24`
3. Человек утром открыл worfy, и окно сразу взяло фокус. Почему день всё-таки засчитан?
   - Ответ: первый фокус пропущен, но первый щелчок, клавиша или прокрутка засчитают день.
   - Строки: `src/main/acceptance/stable-builds.ts:114-126`
