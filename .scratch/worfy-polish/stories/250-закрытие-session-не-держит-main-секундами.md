# Code story — worfy-polish 250: Закрытие Session не держит main секундами

Kind: pr · Epic: worfy-polish · Ticket: 250 · PR: - · Language: ru

## 1. Что было не так

В `main-thread.log` владельца `claudeHome.close` держал main 11,2 s: окно не принимало ввод. chokidar держит свой
`fs.watch` на каждую папку и каждый transcript Project-а в Claude home, а у долгой Session под `projects/` сотни папок
worktree (их оставляют Subagent-ы). На macOS закрытие handle-а папки перезапускает общий поток FSEvents со всеми
оставшимися путями, и main ждёт; `close()` chokidar закрывал все handle-ы в одном ходе event loop. Замер на
синтетической Claude home: 100 папок — блок 58 ms, 300 папок — 300–318 ms.

- Требование: [Что происходит](../issues/250-закрытие-session-не-держит-main-секундами.md#что-происходит)

## 2. closeForGood забирает handle-ы у watcher-а до его close()

Code: `src/main/chokidar-close.ts:42-57` · key lines: 46, 49, 50, 51, 54

```ts
export function closeForGood(watcher: FSWatcher): Promise<void> {
  // A watcher closed again while its handles still close (src/main/workflow/watch.ts closes a watcher it is
  // replacing, then the whole watch): the second call waits for the same handles, not for an empty list.
  const closing = inFlight.get(watcher)
  if (closing) return closing
  watcher.add = () => watcher
  // A fake watch of a test has no `_closers`.
  const held = (watcher as { _closers?: FSWatcher['_closers'] })._closers
  const closers = held ? [...held.values()].flat() : []
  held?.clear()
  const closed = watcher.close()
  watcher.on('error', () => undefined)
  const done = Promise.all([closed, closeInSlices(closers)]).then(() => undefined)
  inFlight.set(watcher, done)
  return done
}
```

- Что делает: закрыватели handle-ов берутся из `_closers` chokidar и map очищается, поэтому `close()` только
  помечает watcher закрытым и снимает слушателей — быстро. Сами handle-ы закрывает `closeInSlices`; promise
  разрешается после последнего. Повторный вызов для того же watcher-а получает тот же promise (`inFlight`, WeakMap):
  иначе он нашёл бы пустой `_closers` и разрешился раньше, чем закрыты handle-ы (находка review).
- Почему здесь: тикет называет `closeForGood` и `src/main/chokidar-close.ts`; через `closeForGood` закрываются все
  chokidar-watcher-ы приложения (так требует его заголовок и `test/unit/chokidar-close-callers.test.ts`). Почему не
  один watcher на общую папку — not recorded в тикете; из diff: правка не меняет, что и как watch-ится.
- Без него: `close()` chokidar вызывает все закрыватели подряд в одном ходе — тот самый блок.
- Требование: [Что делаем, пункт 2](../issues/250-закрытие-session-не-держит-main-секундами.md#что-делаем)
- Риски и пробелы test-ов: `_closers` — поле, которое typings chokidar 5.0.0 объявляют, а документация не называет;
  при обновлении chokidar unit test упадёт (он сам добавляет закрыватели через `_addPathCloser`).

## 3. Закрытие частями с уступкой event loop

Code: `src/main/chokidar-close.ts:60-78` · key lines: 65, 66, 73, 77

```ts
async function closeInSlices(closers: readonly unknown[]): Promise<void> {
  const waits: Promise<unknown>[] = []
  let failed: { error: unknown } | undefined
  let sliceStart = performance.now()
  for (const closer of closers) {
    if (performance.now() - sliceStart >= CLOSE_SLICE_MS) {
      await nextTurn()
      sliceStart = performance.now()
    }
    try {
      const result: unknown = (closer as () => unknown)()
      if (result instanceof Promise) waits.push(result)
    } catch (error) {
      failed ??= { error }
    }
  }
  await Promise.all(waits)
  if (failed) throw failed.error
}
```

- Что делает: закрывает handle-ы подряд, пока не прошло `CLOSE_SLICE_MS` (10 ms), потом отдаёт ход event loop
  (`setImmediate`). Закрыватель с ошибкой не останавливает остальные; первая ошибка — в конце.
- Почему здесь: тикет предлагает «пути закрываются партиями с уступкой event loop» и предел 50 ms; 10 ms — выбор
  implementer-а, запас под один медленный handle.
- Без него: блок равен сумме всех закрытий; с ошибкой посередине остальные handle-ы остались бы открыты.
- Требование: [Что делаем, пункт 2](../issues/250-закрытие-session-не-держит-main-секундами.md#что-делаем)
- Риски и пробелы test-ов: общее время закрытия не меньше прежнего (300 папок — около 290 ms), только частями. Один
  handle дольше 50 ms (fseventsd под большой нагрузкой) всё ещё даст блок — частями это не лечится.

## 4. Test: ни одного handle-а после close, повторное открытие работает

Code: `test/contract/claude-home-close.test.ts:78-90` · key lines: 80, 84, 90

```ts
    expect(await closeOnce()).toBe(true)
    // Node gives a closed handle back on a later turn of the event loop.
    await vi.waitFor(() => expect(watchHandles()).toBe(before), { timeout: ms(2000), interval: 10 })
    for (const { path } of transcripts) await append(path)
    // Longer than the debounce of a watch (150 ms) and chokidar's settle, times the run's multiplier.
    await delay(ms(500))
    expect(changed).toEqual([])
    expect(watchHandles()).toBe(before)

    await subscriptions.subscribe(window, root)
    const last = transcripts.at(-1)!
    await append(last.path)
    await vi.waitFor(() => expect(changed.flat()).toContain(last.sessionId), { timeout: ms(5000), interval: 20 })
```

- Что делает: Project с 40 папками worktree; после обработчика `claudeHome.close` число `FSEventWrap` процесса
  возвращается к исходному, запись во все transcript-ы ничего не присылает окну, повторная подписка присылает
  изменение. Второй случай открывает Project снова, пока закрытие ещё идёт.
- Почему здесь: тикет требует test, красный, если закрытие пропускает путь.
- Без него: пропущенный handle никто бы не заметил — chokidar уже закрыт и молчит, а `fs.watch` висит.
- Требование: [Готово, когда](../issues/250-закрытие-session-не-держит-main-секундами.md#готово-когда)
- Риски и пробелы test-ов: события FSEvents на Mac приходят с задержкой fseventsd; ожидание повторного изменения —
  до 5 s с множителем.

## 5. Test: event loop получает ход посреди закрытия

Code: `test/unit/chokidar-close.test.ts:78-90` · key lines: 81, 82, 87

```ts
    const { watcher, before } = await watched()
    const log: string[] = []
    const count = 12
    for (let n = 0; n < count; n++) watcher._addPathCloser(`/slow-${n}`, slowCloser(log, `close-${n}`, CLOSE_SLICE_MS / 2))
    setImmediate(() => log.push('turn'))
    await closeForGood(watcher)
    expect(log.filter((entry) => entry.startsWith('close-'))).toHaveLength(count)
    // Two closers fill a slice: the event loop gets its turn before the last of them, not after all.
    expect(log.indexOf('turn')).toBeGreaterThan(0)
    expect(log.indexOf('turn')).toBeLessThan(log.length - 1)
    expect(watcher._closers.size).toBe(0)
    await vi.waitFor(() => expect(fsWatches()).toBe(before), { timeout: ms(2000), interval: 10 })
  })
```

- Что делает: настоящему watcher-у добавлены 12 закрывателей по 5 ms; `setImmediate` должен выполниться раньше
  последнего из них. Время здесь не меряется — только порядок, поэтому test не зависит от скорости машины.
- Почему здесь: тикет называет `test/unit/chokidar-close.test.ts` среди test-ов `closeForGood`.
- Без него: только замер по запросу заметил бы, что уступка пропала.
- Требование: [Что делаем, пункт 2](../issues/250-закрытие-session-не-держит-main-секундами.md#что-делаем)
- Риски и пробелы test-ов: соседний случай проверяет, что закрыватель с ошибкой не мешает остальным.

## 6. Что сознательно не меняли

- Как watch-ится Claude home (`src/main/claude-home/registry.ts`) и обработчик `claudeHome.close`
  (`src/main/ipc/claude-home.ts`): блок целиком в `closeForGood`, и правка там лечит все watcher-ы сразу.
- Открытие watch не замерялось и не менялось.

## 7. Как проверено

- Замер `WORFY_MEASURE_CLOSE=1 node scripts/vitest-electron.mjs test/contract/claude-home-close-cost.test.ts`: до
  правки exit 1 (самый долгий блок 57,5–59,6 ms при 100 папках, 300,2–317,9 ms при 300); после — exit 0 (10,5–14,3
  и 11,4–12,0 ms).
- Mutant-ы: без уступки event loop — красные unit test и замер; пропуск одного закрывателя — красные contract test и
  unit test-ы.
- Второй одновременный вызов (правка после review): unit test «a second call while the first still closes…» без
  `inFlight` красный (закрыты 2 из 6 закрывателей), с ним — зелёный.
- 104 файла unit и contract test-ов модулей, которые вызывают `closeForGood` или импортируют `chokidar-close` — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. Gate fast не запускался: по брифу на этом Mac он зависает.

## Проверить себя

1. Почему `close()` chokidar после правки больше не держит main, хотя вызывается так же?
   Ответ: map `_closers` очищена до вызова, и `close()` закрывать уже нечего — handle-ы закрывает `closeInSlices`.
   Строки: `src/main/chokidar-close.ts:50-52`
2. Почему ответ `claudeHome.close` по-прежнему означает, что handle-ов Session не осталось?
   Ответ: promise `closeForGood` ждёт и `close()`, и `closeInSlices`, а он разрешается только после последнего
   закрывателя.
   Строки: `src/main/chokidar-close.ts:54-56`
3. Что не даёт закрывателю с ошибкой оставить остальные handle-ы открытыми?
   Ответ: каждый вызов в своём `try`, ошибка запоминается и бросается после цикла.
   Строки: `src/main/chokidar-close.ts:69-77`
