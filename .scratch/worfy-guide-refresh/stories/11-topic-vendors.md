# Code story — worfy-guide-refresh 11: Новый Topic Vendors: Claude Code и Codex

Kind: pr · Epic: worfy-guide-refresh · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Страница `docs/features/vendors.md` описывает, на каком агенте работает Session: Claude Code или Codex. Ни один Topic
Guide её не называл. Человек встречает Vendor-а в «New session on» и в Settings → Vendors, а Guide об этом молчал.

- Требование: [Что происходит](../issues/11-topic-vendors.md#что-происходит)

## 2. Строка реестра подключает Topic к Guide и к палитре

Code: `src/shared/guide/registry.ts:36-38` · key lines: 37

```ts
  { id: 'the-window-and-your-data', title: 'The window and your data', keys: ['data folder', 'notifications', 'diagnostics', 'theme'] },
  { id: 'vendors', title: 'Vendors', keys: ['codex', 'chatgpt sign-in', 'vendor accounts', 'default vendor'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: добавляет Topic `vendors` в список Guide и строку «Guide: Vendors» в Command palette. Ключи ищут Topic по
  словам `codex`, `chatgpt sign-in` и другим. Ключа `claude code` нет: точный ключ (`src/renderer/find/search-index.ts:65`)
  поставил бы Topic выше команды «First-run checks», у которой в описании `Claude Code`.
- Почему здесь: Ticket называет `registry.ts` в «Где в коде», а spec Epic-а (решение 4) велит ставить строку в конец, прямо
  перед `skeleton`. Так параллельные PR новых Topic-ов сталкиваются в одном месте.
- Без него: папка Topic-а без строки реестра — красный test `each registry entry has a folder … and each folder an entry`.
  Блок `vendor` на Map of worfy вёл бы на Full page, а не на Topic.
- Требование: [Что делаем, п. 2](../issues/11-topic-vendors.md#что-делаем)
- Риски и пробелы test-ов: ключ, равный слову команды палитры, отнял бы у команды первое место. Это проверено вручную
  по `src/renderer/palette/commands.ts` (ключи, названия и описания команд), test-а на это нет.

## 3. Схема: положение и стрелки идут от страницы

Code: `src/renderer/guide/topics/vendors/spec.ts:34-46` · key lines: 35, 36, 41, 42, 45

```ts
  edges: [
    { from: 'project', to: 'newSession', label: 'defaultFirst' },
    { from: 'project', to: 'orchestrator', label: 'defaultVendor' },
    { from: 'newSession', to: 'claudeSession', label: 'pick' },
    { from: 'newSession', to: 'codexSession', label: 'pick' },
    { from: 'claudeSession', to: 'claude', label: 'runsOn' },
    { from: 'codexSession', to: 'codex', label: 'runsOn' },
    { from: 'settings', to: 'claude', label: 'claudeSignIn' },
    { from: 'settings', to: 'codex', label: 'codexSignIn' },
    { from: 'claude', to: 'limits', label: 'claudeWindows' },
    // Round the left of Claude Code, up to the Limits.
    { from: 'codex', to: 'limits', label: 'codexWindows', fromSide: 'left', toSide: 'left' },
  ],
```

- Что делает: каждая стрелка — связь, которую называет страница. Vendor по умолчанию у Project-а стоит первым в списке и
  достаётся Orchestrator-у (`vendors.md:17-18`, `:26`). Вход в Claude Code — команда `claude` в Terminal, в Codex — аккаунт
  ChatGPT (`:37-40`). Каждый Vendor сообщает свои окна Limits (`:159-160`). Стрелка Codex → Limits обходит Claude Code
  слева: прямая линия прошла бы через его блок.
- Почему здесь: Ticket (п. 5) просит Scene с Project, Vendor-ом по умолчанию, Session-ами и Settings → Vendors. Spec Epic-а
  запрещает декоративные стрелки. Группы цветов взяты существующие из `scene-colours.ts`.
- Без него: схема не показала бы, откуда Session берёт Vendor-а.
- Требование: [Что делаем, п. 5](../issues/11-topic-vendors.md#что-делаем)
- Риски и пробелы test-ов: что подписи не налезают друг на друга и на блоки, проверил одноразовый скрипт по `edgeShape` для
  каждого шага и наведения, на EN и RU. В PR его нет. Как схема выглядит на экране — пункт «вручную» со снимками.

## 4. Что сознательно не меняли

`content.ts`, `scene-colours.ts` и папку `map-of-worfy/` не трогали: это общие файлы Ticket-ов 23 и 25 (решение 5 spec-а).
Новых test-ов нет: у схемы нет своего поведения (решение 6), а реестр подключает Topic ко всем guide test-ам.

## 5. Как проверено

`node scripts/vitest-electron.mjs` с каждым guide test-файлом, `test/unit/map-of-worfy-svg.test.tsx`,
`test/unit/palette-commands.test.tsx`, `test/contract/feature-pages-in-build.test.ts` и
`test/unit/feature-pages-line-ends.test.ts` — exit 0 (290 test-ов). `pnpm typecheck` — exit 0, `pnpm lint` — exit 0,
`node scripts/guide-lag.mjs` — exit 0 без строки `vendors`. Два mutant-а красные: `title: 'Vendor'` в реестре и удалённый
`step5` в `ru.json`.

## Проверить себя

1. Почему стрелка от Codex к Limits идёт с левой стороны, а не прямо вверх?
   - Ответ: Limits стоит над Claude Code, а Claude Code над Codex; прямая линия прошла бы через блок Claude Code.
   - Строки: `src/renderer/guide/topics/vendors/spec.ts:44-45`
2. Что случится с блоком `vendor` на Map of worfy, если убрать строку `vendors` из реестра, но оставить папку?
   - Ответ: test содержимого покраснеет (у папки нет строки реестра), а блок Map снова поведёт на Full page `vendors.md`.
   - Строки: `src/shared/guide/registry.ts:37`
