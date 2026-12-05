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

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Head ff060bbea. Two reviewers: correctness; tests with boundaries; both VERIFIED. Checked on the real bin/profile-set: unknown roles and keys stay, a refusal leaves the file as it was, Eco mode and the form over each other answer conflict in both orders. 154 tests of the touched files green.
>
> Noted (low, no ticket): a role's value outside the schema written by hand refuses a Save of another field (as the other fields of the form do); after a Save of a role the next click of Eco mode says the Profile changed "outside worfy"; the tests list the four roles by hand and do not check the disabled state of the lists; harness/profiles/README.md:195,233 are out of date.
> Not verified: the look in both themes (the manual item is the owner's).
>
> Review depth: medium — the ticket's line
> Review tokens: 323304

Code: `harness/profiles/README.md:195-195` · key lines: 195

```md
| `workflow.pipeline` | `[{kind, name?, label?, stuck_after?, environment?}]` \| null | the Pipeline: the Stages a ticket goes through, in order, from a fixed catalogue of kinds, each with its predicate in code, not in the profile: `queued`, `implementing`, `ci`, `agent-review`, `human-review`, `check`, `release`, `gate-merge`, `awaiting-merge`, `deploy`, `closing`, `done`. `release` — for a ticket over several repositories: the ticket stands on it while any of its `Release:` lines is not met (`tag` — the tag is in the remote of the library's repository, `git ls-remote --tags`; `package` — `npm view <name>@<version> version` in the consumer's checkout, with its registry settings, prints the version); the library's repository does not wait for its own release, the consumer's CI is not judged until the release, a registry or remote that does not answer is "release not checked", never released; a ticket without `Release:` lines passes it at once; the team makes the release, so it counts as stuck after 24 h unless `stuck_after` says otherwise. `name` — `check` only, and required there: the agent's mark `check/<name>` the Stage waits for (lower case letters, digits, dashes); `label` — the Stage's name on the board; `stuck_after` — `"<number>h"` or `"<number>m"`, how long a ticket may stay on the Stage before it counts as stuck; `environment` — `deploy` only: the GitHub Deployment environment, without it the Stage waits for the commit status `deploy`. Rules: `queued` first, `done` last, each kind once (`check` once per `name`), `gate-merge` and `awaiting-merge` not together; any other field or value — exit 1 with the reason. Absent or `null` — the default Pipeline `queued, implementing, ci, agent-review, gate-merge, closing, done`; either way `bin/profile` resolves it into `_resolved.pipeline`. The profile picks no expressions or scripts of its own: a new kind is a change of the code that reads the Pipeline. Written by `bin/profile-set`; an editor or any caller writes the Pipeline through it. It checks the value with the same rules (`lib/pipeline.cjs`), writes only while the file still has the Pipeline the caller read (`--expect <fingerprint>` from `--read`), `--reset` removes the field, writers of one profile take turns under a lock, and the change is committed in the git repository of the Harness home. `profile-set` writes this field and, with `--field`, `workflow.agents` and `agents`; nothing else of the profile | profile (`_resolved.pipeline`), a board of the Stages, `profile-set` |
```
