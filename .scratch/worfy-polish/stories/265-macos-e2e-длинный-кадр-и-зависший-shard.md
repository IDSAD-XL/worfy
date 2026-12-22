# Code story — worfy-polish 265: macOS e2e: кадр длиннее 200 мс при streaming (Session view и Canvas) и зависший shard

Kind: pr · Epic: worfy-polish · Ticket: 265 · PR: - · Language: ru

## 1. Что было не так

Test про кадры при streaming краснел на кадре длиннее 200 мс, каждый раз в другой части. По журналам 27 job-ов это ожидание:
в разобранном кадре главный поток renderer-а получил 12 мс CPU за 250 мс задач. Чего он ждал, журнал не говорил. Отдельно
завис shard `macos-e2e (3/3)`, и журнал не назвал бы test, даже если бы сохранился.

- Требование: [Что происходит](../issues/265-macos-e2e-длинный-кадр-и-зависший-shard.md#что-происходит)

## 2. Долгий кадр называет загрузку всей машины

Code: `test/e2e/frame-budget.ts:345-347` · key lines: 346

```ts
  const total = (after.machine?.totalMs ?? 0) - (before.machine?.totalMs ?? 0)
  const machine = after.machine === undefined || before.machine === undefined || total <= 0 ? '' : `; the whole machine ${Math.round(((after.machine.busyMs - before.machine.busyMs) / total) * 100)} % of its ${after.machine.cores} cores`
  return `cpu over the ${fixed(spanMs)} ms around it: ${shares.map((share) => `${share.name} ${share.percent} %`).join(', ')}${machine}`
```

- Что делает: рядом с долей CPU процессов worfy печатает, какая часть всех ядер была занята за то же время.
- Почему здесь: те же samples, что и у процессов приложения, есть и на первой попытке, где trace не пишется.
- Без него: малая доля приложения одинаково выглядит, когда ядра заняли другие программы и когда поток ждал память.
- Требование: [Что делаем](../issues/265-macos-e2e-длинный-кадр-и-зависший-shard.md#что-делаем)
- Риски и пробелы test-ов: строка только печатается, вердикт она не меняет; какая программа заняла ядра, не говорит.

## 3. Журнал называет test, когда он начинается

Code: `test/e2e/started-reporter.ts:11-15` · key lines: 14

```ts
  onTestBegin(test: TestCase, result: TestResult): void {
    if (!process.env.CI) return
    const file = relative(process.cwd(), test.location.file).replaceAll('\\', '/')
    process.stdout.write(`[e2e] started ${file}:${test.location.line} > ${testName(test)}${result.retry > 0 ? ` (retry #${result.retry})` : ''}\n`)
  }
```

- Что делает: в CI печатает файл, строку, имя и номер повтора до начала test-а.
- Почему здесь: list reporter вне терминала печатает test только в конце, поэтому зависший не виден.
- Без него: в журнале остановленного run-а последний назван тот test, что закончился, а не тот, что шёл.
- Требование: [Готово, когда](../issues/265-macos-e2e-длинный-кадр-и-зависший-shard.md#готово-когда)
- Риски и пробелы test-ов: если runner замёрз и не отдал журнал, строки не будет.

## 4. Зависший run кончается в своём шаге

Code: `.github/workflows/ci.yml:561-565` · key lines: 562

```yaml
      - name: Run the e2e tests, one shard
        timeout-minutes: 42
        env:
          FILES: ${{ steps.shard.outputs.files }}
        run: pnpm test:e2e $FILES
```

- Что делает: останавливает шаг через 42 минуты, раньше предела job-а в 45.
- Почему здесь: шаг, вышедший за предел, — failed, и `if: failure()` ниже сохраняет `test-results/`.
- Без него: job отменяется по своему пределу, и следующий шаг `if: failure()` не сохраняет ничего.
- Требование: [Готово, когда](../issues/265-macos-e2e-длинный-кадр-и-зависший-shard.md#готово-когда)
- Риски и пробелы test-ов: test сверяет только числа 40, 42 и 45; сам предел GitHub в этом PR не срабатывал.

## 5. Что сознательно не меняли

Потолок 200 мс, список судимых частей, число повторов. Test не внесён в quarantine: выбор описан в «Итоге» ticket-а.

## 6. Как проверено

- `node scripts/vitest-electron.mjs` на шести файлах test-ов затронутых модулей — exit 0, 517 passed.
- Новые и изменённые test-ы с `--repeats 9` — exit 0; семь временных правок кода — exit 1 каждая.
- Playwright без Electron на test-е, который висит, убит через `kill -9`: последняя строка журнала назвала этот test.

## Проверить себя

1. Приложение взяло 40 % одного ядра, а машина занята на 10 %. Что это говорит о кадре?
   - Ответ: ядра были свободны, значит поток не вытеснили: он ждал память или lock.
   - Строки: `test/e2e/frame-budget.ts:346`
2. Почему предел шага меньше предела job-а, а не равен ему?
   - Ответ: шаг должен кончиться как failed раньше, чем отменят job, иначе следующий шаг не сохранит `test-results/`.
   - Строки: `.github/workflows/ci.yml:562`
