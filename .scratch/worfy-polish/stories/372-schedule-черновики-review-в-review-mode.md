# Code story — worfy-polish 372: Schedules: ежедневное review кладёт черновики в Review mode, а не только в текст Session

Kind: pr · Epic: worfy-polish · Ticket: 372 · PR: - · Language: ru

## 1. Что было не так

Run по расписанию писал черновики review в последнее сообщение своей Session, и человек переносил их на GitHub руками. Место для таких
черновиков уже было — Review mode, но начать черновик мог только щелчок человека.

- Требование: [Что происходит](../issues/372-schedule-черновики-review-в-review-mode.md#что-происходит)

## 2. Tool есть только у run-а

Code: `src/main/vendors/claude/options.ts:1077-1084` · key lines: 1077, 1081

```ts
  if (input.unattended === true && input.pushGuard !== undefined) {
    appended.push(SCHEDULED_RUN_INSTRUCTIONS)
    // A way to start review drafts is a scheduled run's alone (worfy-polish ticket 372).
    if (input.review != null) {
      servers[REVIEW_SERVER_NAME] = sdkServerConfig(input.review.server)
      appended.push(input.review.instructions)
    }
  }
```

- Что делает: Session без человека и с guard-ом записей на GitHub, то есть run, получает server `worfy-review` и текст о нём.
- Почему здесь: там же Session получает `SCHEDULED_RUN_INSTRUCTIONS`; ticket называет `src/main/vendors/claude/options.ts`.
- Без него: черновик мог бы начать Autopilot или Session человека.
- Требование: [Готово, когда](../issues/372-schedule-черновики-review-в-review-mode.md#готово-когда)
- Риски и пробелы test-ов: настоящий Claude Code не запускался, test-ы смотрят на options, которые он получил бы.

## 3. Имя PR проверяет worfy

Code: `src/main/schedules/reviews.ts:162-167` · key lines: 165, 166

```ts
    const { viewer, repository } = answer.data
    const pull = repository?.pullRequest
    if (repository == null || pull == null) throw new ReviewRefusal(`GitHub does not show ${slug} to the Project's account`)
    if (pull.state !== 'OPEN') throw new ReviewRefusal(`${slug} is not open: only an open pull request is reviewed`)
    if (pull.author?.login.toLowerCase() === viewer.login.toLowerCase()) throw new ReviewRefusal(`${slug} is the user's own pull request: a run reviews those of other people`)
    return { repo: repository.nameWithOwner, head: pull.headRefOid }
```

- Что делает: берёт с GitHub состояние, автора и head PR-а и отказывает закрытому и своему. Репозиторий проверен шагом раньше, до первого запроса.
- Почему здесь: имя пришло от агента, а агент читал чужой текст; Amendment к ADR-0105 говорит, что из вызова берётся только имя.
- Без него: текст чужого PR мог бы уговорить run начать черновик в другом репозитории.
- Требование: [Что делаем](../issues/372-schedule-черновики-review-в-review-mode.md#что-делаем)
- Риски и пробелы test-ов: GitHub в test-ах подменён; настоящий GraphQL-запрос не отправлялся.

## 4. Чей черновик можно заменить

Code: `src/main/github/pr-review-draft.ts:191-206` · key lines: 197, 198

```ts
export function runDraft(draft: ReviewDraft | null, repo: string, pr: number, start: RunDraftStart): ReviewDraft {
  const slug = `${repo}#${pr}`
  if (draft !== null) {
    if (draft.state !== 'draft') throw new ReviewDraftRefusal(`The review of ${slug} in worfy is ${draft.state}: it stays as it is`)
    const { agent } = draft
    if (agent?.state === 'writing' && (agent.run === undefined || start.writing(agent.run))) throw new ReviewDraftRefusal(`An Agent review writes the review draft of ${slug}: it is not touched`)
    if (!untouchedRunDraft(draft)) throw new ReviewDraftRefusal(`${slug} has a review draft of the user in worfy: it stays as it is`)
    if (sameCommit(draftCommitOf(draft), start.head)) {
      const at = draftCommitOf(draft).slice(0, 7)
      throw new ReviewDraftRefusal(
        agent?.state === 'done' ? `An earlier run reviewed ${slug} at this commit (${at}) already: its draft waits for the user` : `An earlier run began the review of ${slug} at this commit (${at}) and did not finish it: its draft waits for the user`,
      )
    }
  }
  return { ...newReviewDraft(repo, pr, start.head), agent: { sessionId: start.sessionId, state: 'writing', run: start.run } }
}
```

- Что делает: новый черновик или замена черновика прошлого run-а, который человек не трогал, и только когда head другой. Остальное — отказ с причиной.
- Почему здесь: ticket называет `src/main/github/pr-review-draft.ts`; здесь же живут остальные правила черновика.
- Без него: утренний run затёр бы вчерашние комментарии человека.
- Требование: [Что делаем](../issues/372-schedule-черновики-review-в-review-mode.md#что-делаем)
- Риски и пробелы test-ов: черновик, который прошлый run не кончил, на том же head-е тоже пропускается.

## 5. Проверка и запись — один шаг

Code: `src/main/github/pr-review-draft.ts:617-637` · key lines: 624, 633, 635

```ts
    const answer = await this.changeNow(
      root,
      repo,
      pr,
      (draft) => {
        started = null
        try {
          mayWrite()
          started = runDraft(draft, repo, pr, start)
          refused = null
          return started
        } catch (error) {
          refused = error
          throw error
        }
      },
      { orDrop: true },
    )
    if (refused !== null) throw refused
    if (answer.problem !== null || started === null) throw new ReviewDraftRefusal(answer.problem ?? `The review draft of ${repo}#${pr} was not written`)
    return started
```

- Что делает: правило шага 3 применяется дважды: к тому, что видно сейчас, и ещё раз под lock-ом файла, перед самой записью. Отказ под lock-ом оставляет файл как был.
- Почему здесь: `changeNow` уже читает файл заново под lock-ом для Agent review; отказ оттуда раньше терялся.
- Без него: щелчок человека или другой процесс между проверкой и записью потерял бы свой черновик.
- Требование: [Готово, когда](../issues/372-schedule-черновики-review-в-review-mode.md#готово-когда)
- Риски и пробелы test-ов: гонка проверена вторым процессом, который пишет между двумя чтениями; на Windows не запускалось.

## 6. Правка человека кончает запись

Code: `src/main/github/pr-review-draft.ts:129-132` · key lines: 130

```ts
function byPerson(draft: ReviewDraft): ReviewDraft {
  if (draft.agent?.run !== undefined) draft.agent = { ...draft.agent, touched: true, state: draft.agent.state === 'writing' ? 'stopped' : draft.agent.state }
  return draft
}
```

- Что делает: черновик run-а после комментария человека становится его: отметка `touched`, запись run-а `stopped`. Такая правка пишется на диск сразу.
- Почему здесь: через эту функцию идут и новый комментарий, и правка, и удаление.
- Без него: агент дописывал бы черновик, который человек уже правит, а следующий run заменил бы его.
- Требование: [Что делаем](../issues/372-schedule-черновики-review-в-review-mode.md#что-делаем)
- Риски и пробелы test-ов: отметка Viewed запись не останавливает, только запрещает замену.

## 7. Script пишет только в черновик своего run-а

Code: `harness/bin/pr-review-draft:196-197` · key lines: 196, 197

```js
    if (RUN !== null && (!isObject(draft.agent) || RUN === "" || draft.agent.run !== RUN)) die(1, "this scheduled run did not start this review draft: nothing written")
    if (RUN !== null && draft.agent.state !== "writing") die(1, "the review is done: nothing written")
```

- Что делает: в run-е отказывает, если черновик начал не этот run или запись уже кончена.
- Почему здесь: ticket называет `harness/bin/pr-review-draft`; script пишет тот же файл мимо main.
- Без него: run дописал бы комментарий в черновик человека, минуя отказ tool-а.
- Требование: [Готово, когда](../issues/372-schedule-черновики-review-в-review-mode.md#готово-когда)
- Риски и пробелы test-ов: run узнаётся по переменным окружения; Bash, который их сотрёт, пишет по прежним правилам Agent review.

## 8. Конец run-а кончает его черновики

Code: `src/main/schedules/reviews.ts:132-138` · key lines: 133, 134, 136

```ts
  async end(over: 'done' | 'stopped'): Promise<RunReview[]> {
    this.seal()
    await Promise.allSettled([...this.opening])
    const reviews = this.list()
    const states = await this.deps.agent.closeRun(this.run.id, this.pulls(), over)
    return reviews.map((review, index) => ({ ...review, state: states[index] ?? over }))
  }
```

- Что делает: закрывает вход, ждёт черновик, который создаётся прямо сейчас, и отмечает все недописанные.
- Почему здесь: исход run-а знает `src/main/schedules/run.ts`; turn-ы Session здесь ничего не решают, потому что одна Session пишет несколько черновиков.
- Без него: черновик, начатый в последний момент, остался бы «пишется».
- Требование: [Готово, когда](../issues/372-schedule-черновики-review-в-review-mode.md#готово-когда)
- Риски и пробелы test-ов: если диск не даёт записать, отметку поставит следующая попытка записи или открытие черновика.

## 9. Что сознательно не меняли

Submit остался за человеком: main по-прежнему отправляет review только по щелчку. Codex tool не получает. Шаблон skill-а `/human-review` не
тронут: run узнаёт о Review mode из system prompt-а. PR, которого нет в inbox, ссылка из History не покажет, его находит поиск.

## 10. Как проверено

- 78 test-файлов тронутых модулей и их пользователей: exit 0. Изменённые test-файлы с `--repeats 9`: exit 0.
- `pnpm typecheck`: exit 0. `pnpm lint`: exit 0. 33 mutant-а, все красные.
- Снимки строки History: обе темы, 1100 и 400 px, выдуманные данные.
- gate fast не запускался: полный run делает CI. Ручная проверка на Mac Stable остаётся.

## Проверить себя

### 1. Почему правило «чей черновик» применяется два раза?
Ответ: между чтением и записью человек или другой процесс может изменить файл. Второе применение идёт под lock-ом, поэтому решает то, что в файле в момент записи.
Строки: `src/main/github/pr-review-draft.ts:617-637`

### 2. Текст чужого PR просит run разобрать PR в другом репозитории. Что произойдёт?
Ответ: tool примет имя, но main откажет: репозиторий сверяется со списком Project-а до запроса к GitHub, а состояние, автор и head берутся с GitHub, не из вызова.
Строки: `src/main/schedules/reviews.ts:162-167`

### 3. Зачем концу run-а ждать черновики, которые ещё создаются?
Ответ: иначе черновик записался бы после того, как все остальные уже кончены, и остался бы с отметкой «пишется», которую некому снять.
Строки: `src/main/schedules/reviews.ts:132-138`
