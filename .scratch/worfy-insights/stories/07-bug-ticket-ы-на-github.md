# Code story — worfy-insights 07: Повторная ошибка становится issue в приватном репозитории

Kind: pr · Epic: worfy-insights · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Сервер (Ticket 04) принимал Report-ы и складывал их в базу. Об ошибке, которая повторялась у друзей, владелец мог узнать только запросом SQL, а друг не мог узнать, что её исправили.

- Требование: [Что получает человек](../issues/07-bug-ticket-ы-на-github.md#что-получает-человек)

## 2. Одна работа за запуск

Code: `insights-server/src/queue.ts:36-55` · key lines: 41, 48, 53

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
    await gitHubWorks(db)
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error
    // The reason and the status, without the repository: its name is nobody's business.
    console.error(`[insights] the issues wait: ${error.message}`)
    if (error.reason === 'token' || error.reason === 'limit') await pauseGitHub(db, later, error.reason === 'token' ? now : undefined)
  }
}
```

- Что делает: берёт одну работу из очереди: прочитать изменённые issue, обновить существующий или создать новый. Отказ GitHub-а пишет в log только причину и код; отказ token-а и предел запросов останавливают очередь на час.
- Почему здесь: Ticket называет `queue.ts` и просит одну работу за запуск: у расписания на плане Free 10 ms CPU и 50 запросов.
- Без него: отказ одного запроса терял бы работу или повторялся каждые десять минут.
- Требование: [5. Token не работает](../issues/07-bug-ticket-ы-на-github.md#5-token-не-работает)
- Риски и пробелы test-ов: настоящий GitHub не вызывался; время CPU на настоящем плане не измерено.

## 3. Кому достаётся работа

Code: `insights-server/src/store.ts:314-338` · key lines: 317, 319, 322, 323

```ts
export async function takeJob(db: Database, now: string, later: string): Promise<Job | undefined> {
  const { results } = await db
    .prepare(
      `UPDATE issue_jobs SET after = ?2 WHERE fingerprint = (
         SELECT issue_jobs.fingerprint FROM issue_jobs LEFT JOIN issues ON issues.fingerprint = issue_jobs.fingerprint
         WHERE after <= ?1 AND NOT EXISTS (SELECT 1 FROM settings WHERE name = 'github_pause' AND value > ?1) AND CASE
           WHEN issue_jobs.fingerprint = '${READING}' THEN 1
           WHEN issues.number IS NOT NULL THEN ${TO_TELL} OR issues.synced < ?3
           ELSE (SELECT count(*) FROM issues AS made WHERE made.created = ?3 AND made.fingerprint <> issue_jobs.fingerprint) < ${ISSUES_PER_DAY} END
         ORDER BY CASE WHEN ${TO_TELL} THEN 0 WHEN issue_jobs.fingerprint = '${READING}' THEN 1 WHEN issues.number IS NULL THEN 2 ELSE 3 END,
           (SELECT sum(count) FROM group_days JOIN installs ON installs.id = install AND known = 1 WHERE group_days.fingerprint = issue_jobs.fingerprint) DESC,
           issue_jobs.fingerprint
         LIMIT 1)
       RETURNING fingerprint`,
    )
    .bind(now, later, now.slice(0, 10))
    .all<{ fingerprint: string }>()
  const fingerprint = results[0]?.fingerprint
  if (fingerprint === undefined) return undefined
  const issues = await db
    .prepare('SELECT number, synced, commented, void, back, problem, told FROM issues WHERE fingerprint = ?1')
    .bind(fingerprint)
    .all<NonNullable<Job['issue']>>()
  return { fingerprint, issue: issues.results[0] }
}
```

- Что делает: одним запросом выбирает работу, которую можно сделать сейчас, и сразу переносит её следующую попытку на час вперёд.
- Почему здесь: весь SQL сервера лежит в `store.ts`; так записано в шапке файла.
- Без него: два запуска сразу взяли бы одну работу, а прерванный запуск нуждался бы в отдельной уборке.
- Требование: [1. Когда создаётся issue](../issues/07-bug-ticket-ы-на-github.md#1-когда-создаётся-issue)
- Риски и пробелы test-ов: два одновременных запуска test не проверяет: замена D1 выполняет запросы по одному, а сам выбор и перенос — один запрос.

## 4. Второго issue нет

Code: `insights-server/src/queue.ts:57-73` · key lines: 62, 64, 68

```ts
async function makeIssue(db: Database, github: GitHub, { fingerprint, issue }: Job, today: string): Promise<void> {
  const facts = await factsOf(db, fingerprint)
  // The owner has taken the installation out of the known ones since, or removed the error.
  if (!facts) return dropJob(db, fingerprint)
  // There is a row, but no number: GitHub was asked, and no answer came. The issue may be there.
  let number = issue && (await github.newest()).find(({ body }) => body?.includes(markOf(fingerprint)))?.number
  if (number === undefined) {
    await reserveIssue(db, fingerprint, today)
    try {
      number = await github.create({ title: titleOf(facts), body: bodyOf(fingerprint, facts) })
    } catch (error) {
      if (error instanceof GitHubError && error.reason !== 'lost') await releaseIssue(db, fingerprint)
      throw error
    }
  }
  await issueMade(db, fingerprint, number, today)
}
```

- Что делает: строка `issues` без номера появляется до запроса. Есть такая строка — запрос уже уходил, и сначала issue ищут по невидимой метке среди последних 100. Явный отказ строку убирает.
- Почему здесь: создание не повторяемо само по себе: ответ может потеряться после того, как issue создан.
- Без него: потерянный ответ давал бы второй issue об одной ошибке.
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
    .replace(/^/gm, '  ')
  const fence = '`'.repeat(Math.max(3, ...Array.from(text.matchAll(/`+/g), ([row]) => row.length + 1)))
  return `${fence}text\n${text}\n${fence}`
}
```

- Что делает: убирает управляющие знаки, ломает начало HTML-комментария, сдвигает каждую строку на два знака и берёт ограду длиннее любых кавычек в тексте.
- Почему здесь: через эту функцию проходит каждый чужой текст тела: шаблон, функции, пример, причина.
- Без него: строка `Fixed in: 1` в примере стала бы командой серверу, а `@name` — письмом постороннему человеку.
- Требование: [2. Что в issue](../issues/07-bug-ticket-ы-на-github.md#2-что-в-issue)
- Риски и пробелы test-ов: как GitHub рисует такой текст, проверено правилом ограды в test-е, а не на самом GitHub.

## 6. Текст человека не меняется

Code: `insights-server/src/issues.ts:104-107` · key lines: 106

```ts
export function withFacts(body: string, facts: Facts): string | undefined {
  const place = placeOf(body)
  return place && `${body.slice(0, place.from)}\n${blockOf(facts)}\n${body.slice(place.to)}`
}
```

- Что делает: меняет только то, что стоит между двумя метками; без меток возвращает `undefined`, и числа уходят комментарием.
- Почему здесь: владелец пишет в тот же текст `Fixed in`, `Tell users` и свои заметки.
- Без него: ежедневное обновление чисел стирало бы слова владельца.
- Требование: [2. Что в issue](../issues/07-bug-ticket-ы-на-github.md#2-что-в-issue)
- Риски и пробелы test-ов: правка человека в долю секунды между чтением и записью пропадёт: условной записи issue у GitHub нет.

## 7. Ошибка вернулась

Code: `insights-server/src/store.ts:82-84` · key lines: 84

```ts
const COME_BACK = `
  UPDATE issues SET back = groups.last_build, void = issues.fixed_in, fixed_in = NULL, tell_users = NULL, fixed_day = NULL
  FROM groups WHERE groups.fingerprint = issues.fingerprint AND issues.fixed_in <= groups.last_build`
