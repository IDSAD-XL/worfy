# Code story — worfy-polish 388: Строка Health check не возвращается к ответу, полученному до исправления

Kind: pr · Epic: worfy-polish · Ticket: 388 · PR: - · Language: ru

## 1. Что было не так

Полная проверка читает Harness в начале, а кончается вместе с самой медленной строкой. Если Harness установился в этом промежутке, перепроверка его строки
терялась: до первой проверки она не запускалась вовсе, а при «Check again» старый ответ ложился поверх нового. Строка оставалась «Failed, 1.1.0 → 1.2.0».

- Требование: [Что происходит](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#что-происходит)

## 2. Какой из двух ответов остаётся

Code: `src/main/first-run/health-reports.ts:304-319` · key lines: 307, 313, 315

```ts
  /** What is known of the row `key` from something that began after `began`. */
  private newer(key: string, began: number): Answer | undefined {
    const known = this.aside.get(key) ?? this.storedAt(key)
    return known !== undefined && known.began > began ? known : undefined
  }

  /** The row to show for `made`, the answer of a check: itself, or what is known from later on; none when that is "no such row". */
  private place(made: Stored): Stored[] {
    const key = keyOfCheck(made.check)
    const { check, began, at } = this.newer(key, made.began) ?? made
    this.supersede(key, began)
    if (check === null) return []
    this.aside.delete(key)
    // The failure of the row's last action stays until its check passes (FirstRunActions.report).
    const failed = check.status !== 'ok' && made.check.hint.startsWith(LAST_ATTEMPT_FAILED)
    return [{ check: failed ? { ...check, status: 'fail', hint: made.check.hint } : check, began, at }]
```

- Что делает: каждая проверка получает номер, когда начинается (`begin()`). Ответ с меньшим номером уступает тому, что известно с большим; строка, которой больше нет, не возвращается.
- Почему здесь: ticket называет этот файл; через `place` идут и строки `setChecks`, и строки `checkNetwork`. Номер вместо часов, потому что часы дают равное время и их можно перевести назад.
- Без него: ответ, прочитанный до установки, ложится поверх проверенного после неё.
- Требование: [Что делаем](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#что-делаем)
- Риски и пробелы test-ов: номер берёт вызывающий; возьмёт его в конце проверки — старый ответ снова победит. Обе точки в `src/main/ipc/first-run.ts` закрыты test-ами.

## 3. Перепроверка до первой проверки

Code: `src/main/first-run/health-reports.ts:246-252` · key lines: 248, 249, 250

```ts
  async recheckNow(id: CheckId, project: CheckProject | undefined, recheck: Recheck | undefined = this.rechecks.get(id)): Promise<void> {
    const key = keyOf(id, project)
    if (recheck === undefined || (this.checked !== null && this.storedAt(key) === undefined)) return
    const began = this.begin()
    while (this.inFlight.has(key)) await this.inFlight.get(key)
    await this.recheck(id, project, recheck, began, false)
  }
```

- Что делает: до первой проверки перепроверка выполняется, но строки не создаёт: ответ ждёт в `aside`. Номер берётся при вызове, до ожидания идущей перепроверки.
- Почему здесь: здесь она отбрасывалась. Обещание ticket-а 172 сохранено: созданная здесь строка встала бы рядом со строкой первой проверки.
- Без него: после Update первая проверка показывает старую версию, хотя Harness уже новый.
- Требование: [Что делаем](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#что-делаем)
- Риски и пробелы test-ов: живой Update приложения не проверялся; test-ы подставляют ответ установщика.

## 4. Отчёт после действия First run

Code: `src/main/first-run/actions.ts:186-189` · key lines: 187

```ts
      const again = result.outcome === 'confirmed' ? this.last : null
      if (again === null) checking()
      const report = again ?? (await this.report())
      return { ...result, report }
```

- Что делает: `checking()` отмечает начало проверок после действия. Подтверждённый «Sign in…» ничего не проверяет, и тогда отметки нет, а отчёт не меняется.
- Почему здесь: номер, взятый перед действием, оставил бы в строке перепроверку, сделанную во время установки, а не проверки после неё.
- Без него: Harness, установленный из version popover во время этих проверок, получает старый ответ обратно.
- Требование: [Что делаем](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#что-делаем)
- Риски и пробелы test-ов: установку подменяет stub; настоящий `HarnessInstaller` здесь не запускался.

## 5. Строки сети

Code: `src/main/first-run/health-reports.ts:216-223` · key lines: 217, 218, 222

```ts
    for (const { source, checks } of answers) {
      const older = began < source.began
      if (!older && checks !== null) source.began = began
      const placed = older ? [...this.extra.values()].filter((stored) => stored.from === source) : (checks ?? []).filter((check) => !checkedKeys.has(keyOfCheck(check))).flatMap((check) => this.place({ check, began, at }))
      for (const stored of placed) rows.set(keyOfCheck(stored.check), { ...stored, from: source })
    }
    for (const [key, stored] of this.extra) if (!rows.has(key) && (stored.from === undefined || stored.began > began)) rows.set(key, stored)
    this.extra = rows
```

- Что делает: запуск старше последнего удачного оставляет строки своего источника как есть. Запуск, кончившийся ошибкой, последним не считается.
- Почему здесь: у `checkNetwork` тот же случай, о котором спрашивает ticket: перепроверка кончается, пока запуск ещё ждёт сеть.
- Без него: «Use <login>» исправил доступ, а запуск со старта worfy, кончившись позже, вернул бы отказ.
- Требование: [Что делаем](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#что-делаем)
- Риски и пробелы test-ов: сеть подставлена; в приложении источник один, несколько проверены только test-ом.

## 6. Что сознательно не меняли

5 минут для focus окна, минута между перепроверками после сбоя и `checkedAt` считаются по часам, как раньше: они о времени, а не о порядке. Строка
«Harness dependencies» своей перепроверки не имеет и ждёт следующей полной проверки.

- Требование: [Где в коде](../issues/388-строка-health-check-не-возвращается-к-старому-ответу.md#где-в-коде)

## 7. Как проверено

`node scripts/vitest-electron.mjs test/contract/health-reports.test.ts test/contract/health-harness-row.test.ts --repeats 9` — exit 0. Без исправления
красными были test-ы обоих порядков из ticket-а. `pnpm typecheck` и `pnpm lint` — exit 0. 35 mutant-ов красные. gate fast не запускался: полный run
делает CI.

## Проверить себя

### 1. Почему сравнивается начало проверок, а не конец, и номер, а не время?
Ответ: полная проверка читает машину в начале, а кончается позже всех; её конец не говорит, насколько стар ответ. Часы дают равное время и могут пойти назад, номер только растёт.
Строки: `src/main/first-run/health-reports.ts:307`

### 2. Установка кончилась до первой проверки. Почему новая строка не появляется сразу?
Ответ: строки создаёт первая проверка; ответ перепроверки ждёт её, иначе строк Harness стало бы две.
Строки: `src/main/first-run/health-reports.ts:248`

### 3. Перепроверка началась раньше полной проверки, а кончилась позже. Что покажет строка?
Ответ: ответ полной проверки: она прочла машину позже.
Строки: `src/main/first-run/health-reports.ts:285`
