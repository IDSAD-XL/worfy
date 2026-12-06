# Code story — worfy-polish 229: Library: длинные кадры при прокрутке — пауза сборщика мусора, а не отрисовка

Kind: pr · Epic: worfy-polish · Ticket: 229 · PR: - · Language: ru

## 1. Что было не так

После 225 часть `library` в `test/e2e/frame-budget.spec.ts` краснеет на push run-ах `main`: отдельные кадры 220–833 ms
при бюджете 200 ms. По CPU-профилям это паузы сборщика мусора renderer-а. Плитка Library снимает картинку вдали от
видимой области и ставит снова при возврате. Каждый ответ протокола картинок шёл с `no-store`, поэтому каждая новая
установка — новый запрос, новое декодирование копии и мусор от старой. Вторая причина — холодное уменьшение картинки
занимало main, а журнал watchdog-а писал его как `unknown`.

- Требование: [Что происходит](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-происходит)

## 2. Копия с закреплённым адресом кэшируется окном

Code: `src/main/images/protocol.ts:505-511` · key lines: 505, 510

```ts
const renditionResponse = (rendition: Rendition | null, pinned: boolean): Response =>
  rendition === null
    ? notFound()
    : new Response(new Uint8Array(rendition.bytes), {
        status: 200,
        headers: { ...IMAGE_HEADERS, ...(pinned ? { 'Cache-Control': PICTURE_COPY_CACHE } : {}), 'Content-Type': rendition.type },
      })
```

- Что делает: ответ копии `?width=` получает `Cache-Control: private, max-age=3600` только с флагом `pinned`. Остальные
  заголовки (CSP, `nosniff`) те же. 404 и любой другой ответ остаются `no-store`.
- Почему здесь: ticket называет `renditionResponse` в разделе файлов: через неё идут все копии `?width=`. Chromium не
  берёт из своего кэша в памяти ответ с `no-store`, даже в том же документе: это сказано в «Что происходит» ticket-а.
