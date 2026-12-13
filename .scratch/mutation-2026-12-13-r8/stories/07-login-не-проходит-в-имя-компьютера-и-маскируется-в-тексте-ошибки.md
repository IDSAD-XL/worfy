# Code story — mutation-2026-12-13-r8 07: Login не проходит в имя компьютера и маскируется в тексте ошибки

Kind: pr · Epic: mutation-2026-12-13-r8 · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

`harness/hooks/gate-failures.mjs` готовит записи о провалах gate, которые могут стать публичными. Login машины
должен в них не попадать: `scrub` маскирует его в тексте ошибки, `checkComputerName` не даёт назвать им компьютер.
Mutation testing нашёл два выживших mutant-а: M5 убирает проверку login-а в `checkComputerName`, M6 поднимает порог
длины login-а в `personalName` с трёх букв до четырёх. Test-ы оставались зелёными: в них login — `jdoe` (четыре буквы),
а имя компьютера сверялось только с host-ом.

- Требование: [Что происходит](../issues/07-login-не-проходит-в-имя-компьютера-и-маскируется-в-тексте-ошибки.md#что-происходит)

## 2. Порог длины login-а

Code: `harness/hooks/gate-failures.mjs:259-262` · key lines: 261

```js
// True when privacy.cjs holds `name` for a person's: not one of its stand-ins (test, runner, user…).
function personalName(name) {
    return name.length >= 3 && privacy.findings("/home/" + name).length > 0
}
```

- Что делает: login длиной от трёх букв, который `privacy.cjs` находит в пути `/home/<name>`, считается именем
  человека, и `scrub` заменяет его словом `<user>`. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 261 местом mutant-а M6; почему порог именно три буквы — not recorded.
- Без него: login из трёх букв (`bob`) остаётся в тексте ошибки записи, которая может быть опубликована.
- Требование: [Что происходит](../issues/07-login-не-проходит-в-имя-компьютера-и-маскируется-в-тексте-ошибки.md#что-происходит)
- Риски и пробелы test-ов: login из двух букв не маскируется по замыслу кода; test на эту границу снизу Ticket не просит.

## 3. Login как имя компьютера

Code: `harness/hooks/gate-failures.mjs:387-392` · key lines: 388, 391

```js
    const lower = name.toLowerCase()
    const same = (v) => typeof v === "string" && v !== "" && (lower === v.toLowerCase() || lower === v.split(".")[0].toLowerCase())
    // The host name is caught by findings: it searches the name for privacy.hostNeedles of the host. A first label that
    // is a common word gives no needle, so it is a valid name too.
    if (same(user) || privacy.findings(name, { hostname: host }).length > 0) {
        return "the name must not be the host name, the user name or other personal data: it goes into records that may be published"
```

- Что делает: `same` сравнивает имя компьютера с login-ом без учёта регистра; совпадение — отказ с причиной. Код не
  менялся.
- Почему здесь: Ticket называет строки 388 и 391 местом mutant-а M5.
- Без него: имя компьютера `jdoe` при login-е `jdoe` принимается: `privacy.findings` без host-а в нём ничего не находит.
- Требование: [Что происходит](../issues/07-login-не-проходит-в-имя-компьютера-и-маскируется-в-тексте-ошибки.md#что-происходит)
- Риски и пробелы test-ов: ветка `v.split(".")[0]` (login с точкой) по-прежнему без своего test-а; Ticket её не просит.

## 4. Два новых test-а

Code: `test/unit/gate-failures-format.test.ts:240-247` · key lines: 241, 245, 246

```ts
  it('replaces a user name of three letters as a word', () => {
    expect(scrub('x bob y', { user: 'bob' })).toBe('x <user> y')
  })

  it('refuses the user name as a computer name, in any case', () => {
    expect(checkComputerName(USER, { user: USER })).not.toBeNull()
    expect(checkComputerName('JDoe', { user: USER })).not.toBeNull()
  })
```

- Что делает: первый test требует маскировки login-а `bob` ровно на пороге в три буквы; второй требует отказа имени
  компьютера, равного login-у `jdoe`, в том же и в другом регистре. Host не задан, так что отказ даёт только
  проверка login-а.
- Почему здесь: Ticket просит test-ы в блоке `scrub`, рядом с test-ом «replaces the host name and the user name as
  words».
- Без него: M5 и M6 проходят незамеченными.
- Требование: [Готово, когда](../issues/07-login-не-проходит-в-имя-компьютера-и-маскируется-в-тексте-ошибки.md#готово-когда)
- Риски и пробелы test-ов: test M6 опирается на то, что `privacy.cjs` считает `bob` именем человека; если его список
  подстановочных имён расширят на `bob`, test покраснеет и без mutant-а.

## 5. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/gate-failures-format.test.ts` — exit 0, 63 passed.
- Mutant M5 (убрано `same(user) ||`): та же команда — exit 1, красный только test «refuses the user name as a computer
  name, in any case».
- Mutant M6 (`name.length > 3`): та же команда — exit 1, красный только test «replaces a user name of three letters as
  a word».
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test M5 не передаёт host в `checkComputerName`?
   Ответ: с host-ом отказ мог бы дать `privacy.findings`, и test остался бы зелёным с mutant-ом; без host-а отказ
   даёт только `same(user)`.
   Строки: `harness/hooks/gate-failures.mjs:391`, `test/unit/gate-failures-format.test.ts:245`
2. Почему для M6 нужен login именно из трёх букв, а не `jdoe`?
   Ответ: mutant меняет `>= 3` на `> 3`; логины от четырёх букв проходят обе формы, различает их только длина три.
   Строки: `harness/hooks/gate-failures.mjs:261`, `test/unit/gate-failures-format.test.ts:241`
