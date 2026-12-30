# Code story — worfy-mobile 09: Маленький сервер для push

Kind: pr · Epic: worfy-mobile · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Закрытому приложению на телефоне сказать о чём-то может только Apple, а Apple принимает запрос лишь с подписью ключом разработчика. На компьютере, где работают агенты, такой ключ мог бы прочитать любой из них. Отправлять уведомления было нечем.

- Требование: [Что строить](../issues/09-push-сервер.md#что-строить)

## 2. Сначала отправитель, потом всё остальное

Code: `push-server/src/index.ts:22-34` · key lines: 23, 28, 30, 32

```ts
async function push(request: Request, env: Env): Promise<Response> {
  if (!(await isSender(request, env))) return refuse(401)
  const body = await readBody(request)
  if (!body) return refuse(413)
  const parsed = pushSchema.safeParse(parseJson(body))
  // The place of the first issue. For a field that does not belong there it is the body: the name is the sender's text.
  if (!parsed.success) return Response.json({ field: parsed.error.issues[0]?.path.join('.') || 'body' }, { status: 400 })
  // By a hash: the token of a device is nobody's business, not even the counter's.
  if (!(await env.DEVICE_LIMIT.limit({ key: await sha256(parsed.data.device) })).success) return later(60)
  const outcome = await sendToApple(env, parsed.data, Date.now())
  if ('why' in outcome) log(outcome.why)
  return outcome.result === 'later' ? later(outcome.after) : Response.json({ result: outcome.result })
}
```

- Что делает: проверяет по порядку ключ, размер, поля и предел, и только потом обращается к Apple. В ответ идёт одно слово или имя поля, причина остаётся в log-е.
- Почему здесь: Ticket просит 401 до разбора тела, предел 60 push-ей в минуту без базы и log без token-а, IP и размера.
- Без него: адрес открыт всем, и чужой заставлял бы сервер читать тела, а зациклившийся компьютер засыпал бы телефон и Apple запросами.
- Требование: [Что строить](../issues/09-push-сервер.md#что-строить)
- Риски и пробелы test-ов: предел Cloudflare считает в каждом своём месте отдельно и приблизительно; в test-е счётчик подменён. Отказы 401 тоже тратят дневной запас запросов плана Free.

## 3. Кто может слать

Code: `push-server/src/sender.ts:18-26` · key lines: 20, 22, 25

```ts
export async function isSender(request: Request, { SENDER_KEY_HASH = '' }: SenderEnv): Promise<boolean> {
  // 32 random bytes in hex, and nothing else counts as a key: nobody guesses one, so nothing here has to slow a guess down.
  const key = /^Bearer ([0-9a-f]{64})$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  const expected = SENDER_KEY_HASH.trim().toLowerCase()
  if (!key || !/^[0-9a-f]{64}$/.test(expected)) return false
  const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
  // In a time that says nothing of where the two differ.
  return (crypto.subtle as WorkersSubtle).timingSafeEqual(bytes(await sha256(key.toLowerCase())), bytes(expected))
}
```

- Что делает: считает SHA-256 присланного ключа и сравнивает с заданным за постоянное время. Нет ключа, неверный ключ или ещё не заданный hash — один и тот же отказ.
- Почему здесь: Ticket велит держать ключ на компьютере, а на сервере только hash. Отдельная функция в отдельном файле нужна, чтобы потом заменить один ключ другим способом (ADR-0134, пункт 4).
- Без него: сервер с незаданным секретом мог бы принять кого угодно, а кто прочёл бы его настройки, получил бы и ключ.
- Требование: [Что строить](../issues/09-push-сервер.md#что-строить)
- Риски и пробелы test-ов: `timingSafeEqual` есть только в Workers; в test-е её роль играет функция Node, в workerd код проверен руками.

## 4. Одна подпись на 50 минут

Code: `push-server/src/apple.ts:81-92` · key lines: 83, 88, 89, 90

```ts
async function signatureFor(settings: Settings, now: number): Promise<string> {
  const of = [settings.keyId, settings.teamId, settings.key].join(' ')
  const inUse = (): string | undefined => (current?.of === of && now - current.at < SIGNATURE_MS ? current.token : undefined)
  const known = inUse()
  if (known !== undefined) return known
  const token = await sign(settings, now)
  // Another request may have been quicker. Its text is shared and not its promise: a promise belongs to the request that made it.
  const quicker = inUse()
  if (quicker !== undefined) return quicker
  current = { token, of, at: now }
  return token
}
```

- Что делает: отдаёт подпись из памяти, пока ей меньше 50 минут и ключ прежний. Иначе делает новую; если другой запрос успел раньше, берёт его подпись.
- Почему здесь: Ticket просит держать подпись в памяти до 50 минут. Apple принимает подпись час и просит не менять её чаще раза в 20 минут.
- Без него: новая подпись на каждый push, и Apple ответила бы `TooManyProviderTokenUpdates`.
- Требование: [Что строить](../issues/09-push-сервер.md#что-строить)
- Риски и пробелы test-ов: Cloudflare может держать несколько экземпляров Worker-а, у каждого своя подпись. Как часто это случается, не проверено.

## 5. Ответ Apple становится одним из четырёх слов

Code: `push-server/src/apple.ts:94-106` · key lines: 96, 98, 100, 101, 105

```ts
function outcomeOf(status: number, reason: string): Outcome {
  const why = `Apple answered ${status}`
  if (status === 200) return { result: 'sent' }
  // BadDeviceToken is also what a token of the other environment gets: then APNS_ENVIRONMENT is wrong (README.md).
  if (status === 410 || reason === 'BadDeviceToken') return { result: 'gone' }
  // The times are those of Apple's documentation, but for the minute, which it leaves open.
  if (status === 429) return { result: 'later', after: (reason === 'TooManyProviderTokenUpdates' ? 20 : 1) * MINUTE, why }
  if (status >= 500) return { result: 'later', after: 15 * MINUTE, why }
  if (reason === 'BadEnvironmentKeyIdInToken') return { result: 'refused', why: 'Apple refuses the key: it belongs to the other environment' }
  if (status === 403) return { result: 'refused', why: 'Apple refuses the key' }
  if (/Topic/.test(reason)) return { result: 'refused', why: 'Apple refuses the topic' }
  return { result: 'refused', why }
}
```

- Что делает: по коду и причине решает, забыть device token, повторить позже или не повторять. Слова Apple дальше этой функции не идут: `why` составлен из слов сервера и числа.
- Почему здесь: Ticket называет эти четыре ответа и запрещает тексты Apple в ответе.
- Без него: компьютер повторял бы push на удалённое приложение или бросал бы тот, который через минуту дошёл бы.
- Требование: [Что строить](../issues/09-push-сервер.md#что-строить)
- Риски и пробелы test-ов: ответы Apple взяты из документации, настоящий сервер Apple не спрашивали. Если среда задана неверно, живой телефон тоже получит `gone`.

## 6. Cloudflare не пишет заголовки в log

Code: `push-server/cloudflare.config.ts:24-33` · key lines: 26, 30

```ts
  workersDev: true,
  // One address only: a preview of a version would be a second open door with the same key of Apple behind it.
  previewUrls: false,
  observability: {
    // An invocation log keeps the headers of the request: the IP address of the computer and the key it sends with.
    // It is on by default. Without this line "nothing is kept" is not true.
    logs: { enabled: true, invocationLogs: false },
    traces: { enabled: false },
    issues: { enabled: false },
  },
```

- Что делает: оставляет строки самого сервера и выключает запись о каждом запросе. Второго адреса у Worker-а нет.
- Почему здесь: Ticket требует `invocationLogs: false`, как в `insights-server/`.
- Без него: IP компьютера и ключ отправителя лежали бы в log-е Cloudflare, хотя код сервера их не пишет.
- Требование: [Что строить](../issues/09-push-сервер.md#что-строить)
- Риски и пробелы test-ов: test держит саму строку настройки. Как ведёт себя настоящий Cloudflare, видно только после deploy-а, шаг 16 README.

## 7. Дойдёт ли запрос до Apple вообще

Code: `push-server/scripts/try-apns.mjs:35-42` · key lines: 36, 40

```js
    const { status, reason, error } = answer
    if (status === 403 && reason === 'MissingProviderToken') {
      say('Yes: Apple answered 403 MissingProviderToken. The request has arrived, so a Worker can send a push.')
      return true
    }
    if (error !== undefined) say(`No: the Worker got no answer from Apple (${error}). If it stays so, the computer has to send the push itself.`)
    else say(`No: the answer was ${status} ${reason ?? 'without a reason of Apple'}, not 403 MissingProviderToken.`)
    return false
```

- Что делает: спрашивает Apple из маленького Worker-а без ключа. Отказ самой Apple — хороший конец: запрос дошёл. После этого Worker удаляется при любом исходе.
- Почему здесь: Ticket просит узнать про HTTP/2 до покупки аккаунта Apple. Документация Cloudflare об этом молчит.
- Без него: неподходящий путь обнаружился бы только после ключа, приложения и deploy-а.
- Требование: [Что строить](../issues/09-push-сервер.md#что-строить)
- Риски и пробелы test-ов: скрипт с настоящим Cloudflare не запускался, это делает Orchestrator. В test-е и deploy, и Apple подменены.

## 8. Что сознательно не меняли

worfy ничего серверу не посылает: это Ticket 10. Проверить, что текст зашифрован, сервер не может, это дело компьютера. Срок хранения push-а не задан: Apple держит его до 30 дней, и только последний.

- Требование: [Что получает человек](../issues/09-push-сервер.md#что-получает-человек)

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/push-server.test.ts --repeats 9` — exit 0, 63 test-а.
- Lint всего репозитория, проверка типов, `npm run check` в `push-server/` — exit 0.
- `cf deploy --dry-run` для сервера и для пробного Worker-а — exit 0, ничего не отправлено.
- Собранный Worker в workerd с локальной подменой Apple: все четыре ответа, 401, 413, 400, одна подпись на два push-а; из 70 push-ей одному телефону до подмены дошли 60.
- 39 mutant-ов, все красные.

- Требование: [Готово, когда](../issues/09-push-сервер.md#готово-когда)

## Проверить себя

1. Два push-а пришли в одну секунду, подписи в памяти ещё нет. Сколько подписей увидит Apple?

   - Ответ: Одну. Подписать могут оба запроса, но второй перед записью смотрит ещё раз и берёт готовую.
   - Строки: `push-server/src/apple.ts:81-92`

2. Apple не ответила за 10 секунд. Что услышит компьютер и почему это не `refused`?

   - Ответ: `later` с `retry-after: 60`. Push мог и уйти, а мог и нет; повтор с той же меткой `collapse` заменит первый, поэтому повторить безопасно.
   - Строки: `push-server/src/apple.ts:118-145`

3. Владелец выложил сервер, но забыл `SENDER_KEY_HASH`. Кто сможет слать?

   - Ответ: Никто. Пустой hash не проходит проверку формы, и любой запрос получает 401.
   - Строки: `push-server/src/sender.ts:18-26`
