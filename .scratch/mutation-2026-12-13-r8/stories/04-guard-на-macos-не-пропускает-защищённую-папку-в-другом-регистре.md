# Code story — mutation-2026-12-13-r8 04: Guard на macOS не пропускает защищённую папку, написанную в другом регистре

Kind: pr · Epic: mutation-2026-12-13-r8 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Модуль `harness/lib/protected-areas.cjs` решает для guard-а, лежит ли путь в защищённой области (`~/.ssh`,
`~/.claude` и другие). Там, где файловая система не различает регистр, путь сравнивается в нижнем регистре. Mutation
testing нашёл выживший mutant: из `foldsCase` убран `darwin`, и на macOS запись в `~/.SSH/…` или `~/.Claude/…`
проходит мимо guard-а. Test-ы оставались зелёными: блок модуля с подставленной платформой проверял только `win32`, а
случай `~/.CLAUDE` через guard зависит от ОС runner-а.

- Требование: [Что происходит](../issues/04-guard-на-macos-не-пропускает-защищённую-папку-в-другом-регистре.md#что-происходит)

## 2. Правило, которое охраняет test

Code: `harness/lib/protected-areas.cjs:78-91` · key lines: 78, 90

```js
const foldsCase = (platform) => platform === "win32" || platform === "darwin"

// A path as it is compared: "/"-separated, a Git Bash drive (/c/…) read as C:/… on Windows, no doubled or trailing
// "/", the letter case folded where the file system ignores it. Null for a path that is not absolute.
function keyOf(file, platform) {
    if (typeof file !== "string" || file === "") return null
    let p = file.replace(/\\/g, "/")
    if (platform === "win32") p = p.replace(/^\/([A-Za-z])(?=\/|$)/, "$1:").replace(/^([a-z]):/, (_m, d) => `${d.toUpperCase()}:`)
    p = p.replace(/\/{2,}/g, "/")
    if (p.length > 1) p = p.replace(/\/+$/, "")
    if (/^[A-Za-z]:$/.test(p)) p += "/"
    if (!(p.startsWith("/") || /^[A-Za-z]:\//.test(p))) return null
    return foldsCase(platform) ? p.toLowerCase() : p
}
```

- Что делает: строка 78 называет платформы, где регистр не различается (Windows и macOS); строка 90 сворачивает
  ключ пути в нижний регистр только на них. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет `foldsCase` и `keyOf` в разделе «Где в коде» как место выжившего mutant-а.
- Без него: на macOS `~/.SSH/id` — тот же файл, что `~/.ssh/id`, но ключи не совпадают, и guard пропускает запись.
- Требование: [Что происходит](../issues/04-guard-на-macos-не-пропускает-защищённую-папку-в-другом-регистре.md#что-происходит)
- Риски и пробелы test-ов: на macOS том может быть отформатирован с различением регистра; модуль этого не
  проверяет, и Ticket этого не просит.

## 3. Новый test модуля на путях macOS

Code: `harness/hooks/tests/guard-areas.test.sh:373-387` · key lines: 379, 383, 384, 386

```bash
# --- the module on macOS paths, on any system ------------------------------------------------------------------------
# The macOS file system ignores letter case by default: ~/.SSH/id is the file ~/.ssh/id, so the areas match in any case.
# On Linux ~/.SSH is another folder. The platform is an argument, not the runner's, so every runner checks both.
mac="$(node -e '
const m = require(process.argv[1])
const at = (p, home, platform) => {
  const areas = m.protectedAreas({ env: { HOME: home }, platform, homedir: home, harnessHome: home + "/.claude/worfy-harness" })
  const open = m.openPlaces(areas, { env: {}, platform })
  return m.areaOf(p, areas, open, { platform })?.id || "-"
}
console.log([at("/Users/someone/.SSH/id", "/Users/someone", "darwin"), at("/Users/someone/.Claude/settings.json", "/Users/someone", "darwin"),
  at("/home/someone/.SSH/id", "/home/someone", "linux"), at("/home/someone/.ssh/id", "/home/someone", "linux")].join(" "))
' "$LIB")"
[ "$mac" = "ssh claude-home - ssh" ] && ok "the module on macOS: ~/.SSH and ~/.Claude are the protected folders; on Linux ~/.SSH is not, ~/.ssh is" \
    || bad "the module on macOS: $mac"
```

- Что делает: загружает модуль через `node -e`, строит области для домашней папки с подставленной платформой и
  спрашивает `areaOf` о четырёх путях: `~/.SSH/id` и `~/.Claude/settings.json` на `darwin` должны дать `ssh` и
  `claude-home`; `~/.SSH/id` на `linux` — не область, а `~/.ssh/id` на `linux` — `ssh`.
- Почему здесь: Ticket просит test рядом с блоком модуля на путях Windows и по его образцу. Платформа — аргумент, а не
  ОС runner-а, поэтому test идёт одинаково на Linux, Mac и Windows. Четвёртый путь добавлен сверх Ticket-а: без него
  «не область» на Linux была бы верна и тогда, когда области на `linux` не строятся вовсе.
- Без него: mutant «убрать `darwin` из `foldsCase`» и mutant «сворачивать регистр и на Linux» проходят незамеченными.
- Требование: [Готово, когда, п. 1](../issues/04-guard-на-macos-не-пропускает-защищённую-папку-в-другом-регистре.md#готово-когда)
- Риски и пробелы test-ов: test проверяет модуль, а не guard целиком; путь через guard на macOS держит только случай
  `~/.CLAUDE`, который зависит от runner-а.

## 4. Как проверено

- Без mutant-а: `bash harness/hooks/tests/guard-areas.test.sh` — exit 0, 263 passed, 0 failed.
- Mutant «`foldsCase` без `darwin`»: та же команда — exit 1, красный только новый test (`- - - ssh`).
- Mutant «`foldsCase` и для `linux`»: та же команда — exit 1, красный только новый test (`ssh claude-home ssh ssh`).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test проверяет `~/.SSH/id` ещё и на `linux`, если ошибка была на macOS?
   Ответ: свёртка регистра верна только там, где файловая система его не различает; на Linux `~/.SSH` — другая папка,
   и проверка ловит mutant, который сворачивает регистр всюду.
   Строки: `harness/hooks/tests/guard-areas.test.sh:383-386`
2. Почему test подставляет платформу аргументом, а не полагается на случай `~/.CLAUDE` через guard?
   Ответ: тот случай идёт только там, где ОС runner-а Darwin или Windows, а на Linux runner-е CI не идёт вовсе; с
   аргументом `platform` mutant краснеет на любом runner-е.
   Строки: `harness/hooks/tests/guard-areas.test.sh:376-380`
