# Code story — worfy-insights 04: Сервер принимает Report: Cloudflare Worker и D1

Kind: pr · Epic: worfy-insights · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Report-ы, которые worfy соберёт у друзей, некуда отправить. Нужен свой открытый адрес, а он принимает запросы от кого угодно: размер, token, пределы и форма
данных проверяются на сервере.

- Требование: [Что получает человек](../issues/04-сервер-cloudflare.md#что-получает-человек)

## 2. Порядок проверок в одном месте

Code: `insights-server/src/index.ts:96-103` · key lines: 97, 98, 99, 101

```ts
async function readSigned<T extends { install: string }>(schema: Parameters<typeof parse<T>>[0], request: Request, db: Database, today: string): Promise<T> {
  const body = await readBody(request)
  const install = await installOf(request, db)
  if (!(await countRequest(db, install, today, body.length))) throw new Refusal(429)
  const data = parse(schema, body)
  if (data.install !== install) throw new Refusal(400, 'install')
  return data
}
```

- Что делает: читает тело не больше 64 KB, находит установку по token-у, засчитывает запрос, проверяет схему и сверяет `install` из тела с владельцем token-а.
- Почему здесь: Report и Diagnosis проходят один и тот же порядок из Ticket-а, поэтому он записан один раз для обоих.
- Без него: установка с настоящим token-ом могла бы присылать данные от имени другой, а сломанные запросы не считались бы в предел.
- Требование: [Запросы](../issues/04-сервер-cloudflare.md#2-запросы)
- Риски и пробелы test-ов: на каждую перестановку есть mutant; настоящий Workers runtime пройден руками через `cf dev`, в CI его нет.

## 3. Размер считается при чтении

Code: `insights-server/src/index.ts:32-48` · key lines: 33, 41

```ts
async function readBody(request: Request): Promise<Uint8Array> {
  if (Number(request.headers.get('content-length')) > REPORT_BYTES_MAX) throw new Refusal(413)
  const body = new Uint8Array(REPORT_BYTES_MAX)
  let size = 0
  if (!request.body) return body.subarray(0, 0)
  const reader = (request.body as ReadableStream<Uint8Array>).getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return body.subarray(0, size)
    if (size + value.length > REPORT_BYTES_MAX) {
      await reader.cancel()
      throw new Refusal(413)
    }
    body.set(value, size)
    size += value.length
  }
}
```

- Что делает: отказывает по заголовку, если он уже больше предела, а затем считает настоящие байты и бросает остаток.
- Почему здесь: Ticket требует и `Content-Length`, и настоящий размер, потому что заголовок пишет отправитель.
- Без него: тело с неверным `Content-Length` читалось бы целиком в память Worker-а.
- Требование: [Запросы](../issues/04-сервер-cloudflare.md#2-запросы)
- Риски и пробелы test-ов: сжатое тело не распаковывается и получает 400; отдельного test-а на это нет.

## 4. Счёт и предел — один запрос SQL

Code: `insights-server/src/store.ts:39-50` · key lines: 44

```ts
async function count(db: Database, install: string, day: string, bytes: number, maxRequests: number, maxBytes: number): Promise<boolean> {
  const { results } = await db
    .prepare(
      `INSERT INTO limits (install, day, requests, bytes) VALUES (?1, ?2, 1, ?3)
       ON CONFLICT (install, day) DO UPDATE SET requests = requests + 1, bytes = bytes + excluded.bytes
         WHERE requests < ?4 AND bytes + excluded.bytes <= ?5
       RETURNING requests`,
    )
    .bind(install, day, bytes, maxRequests, maxBytes)
    .all()
  return results.length > 0
}
```

- Что делает: добавляет запрос к счёту дня, только если он помещается в предел; отказ не пишет ни строки.
- Почему здесь: пределы заданы в Ticket-е; то, что отказ не пишет даже счётчик, — решение из раздела «Итог».
- Без него: два запроса сразу заняли бы одно последнее место, а зациклившийся клиент тратил бы дневные 100 000 строк D1.
- Требование: [Запросы](../issues/04-сервер-cloudflare.md#2-запросы)
- Риски и пробелы test-ов: предел регистраций общий, и его может занять кто угодно до конца дня.

## 5. Report записывается целиком и один раз

Code: `insights-server/src/store.ts:145-149` · key lines: 146, 148

```ts
  try {
    await db.batch(statements)
  } catch (error) {
    if (!(await hasReport(db, report))) throw error
  }
```

- Что делает: все строки одного Report-а идут одной транзакцией. Если она упала, потому что тот же Report уже записан, это не ошибка.
- Почему здесь: Ticket требует один `DB.batch` на Report и тот же ответ на повтор.
- Без него: повтор, пришедший одновременно с первым, получил бы 500, а сбой посередине оставил бы половину чисел.
- Чужой текст: строку ошибки, которую принёс карантин, первый Report знакомой установки заменяет своей; лишней записи это не стоит.
- Требование: [База](../issues/04-сервер-cloudflare.md#3-база)
- Риски и пробелы test-ов: откат проверен на замене D1 поверх `node:sqlite`, а не на D1 в Cloudflare.

## 6. IP не попадает в log Cloudflare

Code: `insights-server/cloudflare.config.ts:18-24` · key lines: 21

```ts
    observability: {
      // An invocation log keeps the headers of the request, and with them the IP address of the sender.
      // It is on by default. Without this line "the IP is not stored" is not true.
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: false },
      issues: { enabled: false },
    },
```

- Что делает: оставляет log самого Worker-а и выключает записи с заголовками запроса, traces и Issues.
- Почему здесь: Ticket называет эту строку, потому что invocation logs включены по умолчанию.
- Без него: Cloudflare хранил бы IP каждого отправителя, и обещание «IP не хранится» было бы неверным.
- Требование: [Папка `insights-server/`](../issues/04-сервер-cloudflare.md#1-папка-insights-server)
- Риски и пробелы test-ов: test читает файл как текст; что Cloudflare его исполняет, видно только после deploy-а.

## 7. Commit сервера — не новый Update

Code: `src/main/update/check.ts:16-17` · key lines: 17

```ts
/** The paths that change neither the app nor the Harness (spec R2); insights-server/ runs at Cloudflare. */
const NOT_THE_APP = [/^docs\//u, /^\.scratch\//u, /^test\//u, /^\.github\//u, /^insights-server\//u, /^[^/]+\.md$/u]
```

- Что делает: изменения только в `insights-server/` не считаются изменением приложения.
- Почему здесь: файл и причина названы в Ticket-е.
- Без него: каждый commit сервера друзья видели бы как новый Update и собирали бы ту же самую сборку.
- Требование: [Чтобы сервер не трогал приложение](../issues/04-сервер-cloudflare.md#5-чтобы-сервер-не-трогал-приложение)
- Риски и пробелы test-ов: копии со старым списком увидят commit этого Ticket-а как Update один раз, он меняет и `src/`.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts test/unit/update-check.test.ts` — exit 0. 62 mutant-а, 61 красный, один равнозначный.
- `cf deploy --dry-run` — exit 0. В `cf dev` с локальной D1 пройдены register, report, повтор и diagnosis; самый большой набор строк — 119 записанных.
- Не проверено: deploy, вход и время CPU в Cloudflare.

## Проверить себя

1. Почему уборка по дню из Report-а заставляет сервер проверять этот день?

   - Ответ: день присылает отправитель; запись на далёкое будущее никогда не стала бы старше 90 дней и осталась бы навсегда.
   - Строки: `insights-server/src/index.ts:107-107`

2. Почему запрос сверх предела не увеличивает счётчик?

   - Ответ: отказ, который пишет строку, сам тратил бы дневной запас записей D1, и один зациклившийся клиент остановил бы сервер для всех.
   - Строки: `insights-server/src/store.ts:44-44`
