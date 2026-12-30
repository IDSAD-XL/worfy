# Code story — worfy-polish 599: Assistant на двух Machine и черновики: остатки review

Kind: pr · Epic: worfy-polish · Ticket: 599 · PR: - · Language: ru

## 1. Что было не так

Девять замечаний review. Пункты 4, 5, 6 и часть пункта 8 уже исправлены в batch 67: здесь они только проверены. Остальное — четыре места.
Уведомление Assistant-а на двух компьютерах могло показаться дважды из-за секундного обрыва или не показаться нигде. Значения двух Session в
одном run-е получали одно имя. Сообщение с файлом, путь которого скрыл Masking, вставало в поле дважды. PR терял свой Ticket или получал чужой, а
Insights не считал строки у аккаунта без пользователя.

- Требование: [Что случилось](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-случилось)

## 2. Связь ждут в пределах тех же трёх секунд

Code: `src/main/assistant/home/tell.ts:28-39` · key lines: 33, 36

```ts
export async function reaches(service: Pick<LinkService, 'connectionTo' | 'on' | 'off'> | undefined, machine: string, withinMs = REACH_WITHIN_MS): Promise<boolean> {
  if (service === undefined) return false
  const until = performance.now() + withinMs
  for (let left = withinMs; left > 0; left = until - performance.now()) {
    const connection = service.connectionTo(machine)
    if (connection === undefined) await connected(service, left)
    else if ((await connection.call(linkPing.name, undefined, left)).ok) return true
    // No answer in time over a connection that stands: a Machine that sleeps.
    else if (connection.isOpen) return false
  }
  return false
}
```

- Что делает: спрашивает другую Machine, отвечает ли она. Нет связи — ждёт следующей, пока три секунды не кончились. Связь стоит, а ответа нет — Machine спит, ждать нечего.
- Почему здесь: ticket называет `tell.ts`; через `reaches` проходит каждый вопрос к другой Machine.
- Без него: обрыв на секунду считался «не отвечает», и уведомление показывали обе Machine.
- Требование: [Что случилось](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-случилось)
- Риски и пробелы test-ов: в test-ах связь — настоящие LinkService одного процесса, а не два компьютера. Весь срок общий: второй ping получает только остаток трёх секунд.

## 3. Потерянный ответ — повод спросить ещё раз

Code: `src/main/assistant/home/tell.ts:107-121` · key lines: 118, 120

```ts
async function ask(deps: TellThereDeps, partner: string, note: Pick<ToldNote, 'itemId' | 'body'>, again = true): Promise<boolean> {
  if (!(await deps.reached(partner))) return false
  const idleSeconds = deps.idleSeconds()
  if (idleSeconds === 0) return false
  let gone = false
  const answer = await deps.call(partner, { ...note, idleSeconds, title: ASSISTANT_NOTE_TITLE }, () => (gone = true))
  if (answer.ok) {
    const { shown, inFront } = answer.value as ToldAnswer
    return shown || inFront
  }
  // Any other failure is a refusal from before anything was shown: access Off, a worfy without the channel, no pair there.
  const lost = gone && (LINK_LOST_ANSWER.test(answer.error) || OUTSIDE_CONTRACT.test(answer.error))
  // It may have shown it, and then says so to the second question (ToldHere.shown).
  return lost && again ? ask(deps, partner, note, false) : false
}
```

- Что делает: когда вызов ушёл, а ответа нет, home спрашивает второй раз. Другая Machine помнит, что показала, и отвечает «показано». Нет ответа и теперь — home показывает сам.
- Почему здесь: ticket просит, чтобы не было ни одного случая, когда уведомления нет нигде. Ticket worfy-assistant-home/07 решил иначе («никогда дважды»), и это решение здесь отменено.
- Без него: потерянный ответ считался показанным, хотя другая Machine могла ничего не показать.
- Требование: [Что случилось](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-случилось)
- Риски и пробелы test-ов: если связь не вернулась за три секунды или worfy на другой Machine перезапустили, уведомлений будет два. Старая сборка отвечает на повтор верно: память показанного есть в ней с ticket-а 07.

## 4. Пункт отмечен, когда известно, что стало с уведомлением

Code: `src/main/assistant/window/notices.ts:68-72` · key lines: 69, 71

```ts
  private answered(item: WindowItem, shown: boolean): void {
    if (shown) this.keep([item])
    else if (this.waits(item.id)) this.show([item])
    else this.done.delete(item.id)
  }
```

- Что делает: показала другая Machine — записывает пункт как сообщённый. Не показала — показывает здесь и записывает после. Пункт, который уже не ждёт, забывается и будет новым, когда снова начнёт ждать.
- Почему здесь: ticket называет `notices.ts`; запись `told` уходит на другую Machine вместе с Assistant-ом.
- Без него: пункт записывался до вопроса. worfy закрыли в эти три секунды — и о пункте не сообщал никто: ни здесь, ни на Machine, куда переехал Assistant.
- Требование: [Что случилось](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-случилось)
- Риски и пробелы test-ов: так же ждёт и вопрос Windows, какое окно впереди (`src/main/assistant/window/notices.ts:99`). Если worfy закрыть между показом и записью, уведомление повторится.