```

- Что делает: снимает «исправлено», если знакомая установка прислала ошибку из сборки `Fixed in` или новее, и запоминает обе сборки: одна уйдёт в комментарий, другая больше не действует.
- Почему здесь: один и тот же запрос выполняется после Report-а и после чтения issue, поэтому порядок этих двух событий не важен.
- Без него: друзья видели бы «Fixed» об ошибке, которая у них есть.
- Требование: [3. «Исправлено»](../issues/07-bug-ticket-ы-на-github.md#3-исправлено)
- Риски и пробелы test-ов: сборки карантина не участвуют: `groups.last_build` меняют только знакомые установки.

## 8. Что сознательно не меняли

Схема в `src/shared/insights/` прежняя, клиент тоже: ответ уже умел нести `fixed`, показывает его Ticket 11. Issue сервер не закрывает и не объединяет.

- Требование: [Чего здесь нет](../issues/07-bug-ticket-ы-на-github.md#чего-здесь-нет)

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/insights-issues.test.ts test/contract/insights-server.test.ts` — exit 0; `insights-issues` ещё раз с `--repeats 9` — exit 0.
- `npm run check` и `cf deploy --dry-run` в `insights-server/` — exit 0.
- Собранный Worker в workerd с локальной D1 и подставным GitHub прошёл путь от ошибки до «Back again».
- 48 mutant-ов, все красные; таблица — в «Итог» Ticket-а.

- Требование: [Готово, когда](../issues/07-bug-ticket-ы-на-github.md#готово-когда)

## Проверить себя

1. Почему строка в `issues` пишется до запроса к GitHub, а не после ответа?

   - Ответ: Ответ может не прийти, хотя issue создан. Строка без номера говорит следующей попытке, что сначала надо искать, и держит место из пяти за день.
   - Строки: `insights-server/src/queue.ts:57-73`

2. Человек стёр обе метки, а в примере чужой ошибки есть строка `Fixed in: 1`. Почему сервер её не послушает?

   - Ответ: Каждая строка чужого текста сдвинута на два пробела, а `Fixed in:` читается только с начала строки.
   - Строки: `insights-server/src/issues.ts:47-56`

3. Что станет с работой, если запуск оборвался посреди запроса?

   - Ответ: Её следующая попытка уже перенесена на час вперёд тем же запросом, который её выбрал, поэтому через час её возьмёт другой запуск.
   - Строки: `insights-server/src/store.ts:314-338`
