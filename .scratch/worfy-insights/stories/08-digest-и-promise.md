# Code story — worfy-insights 08: Числа недели по ключу владельца и Promise

Kind: pr · Epic: worfy-insights · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Сервер копил Report-ы, issue и Diagnosis, но узнать из них, что ломается и чем пользуются, можно было только запросами SQL. Обещанного новой Feature никто с числами не сравнивал.

- Требование: [Что получает человек](../issues/08-digest-и-promise.md#что-получает-человек)

## 2. Читает только владелец

Code: `insights-server/src/index.ts:112-117` · key lines: 113, 116

```ts
async function checkOwner(request: Request, ownerKey = ''): Promise<void> {
  const given = /^Bearer ([!-~]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
  const key = ownerKey.trim()
  // The hashes have one length, whatever was sent.
  if (!same(await sha256(given), await sha256(key)) || key.length < OWNER_KEY_MIN) throw new Refusal(401)
}
```

- Что делает: сравнивает SHA-256 присланного и заданного ключа за постоянное время. Нет ключа, неверный, короткий или ещё не заданный дают один и тот же 401.
- Почему здесь: Ticket просит один ответ на все отказы. Проверка идёт раньше имени недели: иначе 400 и 401 отличали бы верное имя от неверного и без ключа.
- Без него: адрес сервера открыт, и числа недели прочёл бы каждый, кто его знает.
- Требование: [1. Digest](../issues/08-digest-и-promise.md#1-digest)
- Риски и пробелы test-ов: числа попыток сервер не ограничивает: защищает длина ключа, поэтому короткий не принимается.

## 3. Когда неделя считается заново

Code: `insights-server/src/digest.ts:246-258` · key lines: 253, 254, 256

```ts
export async function weekFrom(db: Database, monday: string | undefined, time: number): Promise<Week | undefined> {
  const running = mondayBefore(time, 0)
  const from = monday ?? mondayBefore(time, 1)
  if (from > running) return undefined
  const { results } = await db.prepare('SELECT counted, json FROM weeks WHERE week = ?1').bind(weekOf(from)).all<{ counted: string; json: string }>()
  const [kept] = results
  // A week after its end no Report of it is waited for.
  const stands = kept && (kept.counted >= dayBefore(from, -14) || Date.parse(kept.counted) > time - FRESH_MS)
  const tooOld = from < dayBefore(running, COUNT_BACK_DAYS)
  if (!kept && tooOld) return undefined
  const digest = kept && (stands || tooOld) ? (JSON.parse(kept.json) as Digest) : await countAndKeep(db, from, time, false)
  return { ...digest, running: weekOf(running), weeks: await weeksOf(db) }
}
```

- Что делает: отдаёт сохранённые числа, если они моложе 10 минут или посчитаны через неделю после конца своей. Иначе считает заново. Для недели старше 12 недель не считает: её Diagnosis уже удалены.
- Почему здесь: Ticket ограничивает подсчёт идущей недели одним в 10 минут. То же правило для только что закончившейся — решение этого Ticket-а: Report о воскресенье приходит в понедельник или позже.
- Без него: число установок понедельника осталось бы навсегда, хотя часть Report-ов ещё в пути.
- Требование: [1. Digest](../issues/08-digest-и-promise.md#1-digest)
- Риски и пробелы test-ов: Report, который опоздал больше чем на неделю, в числа уже не попадёт.

## 4. Окно Promise у каждой установки своё

Code: `insights-server/src/digest.ts:117-143` · key lines: 118, 125, 126, 134, 138

```ts
const promises = (db: Database, { from, to }: Days, until: string): Statement => {
  const window = (table: string): string => `${table}.day BETWEEN begun.day AND min(${after('begun.day', WINDOW_DAYS - 1)}, ?3)`
  return db
    .prepare(
      `WITH promise AS (
         SELECT key, value, value ->> 'released' AS released, value ->> 'build' AS build FROM json_each((SELECT value FROM settings WHERE name = 'promises'))
         WHERE released <= ?2 AND ${after('released', REPEAT_DAYS - 1)} >= ?1),
       begun AS (
         SELECT key, install, min(day) AS day FROM promise CROSS JOIN installs CROSS JOIN code_days ON code_days.install = installs.id AND day BETWEEN released AND ?3
         WHERE known = 1 AND code_days.build >= promise.build GROUP BY key, install),
       reported AS (
         SELECT key, count(*) AS days FROM begun CROSS JOIN code_days ON code_days.install = begun.install AND ${window('code_days')} GROUP BY key, begun.install)
       SELECT value AS promise,
         (SELECT count(*) FROM reported WHERE key = promise.key AND days >= ${ACTIVE_DAYS}) AS active,
         CASE value ->> 'measure' WHEN 'feature' THEN
           (SELECT count(*) FROM (SELECT 1 FROM begun CROSS JOIN usage_days
              ON usage_days.feature = value ->> 'feature' AND usage_days.install = begun.install AND ${window('usage_days')}
            WHERE begun.key = promise.key GROUP BY begun.install HAVING count(*) >= 2))
         ELSE
           (SELECT coalesce(sum(count), 0) FROM begun CROSS JOIN group_days
              ON group_days.fingerprint = value ->> 'fingerprint' AND group_days.install = begun.install AND ${window('group_days')}
            WHERE begun.key = promise.key AND group_days.build >= promise.build)
         END AS got
       FROM promise ORDER BY key`,
    )
    .bind(from, to, until)
}
```

- Что делает: находит первый Report установки на обещанной сборке, не раньше выпуска, и считает только 14 дней от него: дни с Report-ом, дни с Feature или случаи ошибки. Случай считается, только если ошибка была в этот день на обещанной сборке или новее.
- Почему здесь: суммы считает SQL, как просит Ticket: у запуска 10 ms CPU. Обещания берутся прямо из `settings`, отдельного запроса за ними нет.
- Без него: друг, который обновился на десятый день, выглядел бы как тот, кому Feature не нужна, а случаи прежней сборки утром в день обновления превратили бы верное исправление в `REMOVE`.
- Требование: [2. Promise](../issues/08-digest-и-promise.md#2-promise)
- Риски и пробелы test-ов: если в один день ошибка была и на прежней сборке, и на новой, считаются все случаи этого дня: сборка хранится одна на день. Число прочитанных строк измерено на D1 в workerd отдельно.

## 5. Предложение — после срока и один раз

Code: `insights-server/src/digest.ts:161-175` · key lines: 164, 165, 173

```ts
function promiseRow({ promise, active, got }: PromiseSums, earlier: Proposed[], today: string, until: string): PromiseRow | undefined {
  const promised = JSON.parse(promise) as Promised
  const last = dayBefore(promised.released, 1 - WINDOW_DAYS)
  const over = last <= until
  if (earlier.some(({ week, id }) => id === promised.id && week >= weekOf(last))) return undefined
  return {
    id: promised.id,
    measure: promised.measure,
    ...(promised.measure === 'feature' ? { subject: promised.feature, promised: promised.target } : { subject: promised.fingerprint, promised: promised.atMost }),
    got,
    active,
    day: Math.min(daysFrom(promised.released, today), WINDOW_DAYS),
    proposal: over ? proposalOf(promised, { active, got }) : null,
  }
}
```

- Что делает: пока 14-й день не прошёл, предложения нет. После срока строка скрыта, только если предложение уже стоит в сохранённых числах одной из прошлых недель; `NOT ENOUGH DATA` не в счёт.
- Почему здесь: `earlier` — предложения из таблицы `weeks`, то есть то, что владелец мог прочесть, а не пересчёт по сегодняшним данным. Своя неделя туда не входит, поэтому повторный подсчёт строку не прячет.
- Без него: одно и то же предложение приходило бы каждую неделю. А если бы «уже сказано» выводилось из сегодняшних данных, опоздавший Report спрятал бы предложение, которого никто не видел.
- Требование: [2. Promise](../issues/08-digest-и-promise.md#2-promise)
- Риски и пробелы test-ов: предложение, которое появилось при втором подсчёте недели, стоит в ней, а не в новой: владельцу нужно открыть прошлую неделю.

## 6. Что говорят числа

Code: `insights-server/src/promises.ts:66-70` · key lines: 67, 68

```ts
export function proposalOf(promise: Promised, { active, got }: Pick<PromiseRow, 'active' | 'got'>): NonNullable<PromiseRow['proposal']> {
  if (active < ACTIVE_MIN) return 'NOT ENOUGH DATA'
  const [kept, half] = promise.measure === 'feature' ? [got >= promise.target, 2 * got >= promise.target] : [got <= promise.atMost, got <= 2 * promise.atMost]
  return kept ? 'KEEP' : half ? 'REWORK' : 'REMOVE'
}
```

- Что делает: одна таблица на две меры: у Feature больше — лучше, у ошибки меньше — лучше.
- Почему здесь: Ticket называет файл `promises.ts`; функция без базы, поэтому каждая строка таблицы проверена unit test-ом.
- Без него: на границе, например ровно половина, решение зависело бы от того, кто читает числа.
- Требование: [2. Promise](../issues/08-digest-и-promise.md#2-promise)
- Риски и пробелы test-ов: нет: проверены обе меры, 7 и 8 активных, ровно половина и ровно вдвое.

## 7. Неверный файл ничего не ломает

Code: `insights-server/src/promises.ts:54-63` · key lines: 58, 62

```ts
export async function readPromises(db: Database): Promise<void> {
  let read: Promised[] | string
  try {
    const response = await fetch(`https://raw.githubusercontent.com/${UPDATE_REPO}/main/insights-server/promises.json`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    read = response.ok ? readFrom(await response.text()) : `GitHub answered ${response.status}`
  } catch {
    read = 'GitHub did not answer'
  }
  await (typeof read === 'string' ? promisesNotRead(db, read) : keepPromises(db, JSON.stringify(read)))
}
```

- Что делает: раз в сутки берёт `promises.json` с `main`. Не ответили, не 200, не JSON или не по схеме — остаётся прошлый, а в числах недели стоит причина.
- Почему здесь: Ticket просит менять обещания без deploy-а. Чтение стоит в ночном запуске: digest идёт отдельно и в сеть не ходит.
- Без него: опечатка в одном PR стёрла бы все идущие обещания.
- Требование: [2. Promise](../issues/08-digest-и-promise.md#2-promise)
- Риски и пробелы test-ов: настоящий GitHub не вызывался.

## 8. Health не жалуется зря

Code: `insights-server/src/store.ts:553-560` · key lines: 554

```ts
export async function whatWaits(db: Database): Promise<('issues' | 'causes')[]> {
  const asks = `(${LOOKS} = 'server' OR EXISTS (SELECT 1 FROM diagnose_jobs WHERE install = installs.id AND ${TO_ASK}))`
  const { results } = await db
    .prepare(`SELECT name FROM settings WHERE name = 'github_failed' OR (name = 'diagnose_failed' AND EXISTS (SELECT 1 FROM installs WHERE ${LOOKED_FOR} AND ${asks}))`)
    .all<{ name: string }>()
  const names = results.map(({ name }) => name)
  return [...(names.includes('github_failed') ? (['issues'] as const) : []), ...(names.includes('diagnose_failed') ? (['causes'] as const) : [])]
}
```

- Что делает: `causes` ждут, только если ищет сам сервер или у него есть незакрытый вопрос. Установка, которая ищет сама, больше не считается.
- Почему здесь: мелочь Ticket-а 09. Числа недели берут этот же ответ, второго правила нет.
- Без него: после перехода на поиск на машине `/v1/health` вечно говорил бы `causes wait`.
- Требование: [1. Digest](../issues/08-digest-и-promise.md#1-digest)
- Риски и пробелы test-ов: нет.

## 9. Что сознательно не меняли

Экрана нет, это Ticket 12. Сервер не выключает Feature и не создаёт issue «убрать»: решает владелец. Report-ы и ID установок наружу по-прежнему не отдаются.

- Требование: [Чего здесь нет](../issues/08-digest-и-promise.md#чего-здесь-нет)

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` — exit 0.
- `npm run check` и `cf deploy --dry-run` в `insights-server/` — exit 0.
- Собранный Worker в workerd с локальной D1: ночь, понедельник, 401 и ответ; 60 установок и 400 дней — 8 запросов и 21 940 строк на неделю.
- 90 mutant-ов, все красные; таблица — в «Итог» Ticket-а.

- Требование: [Готово, когда](../issues/08-digest-и-promise.md#готово-когда)

## Проверить себя

1. Почему числа закончившейся недели меняются ещё неделю, а потом нет?

   - Ответ: Report приходит не раньше следующего дня, а от выключенного компьютера позже. Через неделю после конца числа считаются последний раз, и дальше сервер отдаёт сохранённые.
   - Строки: `insights-server/src/digest.ts:246-258`

2. Восьмая установка получила сборку на девятый день. Что увидит владелец через 14 дней и что неделей позже?

   - Ответ: Сначала `NOT ENOUGH DATA`: у неё ещё нет 7 дней с Report-ом. Когда они наберутся, активных станет 8, и появится предложение; в следующих неделях строки уже не будет.
   - Строки: `insights-server/src/digest.ts:161-175`

3. В `promises.json` на `main` попала опечатка. Что станет с обещаниями, которые идут?

   - Ответ: Ничего: файл проходит схему целиком или не принимается вовсе. Действует прошлый, а в числах недели стоит `promises.json was not read` с местом ошибки.
   - Строки: `insights-server/src/promises.ts:54-63`
