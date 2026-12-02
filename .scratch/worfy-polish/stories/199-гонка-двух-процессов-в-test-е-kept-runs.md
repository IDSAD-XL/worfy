# Code story — worfy-polish 199: Гонка двух процессов в test-е keptRuns «says how long the failed script ran»

Kind: pr · Epic: worfy-polish · Ticket: 199 · PR: - · Language: ru

## 1. Что было не так

Test запускал `broken` и `beside` рядом и ждал в ошибке «beside 1 other script». `broken` не ждал начала `beside`: под
нагрузкой он падал раньше, чем сосед был запущен, и `keptRuns` верно писал «beside no other script».

- Требование: [Что происходит](../issues/199-гонка-двух-процессов-в-test-е-kept-runs.md#что-происходит)

## 2. Порядок задан двумя файлами

Code: `test/contract/harness-evals-outcome.test.ts:1037-1044` · key lines: 1042, 1043, 1044

```ts
    const holdFile = join(tempDir('outcome-kept-hold-'), 'hold')
    writeFileSync(holdFile, '')
    const [hold, started] = [holdFile, join(parent, 'started')].map((path) => JSON.stringify(path.split(sep).join('/')))
    // `broken` fails only once `beside` has started, and `beside` ends only once that failure is
    // recorded (worfy-polish 199). Both also end without `hold`, which goes with its folder after the test.
    const broken = `until [ -e ${started} ] || [ ! -e ${hold} ]; do sleep 0.05; done; (exit 7); exit 3`
    const beside = `: >${started}; while [ -e ${hold} ]; do sleep 0.05; done`
    const message = await failureOf(keptRuns(parent, 'true', { broken, beside }, 'Done.', () => removeTestTree(holdFile)))
```

- Что делает: `broken` падает, когда `beside` создал `started`; `beside` идёт, пока есть `hold`, а `hold` удаляется после
  записи отказа. Без `hold` кончаются оба.
- Почему здесь: Ticket называет этот файл; причина в test-е, а не в том, что записывает `keptRuns` («Итог» Ticket-а).
- Без него: запоздавший `beside` не попадает в ошибку, и test красный без дефекта.
- Требование: [Что строить](../issues/199-гонка-двух-процессов-в-test-е-kept-runs.md#что-строить)
- Риски и пробелы test-ов: `broken` и `beside` идут вместе, только когда CPU не меньше двух; соседний test «fails only
  when every lane has ended» уже требует того же. На Windows проверит job Windows.

## 3. `keptRuns` говорит, что отказ записан

Code: `test/contract/harness-evals-outcome.test.ts:871-880` · key lines: 872, 879

```ts
        const beside = running.size === 0 ? 'no other script' : `${running.size} other ${running.size === 1 ? 'script' : 'scripts'} of keptRuns (${[...running].join(', ')})`
        seen = [
          '',
          `ran ${ended.getTime() - started} ms, ended at ${ended.toISOString()}, beside ${beside}`,
          `run folder: ${run.root}`,
          lastCommands(log),
          ...(process.platform === 'win32' ? ['MSYS processes (pid, parent, group, Windows pid, command):', msysProcesses()] : []),
        ].join('\n')
        recorded(which)
      })
```

- Что делает: зовёт callback сразу после того, как соседи и команды записаны; по умолчанию он ничего не делает.
- Почему здесь: после записи соседей `beside` может кончиться, до неё нет; `exit`, а не `close` — как в
  `worfy-polish` 196.
- Без него: test снова узнавал бы о конце `broken` по pid, а это не то же, что запись отказа.
- Требование: [Готово, когда](../issues/199-гонка-двух-процессов-в-test-е-kept-runs.md#готово-когда)
- Риски и пробелы test-ов: исключение до этой строки оставит `beside` идти до конца test-а; тогда `hold` уберёт `afterEach`.

## 4. Что сознательно не меняли

Что и когда записывает `keptRuns`, timeout-ы, повторы и остальные test-ы файла.

## 5. Как проверено

`node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` — exit 0 два раза; `pnpm typecheck` и
`pnpm lint` — exit 0. Мутант «`beside` начинается на 500 ms позже»: до правки exit 1 («beside no other script»), после —
exit 0. Ещё три мутанта красные.

## Проверить себя

1. Почему `beside` ждёт удаления `hold`, а не конца процесса `broken`?
   - Ответ: конец процесса и запись отказа в Node — разные моменты; `hold` удаляет callback, который идёт после записи.
   - Строки: `test/contract/harness-evals-outcome.test.ts:1043-1044`
2. Что кончит оба скрипта, если отказ не записан?
   - Ответ: `hold` лежит во временной папке, её удаляет `afterEach`; без `hold` выходят оба цикла.
   - Строки: `test/contract/harness-evals-outcome.test.ts:1041-1043`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Head c96cc1cb2. Read by the orchestrator (one test file, about 15 lines). The cause: the test let `broken` fail before `beside` had started, and keptRuns then rightly wrote «beside no other script» (the log of the red gate: ran 41 ms; `beside` sleeps 50 ms or more). Now `broken` waits for the file `started` of `beside`, and `beside` runs while the file `hold` is there, which the new optional callback `recorded` removes as soon as the failure is recorded. Both loops also end when `hold` is gone, so no process outlives the test. No timeout raised, no retry. `recorded` defaults to nothing: no other caller changes.
>
> Not verified: Windows and bash 5 by hand (the CI jobs run the file); a machine with one lane (the neighbour test «fails only when every lane has ended» needs two as well).
>
> Review depth: low — the ticket's line
> Review tokens: not measured
