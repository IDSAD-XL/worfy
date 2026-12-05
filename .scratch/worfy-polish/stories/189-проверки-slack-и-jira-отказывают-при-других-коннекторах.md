# Code story — worfy-polish 189: Проверки Assistant для Slack и Jira отказывают, когда у пользователя есть другие коннекторы claude.ai

Kind: pr · Epic: worfy-polish · Ticket: 189 · PR: - · Language: ru

## 1. Что было не так

Проверка Slack или Jira отказывала до вызова модели, когда Claude Code показывал рядом со своим connector-ом ещё
какой-то сервер. Причина отказа шла только в console. По коду пакета SDK сервер, которого запретила policy, не показан
совсем; видны другие connector-ы тогда, когда allowlist worfy отброшен из-за managed settings администратора.

- Требование: [Что происходит](../issues/189-проверки-slack-и-jira-отказывают-при-других-коннекторах.md#что-происходит)

## 2. Остальные connector-ы выключены по имени

Code: `src/main/vendors/claude/connector-check.ts:163-164` · key lines: 163, 164

```ts
const deniedNames = (names: readonly string[], own: string): { serverName: string }[] =>
  names.filter((name) => name !== own && name !== '' && name.trim() === name).map((serverName) => ({ serverName }))
```

- Что делает: делает из имён записи `deniedMcpServers`; своё имя и имя, которое Claude Code не берёт, выпадают.
- Почему здесь: Ticket называет опции Session этого файла; `sdk.d.ts` говорит, что denylist складывается из всех
  источников настроек и сильнее allowlist-а, а `managedSettings` при managed settings администратора отбрасывается.
- Без него: запрет своего имени выключил бы сам проверяемый connector; имя неверной формы попало бы в настройки.
- Требование: [Что строить](../issues/189-проверки-slack-и-jira-отказывают-при-других-коннекторах.md#что-строить)
- Риски и пробелы test-ов: настоящий Claude Code не запускался; fake следует документации типов, а не прогону.

## 3. Имена берутся из того же списка, где найден свой connector

Code: `src/main/assistant/sources/connector-check.ts:105-106` · key lines: 105

```ts
    const others = listed.filter((each) => each !== connector).map((each) => each.name)
    const end = await deps.ask({ connector, others, readTools, outputSchema: sourceAnswerJsonSchema() }, messageOf(recipe, since ?? now - FIRST_CHECK_LOOKBACK_MS, now, projects))
```

- Что делает: всё, что Claude Code перечислил из connector-ов claude.ai, кроме своего, уходит в вызов как выключенное.
- Почему здесь: Ticket называет этот файл; список уже прочитан без вызова модели.
- Без него: denylist пуст, и при отброшенном allowlist-е стартуют все connector-ы.
- Требование: [Что строить](../issues/189-проверки-slack-и-jira-отказывают-при-других-коннекторах.md#что-строить)
- Риски и пробелы test-ов: connector, добавленный между списком и вызовом, не выключен; проверка тогда отказывает, на это
  есть test.

## 4. Отказ строгий, причина без чужих имён

Code: `src/main/vendors/claude/connector-check.ts:281-285` · key lines: 284, 285

```ts
  const own = servers.find((server) => server.name === spec.connector.name)
  if (own === undefined) return { reason: `Claude Code did not start ${spec.connector.name}` }
  if (own.status !== 'connected') return { reason: `${spec.connector.name} is ${statusText(own.status)}` }
  const others = servers.filter((server) => server !== own && server.status !== 'disabled' && server.status !== 'failed').map((server) => statusText(server.status))
  if (others.length > 0) return { reason: `Claude Code started ${others.length === 1 ? 'another server' : `${others.length} other servers`} (${[...new Set(others)].join(', ')}) next to ${spec.connector.name}` }
```

- Что делает: любой чужой сервер не `disabled` и не `failed` — отказ; в причине его статус и число, не имя.
- Почему здесь: Ticket запрещает ослаблять изоляцию и просит причину без имён других connector-ов.
- Без него: `pending` или неизвестный статус прошёл бы, а имя connector-а попало бы в файл отметок и на экран.
- Требование: [Что строить](../issues/189-проверки-slack-и-jira-отказывают-при-других-коннекторах.md#что-строить)
- Риски и пробелы test-ов: свой connector в `pending` (список tools из кэша Claude Code) по-прежнему отказывает.

## 5. Что из ошибки можно сохранить

Code: `src/main/assistant/schedule/scheduler.ts:107-115` · key lines: 107, 110

```ts
export class CheckFailure extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message)
    this.name = 'CheckFailure'
  }
}
```

- Что делает: отделяет причину, которую можно показать, от текста ошибки.
- Почему здесь: Ticket просит хранить причину рядом с отметкой проверки, а отметки пишет этот файл.
- Без него: текст ошибки Claude Code с именами connector-ов лёг бы в `assistant-check-marks.json`.
- Требование: [Что строить](../issues/189-проверки-slack-и-jira-отказывают-при-других-коннекторах.md#что-строить)
- Риски и пробелы test-ов: любая другая ошибка видна в Settings без подробностей.

## 6. Причина живёт вместе со счётчиком

Code: `src/main/assistant/schedule/scheduler.ts:356-363` · key lines: 362, 363

```ts
    const end = (succeeded: boolean, coveredUntil?: number, reason?: string): void => {
      if (ended) return
      ended = true
      this.clearTimer(limit)
      const failures = this.readMarks()[kind]?.failures ?? 0
      // A run that covered only part of its time moves `since` that far, never past its own start.
      if (succeeded) this.mark(kind, { succeededAt: coveredUntil === undefined ? now : Math.min(now, coveredUntil), failures: undefined, reason: undefined })
      else if (BACKOFF_KINDS.includes(kind)) this.mark(kind, { failures: failures + 1, reason: reason?.slice(0, CHECK_REASON_MAX) })
```

- Что делает: неудача пишет причину вместе с `failures`, успех стирает обе.
- Почему здесь: Ticket просит причину последней неудачной проверки рядом с отметкой.
- Без него: после успеха в файле осталась бы старая причина.
- Требование: [Что строить](../issues/189-проверки-slack-и-jira-отказывают-при-других-коннекторах.md#что-строить)
- Риски и пробелы test-ов: у проверки CI основной ветки счётчика нет, поэтому нет и причины.

## 7. Строка в Settings

Code: `src/renderer/settings/AssistantSection.tsx:155-160` · key lines: 156, 158

```tsx
            {failureLine(check)}
            {check.reason === null ? null : (
              <span className="w-asst-set__reason" data-testid={`settings-assistant-failure-reason-${kind}`}>
                Last failure: {check.reason}
              </span>
            )}
```

- Что делает: под строкой «N failures in a row» пишет «Last failure: …», когда причина известна.
- Почему здесь: Ticket называет экран Settings → Assistant → Checks и место под этой строкой.
- Без него: пользователь видит только число неудач.
- Требование: [Что строить](../issues/189-проверки-slack-и-jira-отказывают-при-других-коннекторах.md#что-строить)
- Риски и пробелы test-ов: вид в обеих темах не снят.

## 8. Как проверено

Contract test с четырьмя connector-ами был красным до правки (exit 1), после — exit 0. 40 файлов модуля, 663 test-а —
exit 0; `pnpm typecheck` и `pnpm lint` — exit 0; 12 мутантов красные.

## Проверить себя

1. Почему одного allowlist-а с адресом мало?
   - Ответ: При managed settings администратора Claude Code отбрасывает `managedSettings` целиком, а denylist из `settings` складывается из всех источников.
   - Строки: `src/main/vendors/claude/connector-check.ts:190-191`
2. Что будет, если connector появился в claude.ai между списком и вызовом?
   - Ответ: Он не выключен, его статус не `disabled` и не `failed`, и проверка отказывает до сообщения; модель не вызвана.
   - Строки: `src/main/vendors/claude/connector-check.ts:284-285`
3. Какая причина сохранится, если Claude Code упал с текстом, где есть имя connector-а?
   - Ответ: Общая строка без текста: причину несёт только `CheckFailure`, текст идёт в console.
   - Строки: `src/main/assistant/schedule/scheduler.ts:107-115`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Head 6e38ad1a8. Round 1 (e6285bb20): correctness and isolation VERIFIED; tests REJECTED for two meds, both test gaps (a second connector of the same recipe left out of the denylist; a second server with the own name). Round 2 (narrow, the delta, the tests lens): VERIFIED; 7 of 7 mutants red, 132 tests of the seven files green.
>
> Isolation is as strict as before: a server of another status than disabled or failed refuses before the model; the own name is never denied; an unreadable list refuses. The saved reason holds no name of another connector and no text of the source, at most 300 characters.
>
> Known limits, named in the ticket: a connector the user hides in their own settings and servers of the user's Claude Code config are not in the denylist, so with managed settings of an administrator the check refuses (the safe way).
> Not verified: a live Claude Code with managed settings (the manual item is the owner's); both themes.
>
> Review depth: medium — the ticket's line
> Review tokens: 304031 of both rounds as reported (cumulative)
