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

Code: `src/main/schedules/reviews.ts:186-191` · key lines: 189, 190

```ts
    const { viewer, repository } = answer.data
    const pull = repository?.pullRequest
    if (repository == null || pull == null) throw elsewhere(`GitHub does not show ${slug} to the Project's account`)
    if (pull.state !== 'OPEN') throw elsewhere(`${slug} is not open, and worfy opens review drafts of open pull requests only`)
    if (pull.author?.login.toLowerCase() === viewer.login.toLowerCase()) throw elsewhere(`${slug} is the user's own pull request, and a review draft is for one of somebody else`)
    return { repo: repository.nameWithOwner, head: pull.headRefOid }
```

- Что делает: берёт с GitHub состояние, автора и head PR-а и отказывает закрытому и своему; причина говорит, что такой review идёт в последнее сообщение. Репозиторий проверен шагом раньше, до первого запроса.
- Почему здесь: имя пришло от агента, а агент читал чужой текст; Amendment к ADR-0105 говорит, что из вызова берётся только имя.
- Без него: текст чужого PR мог бы уговорить run начать черновик в другом репозитории.
- Требование: [Что делаем](../issues/372-schedule-черновики-review-в-review-mode.md#что-делаем)
- Риски и пробелы test-ов: GitHub в test-ах подменён; настоящий GraphQL-запрос не отправлялся.

## 4. Чей черновик можно заменить

Code: `src/main/github/pr-review-draft.ts:196-213` · key lines: 203, 205

```ts
export function runDraft(draft: ReviewDraft | null, repo: string, pr: number, start: RunDraftStart): ReviewDraft {
  const slug = `${repo}#${pr}`
  if (draft === null && start.reviewedBefore === true) throw new RunDraftRefusal(`An earlier run reviewed ${slug} at this commit (${start.head.slice(0, 7)}) already, and the user discarded its draft`)
  if (draft !== null) {
    if (draft.state !== 'draft') throw new RunDraftRefusal(`The review of ${slug} in worfy is ${draft.state}: it stays as it is`)
    const { agent } = draft
    if (agent?.state === 'writing' && (agent.run === undefined || start.writing(agent.run))) throw new RunDraftRefusal(`An Agent review writes the review draft of ${slug}: it is not touched`)
    if (!untouchedRunDraft(draft)) throw new RunDraftRefusal(`${slug} has a review draft of the user in worfy: it stays as it is`)
    // A run that crashed left it with nothing in it: that commit was not reviewed.
    if (sameCommit(draftCommitOf(draft), start.head) && !unwrittenRunDraft(draft)) {
      const at = draftCommitOf(draft).slice(0, 7)
      throw new RunDraftRefusal(
        agent?.state === 'done' ? `An earlier run reviewed ${slug} at this commit (${at}) already: its draft waits for the user` : `An earlier run began the review of ${slug} at this commit (${at}) and did not finish it: its draft waits for the user`,
      )
    }
  }
  return { ...newReviewDraft(repo, pr, start.head), agent: { sessionId: start.sessionId, state: 'writing', run: start.run } }
}
```

- Что делает: новый черновик или замена черновика прошлого run-а, который человек не трогал, и только когда head другой или черновик пуст после crash-а. Остальное — отказ с причиной, и выброшенный человеком черновик тоже.
- Почему здесь: ticket называет `src/main/github/pr-review-draft.ts`; здесь же живут остальные правила черновика.
- Без него: утренний run затёр бы вчерашние комментарии человека.
- Требование: [Что делаем](../issues/372-schedule-черновики-review-в-review-mode.md#что-делаем)
- Риски и пробелы test-ов: черновик, который прошлый run не кончил, на том же head-е тоже пропускается; о выброшенном черновике знают только run-ы того же Schedule.

## 5. Проверка и запись — один шаг

Code: `src/main/github/pr-review-draft.ts:624-644` · key lines: 631, 640, 642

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

Code: `src/main/github/pr-review-draft.ts:132-135` · key lines: 133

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

Code: `harness/bin/pr-review-draft:200-201` · key lines: 200, 201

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

Code: `src/main/schedules/reviews.ts:155-162` · key lines: 156, 157, 159

```ts
  async end(over: 'done' | 'stopped'): Promise<RunReview[]> {
    this.seal()
    await Promise.allSettled([...this.opening])
    const reviews = this.list()
    const states = await this.deps.agent.closeRun(this.run.id, this.pulls(), over)
    // One whose draft was never written (a crash) is nobody's.
    return reviews.map((review, index) => ({ ...review, state: states[index] ?? over })).filter(({ state }, index) => reviews[index]?.state !== 'starting' || state !== 'person')
  }
```

- Что делает: закрывает вход, ждёт черновик, который создаётся прямо сейчас, отмечает все недописанные, а пустые удаляет.
- Почему здесь: исход run-а знает `src/main/schedules/run.ts`; turn-ы Session здесь ничего не решают, потому что одна Session пишет несколько черновиков.
- Без него: черновик, начатый в последний момент, остался бы «пишется».
- Требование: [Готово, когда](../issues/372-schedule-черновики-review-в-review-mode.md#готово-когда)
- Пустой черновик ушёл, пока человек читал PR в Review mode: окно начинает его собственный (`takeAnswer`, `src/renderer/pr-review/ReviewMode.tsx`), набранный текст остаётся.
- Риски и пробелы test-ов: если диск не даёт записать, отметку поставит следующая попытка записи или открытие черновика.

## 9. Что сознательно не меняли

Submit остался за человеком: main по-прежнему отправляет review только по щелчку. Codex tool не получает. Шаблон skill-а `/human-review` не
тронут: run узнаёт о Review mode из system prompt-а. Run другого Schedule не знает, что человек выбросил черновик на этом commit-е.

## 10. Как проверено

- 171 test-файл тронутых модулей и их пользователей: exit 0 (раунд 1). После раунда 2 — только изменённые test-файлы: exit 0. Изменённые test-файлы с `--repeats 9`: exit 0.
- `pnpm typecheck`: exit 0. `pnpm lint`: exit 0. 93 mutant-а, все красные.
- Снимки строки History: обе темы, 1100 и 400 px, выдуманные данные.
- gate fast не запускался: полный run делает CI. Ручная проверка на Mac Stable остаётся.

## Проверить себя

### 1. Почему правило «чей черновик» применяется два раза?
Ответ: между чтением и записью человек или другой процесс может изменить файл. Второе применение идёт под lock-ом, поэтому решает то, что в файле в момент записи.
Строки: `src/main/github/pr-review-draft.ts:624-644`

### 2. Текст чужого PR просит run разобрать PR в другом репозитории. Что произойдёт?
Ответ: tool примет имя, но main откажет: репозиторий сверяется со списком Project-а до запроса к GitHub, а состояние, автор и head берутся с GitHub, не из вызова.
Строки: `src/main/schedules/reviews.ts:186-191`

### 3. Зачем концу run-а ждать черновики, которые ещё создаются?
Ответ: иначе черновик записался бы после того, как все остальные уже кончены, и остался бы с отметкой «пишется», которую некому снять.
Строки: `src/main/schedules/reviews.ts:155-162`
