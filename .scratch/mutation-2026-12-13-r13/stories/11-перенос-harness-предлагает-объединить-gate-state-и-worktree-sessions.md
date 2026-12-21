# Code story — mutation-2026-12-13-r13 11: перенос Harness предлагает объединить `gate/state` и `worktree-sessions`, которые уже есть в Harness home

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а S21-M3: в `buildPlan` (`src/main/harness/migrate/plan.ts`) из
`const taken = !state.merge && existsSync(…)` удалено `!state.merge &&`. Тогда строки Gate markers (`gate/state`) и
worktree locks (`worktree-sessions`), чья папка уже есть в Harness home, предлагают только Keep, и эти файлы остаются
в `~/.claude`. Test-ы плана строили его только для пустого Harness home, поэтому mutant выживал. Ticket — только
test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/11-перенос-harness-предлагает-объединить-gate-state-и-worktree-sessions.md#что-происходит)

## 2. Цели уже есть в Harness home

Code: `test/contract/harness-migrate.test.ts:320-325` · key lines: 321, 322, 325

```ts
    for (const rel of [join('gate', 'state'), 'worktree-sessions']) {
      expect(existsSync(join(sandbox.claudeHome, rel)), rel).toBe(true)
      mkdirSync(join(sandbox.harnessHome, rel), { recursive: true })
    }
    // The registry does not merge: one already in the Harness home leaves the old one in ~/.claude.
    writeFileSync(join(sandbox.harnessHome, 'gate', 'config.json'), '{}\n')
```

- Что делает: убеждается, что в Claude home sandbox-а есть обе папки состояния, и создаёт такие же в Harness home;
  рядом кладёт Gate registry `gate/config.json`, который при переносе не объединяется.
- Почему здесь: Ticket называет этот файл и блок «the plan of the form», sandbox и `plan()` — из
  `test/contract/harness-migrate-harness.ts`.
- Без него: план строится для пустого Harness home, и ветка `taken` для папок с `merge: true` не проверяется ничем.
- Требование: [Что делаем, п. 1](../issues/11-перенос-harness-предлагает-объединить-gate-state-и-worktree-sessions.md#что-делаем)
- Риски и пробелы test-ов: папки в Harness home пустые; совпадение отдельных файлов внутри них (что «stay as they
  are» при самом переносе) здесь не проверяется — это дело блока «the move».

## 3. Строки состояния: объединяемые — Remove, registry — только Keep

Code: `test/contract/harness-migrate.test.ts:327-335` · key lines: 330, 332, 334, 335

```ts
    const view = plan()
    const state = (id: string) => view.rows.find((row) => row.id === id)
    for (const id of ['state:gate-state', 'state:worktree-sessions']) {
      expect(state(id)?.choices, id).toEqual(['remove', 'keep'])
      expect(state(id)?.defaultChoice, id).toBe('remove')
      expect(state(id)?.note, id).toBe('files already in the target stay as they are')
    }
    expect(state('state:gate-config')?.choices).toEqual(['keep'])
    expect(state('state:gate-config')?.note).toBe(`${shown(join(sandbox.harnessHome, 'gate', 'config.json'))} is already there`)
```

- Что делает: строит план и ждёт, что строки Gate markers и worktree locks предлагают Remove (по умолчанию) с note
  про объединение, а строка Gate registry — только Keep с note «… is already there».
- Почему здесь: Ticket, п. 2–3, задаёт ожидаемые `choices` и note. Проверка registry добавлена как контроль: она
  держит обратную сторону того же условия `taken`.
- Без него: с S21-M3 обе строки — `['keep']`, и форма оставляет Gate markers и worktree locks в `~/.claude`; без
  `existsSync` в `taken` registry, который уже есть в Harness home, снова предлагал бы Remove.
- Требование: [Что делаем, п. 2–3](../issues/11-перенос-harness-предлагает-объединить-gate-state-и-worktree-sessions.md#что-делаем)
- Риски и пробелы test-ов: сам перенос при такой форме (Remove на этих строках) здесь не выполняется.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/contract/harness-migrate.test.ts -t "Gate markers and worktree locks"`: с
mutant-ом S21-M3 — exit 1 (`choices` `['keep']`); с note `state.merge ? … : null`, заменённой на `null`, — exit 1;
с `taken`, всегда `false`, — exit 1. Без mutant-ов весь файл — exit 0, 56 из 56. `pnpm typecheck`, `pnpm lint` —
exit 0.

## Проверить себя

1. Почему папка `gate/state`, которая уже есть в Harness home, не делает строку только Keep, а `gate/config.json` делает?
   Ответ: папки состояния объединяются (`merge: true`), и файлы, которые уже есть в цели, остаются как есть; registry
   не объединяется, перенос затёр бы его, поэтому строка только Keep.
   Строки: `test/contract/harness-migrate.test.ts:330-335`
2. Зачем test кладёт `gate/config.json` в Harness home, если ticket про две другие строки?
   Ответ: так test ловит и обратную ошибку условия `taken` — потерю проверки «цель уже есть» для registry, — а не
   только S21-M3.
   Строки: `test/contract/harness-migrate.test.ts:325-335`
