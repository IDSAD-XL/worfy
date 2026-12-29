# Code story — worfy-insights 07: Повторная ошибка становится issue в приватном репозитории

Kind: pr · Epic: worfy-insights · Ticket: 07 · PR: #3651 · Language: ru

## 1. Что было не так

Сервер (Ticket 04) принимал Report-ы и складывал их в базу. Об ошибке, которая повторялась у друзей, владелец мог узнать только запросом SQL, а друг не мог узнать, что её исправили.

- Требование: [Что получает человек](../issues/07-bug-ticket-ы-на-github.md#что-получает-человек)

## 2. Одна работа за запуск

Code: `insights-server/src/queue.ts:40-61` · key lines: 45, 53, 58, 59

```ts
export async function workOff(env: { DB: Database; GITHUB_TOKEN?: string; GITHUB_REPO?: string }, time: number): Promise<void> {
  const db = env.DB
  const now = timeOf(time)
  const later = timeOf(time + HOUR_MS)
  const today = now.slice(0, 10)
  const job = await takeJob(db, now, later)
  if (!job) return
  try {
    const github = new GitHub(env.GITHUB_TOKEN, env.GITHUB_REPO)
    if (job.fingerprint === READING) await readIssues(db, github, today)
    else if (job.issue?.number) await syncIssue(db, github, job, job.issue.number, today)
    else await makeIssue(db, github, job, today)
    // A job may end without a request, and then says nothing of the token.
    if (github.answered) await gitHubWorks(db)
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error
    // The reason and the status, without the repository: its name is nobody's business.
    console.error(`[insights] the issues wait: ${error.message}`)
    if (error.reason === 'token' || error.reason === 'limit') await pauseGitHub(db, later, error.reason === 'token' ? now : undefined)
    if (error.reason === 'other') await putOff(db, job.fingerprint, timeOf(time + Math.min(HOUR_MS * 2 ** job.tries, DAY_MS)))
  }
}
```

- Что делает: берёт одну работу из очереди: прочитать изменённые issue, обновить существующий или создать новый. Отказ token-а и предел запросов останавливают всю очередь на час; отказ одной работе откладывает только её, каждый раз вдвое дальше, не больше чем на сутки.
- Почему здесь: Ticket называет `queue.ts` и просит одну работу за запуск: у расписания на плане Free 10 ms CPU и 50 запросов.
- Без него: отказ одного запроса терял бы работу, а несколько отвергнутых работ занимали бы все запуски часа.
- Требование: [5. Token не работает](../issues/07-bug-ticket-ы-на-github.md#5-token-не-работает)
- Риски и пробелы test-ов: настоящий GitHub не вызывался; время CPU на настоящем плане не измерено.

## 3. Кому достаётся работа

Code: `insights-server/src/store.ts:323-351` · key lines: 326, 327, 331, 337, 338

```ts
export async function takeJob(db: Database, now: string, later: string): Promise<Job | undefined> {
  const { results } = await db
    .prepare(
      `WITH today AS (SELECT count(*) AS made FROM issues WHERE created = ?3)
       UPDATE issue_jobs SET after = ?2, fresh = 0 WHERE NOT EXISTS (SELECT 1 FROM settings WHERE name = 'github_pause' AND value > ?1) AND fingerprint = (
         SELECT fingerprint FROM (
           SELECT issues.fingerprint, synced, CASE WHEN ${TO_TELL} THEN 0 WHEN number IS NULL THEN 2 ELSE 4 END AS turn
           FROM today CROSS JOIN issues CROSS JOIN issue_jobs ON issue_jobs.fingerprint = issues.fingerprint
           WHERE after <= ?1 AND iif(number IS NULL, made - (created = ?3) < ${ISSUES_PER_DAY}, ${TO_TELL} OR synced < ?3)
           UNION ALL
           SELECT fingerprint, '', 1 FROM issue_jobs WHERE fingerprint = '${READING}' AND after <= ?1
           UNION ALL
           SELECT * FROM (
             SELECT fingerprint, '', 3 FROM today CROSS JOIN issue_jobs
             WHERE made < ${ISSUES_PER_DAY} AND times > 0 AND after <= ?1 AND NOT EXISTS (SELECT 1 FROM issues WHERE issues.fingerprint = issue_jobs.fingerprint)
             ORDER BY tries, times DESC, fingerprint LIMIT 1))
         ORDER BY turn, synced, fingerprint LIMIT 1)
       RETURNING fingerprint, tries`,
    )
    .bind(now, later, now.slice(0, 10))
    .all<Pick<Job, 'fingerprint' | 'tries'>>()
  const [job] = results
  if (!job) return undefined
  const issues = await db
    .prepare('SELECT number, synced, commented, void, back, problem, told, tell_day AS tellDay FROM issues WHERE fingerprint = ?1')
    .bind(job.fingerprint)
    .all<NonNullable<Job['issue']>>()
  return { ...job, issue: issues.results[0] }
}
```

- Что делает: одним запросом выбирает работу, которую можно сделать сейчас, и сразу переносит её следующую попытку на час вперёд. Первая часть смотрит на ошибки с issue, вторая — на чтение, третья берёт по индексу одну самую частую ошибку без issue.
- Почему здесь: весь SQL сервера лежит в `store.ts`; так записано в шапке файла.
- Без него: два запуска сразу взяли бы одну работу, а просмотр всей очереди съел бы дневной предел чтения D1: при 10 000 ждущих ошибок это было 10 миллионов строк за запуск, теперь 4 009.
- Требование: [1. Когда создаётся issue](../issues/07-bug-ticket-ы-на-github.md#1-когда-создаётся-issue)
- Риски и пробелы test-ов: test проверяет план запроса, а число строк измерено отдельно на D1 в workerd. Два одновременных запуска test не проверяет: замена D1 выполняет запросы по одному.

## 4. Второго issue нет

Code: `insights-server/src/queue.ts:63-79` · key lines: 68, 69, 70, 75

```ts
async function makeIssue(db: Database, github: GitHub, { fingerprint, issue }: Job, today: string): Promise<void> {
  const facts = await factsOf(db, fingerprint)
  // The owner has taken the installation out of the known ones since, or removed the error.
  if (!facts) return endJob(db, fingerprint)
  // There is a row, but no number: GitHub was asked, and no answer came. The issue may be there.
  const found = issue && (await github.newest()).find(({ body }) => hasMark(body ?? '', markOf(fingerprint)))
  if (found) return issueFound(db, fingerprint, { number: found.number, ...readLines(found.body ?? '') }, today)
  await reserveIssue(db, fingerprint, today)
  let number: number
  try {
    number = await github.create({ title: titleOf(facts), body: bodyOf(fingerprint, facts) })
  } catch (error) {
    if (error instanceof GitHubError && error.reason !== 'lost') await releaseIssue(db, fingerprint)
    throw error
  }
  await issueMade(db, fingerprint, number, today)
}
```

- Что делает: строка `issues` без номера появляется до запроса. Есть такая строка — запрос уже уходил, и сначала issue ищут по невидимой метке среди последних 100. У найденного сразу читаются `Fixed in` и `Tell users`. Явный отказ строку убирает.
- Почему здесь: создание не повторяемо само по себе: ответ может потеряться после того, как issue создан.
- Без него: потерянный ответ давал бы второй issue об одной ошибке, а `Fixed in`, вписанный до того, как сервер узнал номер, не прочитался бы никогда.
- Требование: [2. Что в issue](../issues/07-bug-ticket-ы-на-github.md#2-что-в-issue)
- Риски и пробелы test-ов: если человек стёр метку в тексте раньше, чем сервер узнал номер, issue не найдётся.

## 5. Чужой текст остаётся в блоке кода

Code: `insights-server/src/issues.ts:47-56` · key lines: 52, 53, 54

```ts
function quoted(lines: readonly string[]): string {
  const text = lines
    .join('\n')
    .replace(/\r\n?/g, '\n')
    .replace(/(?!\n)[\p{C}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/<!--/g, '<! --')
    .replace(/^/gm, '| ')
  const fence = '`'.repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), ([row]) => row.length + 1)))
  return `${fence}text\n${text}\n${fence}`
}
```

- Что делает: убирает управляющие знаки, ломает начало HTML-комментария, ставит `| ` в начало каждой строки и берёт ограду длиннее любых кавычек в тексте.
- Почему здесь: через эту функцию проходит каждый чужой текст тела: шаблон, функции, пример, причина.
- Без него: строка `Fixed in: 1` в примере стала бы командой серверу, а `@name` — письмом постороннему человеку.
- Требование: [2. Что в issue](../issues/07-bug-ticket-ы-на-github.md#2-что-в-issue)
- Риски и пробелы test-ов: как GitHub рисует такой текст, проверено правилом ограды в test-е, а не на самом GitHub.

## 6. Текст человека не меняется

Code: `insights-server/src/issues.ts:102-116` · key lines: 104, 105, 108, 115

```ts
function around(body: string): { before: string; behind: string } | undefined {
  const lines = body.split('\n')
  const first = lines.findIndex((line) => isMark(line, START))
  const end = first < 0 ? -1 : lines.findIndex((line, at) => at > first && isMark(line, END))
  if (end < 0) return undefined
  // The last one before the end: what stands above it is a person's.
  const start = lines.slice(0, end).findLastIndex((line) => isMark(line, START))
  return { before: lines.slice(0, start + 1).join('\n'), behind: lines.slice(end).join('\n') }
}

/** `body` with new facts between the marks; undefined when a person has taken the marks out. */
export function withFacts(body: string, facts: Facts): string | undefined {
  const text = around(body)
  return text && `${text.before}\n${blockOf(facts)}\n${text.behind}`
}
```

- Что делает: меняет только то, что стоит между двумя метками. Метка — целая строка: фраза, в которой она названа, остаётся текстом человека. Без меток возвращает `undefined`, и числа уходят комментарием.
- Почему здесь: владелец пишет в тот же текст `Fixed in`, `Tell users` и свои заметки.
- Без него: ежедневное обновление чисел стирало бы слова владельца.
- Требование: [2. Что в issue](../issues/07-bug-ticket-ы-на-github.md#2-что-в-issue)
- Риски и пробелы test-ов: правка человека в долю секунды между чтением и записью пропадёт: условной записи issue у GitHub нет.

## 7. Ошибка вернулась

Code: `insights-server/src/store.ts:83-85` · key lines: 84, 85

```ts
const comeBack = (which: string): string => `
  UPDATE issues SET back = groups.last_build, void = issues.fixed_in, fixed_in = NULL, tell_users = NULL, fixed_day = NULL, tell_day = coalesce(issues.tell_day, ?2)
  FROM groups WHERE groups.fingerprint = issues.fingerprint AND groups.known = 1 AND issues.fixed_in <= groups.last_build AND issues.fingerprint IN (${which})`
```

- Что делает: снимает «исправлено», если знакомая установка прислала ошибку из сборки `Fixed in` или новее, и запоминает обе сборки: одна уйдёт в комментарий, другая больше не действует. `tell_day` — день, с которого потом ищут уже написанный комментарий.
- Почему здесь: один и тот же запрос выполняется после Report-а и после чтения issue, поэтому порядок этих двух событий не важен.
- Без него: друзья видели бы «Fixed» об ошибке, которая у них есть.
- Требование: [3. «Исправлено»](../issues/07-bug-ticket-ы-на-github.md#3-исправлено)
- Риски и пробелы test-ов: если после возврата в issue написано больше ста комментариев, свой может оказаться за первой сотней, и после потерянного ответа он повторится; test этого не проверяет.

## 8. Что сознательно не меняли

Схема в `src/shared/insights/` прежняя, клиент тоже: ответ уже умел нести `fixed`, показывает его Ticket 11. Issue сервер не закрывает и не объединяет.

- Требование: [Чего здесь нет](../issues/07-bug-ticket-ы-на-github.md#чего-здесь-нет)

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/insights-issues.test.ts test/contract/insights-server.test.ts` с `--repeats 9` — exit 0.
- `npm run check` и `cf deploy --dry-run` в `insights-server/` — exit 0.
- Собранный Worker в workerd с локальной D1 и подставным GitHub прошёл путь от ошибки до «Back again»; там же измерено число прочитанных строк.
- 94 mutant-а, все красные; таблица — в «Итог» Ticket-а.

- Требование: [Готово, когда](../issues/07-bug-ticket-ы-на-github.md#готово-когда)

## Проверить себя

1. Почему строка в `issues` пишется до запроса к GitHub, а не после ответа?

   - Ответ: Ответ может не прийти, хотя issue создан. Строка без номера говорит следующей попытке, что сначала надо искать, и держит место из пяти за день.
   - Строки: `insights-server/src/queue.ts:63-79`

2. Человек стёр обе метки, а в примере чужой ошибки есть строка `Fixed in: 1`. Почему сервер её не послушает?

   - Ответ: Каждая строка чужого текста начинается с `| `, а строка с таким началом не читается как `Fixed in:`. Это держится и тогда, когда стёрта ограда блока.
   - Строки: `insights-server/src/issues.ts:47-56`

3. Ждут десять тысяч ошибок. Почему запуск не читает их все?

   - Ответ: Как часто ошибка приходила, хранится в строке её работы, и частичный индекс держит эти строки в нужном порядке. Запрос берёт первую, а если пять issue сегодня уже есть, не берёт ни одной.
   - Строки: `insights-server/src/store.ts:323-351`
