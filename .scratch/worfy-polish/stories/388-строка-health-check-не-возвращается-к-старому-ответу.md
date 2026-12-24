# Code story — worfy-polish 388: Строка Health check не возвращается к ответу, полученному до исправления

Kind: pr · Epic: worfy-polish · Ticket: 388 · PR: - · Language: ru

## 1. Что было не так

Полная проверка читает Harness в начале, а кончается вместе с самой медленной строкой. Если Harness установился в этом промежутке, перепроверка его строки
терялась: до первой проверки она не запускалась вовсе, а при «Check again» старый ответ ложился поверх нового. Строка оставалась «Failed, 1.1.0 → 1.2.0».

- Требование: [Что происходит](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#что-происходит)

## 2. Какой из двух ответов остаётся

Code: `src/main/first-run/health-reports.ts:304-316` · key lines: 307, 308, 314

```ts
  private place(made: Stored, startedAt: number, earlier?: ReadonlySet<Answer>): Stored | null {
    const key = keyOfCheck(made.check)
    const known = this.aside.get(key) ?? this.storedAt(key)
    const newer = known !== undefined && earlier?.has(known) !== true && (this.beganAfter(known, startedAt) || (known.rechecked && known.startedAt === startedAt))
    if (!newer) {
      this.aside.delete(key)
      this.supersede(key, startedAt)
      return made
    }
    this.supersede(key, known.startedAt)
    if (known.check === null) return null
    this.aside.delete(key)
    return { ...known, check: known.check }
```

- Что делает: сравнивает время начала двух проверок одной строки и оставляет ответ начатой позже. При равном времени перепроверка побеждает полную проверку. Если перепроверка не нашла строки, строка не возвращается.
- Почему здесь: ticket называет этот файл; через `place` идут и строки `setChecks`, и строки `checkNetwork`.
- Без него: ответ, прочитанный до установки, ложится поверх проверенного после неё.
- Требование: [Что делаем](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#что-делаем)
- Риски и пробелы test-ов: время начала полной проверки называет вызывающий. Отчёт после действия First run приходит без него, и такая проверка заменяет строки, как раньше.

## 3. Перепроверка до первой проверки

Code: `src/main/first-run/health-reports.ts:240-245` · key lines: 242, 243, 244

```ts
  async recheckNow(id: CheckId, project: CheckProject | undefined, recheck: Recheck | undefined = this.rechecks.get(id)): Promise<void> {
    const key = keyOf(id, project)
    if (recheck === undefined || (this.checked !== null && this.storedAt(key) === undefined)) return
    while (this.inFlight.has(key)) await this.inFlight.get(key)
    await this.recheck(id, project, recheck, false)
  }
```

- Что делает: до первой проверки перепроверка выполняется, но с `makesRow` = `false` строки не создаёт: ответ ждёт в `aside`. После первой проверки строка, которой нет в отчёте, не проверяется.
- Почему здесь: здесь она отбрасывалась. Обещание ticket-а 172 сохранено: созданная здесь строка встала бы рядом со строкой первой проверки.
- Без него: после Update первая проверка показывает старую версию, хотя Harness уже новый.
- Требование: [Что делаем](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#что-делаем)
- Риски и пробелы test-ов: живой Update приложения не проверялся; test-ы подставляют ответ установщика и часы.

## 4. Перепроверка, которая кончилась позже полной проверки

Code: `src/main/first-run/health-reports.ts:279-297` · key lines: 283, 287, 293

```ts
    const answer = { startedAt, at: this.now(), rechecked: true }
    const ofChecks = this.checked?.find((stored) => keyOfCheck(stored.check) === key)
    const extra = this.extra.get(key)
    // A check that began after this one ended first: its answer is the newer.
    if (this.beganAfter(ofChecks ?? extra, startedAt)) return
    if (fresh === null) {
      this.extra.delete(key)
      if (ofChecks !== undefined) this.checked = (this.checked ?? []).filter((stored) => stored !== ofChecks)
      this.aside.set(key, { check: null, ...answer })
    } else if (ofChecks !== undefined) Object.assign(ofChecks, { check: fresh, ...answer })
    else if (extra !== undefined || makesRow) {
      this.extra.set(key, { check: fresh, ...answer, from: extra?.from ?? 'recheck' })
      this.aside.delete(key)
    } else {
      this.aside.set(key, { check: fresh, ...answer })
      return
    }
    this.supersede(key, startedAt)
    this.changed()
```

- Что делает: начатая раньше полной проверки, перепроверка ничего не меняет; начатая позже — заменяет строку. Для строки, которой ещё нет, ответ откладывается.
- Почему здесь: это обратный порядок тех же двух проверок; без него правило из шага 2 работало бы только в одну сторону.
- Без него: медленная перепроверка по focus окна вернула бы состояние, которое полная проверка уже увидела исправленным.
- Требование: [Что делаем](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#что-делаем)
- Риски и пробелы test-ов: перепроверка, которая кончилась ошибкой, строку не меняет, как и раньше.

## 5. Что сознательно не меняли

`src/main/ipc/first-run.ts` не назван в ticket-е, поэтому отчёт после действия First run по-прежнему приходит без времени начала. Строка «Harness
dependencies» своей перепроверки не имеет и ждёт следующей полной проверки.

- Требование: [Где в коде](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#где-в-коде)

## 6. Как проверено

`node scripts/vitest-electron.mjs test/contract/health-reports.test.ts test/contract/health-harness-row.test.ts --repeats 9` — exit 0. Без исправления
красными были test-ы обоих порядков из ticket-а. `pnpm typecheck` и `pnpm lint` — exit 0. 25 mutant-ов красные. gate fast не запускался: полный run
делает CI.

## Проверить себя

### 1. Почему сравнивается время начала проверок, а не время конца?
Ответ: полная проверка читает машину в начале, а кончается позже всех; её конец не говорит, насколько стар ответ.
Строки: `src/main/first-run/health-reports.ts:307`

### 2. Установка кончилась до первой проверки. Почему новая строка не появляется сразу?
Ответ: строки создаёт первая проверка; ответ перепроверки ждёт её, иначе строк Harness стало бы две.
Строки: `src/main/first-run/health-reports.ts:242`

### 3. Перепроверка началась раньше полной проверки, а кончилась позже. Что покажет строка?
Ответ: ответ полной проверки: она прочла машину позже.
Строки: `src/main/first-run/health-reports.ts:283`
