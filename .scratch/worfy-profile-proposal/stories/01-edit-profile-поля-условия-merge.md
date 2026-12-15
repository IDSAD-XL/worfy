# Code story — worfy-profile-proposal 01: Edit profile получает поля условия merge, которых в нём нет

Kind: pr · Epic: worfy-profile-proposal · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Hook guard отказывает агенту в `profile-set` полей условия merge и посылает владельца «in the Edit profile form of
worfy». В форме из этих полей был только `worktree.base`: `workflow.ci_check`, `workflow.merge`, `workflow.ci`,
`workflow.ci_batch_run` и `tickets.root` владелец там не находил. Ticket 02 к тому же нужен список полей, которые агент
сможет предложить.

- Требование: [Что происходит](../issues/01-edit-profile-поля-условия-merge.md#что-происходит)

## 2. Пять полей в списке формы

Code: `src/shared/ipc/profile-edit.ts:34-42` · key lines: 37, 38, 39, 40, 41

```ts
  'workflow.finish',
  // The merge condition (worfy-profile-proposal ticket 01): the fields the Harness's guard closes to agents, so the
  // owner it sends to this form finds them here. `worktree.base`, the sixth, stands with the worktree fields.
  'workflow.merge',
  'workflow.ci',
  'workflow.ci_check',
  'workflow.ci_batch_run',
  'tickets.root',
  'review.lenses',
```

- Что делает: добавляет пять полей в `PROFILE_EDIT_FIELDS`. Main передаёт `bin/profile-set` ровно поля этого списка
  (`EDIT_ARGS` и `valueOf` в `src/main/ipc/profile-edit.ts`), поэтому новые поля сами попадают в `--read`, `--check` и
  `--set`; main не менялся.
- Почему здесь: Ticket называет `PROFILE_EDIT_FIELDS` местом правки (п. 1 «Что делаем»).
- Без него: форма не читала бы и не писала бы эти поля, даже с разделом в разметке.
- Требование: [Что делаем, п. 1](../issues/01-edit-profile-поля-условия-merge.md#что-делаем)
- Риски и пробелы test-ов: поле, пропущенное формой, уходит в `--set` как null; на поле, которое в файле есть, null его
  удаляет. Форма шлёт все поля, прочитанные `read`, так что потерь нет; contract test проверяет, что отсутствующие поля
  остаются отсутствующими.

## 3. Шесть полей, которые агент сможет предложить

Code: `src/shared/ipc/profile-edit.ts:67-74` · key lines: 73

```ts
/**
 * The fields an agent may propose a change of, for the owner to accept (worfy-profile-proposal, spec D3): the
 * merge-condition fields the Harness's guard closes to agents, without `workflow.pipeline`, which `bin/profile-set
 * --set` never writes. Never `mode`, `workflow.folder` or the Pipeline. Each is a field of PROFILE_EDIT_FIELDS, so a
 * proposal is written by the same `bin/profile-set` chain as Save of the form.
 */
export const PROFILE_PROPOSABLE_FIELDS = ['workflow.ci_check', 'workflow.merge', 'workflow.ci', 'workflow.ci_batch_run', 'worktree.base', 'tickets.root'] as const satisfies readonly ProfileEditField[]
export type ProfileProposableField = (typeof PROFILE_PROPOSABLE_FIELDS)[number]
```

- Что делает: новый экспорт со списком D3. `satisfies readonly ProfileEditField[]` не даёт typecheck-у пропустить поле,
  которого нет в форме.
- Почему здесь: spec, D3 и D4 — предложение пишется той же цепочкой `profile-set`, что Save формы, поэтому каждое
  предлагаемое поле обязано быть полем формы.
- Без него: Ticket 02 вёл бы свой список, и он мог бы разойтись с формой.
- Требование: [Что делаем, п. 2](../issues/01-edit-profile-поля-условия-merge.md#что-делаем)
- Риски и пробелы test-ов: пока список никто не читает, кроме unit test-а; его потребитель — Ticket 02.

## 4. Раздел Merge в форме

Code: `src/renderer/projects/EditProfile.tsx:422-433` · key lines: 424, 427, 431

```tsx
        )}
        {section(
          'Merge',
          <>
            {field('workflow.merge', 'Merged by')}
            {choice('workflow.ci', 'CI', ['pr', 'batch'], 'default')}
            {field('workflow.ci_check', 'CI check')}
            {field('workflow.ci_batch_run', 'Batch CI command')}
            {field('tickets.root', 'Tickets root')}
            <span style={{ ...fieldStyles.hint, gridColumn: '1 / -1' }}>{MERGE_NOTE}</span>
          </>,
        )}
```

- Что делает: раздел после Workflow с пятью полями и подсказкой «Agents cannot change these fields.». `workflow.ci` —
  выбор `pr`, `batch` или default; default отправляется как null. Остальные — текст; пустой текст — null, как у прочих
  необязательных полей.
- Почему здесь: Ticket называет раздел и его место — рядом с Workflow; `worktree.base` по Ticket-у остаётся в Worktrees.
  Подписи полей не записаны в Ticket-е; «Merge» не взята подписью поля, потому что так назван сам раздел (region).
- Без него: поля были бы в списке, но владелец не видел бы их на экране.
- Требование: [Что делаем, п. 3 и 4](../issues/01-edit-profile-поля-условия-merge.md#что-делаем)
- Риски и пробелы test-ов: проверка при наборе идёт через общий `check` формы; в unit test-е отказ на пробелы — ответ
  мока в форме, которую дал настоящий `profile-set` в contract test-е.

## 5. Запись через настоящий `profile-set`

Code: `test/contract/profile-edit.test.ts:265-284` · key lines: 272, 282, 283

```ts
  it('worfy-profile-proposal 01: workflow.ci_check is written through profile-set and bin/profile prints it; over a changed Profile nothing is written', async () => {
    const module = handlers()
    const state = await read(module)
    expect(state.values).toMatchObject({ 'workflow.ci_check': null, 'workflow.merge': null, 'workflow.ci': null, 'workflow.ci_batch_run': null, 'tickets.root': null })
    const values = { ...state.values, 'workflow.ci_check': 'ci-ok' }
    expect(await call(module, 'profileEdit.check', { root: repo, values })).toEqual([])
    expect(await call(module, 'profileEdit.write', { root: repo, values, expected: state.fingerprint })).toMatchObject({ status: 'saved', warning: null })
    expect(profileField('workflow.ci_check')).toBe('ci-ok')
    // The merge fields the form left as null stay absent.
    expect((JSON.parse(profileText()) as { workflow: Record<string, unknown> }).workflow).toEqual({ ...PROFILE.workflow, ci_check: 'ci-ok' })
    expect((JSON.parse(profileText()) as { tickets: Record<string, unknown> }).tickets).toEqual(PROFILE.tickets)

    // A conflict: the Profile changed after the read; the stale write is refused and changes nothing.
    const stale = await read(module)
    writeFileSync(profileJson, `${JSON.stringify({ ...JSON.parse(profileText()), title: 'Changed' }, null, 2)}\n`)
    const before = profileText()
    expect(await call(module, 'profileEdit.write', { root: repo, values: { ...stale.values, 'workflow.ci_check': 'checks-ok' }, expected: stale.fingerprint })).toEqual({ status: 'conflict' })
    expect(profileText()).toBe(before)
    expect(profileField('workflow.ci_check')).toBe('ci-ok')
  })
```

- Что делает: в sandbox Harness home пишет `workflow.ci_check` = `ci-ok` через handler-ы main и настоящий
  `bin/profile-set`, затем `bin/profile --field workflow.ci_check` печатает `ci-ok`; запись по устаревшему fingerprint
  — `conflict`, файл не меняется.
- Почему здесь: Ticket называет этот файл для критерия 3.
- Без него: unit test-ы с моком не поймали бы, что main не передаёт новое поле в `profile-set`.
- Требование: [Готово, когда](../issues/01-edit-profile-поля-условия-merge.md#готово-когда)
- Риски и пробелы test-ов: запись остальных четырёх полей отдельно не проверяется; все они идут тем же путём списка.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx test/contract/profile-edit.test.ts` — exit 1 до
  правки (6 новых test-ов красные), exit 0 после.
- Все test-ы модулей, которые импортируют тронутые файлы (11 файлов, 304 test-а) — exit 0.
- Mutant-ы: выбор CI без default — 2 unit test-а красные; `workflow.ci_check` вне `PROFILE_EDIT_FIELDS` — 1 unit и
  2 contract test-а красные.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0.

## Проверить себя

1. Почему для новых полей не понадобилась правка в `src/main/ipc/profile-edit.ts`?
   - Ответ: main строит аргументы `--field` и значение `--set` из `PROFILE_EDIT_FIELDS`; поле, добавленное в список,
     само уходит в `--read`, `--check` и `--set`.
   - Строки: `src/shared/ipc/profile-edit.ts:37`, `src/shared/ipc/profile-edit.ts:41`
2. Что помешает Ticket-у 02 предложить поле, которого нет в форме?
   - Ответ: `satisfies readonly ProfileEditField[]` — такой список не пройдёт typecheck. Без этого запись по Accept шла
     бы цепочкой формы, и поле вне `PROFILE_EDIT_FIELDS` не попало бы в `--set`.
   - Строки: `src/shared/ipc/profile-edit.ts:73`
3. Что уходит в Harness, если владелец выберет «default» в поле CI?
   - Ответ: `workflow.ci` = null; поле, которого в файле нет, остаётся отсутствующим, и Harness читает это как `pr`.
   - Строки: `src/renderer/projects/EditProfile.tsx:427`
