# Code story — mutation-2026-12-13-r11 10: Cancel во время сравнения сборки с GitHub останавливает Restart

Kind: pr · Epic: mutation-2026-12-13-r11 · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

«Restart now» ставит готовую сборку через `installNow`. Он дважды ждёт: чтения окружения и ответа GitHub, впереди ли
сборка запущенного коммита. После каждого ожидания он сверяет поколение (`generation` растёт при каждом Cancel).
Прогон mutation testing удалил вторую сверку (mutant S18-M5), и все test-ы остались зелёными: test Cancel держал
только ожидание окружения, а сравнение в test-ах отвечало сразу. С таким кодом Cancel во время сравнения не
действует: worfy запускает helper и выходит.

- Требование: [Что происходит](../issues/10-cancel-во-время-сравнения-сборки-останавливает-restart.md#что-происходит)

## 2. Код, который test держит

Code: `src/main/update/restart.ts:355-364` · key lines: 361, 363

```ts
  private async installNow(flight: Flight): Promise<RestartAnswer> {
    const generation = this.generation
    const first = this.plan('install', flight.untilIdle ? 'last' : 'none')
    if ('outcome' in first) return first
    const env = await this.options.env()
    if (generation !== this.generation) return { outcome: 'cancelled' }
    const ahead = await this.aheadOfRunning(first.record)
    if (ahead !== null) return ahead
    if (generation !== this.generation) return { outcome: 'cancelled' }
    return this.launch(env, flight, first.record.sha)
```

- Что делает: после ответа GitHub снова сверяет поколение; Cancel, нажатый за время сравнения, даёт `cancelled`, и
  `launch` не зовётся.
- Почему здесь: Ticket называет `installNow` (`:355`) и сверку на `:363`; код не менялся.
- Без него: Cancel во время сравнения пропускается, helper запускается, worfy выходит.
- Требование: [Что происходит](../issues/10-cancel-во-время-сравнения-сборки-останавливает-restart.md#что-происходит)
- Риски и пробелы test-ов: ветки `aheadOfRunning`, которые откладывают сборку (`discardBuild`) или отказывают, при
  Cancel во время сравнения не проверены: они и так не запускают helper.

## 3. Test: Cancel, пока GitHub сравнивает

Code: `test/contract/update-restart.test.ts:394-413` · key lines: 396, 406, 407, 408, 409, 410, 411

```ts
  it('a cancel while GitHub compares the build with the running commit stops it', async () => {
    readyBuild()
    const compare = deferred<Awaited<ReturnType<UpdateGitHub['compare']>>>()
    let asked = false
    const { restarts: subject, quit } = restarts(new FakeIdle(true), {
      client: {
        compare: () => {
          asked = true
          return compare.promise
        },
      },
    })
    const answer = subject.restart('now')
    await vi.waitFor(() => expect(asked).toBe(true))
    expect(await subject.restart('cancel')).toEqual({ outcome: 'cancelled' })
    compare.resolve({ ok: true, value: { status: 'ahead', files: ['src/main/x.ts'], commits: [] } })
    expect(await answer).toEqual({ outcome: 'cancelled' })
    expect(spawned).toEqual([])
    expect(quit).not.toHaveBeenCalled()
  })
```

- Что делает: держит ответ GitHub в `deferred`, ждёт, пока сравнение спрошено, жмёт Cancel, отпускает ответ «ahead»
  и требует `cancelled`, ни одного запуска helper-а и ни одного `quit`.
- Почему здесь: Ticket просит test в блоке «Restart now» по образцу test-а Cancel на чтении окружения (`:382`).
- Без него: mutant S18-M5 выживает, как в прогоне.
- Требование: [Готово, когда, п. 1](../issues/10-cancel-во-время-сравнения-сборки-останавливает-restart.md#готово-когда)
- Риски и пробелы test-ов: ответ сравнения — «ahead»; иначе `aheadOfRunning` вернул бы отказ раньше второй сверки, и
  test не отличил бы mutant от верного кода.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/update-restart.test.ts` без mutant-ов — exit 0, 53 passed, 1 skipped.
- Mutant S18-M5 (вторая сверка удалена, `restart.ts:363`) — exit 1, ответ `quitting`.
- Mutant «сверка перенесена до сравнения с GitHub» — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test ждёт, пока сравнение спрошено, а не жмёт Cancel сразу?
   Ответ: иначе Cancel может прийти раньше, чем `installNow` дошёл до сравнения, и его поймает первая сверка после
   окружения; mutant второй сверки остался бы незамеченным.
   Строки: `test/contract/update-restart.test.ts:407`
2. Почему ответ сравнения — именно «ahead»?
   Ответ: при любом другом ответе `aheadOfRunning` возвращает отказ или откладывает сборку, и `installNow` выходит до
   второй сверки; только «ahead» доводит до неё.
   Строки: `src/main/update/restart.ts:362-363`
