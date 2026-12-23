# Code story — worfy-polish 351: Send ответа и Submit review: настоящая причина, когда GitHub-аккаунт Project-а не прочитался

Kind: pr · Epic: worfy-polish · Ticket: 351 · PR: - · Language: ru

## 1. Что было не так

Когда `bin/profile` падал или не отвечал, Send ответа и Submit review получали `null` вместо аккаунта и считали поле
`github.account` пустым. Пользователь читал совет задать поле, которое уже задано; тот же текст уходил в Health check.

- Требование: [Что происходит](../issues/351-причина-когда-github-аккаунт-не-прочитан.md#что-происходит)

## 2. Аккаунт приходит вместе с причиной

Code: `src/main/ipc/pr-inbox.ts:98-102` · key lines: 99, 102

```ts
/** The Project's GitHub account from its Profile, or the reason for none, read again on each call. */
const readAccount = async (root: string): Promise<GithubAccount> => readGithubAccount({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined })

/** The account the PR inbox reads with; the reason for none is logged once per Project. */
const projectAccount = accountOncePerProject(readAccount)
```

- Что делает: `readAccount` отдаёт аккаунт или причину, по которой его нет. PR inbox берёт из него только аккаунт, как раньше.
- Почему здесь: ticket называет `src/main/ipc/pr-inbox.ts` и потерю причины в `accountOncePerProject`; чтение PR inbox он велит не менять.
- Без него: Send получал бы `null` без объяснения и не мог бы отличить упавший `bin/profile` от пустого поля.
- Требование: [Что делаем](../issues/351-причина-когда-github-аккаунт-не-прочитан.md#что-делаем)
- Риски и пробелы test-ов: сборка приложения проверена подменой чтения Profile-а; настоящий `bin/profile` через неё не запускался.

## 3. Пустое поле отличается от непрочитанного

Code: `src/main/workflow/profile.ts:708-711` · key lines: 708, 711

```ts
const ACCOUNT_UNSET = /^(?:the Profile has no github\.account field|github\.account is (?:null|empty)$)/u

/** Whether `reason` of readGithubAccount says that the Profile sets no account, and not that it could not be read or used. */
export const accountUnset = (reason: string): boolean => ACCOUNT_UNSET.test(reason)
```

- Что делает: узнаёт по началу причины, что Profile прочитан, а аккаунта в нём нет.
- Почему здесь: рядом с `readGithubAccount`, который пишет эти причины. Правило уже было в Health check, теперь оно одно на всех.
- Без него: ошибка `bin/profile`, в тексте которой есть слова «github.account field», снова выглядела бы пустым полем.
- Требование: [Что делаем](../issues/351-причина-когда-github-аккаунт-не-прочитан.md#что-делаем)
- Риски и пробелы test-ов: правило держится на тексте причины. Test-ы берут причины из настоящего `readGithubAccount`, поэтому смена текста их уронит.

## 4. Текст отказа

Code: `src/main/github/pr-reply-send.ts:105-108` · key lines: 106, 107

```ts
export function noAccountReason(outcome: 'Not sent' | 'Not submitted', unset: string, reason: string | null): string {
  if (reason === null || accountUnset(reason)) return unset
  return `${outcome}: the Project's GitHub account could not be read from its Profile: ${redactSecrets(reason)}. worfy never posts as the gh login of the machine`
}
```

- Что делает: для пустого поля возвращает прежний текст, иначе называет причину и убирает из неё token-ы.
- Почему здесь: `src/main/github/pr-reply-send.ts` назван в «Где в коде»; Submit review уже берёт из него общие части.
- Без него: Send и Submit составляли бы текст каждый по-своему.
- Требование: [Что делаем](../issues/351-причина-когда-github-аккаунт-не-прочитан.md#что-делаем)
- Риски и пробелы test-ов: удаление token-а проверено на выдуманном значении одного вида.

## 5. Отказ до любого вызова gh

Code: `src/main/github/pr-reply-send.ts:278-283` · key lines: 278, 280, 281, 282

```ts
    const { account, reason: missing } = await this.options.account(root)
    if (account === null) {
      const refusal = noAccountReason('Not sent', NO_ACCOUNT, missing)
      this.health.signInFailed(root, refusal)
      throw new DraftRefusal(refusal)
    }
```

- Что делает: без аккаунта отдаёт один и тот же текст в Health check и пользователю и прекращает Send. Submit review делает то же.
- Почему здесь: проверка аккаунта стояла здесь и раньше, изменился только текст.
- Без него: ответ ушёл бы от того login-а, под которым gh вошёл на машине.
- Требование: [Что делаем](../issues/351-причина-когда-github-аккаунт-не-прочитан.md#что-делаем)
- Риски и пробелы test-ов: вид отказа в окне отдельно не проверялся, renderer показывает текст main как есть.

## 6. Что сознательно не меняли

- PR inbox по-прежнему читает с аккаунтом самого gh, когда аккаунта Project-а нет, и один раз пишет причину в log.
- Когда аккаунта нет, ничего не отправляется.

## 7. Как проверено

- `test/contract/pr-inbox-send.test.ts` и `test/contract/pr-review-submit.test.ts` с `--repeats 9` — exit 0.
- 18 файлов test-ов затронутых модулей и 7 файлов, которые читают исходники, — exit 0.
- 11 mutant-ов, все красные.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run делает CI. Windows не проверялась.

## Проверить себя

### 1. Profile прочитан, а `github.account` в нём — два слова. Что скажет Send и почему не прежний текст?
Ответ: назовёт значение, которое не похоже на login. Поле задано, поэтому совет задать его был бы неверным.
Строки: `src/main/workflow/profile.ts:708-711`

### 2. Почему Send не берёт аккаунт через `accountOncePerProject`, как PR inbox?
Ответ: та функция отдаёт только аккаунт, а причину пишет в log. PR inbox этого достаточно, отказу Send нужна сама причина.
Строки: `src/main/ipc/pr-inbox.ts:98-102`
