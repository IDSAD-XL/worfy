# Code story — mutation-2026-12-13-r4 01: Предложение Schedule хранит prompt без секретов

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Инструмент Assistant-а `schedule_propose` делает карточку предложения новой Schedule, и prompt перед этим проходит
`redactSecrets`. Mutation testing показал: если убрать этот вызов, все test-ы остаются зелёными. Ответ агенту и так
очищается от секретов, а test-ы `schedule_propose` давали prompt без секретов. С таким кодом token, который агент
вставил в prompt, сохраняется в предложении, а после Accept — в Schedule, и каждый её запуск отдаёт его агенту.

- Требование: [Что происходит](../issues/01-предложение-schedule-хранит-prompt-без-секретов.md#что-происходит)

## 2. Строка, которую охраняет test

Code: `src/main/mcp/app-server.ts:800-807` · key lines: 805, 807

```ts
    schedule_propose: ({ title, why, schedule }) => {
      schedulesHere()
      ownProject(schedule.projectId, 'A Schedule is proposed only in a Project of this Machine')
      const rule = checkedRule(schedule.rule)
      refuseNoDates(rule)
      const fields = scheduleFieldsSchema.parse({ ...schedule, prompt: redactSecrets(schedule.prompt), rule, limits: schedule.limits ?? 'global', modelAlias: null })
      const draft = clean({ title, why })
      const proposal = deps.proposals.create({ title: draft.title, why: draft.why, item: null, prepare: null, schedule: { kind: 'new', fields } })
```

- Что делает: заменяет секреты в prompt на `[redacted]` до проверки полей схемой и кладёт уже очищенные поля в
  карточку через `deps.proposals.create`. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет эту строку (`:805`) как место выжившего mutant-а и `proposals.create` (`:807`) как
  место, где карточка хранится.
- Без него: token из prompt остаётся в карточке, а после Accept — в Schedule.
- Требование: [Что происходит](../issues/01-предложение-schedule-хранит-prompt-без-секретов.md#что-происходит)
- Риски и пробелы test-ов: test проверяет одну форму секрета — GitHub token; другие формы проверяют test-ы самого
  `redactSecrets`, а не этот инструмент.

## 3. Test: token в prompt не доходит до карточки

Code: `test/unit/assistant-schedule-tools.test.ts:140-149` · key lines: 143, 147, 148

```ts
  it('keeps the prompt of the card with its secrets hidden: a token the Assistant put in never reaches the proposal', async () => {
    const { call, proposals } = await world()
    // Built from parts, so this file never holds a whole token.
    const token = `ghp_${'a1B2'.repeat(9)}`
    json(await call('schedule_propose', { title: 'Daily audit', why: 'You asked for it.', schedule: { ...NEW, prompt: `Audit the modules with ${token} as the key.` } }))
    const kept = proposals.list()[0]?.schedule
    if (kept?.kind !== 'new') throw new Error('no card of a new Schedule was kept')
    expect(kept.fields.prompt).not.toContain(token)
    expect(kept.fields.prompt).toBe('Audit the modules with [redacted] as the key.')
  })
```

- Что делает: предлагает Schedule с prompt, в котором стоит строка вида GitHub token-а, и читает карточку не из ответа
  агенту, а из `proposals.list()` — из того, что хранится. Требует, чтобы token там не было, а на его месте стоял
  `[redacted]`, а остальной текст prompt остался.
- Почему здесь: Ticket просит новый test в блоке `schedule_propose` этого файла. Token собран по частям, чтобы файл
  не держал его целиком (так в Ticket-е).
- Без него: вызов `redactSecrets` можно убрать или переставить так, что spread `...schedule` затрёт очищенный prompt,
  и ни один test этого не заметит — ответ агенту всё равно очищен.
- Требование: [Готово, когда, п. 1](../issues/01-предложение-schedule-хранит-prompt-без-секретов.md#готово-когда)
- Риски и пробелы test-ов: путь после Accept (карточка → Schedule) этот test не проходит; он проверяет только то, что
  хранит карточка.

## 4. Как проверено

- Mutant «`redactSecrets(schedule.prompt)` → `schedule.prompt`»: `node scripts/vitest-electron.mjs test/unit/assistant-schedule-tools.test.ts`
  — exit 1, красный только новый test.
- Mutant «`prompt: redactSecrets(…)` перед `...schedule`»: та же команда — exit 1, тот же test красный.
- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/assistant-schedule-tools.test.ts test/unit/assistant-session.test.ts test/contract/assistant-two-machines.test.ts test/contract/worfy-app-tools.test.ts test/contract/assistant-session-claude.test.ts`
  — exit 0, 116 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test читает prompt из `proposals.list()`, а не из ответа инструмента?
   Ответ: ответ агенту и так проходит `redactSecrets` на выходе, поэтому по нему mutant не виден; хранится же то, что
   попало в `proposals.create`.
   Строки: `test/unit/assistant-schedule-tools.test.ts:145`, `src/main/mcp/app-server.ts:807`
2. Почему порядок ключей в объекте, который проверяет `scheduleFieldsSchema`, важен для безопасности?
   Ответ: `...schedule` несёт исходный prompt; очищенный prompt должен стоять после spread, иначе исходный его затрёт.
   Строки: `src/main/mcp/app-server.ts:805`
