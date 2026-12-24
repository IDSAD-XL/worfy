# Code story — worfy-polish 347: Browser: browser_read и browser_screenshot говорят, что страница ещё грузится

Kind: pr · Epic: worfy-polish · Ticket: 347 · PR: - · Language: ru

## 1. Что было не так

После адреса, который не ответил за 20 s, `browser_read` и `browser_screenshot` показывали прежнюю или пустую страницу и не говорили, что новая
ещё грузится. Граница между «ещё грузится» и ошибкой в `browser_open` не была закреплена test-ами.

- Требование: [Что происходит](../issues/347-browser-read-говорит-что-страница-ещё-грузится.md#что-происходит)

## 2. Навигация, которую начал tool

Code: `src/main/browser/cdp.ts:548-560` · key lines: 552, 558, 559

```ts
      const navigation = { endsOnStop: false }
      const ended = () => {
        if (this.unfinished === navigation) this.unfinished = null
      }
      this.unfinished = navigation
      const sent = this.command('Page.navigate', { url })
      // Chromium answers when the navigation fails, another one takes its place, or its document is
      // about to come: also after the time limit below. One with no loader stayed inside the document.
      // Until that answer a stop of the loading may be of the document before it, so it ends nothing.
      sent.then((answer) => {
        if (isRecord(answer) && typeof answer.loaderId === 'string' && (answer.errorText ?? '') === '') navigation.endsOnStop = true
        else ended()
      }, ended)
```

- Что делает: запоминает навигацию до отправки `Page.navigate` и слушает ответ и после предела времени. Ошибка и навигация внутри документа снимают пометку; ответ с loader-ом оставляет её до нового документа.
- Почему здесь: `cdp.ts` назван в ticket-е; ответ `Page.navigate` виден только тому, кто послал команду.
- Без него: адрес, который отказал на 25-й секунде, оставил бы пометку навсегда.
- Требование: [Что делаем](../issues/347-browser-read-говорит-что-страница-ещё-грузится.md#что-делаем)
- Риски и пробелы test-ов: поздний ответ Chromium после отмены не проверялся на настоящем Chromium.

## 3. Новый документ снимает пометку

Code: `src/main/browser/cdp.ts:459-463` · key lines: 461, 463

```ts
    if (method === 'Page.frameNavigated' && isRecord(params.frame) && params.frame.parentId === undefined) {
      this.documentCount += 1
      this.unfinished = null
    }
    if (method === 'Page.frameStoppedLoading' && params.frameId === this.mainFrame && this.unfinished?.endsOnStop === true) this.unfinished = null
```

- Что делает: снимает пометку, когда главный frame перешёл на новый документ. Конец загрузки снимает её только после ответа сайта.
- Почему здесь: эта функция разбирает события страницы; по этому же событию считаются документы.
- Без него: пометка осталась бы на загруженной странице. А если верить любому концу загрузки, её снял бы и конец загрузки прежней страницы.
- Требование: [Что делаем](../issues/347-browser-read-говорит-что-страница-ещё-грузится.md#что-делаем)
- Риски и пробелы test-ов: порядок событий в test-ах задаёт поддельная страница.

## 4. Клик на медленную ссылку

Code: `src/main/browser/cdp.ts:535-536` · key lines: 536

```ts
      if (loading) await within(done, LOAD_MS, 'The page').catch(() => undefined)
      if (loading && requested && this.documentCount === documents) this.unfinished = { endsOnStop: true }
```

- Что делает: после предела времени помечает страницу, если клик или ввод запросил новую страницу, а она не пришла.
- Почему здесь: здесь вызов ждёт навигацию, которую вызвал клик или ввод; ticket говорит о навигации, которую начал tool.
- Без него: после клика по медленной ссылке `browser_read` молча отдал бы прежнюю страницу.
- Требование: [Что делаем](../issues/347-browser-read-говорит-что-страница-ещё-грузится.md#что-делаем)
- Риски и пробелы test-ов: навигация, которую страница начала позже 300 ms после клика, пометки не даёт.

## 5. Пометка берётся до и после чтения

Code: `src/main/browser/cdp.ts:669-672` · key lines: 670, 672

```ts
  private async looking<T>(look: () => Promise<T>): Promise<{ seen: T; loading: boolean }> {
    const before = this.unfinished !== null
    const seen = await look()
    return { seen, loading: before || this.unfinished !== null }
```

- Что делает: смотрит на незаконченную навигацию до команды и после её ответа.
- Почему здесь: `browser_read` и `browser_screenshot` проверяют это одинаково; ticket требует пометку в обоих ответах.
- Без него: дерево прежней страницы ушло бы без пометки, если новая пришла или навигация началась, пока шёл ответ.
- Требование: [Что делаем](../issues/347-browser-read-говорит-что-страница-ещё-грузится.md#что-делаем)
- Риски и пробелы test-ов: если страница пришла во время ответа, он ещё говорит «грузится»; следующий уже нет.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/browser-tools.test.ts --repeats 9` — exit 0; новые test-ы пометки были красными до правки.
- Test-ы модулей Browser (8 файлов), `pnpm lint`, `pnpm typecheck` — exit 0.
- 21 mutant, все красные. gate fast не запускался: полный run делает CI. Настоящий Chromium не запускался.

## Проверить себя

### 1. Почему до ответа сайта конец загрузки не снимает пометку?
Ответ: это может быть конец загрузки прежней страницы, которая ещё догружала своё. Новая страница при этом не пришла.
Строки: `src/main/browser/cdp.ts:548-560`

### 2. Адрес отказал на 25-й секунде, когда вызов уже ответил. Кто снимет пометку?
Ответ: слушатель ответа `Page.navigate`: предел времени ограничивает вызов, а не ожидание самого ответа.
Строки: `src/main/browser/cdp.ts:548-560`

### 3. Почему после клика мало увидеть, что страница грузится?
Ответ: скрипт с `document.open()` тоже грузит, но новой страницы не запрашивает и может не закончить никогда. Пометка осталась бы навсегда.
Строки: `src/main/browser/cdp.ts:535-536`
