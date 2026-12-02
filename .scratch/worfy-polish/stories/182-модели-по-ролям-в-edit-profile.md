# Code story — worfy-polish 182: Модели по ролям в Edit profile: модель и effort для implementer, reviewer, scout и verifier

Kind: pr · Epic: worfy-polish · Ticket: 182 · PR: - · Language: ru

## 1. Что было не так

Profile хранит модель и effort четырёх ролей Harness (`agents`), но в UI их писал только Eco mode, и только одним набором.
В форме «Edit profile…» этих полей не было.

- Требование: [Что происходит](../issues/182-модели-по-ролям-в-edit-profile.md#что-происходит)

## 2. Восемь отдельных полей Profile-а

Code: `src/shared/ipc/profile-edit.ts:39-41` · key lines: 41

```ts
  // Eco mode (eco-mode.ts) writes the whole of `agents`; here each value is a field of its own, so a role left as
  // it was keeps its value, and a write of either over a read made before the other's write is a conflict.
  ...AGENT_ROLES.flatMap((role) => [`agents.${role}.model`, `agents.${role}.effort`] as const),
```

- Что делает: добавляет к полям формы модель и effort каждой роли. По этому списку main читает, проверяет и пишет Profile
  через `bin/profile-set`, и по нему же считается fingerprint формы.
- Почему здесь: ticket требует, чтобы правку проверял Harness по схеме, как остальные поля формы; остальные поля стоят в
  этом списке.
- Без него: форма не прочитает и не запишет роли, а включённый при открытой форме Eco mode её Save не остановит.
- Требование: [Что строить](../issues/182-модели-по-ролям-в-edit-profile.md#что-строить)
- Риски и пробелы test-ов: явный `null`, написанный в Profile руками, Save убирает, как у остальных полей формы; test-а на
  это нет.

## 3. Раздел «Agent roles» в форме

Code: `src/renderer/projects/EditProfile.tsx:421-425` · key lines: 423, 425

```tsx
            {AGENT_ROLES.flatMap((role) => {
              const label = `${role.charAt(0).toUpperCase()}${role.slice(1)}`
              return [choice(`agents.${role}.model`, `${label} model`, AGENT_MODELS, 'default'), choice(`agents.${role}.effort`, `${label} effort`, AGENT_EFFORTS, 'default')]
            })}
            <span style={{ ...fieldStyles.hint, gridColumn: '1 / -1' }}>{AGENTS_NOTE}</span>
```

- Что делает: рисует по два списка на роль, «default» — значения нет; строка под ними говорит, что Eco mode пишет эти же
  поля.
- Почему здесь: форма названа в ticket-е; место раздела после Workflow — not recorded.
- Без него: полей нет, а о том, что Eco mode заменит или очистит значения, человек не узнает.
- Требование: [Что строить](../issues/182-модели-по-ролям-в-edit-profile.md#что-строить)
- Риски и пробелы test-ов: вид в обеих темах test-ами не проверен, это ручной пункт.

## 4. Test: форма и Eco mode не отменяют друг друга молча

Code: `test/contract/profile-edit.test.ts:242-248` · key lines: 247

```ts
    // The form was open while Eco mode was turned on: Save is refused, the eco set stays.
    const opened = await read(edit)
    const ecoOpened = await readEco()
    expect(await set(true, ecoOpened)).toMatchObject({ status: 'saved', on: true })
    const eachSonnet = roles()
    expect(await write(opened, { 'agents.scout.model': 'opus' })).toEqual({ status: 'conflict' })
    expect(roles()).toEqual(eachSonnet)
```

- Что делает: на настоящем `bin/profile-set` включает Eco mode при прочитанной форме и ждёт отказа записи; ниже в том же
  test-е — обратный случай, щелчок Eco mode после Save формы.
- Почему здесь: здесь уже есть временный Harness с настоящим `bin/profile-set`.
- Без него: вынести роли из общего fingerprint-а можно было бы незаметно.
- Требование: [Готово, когда](../issues/182-модели-по-ролям-в-edit-profile.md#готово-когда)
- Риски и пробелы test-ов: роли, сохранённые формой до чтения меню, выключение Eco mode очищает; об этом только
  предупреждает текст.

## 5. Что сознательно не меняли

Eco mode по-прежнему не хранит прежние значения ролей: так решил владелец (Q12, worfy-throughput 60). `bin/profile-set` и
схема не менялись.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx test/contract/profile-edit.test.ts` — до правки exit 1
  (6 failed), после exit 0 (51 passed).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0; 9 мутантов — все красные.

## Проверить себя

1. Почему Save формы отказан, если Eco mode включили, пока она была открыта?
   - Ответ: поля ролей входят в список полей формы, fingerprint считается по ним, и запись Eco mode его меняет.
   - Строки: `src/shared/ipc/profile-edit.ts:41`
2. Что станет с остальными ролями, если при включённом Eco mode выбрать модель одной?
   - Ответ: они останутся как были: каждая пара — отдельные поля, а не объект `agents` целиком.
   - Строки: `src/shared/ipc/profile-edit.ts:39-41`
