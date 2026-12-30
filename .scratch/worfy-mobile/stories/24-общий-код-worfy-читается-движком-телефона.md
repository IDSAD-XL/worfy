# Code story — worfy-mobile 24: Общий код worfy читается движком телефона

Kind: pr · Epic: worfy-mobile · Ticket: 24 · PR: - · Language: ru

## 1. Что было не так

Приложение для телефона загружает код из `src/shared/` в Hermes, движке JavaScript в React Native. Hermes не знает записи `(?i:…)` в регулярном выражении. В Masking она стояла в двух строках, и модуль с ней при загрузке бросил бы ошибку. Компилятор Hermes такие строки сам не находит: он видит только литералы.

- Требование: [Что строить](../issues/24-общий-код-worfy-читается-движком-телефона.md#что-строить)

## 2. Обе формы каждой буквы

Code: `src/shared/masking/detectors.ts:1078-1082` · key lines: 1082

```ts
/** The older shapes of o, s and t in Cyrillic, which `(?i:...)` takes for the same letters. */
const OLDER_SHAPES: Readonly<Record<string, string>> = { '\u043e': '\u1c82', '\u0441': '\u1c83', '\u0442': '\u1c84\u1c85' }
/** `words`, plain ones, in any case of their letters, as `(?i:...)` takes them: Hermes, the engine of the phone app, does not know it (scripts/hermes-check.mjs). */
const anyCase = (words: string): string =>
  words.replace(/\p{L}/gu, (letter) => `[${letter.toUpperCase()}${letter.toLowerCase()}${OLDER_SHAPES[letter.toLowerCase()] ?? ''}]`)
```

- Что делает: каждая буква слов `passport`, `SSN`, `tax id` и трёх русских становится классом из большой и маленькой буквы. К «о», «с» и «т» добавлены старые начертания.
- Почему здесь: ticket называет эту строку. Флаг `i` на всё выражение не годится: дальше в нём стоят номера, где большие буквы отличаются от маленьких.
- Без него: Hermes не создаёт выражение, и модуль не загружается.
- Требование: [Готово, когда](../issues/24-общий-код-worfy-читается-движком-телефона.md#готово-когда)
- Риски и пробелы test-ов: `anyCase` понимает только простые слова. Запись `\\u043f` внутри выражения она бы испортила, поэтому русские слова теперь стоят буквами, а не записью для выражения.

## 3. Выражения, созданные при загрузке

Code: `scripts/hermes-check.mjs:57-72` · key lines: 63, 64, 65

```js
async function watchingRegExp(created, load) {
  const Original = globalThis.RegExp
  const made = (expression) => {
    created(String(expression))
    return expression
  }
  globalThis.RegExp = new Proxy(Original, {
    apply: (target, self, args) => made(Reflect.apply(target, self, args)),
    construct: (target, args) => made(Reflect.construct(target, args)),
  })
  try {
    await load()
  } finally {
    globalThis.RegExp = Original
  }
}
```

- Что делает: пока загружаются собранные модули, `RegExp` записывает каждое созданное выражение. Потом они вместе с литералами из кода пишутся литералами в один файл, и его читает компилятор Hermes.
- Почему здесь: spec Epic-а описывает этот путь: `hermesc` отклоняет `(?i:…)` в литерале и пропускает в строке `new RegExp`.
- Без него: обе известные ошибки остались бы незамеченными, они были именно строками.
- Требование: [Что строить](../issues/24-общий-код-worfy-читается-движком-телефона.md#что-строить)
- Риски и пробелы test-ов: выражение, которое функция создаёт из строки при вызове, script не видит. Это сказано в его шапке, и test это закрепляет.

## 4. Job только для pull request-ов

Code: `scripts/ci-scope.mjs:714-717` · key lines: 714, 715

```js
  if (!code.some(isMobilePath)) {
    decided.expect.mobile = false
    decided.notes.push('no path that scripts/hermes-check.mjs checks, so no mobile')
  }
```

- Что делает: job `mobile` идёт, когда pull request меняет `src/shared/`, сам script, `package.json` или `ci.yml`. Остальным она не нужна, и `ci-ok` ждёт, что она пропущена.
- Почему здесь: ticket называет этот файл; он решает, какие job-ы нужны run-у.
- Без него: job шла бы на каждый pull request с кодом.
- Требование: [Готово, когда](../issues/24-общий-код-worfy-читается-движком-телефона.md#готово-когда)
- Риски и пробелы test-ов: push в main её не запускает. Два pull request-а, верные по отдельности, могли бы вместе дать ошибку; её увидит следующий pull request с такими файлами.

## 5. Что сознательно не меняли

В `src/main/agent/session/masking.ts` и `src/main/stories/hidden.ts` запись `(?i:…)` осталась: телефон код из `src/main` не загружает. `scripts/ci-ok.mjs` не менялся: он читает все job-ы, которые назвал `ci-scope.mjs`.

## 6. Как проверено

Старый и новый Masking сравнены на 97 файлах его fixture-ов и test-ов, 8715 файлах репозитория и 600 000 придуманных строк: различий нет, время длинных строк прежнее. Test-ы Masking (38 файлов) — exit code 0; test-ы CI, script-а и сканирующие репозиторий — exit code 0; изменённые test-ы по десять раз — exit code 0; проверка типов и eslint изменённых файлов — exit code 0. Нарочные ошибки в трёх местах делают test-ы красными. Job `mobile` на Linux зелёная за 45 s. Весь `pnpm test`, `gate fast` и e2e не запускались.

- Требование: [Готово, когда](../issues/24-общий-код-worfy-читается-движком-телефона.md#готово-когда)

## Проверить себя

1. Почему мало отдать компилятору Hermes сами файлы?
   - Ответ: он проверяет только литералы, а текст внутри `new RegExp` для него обычная строка. Обе ошибки Masking были такими строками.
   - Строки: `scripts/hermes-check.mjs:57-66`
2. Зачем в классе буквы «о» третий знак?
   - Ответ: без учёта регистра движок считает старое начертание той же буквой. Без него Masking перестал бы находить то, что находил раньше.
   - Строки: `src/shared/masking/detectors.ts:1078-1082`
