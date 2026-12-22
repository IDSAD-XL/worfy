# Code story — worfy-polish 285: windows-e2e: предел времени у шага, и две правки строки о длинном кадре

Kind: pr · Epic: worfy-polish · Ticket: 285 · PR: - · Language: ru

## 1. Что было не так

Зависший `windows-e2e` отменялся пределом всего job-а, и шаг, который сохраняет `test-results/`, не запускался. Ещё два
пробела остались в строке о длинном кадре: время kernel не держал ни один test, а пояснение называло две причины из трёх.

- Требование: [Что происходит](../issues/285-windows-e2e-предел-шага-и-две-правки-строки-кадра.md#что-происходит)

## 2. Предел у шага, а не только у job-а

Code: `.github/workflows/ci.yml:740-745` · key lines: 744

```yaml
      # The limit of the step is the one of macos-e2e, for the same reason: a step out of time is a failed one,
      # so the step below still keeps test-results/, which a job cancelled at its 45 min does not. A green step
      # took 303-554 s and the setup of the job before it 57-117 s (104 jobs of 13 runs, 2026-12-16 to 12-22).
      - name: Run the e2e tests, one shard
        timeout-minutes: 42
        shell: pwsh
```

- Что делает: заканчивает шаг e2e на 42-й минуте; такой шаг — failed, и следующий сохраняет `test-results/`.
- Почему здесь: Ticket просит предел ниже предела job-а и выше самого долгого зелёного шага; зелёный шаг шёл не больше 554 с.
- Без него: зависший run отменяется целиком, и следов test-ов нет.
- Требование: [Готово, когда](../issues/285-windows-e2e-предел-шага-и-две-правки-строки-кадра.md#готово-когда)
- Риски и пробелы test-ов: если перестал отвечать сам runner, предел не поможет; настоящий зависший run не проверялся.

## 3. Время kernel — занятое время

Code: `test/unit/frame-budget.test.ts:664-677` · key lines: 667, 673

```ts
      it("counts a core's user, nice, kernel and interrupt time as busy, and its idle time in the total only", () => {
        const core = (times: ReturnType<typeof cpus>[number]['times']) => ({ model: 'fake', speed: 0, times })
        const read = vi.spyOn(process.getBuiltinModule('node:os'), 'cpus').mockReturnValue([
          core({ user: 1, nice: 20, sys: 300, irq: 4_000, idle: 50_000 }),
          core({ user: 2, nice: 30, sys: 400, irq: 5_000, idle: 60_000 }),
        ])
        try {
          const { electron } = fakeElectron()
          asSent(watchCpuInMain)(electron, CPU_SAMPLE_MS)
          expect(asSent(cpuInMain)(electron).samples.map((each) => each.machine)).toEqual([{ busyMs: 4_321 + 5_432, totalMs: 54_321 + 65_432, cores: 2 }])
        } finally {
          read.mockRestore()
        }
      })
```

- Что делает: подменяет `os.cpus()` двумя ядрами с разными числами и сверяет сумму занятого и всего времени.
- Почему здесь: Ticket называет этот файл; прежний test требовал только «больше нуля».
- Без него: пропавшее `times.sys` печатало бы занятые kernel-ом ядра свободными.
- Требование: [Готово, когда](../issues/285-windows-e2e-предел-шага-и-две-правки-строки-кадра.md#готово-когда)
- Риски и пробелы test-ов: подмена стоит в процессе test-а; в main приложения та же функция идёт исходным текстом.

## 4. Третья причина

Code: `test/e2e/frame-budget.ts:330-331` · key lines: 331

```ts
 * a machine near 100 % had other programs on its cores; an idle one kept the thread waiting for memory or a lock, or it
 * is a virtual machine, as the CI runner is, whose host took the core away: the share seen from inside does not show that.
```

- Что делает: говорит читателю строки, что свободная машина может значить и отнятое host-ом ядро.
- Почему здесь: две другие причины названы в этом же пояснении.
- Без него: малый процент читался бы только как ожидание памяти или lock-а.
- Требование: [Готово, когда](../issues/285-windows-e2e-предел-шага-и-две-правки-строки-кадра.md#готово-когда)
- Риски и пробелы test-ов: это пояснение, а не вывод; печатная строка по-прежнему даёт одни проценты.

## 5. Что сознательно не меняли

- Предел job-а (45 минут) и `globalTimeout` Playwright (40 минут).

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` — exit 0; `test/unit/frame-budget.test.ts --repeats 9` — exit 0.
- Mutant-ы: без `user`, `nice`, `sys`, `irq`, без занятого времени в сумме; предел убран, 45 и 30 минут — все красные.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему предел 42 минуты, если зелёный шаг идёт меньше десяти?
Ответ: Playwright сам заканчивает run на 40-й минуте и называет зависшие test-ы; предел шага нужен, когда он этого не сделал.
Строки: `.github/workflows/ci.yml:740-745`

### 2. Почему прежний test не заметил бы потери `times.sys`?
Ответ: он требовал только, чтобы занятое время было больше нуля и меньше всего; теперь суммы сверяются точно.
Строки: `test/unit/frame-budget.test.ts:664-677`
