# Code story — mutation-2026-12-13-r11 11: перенос состояния в Harness home, где уже лежат файлы, не откатывается

Kind: pr · Epic: mutation-2026-12-13-r11 · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Перенос старого Harness из Claude home в Harness home переносит и состояние: папки `gate/state` и `worktree-sessions`
идут с `merge: true`, и план обещает «files already in the target stay as they are». Это обещание держит одна строка
`stateCopies` в `src/main/harness/migrate/apply.ts`: файл, который в Harness home уже есть, не попадает в список копий.
Mutant S18-M6 удаляет её — тогда шаг `state` находит файл на месте, отказывает «… appeared during the move», и весь
перенос откатывается. Test-ы переносили состояние только в пустой Harness home, и mutant выживал. Ticket — только
test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/11-перенос-состояния-в-harness-home-с-файлами-не-откатывается.md#что-происходит)

## 2. Пропуск файла, который уже есть в Harness home

Code: `src/main/harness/migrate/apply.ts:554-557` · key lines: 556

```ts
    for (const rel of filesOf(source)) {
      stateFiles.push(join(state.from, rel))
      if (state.merge && existsSync(join(harnessHome, state.to, rel))) continue
      copies.push({ from: join(source, rel), to: join(state.to, rel) })
```

- Что делает: для папки состояния с `merge: true` не ставит в копии файл, который уже лежит в Harness home; файл
  Claude home всё равно числится в `stateFiles`.
- Почему здесь: Ticket называет `stateCopies` и эту строку в разделе «Где в коде»; почему файл в цели побеждает файл
  источника — not recorded, кроме строки плана «files already in the target stay as they are».
- Без него: `moveState` встречает существующий файл и бросает ошибку; перенос отвечает `outcome: 'failed'`, `step:
  'state'` и откатывается.
- Требование: [Что происходит](../issues/11-перенос-состояния-в-harness-home-с-файлами-не-откатывается.md#что-происходит)
- Риски и пробелы test-ов: строка не меняется этим PR; её теперь держит test шага 3.

## 3. Test: Harness home с одним из файлов состояния

Code: `test/contract/harness-migrate.test.ts:589-601` · key lines: 593, 597, 598, 599, 600

```ts
  it('the state into a Harness home that already has some of its files: the move is done, a file already there stays as it is, the rest is copied', async () => {
    const targetState = join(sandbox.harnessHome, 'gate', 'state')
    const sourceState = join(sandbox.claudeHome, 'gate', 'state')
    mkdirSync(targetState, { recursive: true })
    writeFileSync(join(targetState, 'a.json'), 'old')
    writeFileSync(join(sourceState, 'a.json'), '{"from":"claude home","file":"a"}\n')
    writeFileSync(join(sourceState, 'b.json'), '{"from":"claude home","file":"b"}\n')
    const view = plan()
    const result = await applyMigration(selection(view, (id) => (id === 'state:gate-state' ? 'remove' : undefined)), applyOptions())
    expect(result).toMatchObject({ outcome: 'done' })
    expect(read(join(targetState, 'a.json'))).toBe('old')
    expect(read(join(targetState, 'b.json'))).toBe('{"from":"claude home","file":"b"}\n')
  })
```

- Что делает: кладёт в Harness home `gate/state/a.json` с текстом `old`, в Claude home — свои `a.json` и `b.json`,
  переносит с `state:gate-state` = remove и требует `done`, нетронутый `a.json` и скопированный `b.json`.
- Почему здесь: Ticket называет блок «the move» и хелперы `sandbox`, `plan`, `selection`, `applyOptions` из
  `test/contract/harness-migrate-harness.ts`.
- Без него: mutant S18-M6 выживает — ни один test не кладёт файл в Harness home до переноса.
- Требование: [Что делаем](../issues/11-перенос-состояния-в-harness-home-с-файлами-не-откатывается.md#что-делаем)
- Риски и пробелы test-ов: проверена только папка `gate/state`; `worktree-sessions` идёт по той же строке, но
  отдельного test-а не получила. Файл Claude home `a.json` после переноса не проверяется.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/contract/harness-migrate.test.ts`: с mutant-ом S18-M6 (строка `:556` удалена) —
exit 1, красный только новый test (`outcome: 'failed'`); со вторым mutant-ом (строка проверяет
`join(claudeHome, state.from, rel)`) — exit 1, `b.json` не скопирован; без mutant-ов — exit 0, 55 passed.
`pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему без пропуска падает весь перенос, а не только копия одного файла?
   Ответ: удалённая строка ставит `a.json` в копии; шаг `state` видит файл в цели, бросает ошибку, и перенос
   откатывается целиком — test видит `failed` вместо `done`.
   Строки: `src/main/harness/migrate/apply.ts:556-557`
2. Зачем в Claude home есть ещё и `b.json`, если mutant ловит уже `a.json`?
   Ответ: он ловит обратную ошибку — пропуск, который пропускает лишнее (например, проверяет не тот дом): тогда
   перенос «успешен», но файл, которого в Harness home не было, не скопирован.
   Строки: `test/contract/harness-migrate.test.ts:595-600`
