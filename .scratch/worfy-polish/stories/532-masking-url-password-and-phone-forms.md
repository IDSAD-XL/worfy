# Code story — worfy-polish 532: Masking скрывает пароль с `@` в адресе и обычные записи телефона

Kind: pr · Epic: worfy-polish · Ticket: 532 · PR: - · Language: ru

## 1. Что было не так

Пароль в адресе скрывался только до первого `@`, и остаток уходил модели. Телефон, записанный слитно, не находился. Имя клиента из
списка своих слов не находилось в тексте с другой формой Unicode, а очень длинное слово останавливало отправку. Вопрос о строках
Code story шёл к модели мимо Masking.

- Требование: [Что делаем](../issues/532-masking-url-password-and-phone-forms.md#что-делаем)

## 2. Пароль в адресе кончается там же, где у Node

Code: `src/shared/masking/command-forms.ts:38-41` · key lines: 39

```ts
export const URL_PASSWORD = new RegExp(
  String.raw`(?<=[A-Za-z0-9+.-])://(?!\[[0-9A-Fa-f.]*:)(?:${URL_AS_NODE}|[^\s/:@'"]*:)(?<value>[^\s/'"?#]+(?=@)|[^\s/@'"]+(?=@)|${URL_WITH_SLASH})`,
  'dg',
)
```

- Что делает: читает пароль до последнего `@` перед `/`, `?`, `#`, пробелом или кавычкой; отдельная ветка берёт пароль с `/` или `'`, который Node не принимает, а люди вставляют.
- Почему здесь: Ticket просит одно правило на все места; выражение берут detector-ы, Terminal AI и journal прогона.
- Без него: от `Kq9x@7Wz2` модель видела бы `7Wz2`.
- Требование: [Что делаем, п. 1](../issues/532-masking-url-password-and-phone-forms.md#что-делаем), [п. 11](../issues/532-masking-url-password-and-phone-forms.md#добавлено-из-области-masking)
- Риски и пробелы test-ов: в сомнении адрес остаётся читаемым: до пяти цифр, слово из букв одного регистра или ссылка перед `/` считаются портом (`localhost:PORT/@vite/client`), поэтому пароль вида `12345/x` остаётся видимым.

## 3. Пароль — два значения, а не одно

Code: `src/shared/masking/detectors.ts:648-652` · key lines: 650

```ts
function findUrlRests(text: string): Found[] {
  return urlPasswords(text).flatMap(({ start, first, end }): Found[] =>
    first === end ? [] : [{ start: first, end, type: 'PASSWORD', ...(first > start && { rest: true }) }],
  )
}
```

- Что делает: остаток пароля за первым `@` становится отдельной находкой сразу за первой частью.
- Почему здесь: первая часть скрывалась и раньше, и позднейшие тексты должны скрывать её по-прежнему; это держит `test/unit/masking-frozen.test.ts`.
- Без него: весь пароль стал бы одним значением, и текст, где стоит только его первая часть, открылся бы.
- Требование: [Что делаем, п. 1](../issues/532-masking-url-password-and-phone-forms.md#что-делаем)
- Риски и пробелы test-ов: короткий остаток ищется в позднейших текстах только вместе с первой частью: сам по себе он совпал бы с обычными словами.

## 4. Сколько цифр — телефон

Code: `src/shared/masking/detectors.ts:945-946` · key lines: 946

```ts
const isInternational = (digits: string): boolean =>
  digits.length >= 10 && digits.length <= 15 && COUNTRY.test(digits) && (digits.startsWith('1') ? /^1[2-9]\d{9}$/.test(digits) : !digits.startsWith('7') || digits.length === 11)
```

- Что делает: берёт от 10 до 15 цифр после `+`, если они начинаются с действующего кода страны; с кодами 1 и 7 — ровно 11.
- Почему здесь: Ticket просит не скрывать время, суммы и номера строк; время в секундах начинается с 1.
- Без него: время в секундах со знаком `+` стало бы телефоном.
- Требование: [Что делаем, п. 2](../issues/532-masking-url-password-and-phone-forms.md#что-делаем)
- Риски и пробелы test-ов: телефон без `+` узнаётся слитно только для России, Украины и Беларуси; сумма `+5512345678` начинается как код страны и скрыта.

## 5. Телефон ничего не берёт у карты и адреса за ним

Code: `src/shared/masking/detectors.ts:980-992` · key lines: 981

```ts
function otherValues(text: string, bareEnd: BareEnd): (start: number, end: number) => Found[] {
  const all = [CARD, EMAIL, IP].flatMap((detector) => detector.find(text, bareEnd)).sort((a, b) => a.start - b.start)
  let next = 0
  return (start, end) => {
    while (next < all.length && (all[next]?.end ?? 0) <= start) next++
    const over: Found[] = []
    for (let at = next; at < all.length && (all[at]?.start ?? end) < end; at++) {
      const one = all[at]
      if (one !== undefined && one.end > start) over.push(one)
    }
    return over
  }
}
```

- Что делает: находит карты, email и IPv4 раньше телефонов; телефон кончается перед тем, что начинается за ним.
- Почему здесь: группы карты выглядят как продолжение телефона, поэтому граница известна только тому, кто уже нашёл карту.
- Без него: из `+34 612 345 678 4111 1111 1111 1111` телефон забирал бы начало карты, и её остаток остался бы видимым.
- Требование: [Что делаем, п. 2](../issues/532-masking-url-password-and-phone-forms.md#что-делаем)
- Риски и пробелы test-ов: номер, который начинается сразу за `+` и сходится как карта, остаётся телефоном, если карта не длиннее его; карта внутри ряда других чисел ищется только сразу за телефоном.

## 6. Свои слова: одна запись на все формы Unicode

Code: `src/shared/masking/words.ts:114-119` · key lines: 119

```ts
export const spellingPattern = (value: string): string[] =>
  value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word, at) => [...(at > 0 ? ['\\s+'] : []), ...[...word.normalize('NFC')].map(formsOf)])
```

- Что делает: приводит слово к NFC и делает из каждой буквы с диакритикой выбор её форм.
- Почему здесь: Ticket называет образцом `src/shared/masking/names.ts`, где имена секретов уже ищутся так.
- Без него: имя, набранное руками, не нашлось бы в тексте, где та же буква записана двумя знаками.
- Требование: [Добавлено, п. 6](../issues/532-masking-url-password-and-phone-forms.md#добавлено-из-области-masking)
- Риски и пробелы test-ов: похожие буквы разных алфавитов не приравниваются.

## 7. Вопрос о story проходит Masking до запроса

Code: `src/main/stories/ask-masking.ts:40-50` · key lines: 43, 48

```ts
export async function maskQuestion(root: string, read: () => ReadMaskingSettings, { request, material }: AskTexts, check: () => void): Promise<MaskedAsk> {
  const table = new PlaceholderTable()
  const { story, code, question, about } = request
  const masked = await new JiraMasker(root, read, WHOLE).masked({ table: () => table, saveTable: () => undefined }, request.questionId, { ...material, story, code, question, path: about.path }, [], check, placeOf)
  return {
    request: { ...request, story: masked.story, code: masked.code, question: masked.question, about: { ...about, path: masked.path } },
    material: { diff: masked.diff, prText: masked.prText, ticket: masked.ticket, verdicts: masked.verdicts, missing: masked.missing },
    note: Object.keys(table.snapshot().values).length === 0 ? null : MODEL_LINE,
    open: (text) => text.replace(PLACEHOLDER, (placeholder) => table.valueOf(placeholder) ?? placeholder),
  }
}
```

- Что делает: маскирует story, diff, текст PR, вердикты, Ticket, строки и вопрос в одну таблицу, которая живёт, пока идёт вопрос; `open` возвращает значения в ответ, каждое в том написании, что было.
- Почему здесь: это запрос самого worfy, не сообщение Session, поэтому masker Session-а его не видит; взят masker текстов Jira, где два чтения и предел работы уже есть.
- Без него: пароль из diff-а уходил бы модели, хотя в Project-е включён Masking.
- Требование: [Добавлено, п. 9](../issues/532-masking-url-password-and-phone-forms.md#добавлено-из-области-masking)
- Риски и пробелы test-ов: файлы, которые агент читает сам, не маскируются; сборка story (не вопрос) шлёт diff как есть.

## 8. Что сознательно не меняли

- `password: string*` в одной строке скрыто, как и раньше: поправлена страница `docs/features/masking.md`.
- Предел в 200 знаков и 1000 слов остался для слов, которые человек добавляет в Project settings.
- Русская страница Masking: перевод делается отдельно.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на test-ах затронутых модулей — exit 0, 4981 test.
- `bash harness/bin/tests/evidence-check.test.sh` — exit 0.
- 82 mutant-а новых правил: 74 красных сразу, 6 после новых test-ов, два показали лишние условия, они убраны.
- 63 MB `git log -p` и 9000 файлов node_modules против main: одна новая находка, телефон `+44 20 7946 0958`; ничего не пропало.
- Время на 1 MB кода: 119 ms до, 125 ms после.

## Проверить себя

1. Почему пароль `Kq9x@7Wz2` хранится двумя значениями?
   - Ответ: прежний код скрывал `Kq9x` как целое значение и искал его в следующих текстах. Одно длинное значение перестало бы
     скрывать эту часть, когда она стоит отдельно.
   - Строки: `src/shared/masking/detectors.ts:648-652`
2. Что уйдёт модели, если настройки Masking нельзя прочитать?
   - Ответ: ничего. `mask` бросает ошибку до запроса, и вопрос заканчивается отказом с причиной.
   - Строки: `src/main/stories/ask.ts:374-376`
