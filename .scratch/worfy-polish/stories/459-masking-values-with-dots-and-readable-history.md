# Code story — worfy-polish 459: Masking: пароль с точкой или скобкой, читаемая история и остатки после 426, 427 и 437

Kind: pr · Epic: worfy-polish · Ticket: 459 · PR: - · Language: ru

## 1. Что было не так

Пароль `Tr0u.Kq9` в строке `.env` считался кодом и уходил открытым, а значение под `DB_PASS` секретом не считалось. В истории
на Linked machine было наоборот: `|production` после пароля скрывался и в обычном тексте. Когда `store.json` не открывался,
Linked machine не получала даже запросов разрешений.

- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)

## 2. Пароль с точкой или скобкой — не код

Code: `src/shared/masking/detectors.ts:429-446` · key lines: 445, 430

```ts
const CODE_WITH_DIGIT =
  /^(?:(?:process|config|settings|env|os|self|this|secrets|vars|var|local)(?:\.|\(|\[)|[A-Za-z_.]+(?:[([]["'`]|\[\d{1,2}\]$))/
/** The marks ASSIGNMENT stops at: at the end of a value they stay in the text, so `x;` and `x` are one value. */
const SEPARATORS = ',;&|)}]'

/** `value` without the characters of `marks` at its end. */
function trimEnd(value: string, marks: string): string {
  let end = value.length
  while (end > 0 && marks.includes(value[end - 1] ?? '')) end--
  return value.slice(0, end)
}

