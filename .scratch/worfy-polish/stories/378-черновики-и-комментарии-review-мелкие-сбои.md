# Code story — worfy-polish 378: Черновики review и комментарии к diff переживают сбой записи

Kind: pr · Epic: worfy-polish · Ticket: 378 · PR: - · Language: ru

## 1. Что было не так

Короткий сбой диска или storage превращался в видимую ошибку: готовый review стоял «пишется», запись падала через 20–50 ms, слова черновика
попадали в log, отклонённый комментарий ждал следующей правки.

- Требование: [Что происходит](../issues/378-черновики-и-комментарии-review-мелкие-сбои.md#что-происходит)

## 2. Отметка конца пробуется снова

Code: `src/main/github/pr-review-agent.ts:424-435` · key lines: 429, 432

```ts
    entry.ending = true
    try {
      await this.deps.drafts.setAgent(pull.root, pull.repo, pull.number, { agent: { sessionId: entry.sessionId, state: over } })
    } catch (error) {
      // Not taken, so nothing writes it later (a write the disk refused is taken, and drafts tries it again): the next look does.
      entry.ending = false
      if (!entry.told) this.warn(`[pr-review] the Agent review of ${pull.repo}#${pull.number} is over, its draft is not marked ${over} yet: ${String(error)}`)
      entry.told = true
      return
    }
    await this.end(key)
    this.deps.changed({ projectId: pull.projectId, repo: pull.repo, number: pull.number })
```

- Что делает: ставит `done` или `stopped`; ошибка снимает `ending`, и следующая проверка, через `AGENT_POLL_MS`, пробует ещё раз. В log идёт одна строка на watch.
- Почему здесь: ticket называет этот файл и поле `ending`.
- Без него: `ending` оставался `true`, каждая следующая проверка сразу выходила, и Finish review ждал Stop.
- Требование: [Что делаем](../issues/378-черновики-и-комментарии-review-мелкие-сбои.md#что-делаем)
- Риски и пробелы test-ов: отказ чтения в test-е подставлен; число повторов не ограничено, пока сам черновик читается.

## 3. Черновик, который не читается в момент конца

Code: `src/main/github/pr-review-agent.ts:401-411` · key lines: 405, 408

```ts
    if (draft === null && problem !== null) {
      // Not read this time (a file being replaced, a disk busy for a moment): the next look reads it — while the
      // Session writes, and for END_LOOKS more once it is over. Then the draft cannot be marked: the watch ends as it is,
      // and the view reads the draft again, which shows the reason or marks it (settled).
      if (over === null || ++entry.unread < END_LOOKS) return
      this.warn(`[pr-review] the Agent review of ${pull.repo}#${pull.number} is over, its draft was not marked ${over}: ${problem}`)
      await this.end(key)
      this.deps.changed({ projectId: pull.projectId, repo: pull.repo, number: pull.number })
      return
    }
    entry.unread = 0
