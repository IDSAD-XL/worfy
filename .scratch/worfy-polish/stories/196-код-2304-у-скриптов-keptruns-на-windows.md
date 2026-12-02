# Code story — worfy-polish 196: harness-evals-outcome: bash-скрипт подготовки на Windows кончается кодом 2304 без вывода

Kind: pr · Epic: worfy-polish · Ticket: 196 · PR: - · Language: ru

## 1. Что было не так

Три раза на runner-ах Windows один bash подготовки `keptRuns` кончался кодом 2304 без вывода, и 19 test-ов suite «the
tests-intact check» не шли. Ошибка называла только код. Причина и после этого PR не установлена: он выводит то, чего
не хватило, чтобы назвать отправителя сигнала.

- Требование: [Что строить](../issues/196-код-2304-у-скриптов-keptruns-на-windows.md#что-строить)

## 2. Код 2304 — это SIGKILL

Code: `test/contract/harness-evals-outcome.test.ts:798-803` · key lines: 799, 800, 802

```ts
function exitCodeMeaning(code: number | null, platform = process.platform): string {
  if (platform !== 'win32' || code === null) return ''
  if (code >= 0xc0000000) return ` (NT status 0x${code.toString(16)})`
  const signal = code >> 8
  return signal > 0 && signal < 65 && (code & 0xff) === 0 ? ` (0x${code.toString(16)}: ended by signal ${signal} sent through the MSYS runtime)` : ''
}
```

- Что делает: на Windows переводит код в слова. `0x900` — сигнал 9 во втором байте, как его отдаёт runtime MSYS
  Windows-родителю; от `0xc0000000` — NT status; остальные коды остаются без слов.
- Почему здесь: Ticket называет этот файл; расшифровка стоит рядом с `keptRunFailure`, который печатает код. Основание
  (`pinfo::exit` runtime-а MSYS) записано в комментарии над функцией и в «Итоге».
- Без него: по «exit code 2304» не видно, что процесс снят сигналом, а не вышел сам.
- Требование: [Что строить](../issues/196-код-2304-у-скриптов-keptruns-на-windows.md#что-строить)
- Риски и пробелы test-ов: формат кода взят из исходников msys2-runtime 3.6.5. Настоящий код от `kill -9` проверит
  только job Windows; на Mac и Linux тот же test ждёт SIGKILL.

## 3. Последние команды, не меняя вывода скрипта

Code: `test/contract/harness-evals-outcome.test.ts:812-817` · key lines: 812, 814

```ts
const BASH_ENV_SCRIPT = `if [ "\${BASH_VERSINFO[0]}" -ge 5 ] && exec {kept_run_log}>>"$KEPT_RUN_LOG"; then
  if [ -r "/proc/$$/winpid" ]; then read -r kept_run_winpid <"/proc/$$/winpid"; printf '# bash pid %s, Windows pid %s\\n' "$$" "$kept_run_winpid" >&"$kept_run_log"; fi
  BASH_XTRACEFD=$kept_run_log PS4='+ $EPOCHREALTIME $BASHPID '
  set -x
fi
`
```

- Что делает: каждый bash run-а читает это до скрипта (`BASH_ENV`) и пишет команды с временем и pid в файл run-а через
  отдельный descriptor; в Git Bash ещё свой Windows pid.
- Почему здесь: Ticket просит последнюю команду; `set -x`, а не trap DEBUG — с trap-ом `bash -c` запускает последнюю
  команду отдельным процессом вместо того, чтобы стать ею (комментарий над константой).
- Без него: не видно, на какой команде скрипт снят и какой у него был pid.
- Требование: [Что строить](../issues/196-код-2304-у-скриптов-keptruns-на-windows.md#что-строить)
- Риски и пробелы test-ов: нужен bash 5; на macOS (3.2) файл пуст, и test там проверяет только «none recorded».

## 4. Наблюдение в момент конца

Code: `test/contract/harness-evals-outcome.test.ts:866-878` · key lines: 866, 870, 873, 875, 876

```ts
      child.on('exit', (code) => {
        running.delete(which)
        if (code === 0) return
        const ended = new Date()
        const beside = running.size === 0 ? 'no other script' : `${running.size} other ${running.size === 1 ? 'script' : 'scripts'} of keptRuns (${[...running].join(', ')})`
        seen = [
          '',
          `ran ${ended.getTime() - started} ms, ended at ${ended.toISOString()}, beside ${beside}`,
          `run folder: ${run.root}`,
          lastCommands(log),
          ...(process.platform === 'win32' ? ['MSYS processes (pid, parent, group, Windows pid, command):', msysProcesses()] : []),
        ].join('\n')
      })
```

- Что делает: на событии `exit` с кодом не 0 собирает время работы и конца, соседние скрипты, папку run-а, последние
  команды, на Windows — процессы MSYS с командами.
- Почему здесь: `close` ждёт всех, кто держит вывод; отправитель к тому времени мог кончиться. Список только на Windows:
  случай был там.
- Без него: следующий случай снова назвал бы только код.
- Требование: [Что строить](../issues/196-код-2304-у-скриптов-keptruns-на-windows.md#что-строить)
- Риски и пробелы test-ов: `kill`, который уже кончился, в список не попадёт; остаются время и соседи. Разбор `/proc`
  проверен на поддельной папке, настоящий — только на Windows.

## 5. Ошибка после всех lane-ов

Code: `test/contract/harness-evals-outcome.test.ts:909-912` · key lines: 909, 911

```ts
  const lanes = await Promise.allSettled(Array.from({ length: Math.min(availableParallelism(), names.length) }, lane))
  const failures = lanes.flatMap((ended) => (ended.status === 'rejected' ? [ended.reason as Error] : []))
  if (failures.length > 1) throw new Error(failures.map((failure) => failure.message).join('\n\n'))
  if (failures.length === 1) throw failures[0]
```

- Что делает: при отказе ждёт конца остальных lane-ов и называет каждый упавший скрипт.
- Почему здесь: один снятый bash и несколько — разные причины; `Promise.all` показывал первый.
- Без него: второй отказ терялся, а `afterAll` удалял папки, в которых ещё шли скрипты других lane-ов.
- Требование: [Что строить](../issues/196-код-2304-у-скриптов-keptruns-на-windows.md#что-строить)
- Риски и пробелы test-ов: отказ приходит позже на время уже идущих скриптов; новых run-ов после отказа нет, как раньше.

## 6. Что сознательно не меняли

Timeout-ы, параллельность, повторы и набор test-ов suite. `e3-sandbox.test.ts` тоже: в трёх красных job-ах он был FLAKY
в то же время, но связь не доказана.

## 7. Как проверено

`pnpm test test/contract/harness-evals-outcome.test.ts` — exit 0 (до правки 5 новых test-ов красные, exit 1);
`pnpm typecheck` и `pnpm lint` — exit 0; gate fast — exit 0; 8 мутантов красные.

## Проверить себя

1. Почему по коду 2304 можно сказать, что bash снял не `taskkill`?
   - Ответ: `taskkill` завершает процесс через TerminateProcess с кодом 1; сигнал во втором байте кода ставит только
     runtime MSYS, когда процесс получил сигнал через `kill()`.
   - Строки: `test/contract/harness-evals-outcome.test.ts:801-802`
2. Почему наблюдение стоит на `exit`, а не на `close`?
   - Ответ: `close` ждёт каждый процесс, который держит вывод; отправитель сигнала за это время может кончиться.
   - Строки: `test/contract/harness-evals-outcome.test.ts:865-868`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Head c19019c89 (code bca0cc1b5), test-only change. One reviewer, lens tests and correctness of a test-only change. No high or med finding.
> The cause of exit code 2304 is not established; the change makes the next failure name its run time, the processes beside it, the run folder and the last commands. The reviewer confirmed the reading 2304 = SIGKILL from the sources of msys2-runtime 3.6.5, not on Windows.
> The 19 tests of the suite, the parallelism and all timeouts are as before; no retry, skip or quarantine.
>
> Noted (low): harness-evals-outcome.test.ts:909 the error comes only after every lane has ended; :820 and :875 an exception of the diagnosis would hide the original error (no real condition found on Windows); :870 the process list blocks the event loop up to its limit; :1037 and :1078 a neighbour without a limit waits for a file; :801 core-flag signals are not read; :859 one log for scaffold and agent; :828 the list limit is not pinned by a test; the Job Object line of the ticket is a little wider than the evidence.
> Not verified: Windows and the real exit code 2304, the Git Bash /proc, ci-ok at the time of the review.
>
> Review depth: medium — the ticket's line
> Review tokens: 108497
