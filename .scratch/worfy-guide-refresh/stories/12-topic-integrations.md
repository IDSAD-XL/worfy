# Code story — worfy-guide-refresh 12: Новый Topic Integrations: аккаунт сервиса, token на Machine, tools в Session

Kind: pr · Epic: worfy-guide-refresh · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Страница `docs/features/integrations.md` описывает Integration: аккаунт сервиса, вход на этой Machine и tools в
Session-е. Ни один Topic Guide не называл её источником. Блок Integration на Map of worfy (Ticket 25) вёл на Full page,
потому что Topic-а не было.

- Требование: [Что происходит](../issues/12-topic-integrations.md#что-происходит)

## 2. Строка реестра перед skeleton

Code: `src/shared/guide/registry.ts:37-38` · key lines: 37

```ts
  { id: 'integrations', title: 'Integrations', keys: ['mcp server', 'connector', 'jira', 'linear', 'notion', 'sentry', 'figma', 'add to claude.ai'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
```

- Что делает: подключает папку `topics/integrations/` к Guide и к Command palette; `title` равен `title` в `en.json`.
- Почему здесь: Ticket называет `registry.ts` в «Где в коде», а spec Epic-а (решение 4) велит ставить строку в конец, прямо
  перед `skeleton`. Ключи не равны словам команд палитры: так требуют решения владельца в spec-е.
- Без него: `test/unit/guide-content.test.tsx` красный (папка без строки реестра), а блок Map продолжал бы вести на
  Full page.
- Требование: [Что делаем, п. 2](../issues/12-topic-integrations.md#что-делаем)
- Риски и пробелы test-ов: что ключи не совпадают со словами команд, test не проверяет; сверено чтением
  `src/renderer/palette/commands.ts`.

## 3. Scene: цепочка от каталога до Session-а

Code: `src/renderer/guide/topics/integrations/spec.ts:27-40` · key lines: 29, 30, 32, 38

```ts
  edges: [
    { from: 'catalogue', to: 'integration', label: 'adds' },
    { from: 'worfy', to: 'integration', label: 'keeps' },
    { from: 'worfy', to: 'service', label: 'signsIn' },
    { from: 'project', to: 'integration', label: 'turnsOn' },
    { from: 'integration', to: 'session', label: 'tools' },
    { from: 'integration', to: 'health', label: 'refused', fromShift: 16 },
  ],
  steps: [
    { caption: 'step1', blocks: ['catalogue', 'integration', 'worfy', 'service'] },
    { caption: 'step2', blocks: ['project', 'integration'] },
    { caption: 'step3', blocks: ['project', 'integration', 'session'], edges: ['integration->session'] },
    { caption: 'step4', blocks: ['integration', 'service', 'session', 'health'], edges: ['integration->health'] },
  ],
```

- Что делает: рисует цепочку шага 3 Ticket-а. worfy на этой Machine входит в сервис и хранит вход Integration-а (так говорит `integrations.md:4`, поэтому источник этих стрелок — блок worfy), Project её
  включает, Session получает tools без token-а, отказ во входе даёт строку Health check. Четыре шага проигрывателя идут
  в порядке Ticket-а.
- Почему здесь: Ticket называет папку Topic-а и цепочку Scene (пункты 3 и 5). Каждая стрелка — связь, которую
  называет страница (`integrations.md:3-6`, `:205`). Шаги 3 и 4 перечисляют свои стрелки явно: иначе шаг зажёг бы все
  стрелки между своими блоками.
- Без него: Topic без схемы; `test/unit/guide-content.test.tsx` требует `Scene.tsx` и подписи в обоих языках.
- Требование: [Что делаем, п. 3 и 5](../issues/12-topic-integrations.md#что-делаем)
- Риски и пробелы test-ов: что горящие подписи не ложатся друг на друга и на блоки, test-ы Guide не проверяют. Рамки
  посчитаны скриптом по `edgeShape` и `6.2 × символов + 14`, EN и RU, для каждого шага и блока под курсором. Как схема
  выглядит, проверит пункт «вручную».

## 4. Flow: путь вызова tool-а

Code: `src/renderer/guide/topics/integrations/spec.ts:64-72` · key lines: 68, 70, 71

```ts
  edges: [
    { from: 'start', to: 'sessionSet', label: 'which' },
    { from: 'start', to: 'proxy', label: 'servers' },
    { from: 'claude', to: 'proxy', label: 'inProcess', toShift: -12 },
    { from: 'codex', to: 'proxy', label: 'endpoint', toShift: 12 },
    { from: 'proxy', to: 'service', label: 'calls' },
    { from: 'secrets', to: 'proxy', label: 'token', fromShift: 40, toShift: 30 },
    { from: 'proxy', to: 'health', label: 'status', fromShift: -30 },
  ],
```

- Что делает: показывает путь вызова от Session-а до сервиса. Старт Session-а спрашивает session-set и proxy. Claude Code
  идёт в proxy внутри процесса worfy, Codex — через endpoint. Proxy берёт token из хранилища и вызывает сервис, а статус
  сообщает строкам Health check.
- Почему здесь: Ticket, пункт 5: «Flow — путь вызова tool-а от Session до сервиса». Связи — из «Data flow» страницы
  (`integrations.md:317-320`) и «How it works» (`:221-227`). Стрелку от хранилища секретов страница не называет прямо,
  её подтверждает комментарий `src/main/integrations/proxy.ts:6-7`.
- Без него: Under the hood без диаграммы; test «Flow.tsx exactly when both texts have underTheHood.flow» требует их
  вместе.
- Требование: [Что делаем, п. 5](../issues/12-topic-integrations.md#что-делаем)
- Риски и пробелы test-ов: соответствие подписей странице проверяет только reviewer, по таблице в «Итог».

## 5. Что сознательно не меняли

`content.ts`, `scene-colours.ts` и папку `map-of-worfy/` Topic не трогает (spec, решение 5). Своей группы цвета для
внешнего сервиса нет: Service и Integration взяли `tools`, как блок Integration на Map. Чип «MCP n/m» и Restart Session
остались в Topic-е `sessions`, как велит Ticket.

## 6. Как проверено

`node scripts/vitest-electron.mjs` с десятью guide test-файлами — exit 0, 203 test-а. Test-ы, импортирующие реестр и
палитру (16 файлов), — exit 0. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0, `node scripts/guide-lag.mjs` — exit 0
без строки `integrations`. Три mutant-а: `title` реестра не равен `en.json` — красный; строки `refused` нет в `ru.json`
— красный; строки реестра нет — красный `guide-content`.

## Проверить себя

1. Почему шаг 3 называет свою стрелку явно, хотя Project и Integration тоже в шаге?
   - Ответ: без списка шаг зажёг бы все стрелки между своими блоками, в том числе «turns on» шага 2.
   - Строки: `src/renderer/guide/topics/integrations/spec.ts:38`
2. Откуда proxy берёт token, раз Session его никогда не видит?
   - Ответ: из хранилища секретов worfy, при каждом новом соединении; до процесса агента token не доходит.
   - Строки: `src/renderer/guide/topics/integrations/spec.ts:70`