## 5. Имена значений живут столько же, сколько открытый run

Code: `src/main/agent/client-events.ts:327-336` · key lines: 330, 334

```ts
    const own = (id: string, words: Words): string => {
      const masker = maskerFor(id)
      if (masker === null) return NOT_SHOWN
      const text = words((each, name) => masker.text(each, name))
      // The table grows with what the masker finds: it is joined again when it may have a value the last time did not.
      return text.replaceAll(PLACEHOLDER, (placeholder) => {
        const known = joins.get(id)
        return (known?.values.has(placeholder) === true ? known.nameOf : join(id, masker))(placeholder)
      })
    }
```

- Что делает: маскирует текст таблицей своей Session, а потом переименовывает placeholder-ы: у каждого значения run-а одно имя. Имя из чата Session остаётся, если его здесь не занял кто-то другой (`src/shared/masking/placeholders.ts:287`).
- Почему здесь: ticket называет `flight-recorder/linked.ts`; таблицы Session соединяет `client-events.ts`, и там это уже делали для ответов Assistant-у.
- Без него: каждая таблица считает с единицы, поэтому два разных значения стояли в run-е под одним «SECRET_1», и читатель принимал их за одно.
- Требование: [Что случилось](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-случилось)
- Риски и пробелы test-ов: Retry и изменения получают те же имена, потому что объект один на открытый run (`src/main/ipc/runs.ts:26`). Повторно открытый run считает имена заново. Обе таблицы test-а — с выдуманными значениями.

## 6. Файл, путь которого скрыл Masking, узнаётся по остатку имени

Code: `src/renderer/session/drafts.ts:535-539` · key lines: 537, 538

