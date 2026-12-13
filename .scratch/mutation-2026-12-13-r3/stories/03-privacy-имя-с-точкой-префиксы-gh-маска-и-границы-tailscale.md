# Code story — mutation-2026-12-13-r3 03: Privacy: имя с точкой в домашнем пути, все префиксы token-ов GitHub, маска из 3 символов, границы Tailscale

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

`harness/lib/privacy.cjs` ищет личные данные в тексте, который уходит наружу (PR, evidence, файлы репозитория), и
прячет найденное маской. Mutation testing нашёл четыре правила, которые можно сломать без единого красного test-а:
`^` в regex `standInName` (имя с точкой читается как stand-in), префиксы token-ов GitHub кроме `ghp_`, порог `mask`
для значения из 3 символов и нижняя граница адресов Tailscale. Код при этом верен; не хватало test-ов на края правил.

- Требование: [Что происходит](../issues/03-privacy-имя-с-точкой-префиксы-gh-маска-и-границы-tailscale.md#что-происходит)

## 2. Правила адресов Tailscale и token-ов GitHub

Code: `harness/lib/privacy.cjs:93-99` · key lines: 95, 99

```js
    {
        rule: "tailscale-ip",
        re: /(?<![\d.])100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\d|\.\d|\/\d)/g,
    },
    { rule: "uuid", re: /(?<![0-9A-Fa-f-])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Fa-f-])/g },
    { rule: "email", re: /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])/g },
    { rule: "token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
```

- Что делает: строка 95 находит адреса 100.64.x.x … 100.127.x.x (диапазон Tailscale), строка 99 — token-ы GitHub
  с префиксами `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`. Код не менялся.
- Почему здесь: Ticket называет эти строки как места выживших mutant-ов M15 (`6[4-9]` → `6[5-9]`) и H7
  (`gh[pousr]_` → `gh[pous]_`); почему диапазон и префиксы именно такие — не записано.
- Без него: адрес машины в сети Tailscale или token GitHub уходит в PR без маски.
- Требование: [Что происходит](../issues/03-privacy-имя-с-точкой-префиксы-gh-маска-и-границы-tailscale.md#что-происходит)
- Риски и пробелы test-ов: границы третьего и четвёртого октета (`25[0-5]`) новым test-ом не проверены.

## 3. Stand-in имя домашней папки

Code: `harness/lib/privacy.cjs:110-112` · key lines: 111

```js
function standInName(name) {
    return STAND_IN_NAMES.has(name.toLowerCase()) || /^(?:\$\{?\w+\}?|%\w+%|…+|\..*)$/.test(name)
}
```

- Что делает: имя домашней папки считается выдуманным, если оно из списка, целиком переменная, `…` или
  начинается с точки. `^` держит regex на всём имени.
- Почему здесь: Ticket называет строку 111 как место выжившего mutant-а H6.
- Без него: без `^` имя с точкой внутри (`jane.roe`) совпадает с хвостом `\..*`, читается как stand-in, и
  настоящее имя человека в домашнем пути не находится.
- Требование: [Что происходит](../issues/03-privacy-имя-с-точкой-префиксы-gh-маска-и-границы-tailscale.md#что-происходит)
- Риски и пробелы test-ов: имена из `STAND_IN_NAMES` по одному этим test-ом не проверены.

## 4. Маска

Code: `harness/lib/privacy.cjs:212-216` · key lines: 214

```js
function mask(value) {
    const chars = [...String(value)]
    const keep = chars.length > 3 ? 2 : chars.length > 1 ? 1 : 0
    return `${chars.slice(0, keep).join("")}…(${chars.length})`
}
```

- Что делает: у значения длиннее 3 символов оставляет видимыми два первых, у значения из 2–3 символов — один, у
  более короткого — ни одного.
- Почему здесь: Ticket называет строку 214 как место выжившего mutant-а M14 (`> 3` → `>= 3`).
- Без него: маска значения из 3 символов показывает 2 из 3, то есть почти всё значение.
- Требование: [Что происходит](../issues/03-privacy-имя-с-точкой-префиксы-gh-маска-и-границы-tailscale.md#что-происходит)
- Риски и пробелы test-ов: не записано.

## 5. Test-ы на края правил

Code: `test/unit/privacy-host.test.ts:105-155` · key lines: 120, 128, 137, 143, 150

```ts
describe('findings and mask at the edges of a rule', () => {
  // Paths, tokens and addresses are built from pieces too, so the personal data check does not find them here.
  const MAC_HOME = '/Us' + 'ers/'
  const WIN_HOME = 'C:\\Us' + 'ers\\'
  const DOTTED = 'jane' + '.roe'
  const TOKEN_BODY = 'aB3dE5fG7hJ9kL2mN4pQ6rS8'
  const CGNAT = '10' + '0.'

  const ruleAndText = (text: string): { rule: string; value: string }[] =>
    privacy.findings(text).map((f) => ({ rule: f.rule, value: text.slice(f.index, f.index + f.length) }))

  it.each([
    ['a macOS home path', `see ${MAC_HOME}${DOTTED}/x now`],
    ['a Windows home path', `see ${WIN_HOME}${DOTTED}\\x now`],
  ])('a home folder name with a dot inside is a home-path finding in %s', (_label, text) => {
    expect(ruleAndText(text)).toEqual([{ rule: 'home-path', value: DOTTED }])
  })

  it('a home folder name that starts with a dot is still a stand-in', () => {
    expect(privacy.findings(`see ${MAC_HOME}.config/x now`)).toEqual([])
  })

  it.each(['p', 'o', 'u', 's', 'r'])('a GitHub token with the prefix gh%s_ is a token finding', (letter) => {
    const token = `gh${letter}_${TOKEN_BODY}`
    expect(ruleAndText(`token ${token} here`)).toEqual([{ rule: 'token', value: token }])
  })

  it.each([
    ['', '…(0)'],
    ['a', '…(1)'],
    ['ab', 'a…(2)'],
    ['abc', 'a…(3)'],
    ['abcd', 'ab…(4)'],
  ])('mask(%j) is %j', (value, masked) => {
    expect(privacy.mask(value)).toBe(masked)
  })

  it.each([
    ['the first address of the range', `${CGNAT}64.0.1`],
    ['the last address of the range', `${CGNAT}127.255.254`],
  ])('%s is a tailscale-ip finding', (_label, address) => {
    expect(ruleAndText(`peer ${address} up`)).toEqual([{ rule: 'tailscale-ip', value: address }])
  })

  it.each([
    ['just below the range', `${CGNAT}63.255.254`],
    ['just above the range', `${CGNAT}128.0.1`],
  ])('an address %s is no finding', (_label, address) => {
    expect(privacy.findings(`peer ${address} up`)).toEqual([])
  })
})
```

- Что делает: проверяет каждое правило на его краю — имя с точкой внутри и имя, начинающееся с точки; все пять
  префиксов token-а; `mask` для 0–4 символов; первый и последний адрес диапазона Tailscale и соседние снаружи.
  Каждый test сравнивает и правило, и найденный текст, поэтому находка не того правила или не той длины тоже красная.
- Почему здесь: Ticket просит новый блок `describe` в этом файле после блока `findings and maskText with
  options.hostname`. Значения собираются из частей, как имена хостов в начале файла, чтобы
  `scripts/check-personal.mjs` не нашёл их в самом test-файле.
- Без него: любой из четырёх mutant-ов проходит все test-ы.
- Требование: [Готово, когда, п. 1](../issues/03-privacy-имя-с-точкой-префиксы-gh-маска-и-границы-tailscale.md#готово-когда)
- Риски и пробелы test-ов: test-ы проверяют `findings` и `mask`, а не `maskText` на тех же значениях.

## 6. Как проверено

- Каждый mutant ставился отдельно в своём worktree и снимался `git checkout -- harness/lib/privacy.cjs`; команда
  `node scripts/vitest-electron.mjs test/unit/privacy-host.test.ts`:
  H6 (`^` убран) — exit 1; H7 (`gh[pous]_`) — exit 1; M14 (`>= 3`) — exit 1; M15 (`6[5-9]`) — exit 1;
  `12[0-8]` вместо `12[0-7]` — exit 1. Без mutant-а — exit 0.
- `node scripts/vitest-electron.mjs test/unit/privacy-host.test.ts test/unit/check-personal.test.ts` — exit 0, 97
  test-ов; `node scripts/check-personal.mjs` — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test на пути с точкой сравнивает не только правило, но и найденный текст?
   Ответ: так test ловит и находку не той длины — например имя, обрезанное на точке; пустой список находок при
   mutant-е H6 он ловит в любом случае.
   Строки: `test/unit/privacy-host.test.ts:113-114`, `test/unit/privacy-host.test.ts:120`
2. Почему значения в test-е собраны из частей, а не написаны целиком?
   Ответ: `scripts/check-personal.mjs` проверяет и сами test-файлы; путь домашней папки, token или адрес Tailscale,
   написанные целиком, он счёл бы утечкой.
   Строки: `test/unit/privacy-host.test.ts:106-111`
3. Какой test краснеет, если диапазон Tailscale расширить вверх на 100.128?
   Ответ: test адреса «just above the range» — он требует, чтобы 100.128.0.1 не был находкой.
   Строки: `test/unit/privacy-host.test.ts:149-154`