```

- Что делает: даёт законченному review `END_LOOKS` проверок; потом кончает watch и зовёт view перечитать черновик.
- Почему здесь: это вторая дорога к тому же «пишется»: раньше watch кончался с первого же неудачного чтения, и view об этом не узнавал.
- Без него: отказ чтения на полсекунды оставлял review без отметки.
- Требование: [Что делаем](../issues/378-черновики-и-комментарии-review-мелкие-сбои.md#что-делаем)
- Риски и пробелы test-ов: после отказа от повторов законченный review может получить «Agent stopped» вместо «done»; комментарии остаются.

## 4. Причина без текста черновика

Code: `src/main/github/pr-review-draft.ts:369-375` · key lines: 371, 373

```ts
function jsonOf(text: string, file: string): unknown {
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    throw new ReviewDraftRefusal(`The review draft ${file} is not JSON (${text.length} characters)`)
  }
}
```

- Что делает: разбирает JSON и в отказе называет файл и число символов.
- Почему здесь: ticket называет `JSON.parse` этого файла; той же функцией теперь читает и `prune`, чья ошибка тоже шла в log.
- Без него: V8 цитирует место ошибки, то есть слова комментария.
- Требование: [Что делаем](../issues/378-черновики-и-комментарии-review-мелкие-сбои.md#что-делаем)
- Риски и пробелы test-ов: места ошибки в файле причина больше не называет.

## 5. Отказ lock-а считается по времени

Code: `src/main/github/pr-review-draft.ts:430-443` · key lines: 438, 439, 440

```ts
function lockTries(file: string, patience = { ms: REFUSED_MS }): () => boolean {
  let refusedSince: number | null = null
  return () => {
    let lock: number | null = null
    try {
      lock = openSync(lockOf(file), 'wx')
    } catch (error) {
      if (!BUSY.has(codeOf(error) ?? '')) throw error
      refusedSince = codeOf(error) !== 'EEXIST' && !lockThere(file) ? (refusedSince ?? Date.now()) : null
      if (refusedSince !== null && Date.now() - refusedSince >= patience.ms) {
        patience.ms = 0
        throw error
      }
    }
```

- Что делает: помнит, когда начались отказы подряд без чужого lock-а, и бросает ошибку через `REFUSED_MS`; отказ при чужом lock-е счёт обнуляет. При выходе `patience` одна на все ждущие черновики: после первой секунды остальным остаётся по одной попытке.
- Почему здесь: ticket называет `REFUSED_TRIES` здесь и в `harness/bin/pr-review-draft`; там то же правило и то же число.
- Без него: антивирус, взявший папку на 50 ms, давал человеку ошибку записи, а script агента падал.
- Требование: [Что делаем](../issues/378-черновики-и-комментарии-review-мелкие-сбои.md#что-делаем)
- Риски и пробелы test-ов: настоящий антивирус и Windows не запускались; в папке без права на запись каждая попытка теперь длится секунду. Если первый черновик исчерпал её при выходе, короткий отказ другой папки уже не пережидается.

## 6. Отклонённый комментарий пишется при открытии Session

Code: `src/renderer/session/quote-store.ts:331-334` · key lines: 333

```ts
export function noteLiveQuotes(sessionId: string, key: string): void {
  liveKeys.set(sessionId, key)
  if (refused.size > 0) timer ??= setTimeout(flushQuotes, WRITE_DELAY_MS)
}
```

- Что делает: если storage что-то отклонил, ставит запись на `WRITE_DELAY_MS`; иначе не делает ничего.
- Почему здесь: ticket называет этот файл; эту функцию view зовёт, когда показывает живую Session.
- Без него: без новой правки запись ждала закрытия окна, и crash терял комментарий.
- Требование: [Что делаем](../issues/378-черновики-и-комментарии-review-мелкие-сбои.md#что-делаем)
- Риски и пробелы test-ов: storage в test-е подменён; полный storage покажет toast снова при каждом открытии.

## 7. Черновик run-а в момент его конца

Code: `src/main/github/pr-review-agent.ts:295-303` · key lines: 297, 301

```ts
      } catch (error) {
        if (error === LEAVE) break
        if (look >= END_LOOKS) {
          this.warn(`[pr-review] the draft of ${repo}#${number} was not marked ${over}: ${String(error)}`)
          break
        }
        await new Promise((resolve) => setTimeout(resolve, this.deps.pollMs ?? AGENT_POLL_MS))
      }
    }
```

- Что делает: если черновик не прочитался, конец run-а пробует снова через `AGENT_POLL_MS`, всего `END_LOOKS` раз; `LEAVE` значит, что менять нечего.
- Почему здесь: замечание review этого PR: у watch повтор появился, а конец run-а пробовал один раз.
- Без него: Schedule показывал done, а Review mode потом «Agent stopped».
- Требование: [Что делаем](../issues/378-черновики-и-комментарии-review-мелкие-сбои.md#что-делаем)
- Риски и пробелы test-ов: после `END_LOOKS` неудач расхождение остаётся; конец run-а тогда ждёт около 5 секунд.

## 8. Что сознательно не меняли

Пункт 5 и повтор вместе со следующей записью из пункта 4 уже исправлены в ticket 368. Код там не тронут, test-ы на месте и краснеют без той правки.
Порядок «`git show`, потом lock» в script-е прежний.

- Требование: [Готово, когда](../issues/378-черновики-и-комментарии-review-мелкие-сбои.md#готово-когда)

## 9. Как проверено

Восемь новых или изменённых test-ов были красными до правки. Четыре изменённых файла — с `--repeats 9`, exit 0; 21 файл прямых пользователей,
1323 test-а, exit 0; `pnpm typecheck` и `pnpm lint`, exit 0; 23 mutant-а красные. После review:
три test-файла черновиков с `--repeats 9` и ещё раз вместе с тремя файлами пользователей, exit 0; ещё 9 mutant-ов красные.

- Требование: [Готово, когда](../issues/378-черновики-и-комментарии-review-мелкие-сбои.md#готово-когда)

## Проверить себя

### 1. Почему отказ при записи отметки повторяется не здесь, а отказ при чтении — здесь?
Ответ: Отклонённая диском запись уже принята черновиком и повторяется им самим; при ошибке чтения изменение не принято, и повторить его может только watch.
Строки: `src/main/github/pr-review-agent.ts:429-432`

### 2. Почему отказ при чужом lock-е обнуляет счёт?
Ответ: Это не отказ папки, а другой писатель: его ждут `LOCK_WAIT_MS`, и секунда для него мала.
Строки: `src/main/github/pr-review-draft.ts:437-442`