/** Whether `value`, the whole value of a line `name=value`, is code or a reference: `$X;`, `null`, `os.environ["X"]`, `self.token)`. */
function isLineOfCode(name: string, value: string, upper: boolean, cutBySpace: boolean): boolean {
  const isEmpty = (word: string): boolean => !isLiteral(word) || NOT_A_SECRET.test(word) || isNameOrFolder(name, word)
  // In an environment line few values are code, and a password may look like it.
  const mayBeCode = (word: string): boolean => !upper || !hasDigit(word) || CODE_WITH_DIGIT.test(word)
  const isCode = (word: string): boolean => isEmpty(word) || (DOTTED_IDENTIFIER.test(word) && mayBeCode(word))
```

- Что делает: под именем прописными буквами значение с цифрой считает кодом, только когда оно начинается как настройки, берёт index или вызов с именем в кавычках или маленький index.
- Почему здесь: ticket предложил правило «в коде нет цифры» и просил сузить его, если ссылки начнут скрываться. `config.auth.v2` и `process.env.OAUTH2_KEY` цифру имеют.
- Без него: `DB_PASSWORD=Tr0u.Kq9` и `ab(c1)` уходили открытыми.
- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `make(x1)` под таким именем теперь скрыт. Без цифры `horse.battery` остаётся открытым: от ссылки его не отличить.

## 3. Имя `pass` и слово `pass`

Code: `src/shared/masking/detectors.ts:332-337` · key lines: 334, 335, 336

```ts
function isWordPass(name: string, value: string, quoted: boolean, environment: boolean, before = ''): boolean {
  if (!/^pass$/i.test(name)) return false
  if (quoted) return OUTCOME.test(value) || /\?\s*$/.test(before)
  if (COUNT.test(value)) return true
  return !environment && (name.startsWith('P') || !hasDigit(value) || FILE_OR_VERSION_OR_TIME.test(value))
}
```

- Что делает: для имени из одного слова `pass` отличает отчёт и код от пароля: число, итог проверки, путь к файлу, версию, время, значение без цифры.
- Почему здесь: ticket просит скрывать значения под `pass` и `DB_PASS`, если `pass: 12 tests`, `--pass` и `if ok: pass` остаются видимыми.
- Без него: отчёты test-ов в истории потеряли бы числа и имена test-ов.
- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пароль без цифры под `pass:` вне строки `NAME=value` остаётся открытым, как и на main. `dbPass` именем пароля не считается.

## 4. Остаток помнит, за чем он стоял

Code: `src/shared/masking/placeholders.ts:104-120` · key lines: 106, 111, 116

```ts
  placeholderFor(type: ValueType, value: string, after?: string): string {
    const known = this.known(type, value)
    if (known !== undefined && type === 'SECRET' && after === undefined) this.seek(known)
    if (known !== undefined) return this.noteRest(known, after, false)
    const placeholder = this.next(type)
    this.byValue.set(valueKey(type, value), placeholder)
    this.keep(type, placeholder, value)
    return this.noteRest(placeholder, after, true)
  }

  /** `placeholder`, noted as one of a rest that follows `after`, or, without it, of a value by itself. */
  private noteRest(placeholder: string, after: string | undefined, isNew: boolean): string {
    if (after === undefined) this.rests.delete(placeholder)
    else if (isNew) this.rests.set(placeholder, new Set([after]))
    else this.rests.get(placeholder)?.add(after)
    return placeholder
  }
```

- Что делает: записывает в таблицу, что значение — только остаток и за каким placeholder-ом он стоял. Найденное само по себе перестаёт быть остатком.
- Почему здесь: ticket просит хранить остаток для восстановления и не искать его в тексте истории. Для этого таблица должна отличать его от пароля.
- Без него: `|production` после пароля искался бы в истории наравне с самим паролем.
- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в таблице, сохранённой прежней версией, такой записи нет: остатки там скрыты везде, как раньше.

## 5. Какой остаток может быть текстом

Code: `src/main/agent/session/masking.ts:538-550` · key lines: 547, 543

```ts
function readsAsText(rest: string): boolean {
  const plain = (letters: string, isName: boolean): boolean =>
    !MIXED_CASE.test(letters) || (isName && (letters.match(/\p{Lu}?\p{Ll}+|\p{Lu}+/gu)?.length ?? 0) * 3 <= letters.length)
  const words = (text: string, isName: boolean): boolean =>
    text.length < MIN_LETTERS && /^[\p{L}_.:/'-]*$/u.test(text) && (text.match(/\p{L}+/gu) ?? []).every((letters) => plain(letters, isName))
  return NEXT_ONE.test(rest) && rest.split(BETWEEN_WORDS).every((piece) => {
    const at = piece.indexOf('=')
    const name = piece.slice(0, Math.max(at, 0))
    const value = piece.slice(at + 1)
    if (value !== '' && saysSecret(name)) return false
    return words(name, true) && (/^\d{1,5}$/.test(value) ? at > 0 : words(value, false))
  })
}
```

- Что делает: считает текстом только остаток, который похож на следующую команду или настройку: `|production`, `;restart`, `;Uid=sa;Pwd=`.
- Почему здесь: правило задания важнее буквы ticket-а: detector читает и `)battery` в `Tr0ub4)battery` как остаток, а это половина пароля.
- Без него: при полном отказе от поиска вторая половина такого пароля стала бы видна там, где main её прячет.
- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пароль из двух обычных слов через `|` на вид тоже команда. Его вторую часть прячет шаг 6, но только рядом с первой.

## 6. Остаток в тексте истории

Code: `src/main/agent/session/masking.ts:801-807` · key lines: 802, 804

```ts
      const before = last?.end === start ? last.placeholder : placeholderBefore(text, start)
      if (parts.every((part) => 'after' in part && part.after !== undefined && !follows(part.after, before, text, start))) {
        // A rest stands in a text many times: each is searched once.
        const inside = insides.get(value) ?? this.knownIn(value, this.knownAlone)
        insides.set(value, inside)
        return inside.flatMap((piece) => (piece.is === 'value' ? [{ start: start + piece.start, end: start + piece.end, placeholder: piece.text }] : []))
      }
