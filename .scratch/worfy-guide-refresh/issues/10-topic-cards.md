# 10 — Topic Cards: Pinned Card, картинка Card, инструменты Codex по HTTP

Type: task
Status: done 2026-12-15T19:41Z
PR: #3110
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `canvas` (Topic `cards`); находки `cards-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `cards` (`src/renderer/guide/topics/cards/`) сверен с `cards.md` на `ee30655f`. С тех пор у страницы 8
commit-ов. Прямо неверного нет. По плану Orchestrator-а этот Ticket шёл вместе с `browser` и `terminal`; они
разделены, чтобы на PR была одна папка Topic-а: `terminal` — Ticket 24, `browser` — Ticket 23 (spec, «Отступления
от плана»).

**Чего в Topic-е нет (med).**

- `cards-M1`. Pinned Card: Pin в деталях Card или «+» → Pin a Card в панели Project-а держит одну Card Project-а
  вкладкой Pinned Card — живой, с тем же Card API и правами. Linked machine ничего не закрепляет (`cards.md:69-71`).
- `cards-M2`. Картинка Card: Card — Result своего Project-а; плитка в панели Project-а и в Library показывает картинку,
  снятую со страницы без сети, где `data.set` ничего не пишет, а `ask` отвечает «canceled» (`cards.md:63-67`).
- `cards-M3`. Codex Session получает те же MCP-инструменты по HTTP на `127.0.0.1`, с token-ом на процесс
  (`WORFY_MCP_TOKEN`) (`cards.md:275-277`). Сейчас схема и Flow знают только Claude Code.

## Что делаем

1. **Простой уровень.** Шаг или строка summary — Pinned Card.
2. **Under the hood.** Картинка Card и её страница без сети; MCP-инструменты для Codex по HTTP с token-ом.
3. **Flow** — второй путь до `worfy-canvas`: Codex по HTTP. Scene — если нужно.
4. **`topic.json`.** Источник `cards.md` — sha базы PR-а.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `med` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/10: Topic Cards — Pinned Card, a Card's picture, Codex tools over HTTP · - - · ff575386ae1c537b21d18e69cc5987171cacb177
- [ ] `topic.json` называет страницу с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `cards`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line for cards · mac - · ff575386ae1c537b21d18e69cc5987171cacb177
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · ff575386ae1c537b21d18e69cc5987171cacb177
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-*.test.ts(x)` 10 files exit 0, `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · ff575386ae1c537b21d18e69cc5987171cacb177
- [ ] (вручную) Снимки Topic-а Cards: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Cards.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/cards/`

## Итог

Topic `cards` сверен с `docs/features/cards.md` на базе PR-а `0ca05c7a`; `topic.json` называет этот sha,
`node scripts/guide-lag.mjs` — exit 0, строки `cards` нет (было «8 commits after ee30655f»).

Что изменилось:

- **Scene.** Справа внизу — подпись «PROJECT PANEL» и блок Pinned Card (группа Tools, как сама Card): вкладка панели
  стоит вне рамки Canvas, принадлежность показана положением. Стрелка Card → Pinned Card «Pin: the same Card, live».
  Пятый шаг плеера — Pin. Новой группы цветов не понадобилось.
- **Flow.** Верхний ряд — Codex и `http-server.ts` (группа Machine, как остальные части main); стрелки Codex →
  `http-server.ts` «HTTP, token» и `http-server.ts` → `canvas-server.ts` «the same tools». Claude Code ниже, у
  `canvas-server.ts`, как было. Остальная схема сдвинута на ряд вниз без изменений. Новый шаг 2 — путь Codex.
  Стрелки Codex → `cards/<id>/` нет: петля справа вышла бы за viewBox; что Codex тоже пишет файлы и становится
  последним автором, говорит текст Under the hood.
- **Under the hood.** Два новых абзаца: NO_PROXY процесса Codex (путь Codex по HTTP с token-ом рассказывают шаг 2
  Flow и подпись `http-server.ts`) и картинка Card. Абзац о последнем авторе называет вызовы, как страница, и
  событие `fileChange` у Codex (`src/main/vendors/codex/mcp.ts:16`, `:385`); запись командой shell не считается ни у
  одного из агентов. Блок Pinned Card ведёт на `results.md`; в абзац об изоляции — окно, которое остаётся на адресе приложения (`cards-L2`). Таблица файлов: плюс
  `http-server.ts`, `card-pictures.ts`, `PinnedCardTab.tsx`.
- **Уточнение старого текста.** «A Card that is not pinned» в шаге 2 и в limits стало «a Card whose Node is not
  pinned»: на странице «pinned Card» (`cards.md:25`) — закреплённый Node (`CardNode.tsx:63`, `data.node.pinned`), а
  теперь в Topic-е есть и вкладка Pinned Card.

Проверка раскладки: для каждого шага и для наведения на каждый блок посчитаны рамки подписей стрелок по `edgeShape`
и `6.2 × символов + 14` (EN и RU): подписи, горящие вместе, не перекрываются, стрелки не проходят через чужие блоки,
всё внутри viewBox.

| Утверждение Topic-а | Источник |
|---|---|
| Pin держит одну Card Project-а вкладкой Pinned Card панели Project-а: ту же Card, живую | `cards.md:69-70` |
| Pin в деталях Card или «+» → Pin a Card; тот же Card API и те же права; Node-ы не меняются; окно Linked machine ничего не закрепляет | `cards.md:69-71` |
| Card, чей Node не закреплён, ниже zoom 0.4 показывает только заголовок | `cards.md:21-25`, `src/renderer/canvas/nodes/CardNode.tsx:63` |
| Страница окна остаётся на адресе приложения; переход на чужой адрес, который она начинает, отменяется | `cards.md:97-98` |
| Последний автор: Write, Edit, MultiEdit или NotebookEdit у Claude Code, Bash не считается; изменение файла у Codex | `cards.md:221-224`, `cards.md:285-286`, `src/main/vendors/codex/mcp.ts:16,385` |
| Claude Code получает инструменты в процессе приложения; Codex — те же по HTTP, только на 127.0.0.1 (шаг 2 Flow) | `cards.md:275-276` |
| У каждого процесса Codex свой token из `WORFY_MCP_TOKEN`; запрос без него или с web-страницы — отказ (шаг 2 Flow) | `cards.md:276-278` |
| worfy добавляет 127.0.0.1 и localhost в NO_PROXY процесса Codex | `cards.md:279-281` |
| Блок Pinned Card ведёт на страницу Results and Library | `results.md:353` |
| Card — Result; её плитка в панели Project-а и в Library показывает картинку | `cards.md:63-64` |
| Картинка снимается с временной страницы размером с Node и заново при смене файлов, данных или темы | `cards.md:64-66` |
| На этой странице нет сети, `data.set` ничего не пишет, `ask` отвечает «canceled» | `cards.md:66-67` |
| Картинки хранятся в папке данных Project-а | `cards.md:67` |
| `http-server.ts` — endpoint на 127.0.0.1, token на процесс | `cards.md:365`, `src/main/mcp/http-server.ts:8-9` |

Находки `med`: `cards-M1` (Pinned Card) — summary, Scene, шаг 5; `cards-M2` (картинка Card) — Under the hood;
`cards-M3` (Codex по HTTP) — Flow и Under the hood. Все покрыты. Из low взята `cards-L2`; `cards-L1` (`autopilot_start`
в окне Start Autopilot) не взята: Topic не перечисляет инструменты Canvas MCP.

Tokens автора: точного числа нет.
