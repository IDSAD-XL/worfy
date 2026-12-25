# Code story — worfy-polish 460: Правильный аккаунт GitHub и Codex, правильная папка Claude Code

Kind: pr · Epic: worfy-polish · Ticket: 460 · PR: - · Language: ru

## 1. Что было не так

Profile, который не прочитался, выглядел как Profile без аккаунта GitHub. Probe «Team reviewer» шёл от аккаунта самого gh, Session Codex молча оставалась без токена, а Run history молча не считала вердикты. Второй дефект — поиск текста Wave в двух папках Claude Code: каждый проход стирал найденное в другой папке.

- Требование: [Что происходит и что делаем](../issues/460-the-right-account-and-the-right-folder.md#что-происходит-и-что-делаем)

## 2. Одна причина для всех

Code: `src/main/workflow/profile.ts:741-752` · key lines: 743, 752

```ts
export function accountForGh(read: GithubAccount): string | null {
  const unread = accountUnreadReason(read)
  if (unread !== null) throw new AccountUnreadError(unread)
  return read.account
}

/** What accountForGh throws: the Profile is to be repaired, and a sign-in of gh does not help. */
export class AccountUnreadError extends Error {}

/** Why the Project's account could not be read from its Profile, in words for a person; null when the Profile was read, or there is none. */
export const accountUnreadReason = ({ reason, unread }: GithubAccount): string | null =>
  unread === true ? `the Project's GitHub account could not be read from its Profile: ${redactSecrets(reason ?? 'no reason given')}` : null
```

- Что делает: отличает «не прочитался» от «аккаунта нет». Первое — ошибка с причиной, второе — `null`, и gh идёт своим аккаунтом, как раньше. По классу ошибки Session Codex выбирает совет в Health check: починить Profile, а не войти в gh.
- Почему здесь: `accountForGh` — образец из 429, ticket просит сделать так же. Текст вынесен отдельно, потому что Run history показывает причину, а не падает.
- Без него: у каждого места был бы свой текст или молчание.
- Требование: [Что происходит и что делаем](../issues/460-the-right-account-and-the-right-folder.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Harness без registry считается Project-ом без Profile, это правило из 429 не менялось.

## 3. Probe не идёт от чужого аккаунта

Code: `src/main/ipc/projects.ts:198-203` · key lines: 200

```ts
async function reviewGhEnv(root: string): Promise<Record<string, string>> {
  const env = await harnessScriptEnv()
  const account = async (folder: string): Promise<string | null> => accountForGh(await readGithubAccount({ root: folder, claudeHome: claudeHome(), env, log: () => undefined }))
  const token = await accountAuth({ account, run: ghRunner(appGh()) })(root)
  return token.GH_TOKEN === undefined ? {} : { GH_TOKEN: token.GH_TOKEN }
}
```

- Что делает: бросает ошибку до запуска probe. Предложения нет, причина стоит только в log.
- Почему здесь: место названо в ticket-е. Та же замена сделана в `integrations.ts`, `stories.ts` и `codex/session.ts`.
- Без него: probe запускается без `GH_TOKEN`, и gh читает репозиторий под своим аккаунтом.
- Требование: [Что происходит и что делаем](../issues/460-the-right-account-and-the-right-folder.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: повтора нет, предложение для этого Project-а не придёт. Session Codex стартует и без токена, поэтому gh внутри неё может пойти своим аккаунтом; человек видит замечание.

## 4. Run history говорит, почему GitHub не прочитан

Code: `src/main/flight-recorder/service.ts:580-586` · key lines: 581, 583

```ts
      const read =
        profile.accountUnread === undefined
          ? await this.github.read(root, tickets.map(({ branch }) => branch), { retry })
          : { answer: null, error: profile.accountUnread, at: again ? now : (keptAt ?? now) }
      if (read.answer === null) {
        github = githubNoAnswer()
        githubState = { state: 'no-answer', at: read.at, reason: read.error }
```

- Что делает: не запускает gh и отдаёт прежнее состояние «GitHub did not answer» с причиной. Окно его уже умеет показывать, вместе с Retry.
- Почему здесь: ticket называет `runs.ts`, откуда приходит Profile; решение, читать ли GitHub, принимает service.
- Без него: gh отвечает, но комментарии с вердиктами не считаются, и причины нигде нет.
- Требование: [Что происходит и что делаем](../issues/460-the-right-account-and-the-right-folder.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: путь Ticket-а (`ticket-path-reader.ts`) получил ту же проверку и свой test. Окно Electron не запускалось.

## 5. Открытый Run поправляется сам

Code: `src/main/flight-recorder/service.ts:549-553` · key lines: 551, 552

```ts
    // An open Run keeps its Profile, but one whose account could not be read only as long as an answer of GitHub.
    const kept = entry?.profile ?? null
    const keptAt = kept?.accountUnread === undefined ? null : (entry?.githubAt ?? null)
    const again = keptAt !== null && now - keptAt >= GITHUB_READ_INTERVAL_MS
    const profile = kept === null || again ? await this.options.profile(root) : kept
```

- Что делает: Profile с непрочитанным аккаунтом живёт минуту, потом читается снова. Время сбоя не сдвигается на промежуточных шагах, иначе минута не кончилась бы.
- Почему здесь: Profile хранит открытый Run, и только здесь видно, когда его читали.
- Без него: один сбой оставлял бы Run без GitHub, пока человек не нажмёт Retry.
- Требование: [Что происходит и что делаем](../issues/460-the-right-account-and-the-right-folder.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: законченный Run сам не перечитывается, для него есть Retry. Если `bin/profile` завис, чтение держит живые timeline до 15 секунд: три его части `runs.ts` читает одновременно.

## 6. Code story не путает «нет» и «не прочитан»

Code: `src/main/stories/by-button.ts:371-374` · key lines: 373

```ts
    // Unread is not the same as none: without the account the person's own PR passes for a colleague's, and its verdicts are lost.
    const account = await this.deps.account(root).catch((error: unknown) => {
      throw new Error(`The story of PR #${String(number)} was not made: ${messageOf(error)}`)
    })
```

- Что делает: заканчивает сборку с причиной до платного запроса.
- Почему здесь: `stories.ts` назван в ticket-е, но ошибку аккаунта проглатывал этот файл. То же в `ask.ts`: там вопрос идёт дальше, и причина попадает в его материал.
- Без него: замена в `stories.ts` ничего бы не дала, сбой снова стал бы «аккаунта нет».
- Требование: [Что происходит и что делаем](../issues/460-the-right-account-and-the-right-folder.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: обычно сборка останавливается раньше, на чтении PR: у него та же проверка с 429.

## 7. Папка в ключе находок

Code: `src/main/flight-recorder/wave-prompts.ts:136-141` · key lines: 138

```ts
  async times(prompt: WavePrompt): Promise<Map<string, Iso[]>> {
    const times = new Map<string, Iso[]>()
    const key = `${prompt.dir}\n${prompt.at}\n${prompt.text}`
    const found = this.found.get(key) ?? new Map<string, Found>()
    this.found.set(key, found)
    const names = await this.fs.list(prompt.dir)
```

- Что делает: у каждой папки свои находки для одного и того же текста Wave.
- Почему здесь: файл и метод названы в ticket-е.
- Без него: проход по одной папке считает файлы другой удалёнными, версия растёт, и живой Run пересчитывается на каждом шаге.
- Требование: [Что происходит и что делаем](../issues/460-the-right-account-and-the-right-folder.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: не записано.

## 8. Что сознательно не меняли

Limits Codex по-прежнему пишутся первому аккаунту. Процесс Codex не получает `CODEX_HOME` аккаунта до worfy-accounts 08, поэтому каждая Session идёт в папке первого аккаунта, и окна — его. Test в `codex-session-limits.test.ts` покраснеет, когда это изменится.

- Требование: [Итог](../issues/460-the-right-account-and-the-right-folder.md#итог)

## 9. Как проверено

- Без исправления красные: два test-а о двух папках и test на каждое место пункта 1.
- `node scripts/vitest-electron.mjs --repeats 9` на девяти изменённых файлах test-ов: восемь зелёные сразу. В `github-account-unread.test.ts` повтор мешал сам себе: Integration с тем же именем уже была. После правки test-а файл с `--repeats 9`: exit 0.
- `node scripts/vitest-electron.mjs` на 37 соседних файлах: exit 0.
- `pnpm typecheck`: exit 0; `eslint` на изменённых файлах: exit 0. 14 mutant-ов красные.
- После review: совет о Profile в Health check, чтение трёх частей Profile одновременно, test на токен в причине. Ещё 4 mutant-а красные.

- Требование: [Готово, когда](../issues/460-the-right-account-and-the-right-folder.md#готово-когда)

## Проверить себя

### 1. Почему Limits второй Session Codex нельзя уже сейчас писать второму аккаунту?
Ответ: её процесс работает в папке первого аккаунта, и окна приходят от него. Запись второму показала бы чужие числа.
Строки: `src/main/vendors/codex/session.ts:1254-1256`

### 2. Что будет, если на каждом шаге живого Run записывать новое время сбоя?
Ответ: минута не закончится никогда, и Profile не прочитается снова, пока Run идёт.
Строки: `src/main/flight-recorder/service.ts:551-552`

### 3. Почему одной замены в stories.ts было мало?
Ответ: сборщик ловил ошибку аккаунта и превращал её в «аккаунта нет».
Строки: `src/main/stories/by-button.ts:372-374`