```

- Что делает: остаток, который не стоит за секретом, оставляет открытым, но прячет известные значения внутри него.
- Почему здесь: до этого места текст режется так же, как на main: detectors читают то же, и новых открытых мест от другого чтения не появляется.
- Без него: `the job |production is up` читался бы как `the job ‹PASSWORD_2› is up`.
- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: остаток, приклеенный к обычному слову (`a mule|battery`), теперь открыт, а на main был скрыт.

## 7. Длинное значение не режет короткое

Code: `src/main/agent/session/masking.ts:828-843` · key lines: 831, 838

```ts
  private broken(text: string, pieces: readonly Piece[]): Hidden[] {
    const taken = pieces.filter(({ is }) => is === 'value')
    const open = piecesOf(text).filter(({ is }) => is === 'open')
    return this.knownAlone.flatMap((value) => {
      if (value.others !== null || !text.includes(value.spelling)) return []
      let next = 0
      return open.flatMap((piece) => this.cut(piece, value)).flatMap(({ is, start, end, text: placeholder }) => {
        if (is !== 'value') return []
        while (next < taken.length && taken[next]!.end <= start) next++
        for (let at = next; at < taken.length && taken[at]!.start < end; at++) {
          if (taken[at]!.start > start || taken[at]!.end < end) return [{ start, end, placeholder }]
        }
        return []
      })
    })
  }
```

- Что делает: находит секреты таблицы, которые в тексте пересеклись с более длинным значением и потеряли часть. `joined` прячет их вместе.
- Почему здесь: правило задания: с `PASS` как именем пароля в таблице появились длинные остатки, и они резали кусок, скрытый человеком вручную.
- Без него: в `PASS=kestrel;Xk9Zq7;URL=…` со скрытым вручную `kestrel;Xk9Zq7` слово `kestrel` стало бы видно, хотя main его прячет.
- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: поиск идёт по каждому значению ещё раз. С 300 паролями в таблице и ими же в каждой строке 1 MB текста занимает 570 ms вместо 456.

## 8. `/clear`, пока пишет Subagent

Code: `src/main/agent/client-events.ts:390-394` · key lines: 394

```ts
    if (event.type === 'renamed') {
      // /clear, or the Session learned its id: a Subagent goes on with what it was writing, and its next piece may be the rest of a value.
      const blocks = this.bySession.get(event.from)
      this.bySession.delete(event.from)
      if (blocks !== undefined) this.bySession.set(sessionId, blocks)
```

- Что делает: переносит недописанные тексты со старого id Session на новый.
- Почему здесь: ticket называет `client-events.ts`: после `/clear` Subagent продолжает тот же текст, а события идут уже под новым id.
- Без него: следующий кусок считался бы началом текста, и конец ключа ушёл бы на Linked machine без начала, то есть открытым.
- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверено событиями в contract test-е, не настоящим Subagent-ом.

## 9. Таблица не читается, а запрос разрешения виден

Code: `src/main/agent/session/masking.ts:1002-1007` · key lines: 1002, 1006

```ts
      const table = readToShow(TABLES, () => deps.store.table(session))
      return new HistoryMasker({ table: () => table, saveTable: (of, next) => deps.store.saveTable(of, next) }, session, cwd, detect)
    } catch (error) {
      console.warn('[masking] could not read the table of a Session; a Linked machine is shown no text of it', error)
      return unreadable(session)
    }
```

- Что делает: когда `store.json` не открывается, отдаёт masker, который вместо каждого текста говорит «Not shown here…».
- Почему здесь: ticket просит поведение, как при нечитаемых настройках. Ошибка в этом месте отменяла событие целиком.
- Без него: Linked machine не узнала бы, что Session ждёт разрешения.
- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отказ файла в test-ах подставной. На настоящем диске Windows не проверялось.

## 10. Notice при доставке

Code: `src/main/agent/session/masking.ts:1107-1120` · key lines: 1111, 1117

```ts
  private opened(text: string, id: string | null, { maskedIn, reveal = [] }: CarriedMasking, tell: (notice: string) => void): string {
    // The table is read only when there is something to open.
    if (maskedIn === undefined || reveal.length === 0) return text
    try {
      return readAgain(() => {
        const same = reveal.filter((placeholder) => this.sameValue(placeholder, id, maskedIn))
        return same.length === 0 ? text : revealIn(text, same, this.tableFor(id))
      })
    } catch (error) {
      console.warn('[masking] could not read the table of the Session; the values sent as is go as their placeholders', error)
      if (reveal.some((placeholder) => text.includes(placeholder))) tell('worfy: the values opened in this message could not be read, so the agent gets their placeholders')
      return text
    }
  }