```ts
function isMaskedPath(seen: string, path: string): boolean {
  const own = seen.split(PLACEHOLDER)
  if (own.length < 2 || !/[\p{L}\p{N}]/u.test(baseName(seen).replace(/\.[^.]*$/u, '').replaceAll(PLACEHOLDER, ''))) return false
  return new RegExp(`^${own.map((part) => part.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&')).join('.+')}$`, 'u').test(path)
}
```

- Что делает: сравнивает путь с placeholder-ами и настоящий путь: видимые части должны совпасть, а от имени файла должно что-то остаться.
- Почему здесь: ticket называет `drafts.ts`; поле хранит настоящий путь, а очередь Linked machine — скрытый.
- Без него: путь не совпадал ни с чем, и после Close текст стоял в поле второй раз со строкой «Attached files».
- Требование: [Что случилось](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-случилось)
- Риски и пробелы test-ов: совпадение засчитывается, только если подходит ровно одно место (`src/renderer/session/drafts.ts:624`). В сомнении текст стоит дважды. Что решили ticket-ы 592 и 595 о картинках, не менялось.

## 7. Голый номер PR при двух репозиториях ничей

Code: `src/shared/pr-inbox/rows.ts:60-68` · key lines: 65, 66

```ts
export const ticketNaming = <T extends PrLines>(row: Pick<PrInboxRow, 'repo' | 'number' | 'inProject'>, tickets: readonly T[]): T | undefined =>
  tickets.find((ticket) => {
    const facts = repoFactsOf(ticket)
    return facts.prs.some((pr) => {
      if (pr.number !== row.number) return false
      if (pr.repo !== null) return isNamed(pr.repo, row)
      return facts.repos.length === 0 || row.inProject?.only === true || (facts.repos.length === 1 && isNamed(facts.repos[0]!, row))
    })
  })
```

- Что делает: номер с именем принадлежит названному репозиторию. Голый — репозиторию единственной строки `Repo:`, а в Project-е одного репозитория — ему. При двух строках `Repo:` он не называет ни одного PR.
- Почему здесь: ticket называет `rows.ts`; это правило читают PR inbox, карточки, доска Pipeline, Run history и Work track.
- Без него: `PR: #41` в Ticket-е двух репозиториев привязывал #41 обоих, то есть и чужой PR.
- Требование: [Что случилось](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-случилось)
- Риски и пробелы test-ов: свой PR такой Ticket по-прежнему получает по ветке. `ticket pr` такую строку не пишет, но её можно написать руками, и `wave-brief` читает её по-старому.

## 8. Как Project называет свой репозиторий, знает main

Code: `src/main/github/in-project.ts:20-28` · key lines: 25, 26

```ts
  const known = (await Promise.all(layout.repos.map(async ({ name, path }) => (await remotes(path)).map((repo) => ({ name, repo }))))).flat()
  for (const { repo } of known) {
    const names = known.filter((each) => same(each.repo, repo)).map(({ name }) => name)
    const onGithub = repo.slice(repo.indexOf('/') + 1)
    // By every folder of the layout: one without a repository on GitHub has its name too.
    const isTaken = layout.repos.some(({ name }) => same(name, onGithub)) || known.some((each) => !same(each.repo, repo) && same(each.repo.slice(each.repo.indexOf('/') + 1), onGithub))
    found.set(repo.toLowerCase(), { ...(layout.repos.length === 1 ? { only: true } : {}), names: isTaken ? names : [...names, onGithub] })
  }
  return found
```

- Что делает: для каждого репозитория собирает имена, которыми его может назвать Ticket: имя из Profile и имя на GitHub. Второе не берётся, если так называется другой репозиторий Project-а.
- Почему здесь: имя даёт layout, а репозиторий — `origin` папки; вместе они есть только в main. В renderer имена приходят необязательным полем строки `inProject`.
- Без него: Ticket с `Repo: core` не находил PR репозитория `demo/shared-lib`.
- Требование: [Что случилось](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-случилось)
- Риски и пробелы test-ов: старая сборка на другой Machine поля не шлёт, и всё идёт по имени на GitHub, как раньше. Проводка трёх читателей корня (`src/main/ipc/runs.ts:149` и такие же строки в `ticket-path.ts` и `work-track.ts`) своего test-а не имеет.

## 9. Аккаунт без пользователя не задерживает счёт

Code: `src/main/github/prs.ts:613-618` · key lines: 614, 616

```ts
    if ((state.login?.name ?? null) === null && all.some(({ pull, owner }) => pull.state === 'MERGED' && typeof owner === 'string')) {
      if (state.login === null || state.login.name !== null || !isLastingRefusal(state.login.refused)) return null
      // Without gh's words: they may name the account, and Insights sends lines of the log.
      if (!state.saidRefused) console.warn('[github] the GitHub account of a Project may not ask who it is (gh api user): its merged PRs from a fork are left out of the merged lines of Insights')
      state.saidRefused = true
    }
```

- Что делает: когда GitHub отказывает назвать аккаунт навсегда (token GitHub App: «Resource not accessible by integration»), отдаёт свои PR без тех, что из fork-ов, и один раз говорит об этом в log-е.
- Почему здесь: Insights берёт влитые PR из этого списка; `src/main/insights/` — другой ticket Wave, и там ничего не менялось.
- Без него: один влитый PR из fork-а оставлял Insights без единой строки, и причины не было нигде.
- Требование: [Что случилось](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-случилось)
- Риски и пробелы test-ов: rate limit, обрыв, просроченный token и любой другой 403 задерживают счёт, как раньше: в сомнении отказ не постоянный. Если аккаунт потом сменят, старые PR из fork-ов уже не посчитаются.

## 10. Что сознательно не меняли

- Пункты 4, 5 и 6 ticket-а: их исправил batch 67, mutant-ы это подтверждают («Итог» ticket-а).
- Сообщения Link: новых обязательных полей нет.
- Экран Insights и дома Assistant-а в renderer: другие ticket-ы этой Wave.

- Требование: [Что делаем](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#что-делаем)

## 11. Как проверено

- Каждое правило убрано по одному, и его test краснеет: 62 mutant-а, ещё 5 на пункты 4, 5 и 6 и 25 после review, список — в «Итоге» ticket-а.
- Test-ы, которые называет diff, все test-ы Masking, `assistant-home-*`, `app-user-model-id` и `main-ipc-wiring`: exit 0. Проверка типов и eslint: exit 0.
- На двух компьютерах, на настоящем GitHub и в окне приложения не проверялось.

- Требование: [Готово, когда](../issues/599-assistant-на-двух-машинах-и-черновики-остатки.md#готово-когда)

## Проверить себя

1. Почему home спрашивает второй раз, а не показывает уведомление сразу, когда ответ потерян?
   - Ответ: другая Machine, скорее всего, показала его и помнит это. Второй вопрос отличает «показано» от «не дошло», и уведомление чаще всего остаётся одним.
   - Строки: `src/main/assistant/home/tell.ts:118-120`
2. Почему пункт, который перестал ждать за время вопроса, забывается, а не отмечается сообщённым?
   - Ответ: о нём не сообщил никто. Когда он снова начнёт ждать, человек должен о нём узнать.
   - Строки: `src/main/assistant/window/notices.ts:69-71`
3. Почему Insights не считает PR из fork-ов, если аккаунт назвать себя не может, но ждёт, если это rate limit?
   - Ответ: rate limit пройдёт, и свой fork найдётся. Отказ навсегда не пройдёт, и ожидание оставило бы без строк весь Project.
   - Строки: `src/main/github/prs.ts:614-617`
