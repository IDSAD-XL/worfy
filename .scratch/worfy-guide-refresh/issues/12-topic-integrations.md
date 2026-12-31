# 12 — Новый Topic Integrations: аккаунт сервиса, token на Machine, tools в Session

Type: task
Status: done 2026-12-15T19:41Z
PR: #3114
Branch: worfy-guide-refresh/12
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `projects-uncovered` («uncovered: integrations.md»); находка `page-integrations` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`integrations.md` (349 строк) — Integration: один аккаунт одного сервиса (Jira и Confluence, Linear, Notion, Sentry,
GitHub, Figma или свой MCP server). worfy входит в него и держит token на этой Machine. Project включает Integration,
и Session-ы Project-а получают её tools как сервер worfy, не видя token (`integrations.md:3-6`). Ни один Topic не
называет страницу источником; `browser/en.json` говорит «integration» мимоходом.

Что на странице (строки на базовом commit-е):

- Каталог и «Add integration» (`integrations.md:17`, `:75`); «Add to claude.ai» (`:51`); строка из Claude plugins
  (`:97`).
- Раздел Project-а — вкладка Integrations в «Project settings…» (`integrations.md:122`); из Claude Code (`:155`);
  Settings → Integrations (`:169`).
- В Session (`integrations.md:179`): как tools доходят до Session-а. Чип «MCP n/m» остаётся в Topic-е `sessions`.
- В Autopilot (`:195`), в Health check (`:203`), на Linked machine (`:211`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/integrations/` по образцу `topics/terminal/`: `topic.json`,
   `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'integrations', title: 'Integrations', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Сервис → worfy держит token → Project включает → Session получает tools без token-а. Шаги:
   добавить из каталога; включить в Project-е; что видит Session; Health check.
4. **Under the hood.** Где хранится sign-in; сервер worfy между Session-ом и сервисом; Autopilot; Linked machine;
   «Add to claude.ai».
5. **Scene** — по цепочке из шага 3. **Flow** — путь вызова tool-а от Session до сервиса. Цвета — существующие группы.
6. **`topic.json`.** Источник `integrations.md` — sha базы PR-а; `files` — из раздела «Modules» (`integrations.md:291`).
7. Блок Map от Ticket-а 25 уже называет `integrations`. Ссылки — только на Topic-и с origin/main (`sessions`,
   `projects`, `autopilot`).

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `integrations.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `integrations.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `integrations`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line for integrations · mac - · e684199134483d11c8e73ff7e6e2284f28c9a692
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · e684199134483d11c8e73ff7e6e2284f28c9a692
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · e684199134483d11c8e73ff7e6e2284f28c9a692
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [x] (вручную) Снимки Topic-а Integrations: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Integrations.
  - evidence: owner-check pass · 2026-12-31: Yes, in the trial Card of worfy-guided-acceptance/01 · mac dev · 17d054100

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/integrations/`
- `src/shared/guide/registry.ts`

## Итог

Новый Topic `integrations` (папка `src/renderer/guide/topics/integrations/` по образцу `terminal/`) и строка реестра
`{ id: 'integrations', title: 'Integrations', … }` перед `skeleton`. Ключи палитры: `mcp server`, `connector`, `jira`,
`linear`, `notion`, `sentry`, `figma`, `add to claude.ai`; ни один не равен слову команды палитры
(`src/renderer/palette/commands.ts`). `topic.json` называет `docs/features/integrations.md` с sha `509c0b58` — последний
commit страницы; на базе PR страница та же, что на origin/main. `node scripts/guide-lag.mjs` — exit 0, строки
`integrations` нет.

**Scene** — цепочка шага 3 Ticket-а: Add integration добавляет Integration; worfy на этой Machine входит в Service и хранит вход Integration-а (источник стрелок — блок worfy, `integrations.md:4`); Project включает
Integration; Session получает tools без token-а; отказ во входе даёт строку Health check. Четыре шага проигрывателя:
добавить из каталога, включить в Project-е, что видит Session, Health check. Блоки Project и Session ведут на Topic-и
`projects` и `sessions`; ссылок на новые Topic-и нет.

**Flow** — путь вызова tool-а: старт Session-а спрашивает session-set и proxy; Session Claude Code идёт в proxy внутри
процесса worfy, Session Codex — через endpoint на 127.0.0.1; proxy берёт token из хранилища секретов, вызывает сервис и
сообщает статус строкам Health check.

**Группы цветов.** Своей группы для внешнего сервиса нет, новую Topic не добавляет (spec, решение 5). Service и
Integration — `tools`, как блок `integration` на Map of worfy; Session-ы и старт Session-а — `agents`; worfy, секреты,
session-set и Health check — нейтральная `machine`; Project — `project`.

**Подписи стрелок.** Для каждого шага и каждого блока под курсором, EN и RU, рамка подписи посчитана по `edgeShape`
(`scene/model.ts`) и ширине `6.2 × символов + 14` (`LivingScene.tsx:55`): ни одна горящая подпись не ложится на другую
или на блок (скрипт вне репозитория, 0 пересечений).

**Пункты «Что происходит»** — все в Topic-е:

- каталог и Add integration — `step1`; Add to claude.ai — Under the hood, абзац 3; строка из Claude plugins — `step1`,
  абзац 3 и предел 15 секунд;
- раздел Project-а — `step2` (Enabled), абзац 1 (Tools filter и цена); From Claude Code — абзац 3; Settings →
  Integrations — `step2`;
- в Session — `step3`, `step4`; Autopilot и Linked machine — абзац 2; Health check — `step4` и блок схемы.

Не взято: чип «MCP n/m» и Restart Session для Integration, включённой после старта, — Topic `sessions` (так в Ticket-е);
On in «All Projects» назван только подписью блока session-set.

| Утверждение Topic-а | Источник |
|---|---|
| Integration — один аккаунт одного сервиса (список сервисов), с меткой; worfy входит и держит вход на этой Machine; Project включает, Session-ы получают tools без token-а | `integrations.md:3-6` |
| Add integration в Project settings → Integrations открывает каталог; строки из Claude plugins | `integrations.md:19-31`, `:77-79` |
| Label и вход token-ом или на странице сервиса; своему серверу или публичному серверу из Claude plugins вход может быть не нужен | `integrations.md:81-83`, `:29`, `:107` |
| worfy входит в сервис и хранит вход | `integrations.md:4` |
| Enabled включает Integration в этом Project-е | `integrations.md:136` |
| Один вход служит каждому Project-у Machine, который её включил; «Already on this Machine» | `integrations.md:228`, `:79-80` |
| Settings → Integrations перечисляет Integration-ы Machine | `integrations.md:171` |
| Session получает tools при старте, сервер с именем по метке; Accounts | `integrations.md:181-183` |
| Описание tool-а начинается с метки | `integrations.md:185-186` |
| Token не доходит до процесса агента | `integrations.md:225-226` |
| Tool отвечает «Sign-in needed»; строка Health check: Sign in или новый token | `integrations.md:187`, `:205-208` |
| Proxy: одно соединение на Integration, общее для Session-ов; пока worfy закрыт, tools не работают | `integrations.md:222-227` |
| Claude Code — сервер в процессе worfy; Codex — endpoint на 127.0.0.1 с token-ом Session-а | `integrations.md:223-225` |
| Старт Session-а спрашивает session-set и proxy; proxy сообщает статус строкам Health check | `integrations.md:317-320` |
| Proxy берёт token из хранилища секретов при каждом соединении | `src/main/integrations/proxy.ts:6-7` (страница говорит только, где лежат секреты) |
| Token-ы в файле, который читает только пользователь; worfy не пишет в Profile, репозиторий, `.mcp.json`, `config.toml` | `integrations.md:238-241` |
| Tools filter урезает то, что получает агент; цена — оценка token-ов в каждом запросе | `integrations.md:131-133`, `:269-272` |
| Autopilot: только «Available to Autopilot», набор на Wave, без окна входа | `integrations.md:197-201` |
| Linked machine: Add integration, token, Sign out, Remove — на машине Project-а | `integrations.md:216-217` |
| Строка из Claude plugins спрашивает сервер: страница, token или без входа | `integrations.md:36-38`, `:99-108` |
| From Claude Code перечисляет серверы Claude Code и предупреждает о двух наборах tools | `integrations.md:157-167` |
| Add to claude.ai для Slack не добавляет Integration; Project на Codex его не предлагает | `integrations.md:53-55`, `:72` |
| Имя сервера — slug до 24 символов; tool с полным именем длиннее 128 выпадает | `integrations.md:275-278` |
| Вход не за 10 минут не удаётся | `integrations.md:246` |
| Форма строки из Claude plugins ждёт 15 секунд | `integrations.md:109` |

Находок high и med, которые Topic не взял, нет: в секции аудита `projects-uncovered` у страницы одна находка
`page-integrations` (map.md), её закрывает этот Topic.

Снимки (пункт «вручную») не сняты: решение 2 spec-а. Tokens автора: не известны агенту.