```

- Что делает: подставляет открытые человеком значения, когда сообщение уходит. Если таблица не читается, оставляет placeholder-ы и говорит об этом.
- Почему здесь: добавление к ticket-у: notice при постановке в очередь неверен, когда файл открылся до доставки. Через то же место идёт и `/btw`.
- Без него: chat говорил бы, что агент получил placeholder, хотя значение дошло.
- Требование: [Added by the orchestrator](../issues/459-masking-values-with-dots-and-readable-history.md#added-by-the-orchestrator-2026-12-25-from-the-third-round-of-437)
- Риски и пробелы test-ов: не записано.

## 11. «Send as is» в Needs you

Code: `src/renderer/project-panel/AskProblem.tsx:11-26` · key lines: 16, 19

```tsx
export function AskProblem({ problem, asIs = null }: { problem: string; asIs?: (() => void) | null }) {
  const readOnly = useReadOnly()
  return (
    <p className="w-needs-you__problem" role="alert">
      {problem}
      {isNotMasked(problem) && windowMachine() === null && asIs !== null ? (
        <>
          {' '}
          <button type="button" className="w-link w-needs-you__action" data-testid="needs-you-send-as-is" {...writeAction(readOnly, asIs, 'Send the message without Masking: the model gets the text as it stands here')}>
            Send as is
          </button>
        </>
      ) : null}
    </p>
  )
}
```

- Что делает: рядом с отказом Masking показывает «Send as is»; в окне Linked machine кнопки нет.
- Почему здесь: ticket называет `NeedsYou.tsx`: ответ в chat кнопку предлагает, а здесь её не было. Main такое сообщение с Linked machine отклоняет.
- Без него: ответить на Ticket из Needs you было бы нельзя, пока настройки не читаются.
- Требование: [Что происходит и что делаем](../issues/459-masking-values-with-dots-and-readable-history.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: кнопка проверена в jsdom, не в окне приложения.

## 12. Что сознательно не меняли

- `password=X&--token=Y` даёт два placeholder-а в сообщении и три в истории: ничего не открывается.
- Номер карты числом под обычным именем: ticket его исключает.
- Две части, склеенные без знака (`API_TOKEN=<A><B>`): таблица помнит склейку, а вторую часть отдельно нет. В сравнении с main это три текста из 1,3 млн.

## 13. Как проверено

- Девять изменённых test-файлов против кода main: exit 1, 51 красный test. С исправлением они и `linked-texts.test.ts` с `--repeats 9`: exit 0.
- 150 test-файлов, которые обращаются к Masking и Needs you: exit 0. `pnpm typecheck` и eslint изменённых файлов: exit 0.
- 61 mutant, 60 красных. Оставшийся меняет только лишнее чтение файла.
- После review: имя Session на Canvas у Linked machine маскируется заново, когда меняется любая часть таблицы, а не только значения; остаток из вставки держит отдельный test. Четыре mutant-а этих мест красные.
- Сравнение с кодом main на сгенерированных парах «сообщение и история», в том числе с Masking Off и кусками, скрытыми вручную.
- Не запускались e2e, окно приложения, настоящие Claude Code и Codex, Windows, gate fast: полный run делает CI.

## Проверить себя

### 1. Почему остаток `)battery` скрыт в истории везде, хотя ticket просил остатки не искать?
Ответ: detector не знает, где кончается пароль: в `Tr0ub4)battery` он прочтёт `)battery` как остаток, а это вторая половина пароля. Main её прячет, и новый код не имеет права её открыть. Открытым остаётся только то, что похоже на следующую команду или настройку.
Строки: `src/main/agent/session/masking.ts:538-550`

### 2. Зачем прятать значения, которые длинное значение разрезало, если длинное уже скрыто?
Ответ: длинное накрывает только часть короткого. Начало короткого остаётся в тексте, а detectors его могут не найти: Masking выключен или это обычное слово.
Строки: `src/main/agent/session/masking.ts:828-843`

### 3. `store.json` не открывается, Masking у Project-а выключен. Что видит Linked machine?
Ответ: события приходят, запрос разрешения среди них, а вместо каждого текста стоит «Not shown here…». Без таблицы не известно, что в Session было скрыто раньше, поэтому уровень Off этого не отменяет.
Строки: `src/main/agent/session/masking.ts:1002-1007`