- Без него: каждая повторная установка картинки плитки — новый запрос и новое декодирование копии ~400 KB.
- Требование: [Что строить, пункт 1](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: contract test проверяет заголовок. Возьмёт ли Chromium копию из кэша на деле и уйдут ли паузы
  сборщика, test-ы не проверяют. Это покажет только e2e на CI.

## 3. Файл из папки закреплён только версией

Code: `src/main/images/protocol.ts:596-604` · key lines: 601, 603

```ts
      try {
        named = await (options.lstat ?? lstat)(file, { bigint: true })
      } catch {
        return notFound()
      }
      const key = `${named.dev}\0${named.ino}\0${named.size ?? ''}\0${named.mtimeNs ?? ''}\0${width}`
      // Kept by the window only at the version of the file (`?v=`): the name alone does not pin its bytes.
      return renditionResponse(await copies.make(key, width, type, () => readChecked(file, named, store.limit, options)), address.version !== null)
    }
```

- Что делает: копия файла с диска кэшируется окном, только если адрес несёт `?v=`. Копия из commit-а (ветка выше в
  том же обработчике) передаёт `true`: commit сам закрепляет байты. Если store читает папку при любом commit-е, запрос
  попадает сюда, и без `?v=` ответ остаётся `no-store`.
- Почему здесь: ticket требует, чтобы устаревшая копия не показывалась. Имя файла из папки байты не закрепляет: файл
  можно записать заново под тем же именем.
- Без него: снимок, переснятый под тем же именем, показывался бы до часа старой копией.
- Требование: [Что строить, пункт 1](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: main не сверяет `?v=` с файлом; это обещание окна. Значение должно меняться при перезаписи
  файла (шаг 4).

## 4. Окно ставит версию — время файла

Code: `src/renderer/project-panel/ResultPicture.tsx:74-79` · key lines: 74, 77, 79

```tsx
  const version = image.commit === null ? Date.parse(result.at) : null
  return (
    <picture className="w-results__picture" data-testid="result-picture">
      {dark === null ? null : <source media={DARK_THEME} srcSet={pictureAtWidth(dark, TILE_PICTURE_WIDTH, version)} />}
      {/* Decoded off the main thread, so a scroll past large screenshots does not wait for them (worfy-polish ticket 225). */}
      <img className="w-results__image" src={pictureAtWidth(src, TILE_PICTURE_WIDTH, version)} alt="" decoding="async" loading="lazy" onError={() => setBroken(true)} />
```

- Что делает: у Result-а из папки (`commit` — null) в адрес копии идёт `?v=<время Result-а в ms>`. Для Evidence из папки
  это время файла на диске, у снимка в двух темах — более позднее из двух (`src/shared/results/rules.ts`). У Result-а
  из commit-а версии нет: адрес уже несёт commit.
- Почему здесь: ticket называет `ResultPicture.tsx` в разделе файлов; плитки Library, Results и In work рисуют картинку
  через него.
- Без него: в e2e Project без git, Evidence читается из папки, и без `?v=` копия не кэшировалась бы вовсе.
- Требование: [Что строить, пункт 1](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: файл, переписанный со старым временем изменения (`cp -p`), получит тот же адрес. Время
  Result-а меняется, только когда список Result-ов прочитан заново; для перезаписи снимка это делает шаг 5.

## 5. Перезаписанный файл из папки — событие списка Result-ов

Code: `src/main/results/sources.ts:391-401` · key lines: 394, 397, 398

```ts
  private async filesMoved(projectId: string): Promise<boolean> {
    const kept = this.folderFiles.get(projectId)
    if (kept === undefined || kept.size === 0) return false
    const now = await Promise.all([...kept.keys()].map(async (real) => [real, (await lstat(real).catch(() => null))?.mtimeMs ?? -1] as const))
    let moved = false
    for (const [real, mtimeMs] of now) {
      if (kept.get(real) === mtimeMs) continue
      kept.set(real, mtimeMs)
      moved = true
    }
    return moved
```

- Что делает: чтение из папки запоминает реальный путь и время каждого файла, от которого взяло время. Опрос папок
  тем (раз в 2 s, пока список кто-то смотрит) делает `lstat` этих путей; другое время или пропавший файл — событие, и
  список читается заново. Новое время запоминается сразу: одна перемена — одно событие.
- Почему здесь: review раунда 1 показал, что watch Tickets не видит `evidence/` (`src/main/workflow/watch.ts`,
  `ticketsIgnored`), а прототипы этот модуль уже опрашивает тем же таймером.
- Без него: снимок, переснятый под тем же именем без правки Ticket-а, оставлял плитке старый адрес `?v=`, и окно до
  часа показывало старую копию из кэша.
- Требование: [Что строить, пункт 1](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: новый файл, которого не было при чтении, этот опрос не замечает (как и до PR: плитки у него
  нет). Цена — `lstat` каждого файла Evidence из папки раз в 2 s в main; в e2e это около 300 файлов, не замерено.

## 6. Метка протокола в watchdog-е main

Code: `src/main/images/protocol.ts:631-634` · key lines: 633

```ts
export function installImageProtocol(locate: ImageStoreLocator): void {
  // Labelled for the watchdog of the main thread: a cold resize of a large picture is a block of `protocol:images`.
  protocol.handle(IMAGE_SCHEME, labelled(IMAGE_PROTOCOL_LABEL, createImageHandler(locate, {}, appLinkedImageSource)))
}
```

- Что делает: каждый запрос протокола идёт под меткой `protocol:images`. AsyncLocalStorage watchdog-а несёт её через
  `await`, до синхронного уменьшения картинки.
- Почему здесь: ticket просит метку обработчика в watchdog-е main; обработчик регистрируется только здесь.
- Без него: блок в 290–330 ms от холодного уменьшения картинки читается в журнале как `unknown`.
- Требование: [Что строить, пункт 3](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: само уменьшение по-прежнему синхронное в main; перенос его из main — ticket 227.

## 7. Диагностика части library: что выделяет окно и сколько памяти у процессов

Code: `test/e2e/frame-budget.spec.ts:524-537` · key lines: 525, 533, 534, 537

```ts
    if (sampling) {
      const heap = await cdp.session.send('HeapProfiler.stopSampling').then(
        ({ profile }) => profile.head as unknown as HeapNode,
        (error: unknown) => {
          console.info(`[frames] library heap: not read (${error instanceof Error ? error.message : String(error)})`)
          return null
        },
      )
      if (heap !== null) {
        writeFileSync(test.info().outputPath('renderer-library.heapprofile'), JSON.stringify({ head: heap }))
        console.info(heapLine('library', heap))
      }
    }
    console.info(memoryLine('after library', await app.evaluate(memoryInMain), pressureOnMac()))
```

- Что делает: на retry выборка аллокаций heap окна идёт всю часть `library`; после неё профиль пишется в вывод test-а,
  а крупнейшие места аллокаций печатаются строкой. До и после части test печатает свободную память машины, working
  set каждого вида процесса, JS heap main, а на macOS — swap в работе и уровень давления памяти ядра (раунд 4). Ничего
  из этого не проверка.
- Почему здесь: раунд 3 — CPU-профиль красного retry показал паузы GC и простои без кода worfy, но не назвал, что
  наполняет heap; бриф разрешил диагностику в помощниках `test/e2e/frame-budget.ts` без смены бюджетов, ожиданий и
  timeout-ов.
- Без него: следующий красный run снова покажет только паузы, без мест аллокаций и без памяти машины.
- Требование: [Итог](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#итог)
- Риски и пробелы test-ов: выборка heap видит только аллокации JS; объекты Blink (DOM, картинки) в неё не попадают.
  Выборка идёт только на retry и может сама немного нагрузить окно. Разбор строк проверен unit test-ами, запуск в
  e2e — нет.

## 8. Давление памяти машины: swap и уровень ядра

Code: `test/e2e/frame-budget.ts:711-723` · key lines: 712, 721, 722

```ts
export function pressureOnMac(platform: string = process.platform, sysctl: (name: string) => string = (name) => execFileSync('sysctl', ['-n', name], { encoding: 'utf8', timeout: ms(5_000) })): MemoryPressure | null {
  if (platform !== 'darwin') return null
  const read = (name: string): string | null => {
    try {
      return sysctl(name)
    } catch {
      return null
    }
  }
  const swap = read('vm.swapusage')
  const level = read('kern.memorystatus_vm_pressure_level')
  return { swap: swap === null ? null : parseSwapUsage(swap), level: level === null ? null : pressureLevel(level) }
}
```

- Что делает: на macOS читает swap в работе и уровень давления памяти ядра (1 normal, 2 warning, 4 critical);
  на другой системе — null, а значение, которого `sysctl` не дал, — «unknown» в строке.
- Почему здесь: раунд 4 — у машины runner-а 64.6 MB «свободно», но на macOS это считает только ничьи страницы и ещё не
  доказывает нехватку. Читает процесс test-а: он на той же машине, а функции `app.evaluate` в main нечем запустить
  `sysctl`.
- Без него: следующий красный run снова не отличит нехватку памяти от обычного состояния macOS.
- Требование: [Итог](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#итог)
- Риски и пробелы test-ов: разбор и выбор платформы проверены unit test-ами с подставным `sysctl`; настоящий `sysctl`
  runner-а запустит только e2e. Каждый вызов ждёт не дольше 5 s, умноженных на общий множитель лимитов test-ов
  (`ms`, `test/time-scale.ts`), и он вне измерения.

## 9. Часть library — только отчёт, до ticket-а 230

Code: `test/e2e/frame-budget.spec.ts:555-560` · key lines: 557, 559

```ts
    // The budget judges every part but the report-only ones (REPORT_ONLY_PARTS: `library`, by the owner's decision of
    // 2026-12-06 until worfy-polish ticket 230); their lines above still print.
    const judged = checkedParts(parts)
    for (const part of parts.filter((each) => !judged.includes(each))) console.info(`[frames] ${part.name}: report-only, not judged (worfy-polish ticket 230)`)
    const intervals = judged.flatMap((part) => part.intervals)
    const durationMs = judged.reduce((sum, part) => sum + part.durationMs, 0)
```

- Что делает: бюджет кадров судит все части, кроме `library` (`REPORT_ONLY_PARTS` в `test/e2e/frame-budget.ts`).
  Строка p95/p99/max части, строки медленных кадров и строки памяти `library` печатаются как раньше. Бюджеты, ожидания и
  timeout-ы не менялись; проверки самой Library (картинка остаётся при короткой прокрутке назад) остались.
- Почему здесь: решение владельца 2026-12-06, вариант (а). Раунд 4 (bf3d6d170) красный: max 401.9 ms, на retry
  706.9 ms; длинные кадры — в первые ~1.5 s части, без скрипта в окне и при низком CPU. Довести Library до бюджета на CI
  Mac — ticket 230.
- Без него: красный `frame-budget.spec.ts` на macos-e2e держит PR 229 и возврат 225.
- Требование: [Итог](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#итог)
- Риски и пробелы test-ов: пока ticket 230 не сделан, регресс кадров Library на CI ничего не остановит; виден только
  в строках вывода. Unit test проверяет список частей и выбор судимых; что CI станет зелёным, покажет только run PR.

## 10. Что сознательно не меняли

- Логика `KEEP_MARGIN` в `src/renderer/results/Library.tsx`: e2e проверяет, что картинка остаётся при короткой прокрутке
  назад (`data-frames-kept`). Кэш окна решает повторную установку без изменения этой логики.
- Бюджет кадров, ожидания и timeout-ы `test/e2e/frame-budget.spec.ts`.
- Код приложения в раунде 3: профиль не доказал причину пауз (см. «Итог» ticket-а).
- Раунд 4: перерисовку React Canvas под Library (остановить можно только размонтированием, а оно теряет состояние),
  `width`/`height` у картинки плитки (копия — PNG, Chromium уменьшает при декоде только JPEG), кэш копий в main
  (48 MB, 6 декодов).
- Раунд 5: `content-visibility: hidden` вида под Library из раунда 4 снят по решению владельца (а) — CI он не позеленил,
  а за Library оставлял пустое окно.

## 11. Как проверено

- До правки: 8 новых и изменённых test-ов красные в трёх файлах — exit 1. Раунд 2: test перезаписи снимка в
  `test/contract/results-list.test.ts` красный до правки `sources.ts` — exit 1.
- `node scripts/vitest-electron.mjs` по test-файлам затронутых модулей — exit 0 (раунд 4: 16 файлов, 499 test-ов;
  раунд 5 — по именам из брифа, ниже).
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0; gate fast — exit 0, `[gate] green (fast)` на раунде 2.
- Mutant-ы, все красные: копия с диска закреплена всегда; копия из commit-а не закреплена; повторный ответ копии
  из commit-а без кэша; обработчик без метки; плитка без версии; опрос без `filesMoved`; чтение из папки не запоминает
  файлы; места аллокаций без суммы; память процессов без суммы по виду; раунд 4 — swap в G без перевода в MB, давление
  читается и не на macOS; раунд 5 — `library` не в `REPORT_ONLY_PARTS`.

## Проверить себя

1. Почему копия файла с диска без `?v=` остаётся `no-store`, хотя main и так узнаёт файл по device, inode, размеру и
   времени?
   Ответ: ключ main защищает только его собственный кэш копий; окно, взявшее ответ из своего кэша, main не спрашивает,
   и только новый адрес заставит его спросить.
   Строки: `src/main/images/protocol.ts:601-603`
2. Что закрепляет байты у Result-а из commit-а, и почему окно не ставит ему `?v=`?
   Ответ: commit в адресе; файл другого commit-а — другой адрес.
   Строки: `src/renderer/project-panel/ResultPicture.tsx:74`
3. Почему метка доходит до уменьшения картинки, которое идёт после `await`?
   Ответ: `labelled` запускает обработчик в AsyncLocalStorage watchdog-а, и метка следует за задачей через `await`.
   Строки: `src/main/images/protocol.ts:633`

## 12. Что нашёл review и что осталось

> VERIFIED: narrow round 4 of PR #2751 (worfy-polish/229 with 225 back), head 70b82acb6, CI-fix round 5 by the owner's decision (а) of 2026-12-06.
>
> Round-4 delta 14911da96..70b82acb6: in test/e2e/frame-budget.ts, pressureOnMac now writes its sysctl limit as ms(5_000) from test/time-scale.ts, the multiplier that test-timeout-scale.test.ts:91 requires. The value is not raised. The delta also adds a line to «Итог» of 229 and shifts a line range in the code story.
>
> Checked in round 3 (delta bf3d6d170..14911da96, src + test + docs/features):
> - test/e2e/frame-budget.ts: `REPORT_ONLY_PARTS = {library}` and `checkedParts()`; frame-budget.spec.ts builds `intervals` and `durationMs` from the judged parts only, and `judgeFrames` gets stats from those intervals. Canvas, session-view and ticket stay judged with unchanged budgets; no timeout changed. Library still prints its p95/p99/max, slow-frame and memory lines, plus a "report-only, not judged" line.
> - test/unit/frame-budget.test.ts: tests which parts are judged; per the implementer, the mutant "library not in the set" is red.
> - Round 4 is removed exactly: `git diff 50b28be62 70b82acb6 -- src/renderer/shell docs/features/sessions.md` is empty, so the content-visibility rule and the blank window behind Library are gone.
> - Follow-up ticket 230 (fit Library in 200 ms on the CI Mac runner, then make the part a check again) is created on the branch. The library items of tickets 225 and 229 stay unticked and are written as moved to 230.
>
> Findings: none high/med.
> Proof of green: CI on the PR head (ci-ok).
>
> Review depth: medium — narrow round, delta only
> Review tokens: not measured
