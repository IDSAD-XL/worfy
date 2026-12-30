# Code story — worfy-polish 596: Файлы пишутся с повтором, BOM читается, отказ connector-а назван верно

Kind: pr · Epic: worfy-polish · Ticket: 596 · PR: - · Language: ru

## 1. Что было не так

На Windows файл, который держит антивирус, терял запись в нескольких скриптах и hooks Harness-а: rename делали один раз. `settings.json` и
`profile.json`, сохранённые в Notepad, не читались из-за byte order mark. Отказ Slack или Jira агент получал чужими словами: непринятый сертификат
выглядел как «нет сети», а отказ самого сервиса с кодом -32000 — как потерянное соединение.

- Требование: [Что случилось](../issues/596-запись-файлов-bom-и-ответы-connector-ов.md#что-случилось)

## 2. Отказ TLS узнаётся по коду

Code: `src/main/integrations/auth/tokens.ts:162-168` · key lines: 165, 168

```ts
export function refusedByTls(error: unknown): 'certificate' | 'handshake' | null {
  if (!(error instanceof Error)) return null
  const code = codeOf(error) ?? ''
  if (CERTIFICATE.test(code)) return 'certificate'
  // The other side hung up in the middle of the handshake: node's words are the only sign, the code is ECONNRESET.
  const hungUp = error.cause instanceof Error && error.cause.message.includes('before secure TLS connection was established')
  return hungUp || HANDSHAKE.test(code) ? 'handshake' : null
```

- Что делает: отличает непринятый сертификат и неудачный handshake от остальных сбоев `fetch`.
- Почему здесь: рядом `couldNotReach`, которая выбирает слова о сбое; ticket говорит, что отказ TLS назван «нет сети».
- Без него: человек проверяет сеть, хотя дело в дате компьютера или в proxy, а агент слышит, что вызов мог выполниться.
- Требование: [Что получает человек](../issues/596-запись-файлов-bom-и-ответы-connector-ов.md#что-получает-человек)
- Риски и пробелы test-ов: обрыв посреди handshake node называет ECONNRESET, и узнать его можно только по словам node. Коды сняты с node внутри Electron.

## 3. Код -32000 от самого сервиса

Code: `src/main/integrations/proxy.ts:786-787` · key lines: 787

```ts
    // -32000 is a service's own code too, and the MCP SDK's for a connection that closed, which it says in these words.
    if (opened && error instanceof sdk.McpError && error.code === -32000 && !error.message.endsWith(': Connection closed')) return { kind: 'service', message, anew: true }
```

- Что делает: отдаёт агенту слова сервиса как отказ сервиса и просит открыть новое соединение к следующему вызову.
- Почему здесь: `failureOf` решает вид сбоя; ticket называет `proxy.ts` и этот код.
- Без него: отказ сервиса читался как сбой связи с припиской, что вызов мог выполниться.
- Требование: [Что случилось](../issues/596-запись-файлов-bom-и-ответы-connector-ов.md#что-случилось)
- Риски и пробелы test-ов: свой -32000 MCP SDK отличается только текстом «Connection closed». Сервис, который ответит ровно им, будет понят как закрытое соединение.

## 4. Отказ 401, после которого вход не удался

Code: `src/main/integrations/proxy.ts:770-774` · key lines: 773, 774

```ts
    // A 401 or 403, and the sign-in that followed it did not work: the call did not run. With no refresh token kept there
    // is nothing to try again: only a person's sign-in helps.
    if (afterRefusal(error) && !(error instanceof sdk.StreamableHTTPError) && !(error instanceof sdk.TemporarilyUnavailableError)) {
      if (this.store.secret(id, 'refresh') === undefined) return { kind: 'sign-in' }
      return { kind: 'connection', message: notRefreshed(scrubServiceText(error instanceof Error ? error.message : String(error), hidden)), refresh: true }
```

- Что делает: с refresh token-ом говорит, что вход не обновился и сохранён; без него просит войти.
- Почему здесь: ticket называет отказ после 401 с неудачным входом; вид сбоя решает `failureOf`.
- Без него: агент видел сырой текст страницы, которая не ответила, и слова о том, что вызов мог выполниться.
- Требование: [Что получает человек](../issues/596-запись-файлов-bom-и-ответы-connector-ов.md#что-получает-человек)
- Риски и пробелы test-ов: проверены ответ 503 и HTML вместо JSON. Обрыв сети на этих страницах MCP SDK глотает сам и идёт дальше.

## 5. Повторная отправка отвечает сама за себя

Code: `src/main/integrations/cut-answers.ts:136-139` · key lines: 137

```ts
          // The SDK sends the request again through this same place once it has signed in: that one's failure is its own.
          const last = waiting.get(message.id) === request
          waiting.delete(message.id)
          if (last && request.refused && typeof error === 'object' && error !== null) afterRefusals.add(error)
```

- Что делает: помечает ошибку «после отказа», только если это последняя отправка запроса.
- Почему здесь: повторную отправку после входа MCP SDK делает через этот же `send`; только здесь видны обе.
- Без него: вызов, ушедший во второй раз с новым token-ом и оборванный, считался бы невыполненным, и агент мог бы повторить его.
- Требование: [Что получает человек](../issues/596-запись-файлов-bom-и-ответы-connector-ов.md#что-получает-человек)
- Риски и пробелы test-ов: случай держит отдельный test в `test/contract/integrations-oauth.test.ts`.

## 6. Файл из Notepad читается

Code: `src/main/storage/json-text.ts:3-7` · key lines: 4

```ts
/** `text` without the byte order mark at its start: Notepad and Windows PowerShell 5 save UTF-8 with one, and JSON.parse refuses it. */
export const withoutBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

/** The value of the JSON `text` of a file, saved with a byte order mark or without; throws as JSON.parse does. */
export const parseJsonText = (text: string): unknown => JSON.parse(withoutBom(text))
```

- Что делает: снимает byte order mark перед `JSON.parse`.
- Почему здесь: общий модуль для всех мест main, где читаются `settings.json` и `profile.json`; Harness код из `src` брать не может и снимает знак у себя.
- Без него: файл, сохранённый в Notepad, для worfy сломан.
- Требование: [Что получает человек](../issues/596-запись-файлов-bom-и-ответы-connector-ов.md#что-получает-человек)
- Риски и пробелы test-ов: обратно знак не пишется. `gate/config.json` ticket не называет, его чтение не менялось.

## 7. Повтор rename, который не затирает чужую правку

Code: `harness/lib/rename-busy.cjs:19-27` · key lines: 22

```js
function renameBusy(from, to, still = () => true) {
    for (let attempt = 1; ; attempt++) {
        try {
            if (!still()) return false
            fs.renameSync(from, to)
            return true
        } catch (e) {
            if (!BUSY.has(e.code) || attempt >= TRIES) throw e
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS)
```

- Что делает: повторяет rename занятого файла и перед каждой попыткой спрашивает, можно ли ещё писать. Файл, который нельзя прочитать для ответа, тоже считается занятым: rename в этой попытке нет.
- Почему здесь: ticket запрещает второй helper; этот появился в ticket-е 546.
- Без него: пока черновик ответов занят, человек правит его в worfy, а `pr-reply-draft` пишет поверх.
- Требование: [Решения](../issues/596-запись-файлов-bom-и-ответы-connector-ов.md#решения)
- Риски и пробелы test-ов: на настоящей Windows не запускалось, занятый файл заменён отказом rename.

## 8. Что сознательно не меняли

`gate.mjs` и `pr-review-draft` не тронуты: свой повтор у них уже есть. Другие места без повтора и слова вида Jira о сертификате названы в итоге ticket-а.

## 9. Как проверено

Каждый новый test был красным на прежнем коде, кроме одного: локальный сервер, который завершился посреди вызова, держит прежнее поведение. Затем test-ы изменённых модулей и Harness-а, `types.sh`, eslint по изменённым файлам,
`check-feature-docs` и `pnpm install --frozen-lockfile` — exit 0. Настоящие сервисы, Windows, e2e и gate fast не запускались.

## Проверить себя

1. Почему после -32000 сервиса следующий вызов открывает новое соединение?
   - Ответ: так может отвечать сервис, который забыл прежнее соединение, и на старом он отвечал бы этим всегда.
   - Строки: `src/main/integrations/proxy.ts:786-787`
2. Сервис ответил 401, вход обновился, вызов ушёл снова и оборвался. Почему агенту скажут, что он мог выполниться?
   - Ответ: отметка «после отказа» ставится только ошибке последней отправки, а на последнюю отказа не было.
   - Строки: `src/main/integrations/cut-answers.ts:136-139`
3. Черновик ответов занят, и человек правит его в этот момент. Почему правка не пропадёт?
   - Ответ: перед каждой попыткой helper спрашивает `still`; файл изменился, и записи не будет, слияние начнётся заново.
   - Строки: `harness/lib/rename-busy.cjs:19-27`
