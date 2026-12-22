# Code story — worfy-polish 259: Ответ gate-а в приложении по тем же правилам, что `bin/verify`, и fingerprint в конце run-а

Kind: pr · Epic: worfy-polish · Ticket: 259 · PR: - · Language: ru

## 1. Что было не так

Приложение показывало green из verdict-а и после правки без commit-а, и во время нового run-а, а `bin/verify` в том же
worktree отвечал `stale` или `interrupted`. Gate же брал fingerprint один раз, в начале, и файл, изменённый во время run-а и
возвращённый назад, оставлял green о содержимом, которого test-ы не видели.

- Требование: [Что происходит](../issues/259-ответ-gate-а-в-приложении-по-правилам-bin-verify.md#что-происходит)

## 2. Gate сверяет worktree в конце run-а

Code: `harness/hooks/gate.mjs:301-316` · key lines: 306, 307, 310

```js
async function settle(exit) {
    head = gitText("rev-parse", "-q", "--verify", "HEAD") || null
    if (tree !== null) {
        // Both: the fingerprint tells a change that is still there, the time of the last write one
        // that was undone before the run ended.
        const same = treeFingerprint(repo) === tree
        const written = firstWritten(repo, stamps)
        if (!same || written !== null) {
            tree = null
            disturbed = `the worktree changed during the run${written === null ? "" : `: ${written}`}`
        }
    }
    await stopIfTold()
    outcomeCode = exit
    settled = true
}
```

- Что делает: считает fingerprint второй раз и ищет файл, записанный во время run-а. Нашлось одно из двух — `tree` пуст, а
  причина уходит в verdict.
- Почему здесь: Ticket просит второй fingerprint перед записью verdict-а. По комментарию над
  `settle` всё, что нужно от git, читается в нём: после него дочерние процессы не стартуют.
- Без него: verdict остаётся current о содержимом, которого скрипты могли не видеть.
- Требование: [Что делаем](../issues/259-ответ-gate-а-в-приложении-по-правилам-bin-verify.md#что-делаем)
- Риски и пробелы test-ов: файл, созданный и удалённый во время run-а, следа не оставляет и не считается.

## 3. Время записи и изменения, а не только содержимое

Code: `harness/hooks/gate-paths.mjs:152-159` · key lines: 155

```js
function writeStamp(file) {
    try {
        const info = fs.lstatSync(file, { bigint: true })
        return info.isDirectory() ? "" : `${info.size} ${info.mtimeNs} ${info.ctimeNs}`
    } catch {
        return ""
    }
}
```

- Что делает: размер, mtime (последняя запись) и ctime (последнее изменение) файла; у папки — пусто.
- Почему здесь: файл, возвращённый до конца run-а, даёт два равных fingerprint-а, а Ticket требует `stale` и для него.
  ctime добавлен после review: `cp -p` и `mv` копии поверх файла возвращают и mtime.
- Без него: файл, изменённый и возвращённый внутри run-а, оставляет green.
- Требование: [Готово, когда](../issues/259-ответ-gate-а-в-приложении-по-правилам-bin-verify.md#готово-когда)
- Риски и пробелы test-ов: запись того же содержимого или смена прав скриптом проверки неотличима от правки с
  возвратом. Такой проект не получит current verdict, пока скрипт это делает; причина называет файл.

## 4. Такой run не попадает в кэш green

Code: `harness/hooks/gate.mjs:1260-1260` · key lines: 1260

```js
    if (disturbed !== null) greens.length = 0
```

- Что делает: выбрасывает записи кэша всего run-а.
- Почему здесь: Ticket кэш не называет. Без этой строки следующий run отвечал из кэша green с `current: true`, это показал
  test до правки.
- Без него: достаточно запустить gate второй раз, чтобы обойти проверку из шага 2.
- Требование: [Что происходит](../issues/259-ответ-gate-а-в-приложении-по-правилам-bin-verify.md#что-происходит)
- Риски и пробелы test-ов: теряются и записи packages, которых изменение не касалось.

## 5. Приложение: green только current

Code: `src/main/gate/state.ts:219-228` · key lines: 220, 227

```ts
async function greenIsCurrent(verdict: GateVerdictFile, startedFile: string, worktree: string, head: string | null | undefined): Promise<boolean> {
  if (!head || (verdict.head !== null && verdict.head !== head) || !verdict.run || !verdict.tree) return false
  let started: unknown
  try {
    started = JSON.parse(await readFile(startedFile, 'utf8'))
  } catch {
    return false
  }
  return isRecord(started) && started.run === verdict.run && (await treeFingerprint(worktree, head)) === verdict.tree
}
```

- Что делает: сверяет HEAD, наличие `run` и `tree`, start marker и последним — fingerprint.
- Почему здесь: Ticket называет `src/main/gate/state.ts`. Порядок от дешёвого к дорогому: git стартует, только если всё
  остальное сошлось.
- Без него: Node и Ticket показывают green, когда `bin/verify` его не даёт.
- Требование: [Что делаем](../issues/259-ответ-gate-а-в-приложении-по-правилам-bin-verify.md#что-делаем)
- Риски и пробелы test-ов: правка между чтением и показом видна только на следующем чтении.

## 6. Fingerprint без ожидания в main

Code: `src/main/gate/fingerprint.ts:41-44` · key lines: 42

```ts
    await Promise.all([
      gitOutput(worktree, ['diff', '--binary', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', 'HEAD', '--'], (chunk) => hash.update(chunk)),
      gitOutput(worktree, ['ls-files', '--others', '--exclude-standard', '-z'], (chunk) => names.push(chunk)),
    ])
```

- Что делает: `git diff` и `git ls-files` идут одновременно, вывод diff-а попадает в hash по частям.
- Почему здесь: Ticket требует асинхронный git. `treeFingerprint` в Harness ждёт git, поэтому расчёт повторён, а не вынесен
  в общий модуль.
- Без него: main process стоит, пока git читает каждый worktree.
- Требование: [Что делаем](../issues/259-ответ-gate-а-в-приложении-по-правилам-bin-verify.md#что-делаем)
- Риски и пробелы test-ов: git, который идёт дольше 10 секунд, прерывается, и чип показывает «no data»; test-а на
  это нет. `--no-renames` стоит и в расчёте Harness: иначе `diff.renames=copies` давал ложное «no data».

## 7. Старая строка transcript-а не заменяет отвергнутый verdict

Code: `src/main/gate/state.ts:643-646` · key lines: 643

```ts
      if (sighting?.outcome === 'green' && (names.has(verdictFileName(tag)) || names.has(startedFileName(tag)))) {
        result.push({ ...worktree, gate: { outcome: 'none', source: 'file', at: null } })
        continue
      }
```

- Что делает: строка `[gate] green` не считается, если gate оставил verdict или start marker.
- Почему здесь: Ticket запрещает заменять отвергнутый verdict старым green из transcript-а.
- Без него: прерванный run, удаливший verdict, снова показывал бы green прошлого run-а.
- Требование: [Что делаем](../issues/259-ответ-gate-а-в-приложении-по-правилам-bin-verify.md#что-делаем)
- Риски и пробелы test-ов: для gate-а старше этих файлов green из transcript-а по-прежнему считается.

## 8. Одно правило держит contract test

Code: `test/contract/gate-verify-agreement.test.ts:68-73` · key lines: 72

```ts
async function both(): Promise<{ verify: string; app: boolean }> {
  const run = spawnSync(scriptNode(), [join(HARNESS, 'bin', 'verify'), '--json', '-C', repo], { env, encoding: 'utf8' })
  const { outcome, current } = JSON.parse(run.stdout) as { outcome: string; current: boolean }
  const [worktree] = await new GateReader({ home }).read(repo, await listWorktrees(repo))
  return { verify: current ? `${outcome}, current` : outcome, app: worktree!.gate.outcome === 'green' }
}
```

- Что делает: спрашивает `bin/verify` и приложение об одном worktree после настоящего run-а gate-а.
- Почему здесь: Ticket даёт выбор между общим модулем и contract test-ом.
- Без него: два расчёта fingerprint-а разойдутся незаметно.
- Требование: [Что делаем](../issues/259-ответ-gate-а-в-приложении-по-правилам-bin-verify.md#что-делаем)
- Риски и пробелы test-ов: symlink на Windows не проверяется.

## 9. Что сознательно не меняли

`harness/bin/verify`: его правило осталось образцом, а файл дальше меняет Ticket 258. Red и unverified показываются без
fingerprint-а, как решено в Ticket-е.

## 10. Как проверено

- `bash harness/hooks/tests/gate-verdict.test.sh` — exit 0; до правки — exit 1, 7 FAIL.
- `node scripts/vitest-electron.mjs test/unit/gate-state.test.ts test/contract/gate-verify-agreement.test.ts --repeats 9` —
  exit 0.
- `bash harness/bin/tests/plugin-neutral.test.sh` и `bash harness/bin/tests/verify.test.sh` — exit 0.
- Mutant-ы — у каждого exit 1: второй fingerprint, время файлов, ctime, `--others`, кэш, `tree`, `run`, transcript, start
  marker без verdict-а, запись `.git/index`, `--no-ext-diff`, `--no-textconv`, `--no-renames`, `readEnv`.

## Проверить себя

1. Почему второго fingerprint-а не хватило для файла, который вернули до конца run-а?
   - Ответ: содержимое в начале и в конце одинаковое, поэтому fingerprint-ы равны; отличается только время файла.
   - Строки: `harness/hooks/gate.mjs:306-308`
2. Когда приложение запускает git ради verdict-а?
   - Ответ: только для green, у которого сошлись HEAD и `run` start marker-а.
   - Строки: `src/main/gate/state.ts:220-227`
