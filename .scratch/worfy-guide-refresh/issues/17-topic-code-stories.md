# 17 — Новый Topic Code stories: рассказ об изменении и Story view

Type: task
Status: done 2026-12-15T22:03Z
PR: #3126
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `workflow` («uncovered: code-stories»); находка `page-code-stories` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`code-stories.md` (440 строк) — Code story: короткий рассказ о готовом изменении для человека, который отвечает за
код. Он из шагов: ключевой кусок diff, что код делает, зачем, что сломается без него, какому требованию отвечает, чего
не покрывают test-ы. Три вида: PR story (пишет implementer в свой PR), Epic story (пишет Subagent Orchestrator-а до
merge последнего PR Epic-а с кодом), story по кнопке (worfy строит по запросу). Всё показывает Story view
(`code-stories.md:3-9`). В Guide есть только слово в другом Topic-е.

Что на странице (строки на базовом commit-е):

- Файл story (`code-stories.md:20`); три вида (`:71`); проверка `story-check` (`:93`).
- Переключатель `code_stories.pr` и merge guard: с ним `land` не сливает PR Ticket-а, пока в head нет ровно одной его story с зелёным `story-check`
  (`code-stories.md:114`, `:122-124`);
  Epic story и `land` (`:152`).
- Story view: где открывается (`code-stories.md:226`), входы (`:232`), один шаг на экран (`:249`), story по кнопке
  (`:283`), вопрос о строках (`:314`), «Check yourself» (`:328`), отметки прочтения (`:333`), Linked machine (`:338`).
- Чего нет (`code-stories.md:428`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/code-stories/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'code-stories', title: 'Code stories', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Три вида story; где открыть (Ticket, рамка Epic-а, PR); один шаг на экран; вопрос о строках;
   «Check yourself» и отметки прочтения.
4. **Under the hood.** Файл story и `story-check`; переключатель `code_stories.pr` и merge guard в `land`; story по
   кнопке; чего нет.
5. **Scene** — implementer → PR story, Subagent → Epic story, кнопка → story; все в Story view. **Flow** — файл → watcher
   → Story view. Цвета — существующие группы.
6. **`topic.json`.** Источник `code-stories.md` — sha базы PR-а; `files` — из разделов «Implementation» (`code-stories.md:186`, `:375`).
7. Блок Map от Ticket-а 25 уже называет `code-stories`. Ссылки — только на Topic-и с origin/main (`workflow`,
   `gate-and-github`). Ссылку на будущий `pull-requests` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `code-stories.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `code-stories.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `code-stories`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, code-stories not named · mac - · d6a3dc4c92997b502d7e90c547663b22fb95058f
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · d6a3dc4c92997b502d7e90c547663b22fb95058f
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · d6a3dc4c92997b502d7e90c547663b22fb95058f
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the ten test/unit/guide-*.test.ts(x) files exit 0, `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · d6a3dc4c92997b502d7e90c547663b22fb95058f
- [ ] (вручную) Снимки Topic-а Code stories: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Code stories.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/code-stories/`
- `src/shared/guide/registry.ts`

## Итог

Новый Topic `code-stories` (`src/renderer/guide/topics/code-stories/`): `Scene.tsx` (простой уровень, `viewBox` 976×526,
10 блоков, 8 связей, 5 шагов проигрывателя), `Flow.tsx` (поток данных Story view в Under the hood, 976×560, 10 блоков,
11 связей), обе схемы в `spec.ts`; `en.json`, `ru.json`, `topic.json` и одна строка `registry.ts` прямо перед `skeleton`
(ключи поиска `story view`, `pr story`, `story-check`). `topic.json` сверен с `docs/features/code-stories.md` на
`475a8e55` — последнем commit-е страницы; на origin/main страница с тех пор не менялась, поэтому это и sha базы PR-а.
`node scripts/guide-lag.mjs` — exit 0, `code-stories` не назван. Блок Code story на Map of worfy (Ticket 25) теперь
открывает этот Topic.

**Схема.** Слева рамка Canvas: Ticket в рамке Epic-а, под ним Implementer и Subagent Orchestrator-а, каждый в ряду той
story, которую пишет. Справа, под «NOT NODES», в тех же рядах: story по кнопке, PR story, Epic story; дальше Story view и
`land`. Ссылки: вкладка Canvas → Topic `canvas`, вкладка Epic → `workflow`, `land` → `gate-and-github` (все на
origin/main); остальные блоки только подсвечиваются. Цвета — существующие группы `scene-colours.ts`: Implementer и
Subagent — `agents`, `land` и `story-check` — `harness`, файлы story и git — `project`, Story view и Ticket — `workflow`
(как блок Code story на Map), то, что worfy держит сам (story по кнопке, handlers в main, `stories.json`), — `machine`.
Разовый запрос — процесс Claude Code: на Flow у него своя область `CLAUDE CODE`, не под MAIN PROCESS.

**Проверка подписей.** Для каждого шага и для наведения на каждый блок посчитан прямоугольник каждой горящей подписи
по `edgeShape` (`src/renderer/guide/scene/model.ts`), шириной 6,2 × число знаков + 14 и высотой 19
(`LivingScene.tsx:55`, `:316`), на EN и на RU. Касание считается пересечением. Проверено: никакие две горящие подписи не
пересекаются; ни одна подпись не стоит ни на каком блоке, включая концы своей связи; ни одна — на заголовке области или
на линии рамки; ни одна линия не идёт через чужой блок; всё внутри `viewBox`. Итог — 50 ситуаций, 0 проблем. Мутант
(PR story на 50 единиц левее) даёт две подписи на границе рамки Canvas — проверка их ловит.

**Ключи палитры.** Временный test через `rankItems(buildCommands(…))` с Epic-ом, у которого есть `story.md` и PR story,
вынесен из `test/` после прогона. Ключ `epic story` убран: по нему строка Guide стояла выше Open code story, а это слова
самой команды. С оставшимися ключами `code story`, `story`, `story e`, `code story e` и `open code story` находят
сначала Open code story, Guide: Code stories ниже.

**Пункты «Что происходит».** Все в Topic-е: файл story, его шаги и поля, `story-check` — Under the hood, абзац 1; три вида
— summary и шаги 1, 3, 4; `code_stories.pr` и охрана merge — шаг 2 и абзац 2; Epic story и `land` — шаг 3 и абзац 2;
Story view: где открывается — шаг 5; входы — summary (Ticket, рамка Epic-а, Pull requests); один шаг на экран — summary
и шаг 5; story по кнопке — шаг 4 и абзац 3; вопрос о строках, Check yourself, отметки — summary; Linked machine — абзац 3
и limits; чего нет — абзац 4. Входы из Command palette (Open code story), из toast-а и из Library Topic не называет:
Ticket просит три места — Ticket, рамку Epic-а и PR.

**Утверждения и их источники.** `cs.md` = `docs/features/code-stories.md` на `475a8e55`. «UTH» — Under the hood.

| Что в тексте или на схеме | Источник |
|---|---|
| Code story — короткий рассказ о готовом изменении для того, кто отвечает за код; из шагов: кусок diff-а, что делает, зачем, что сломается, требование, пробелы test-ов | `cs.md:3-5` |
| PR story пишет implementer для своего PR; по умолчанию (`code_stories.pr`) | `cs.md:5-6`, `:75`, `:114-115` |
| Epic story пишет Subagent Orchestrator-а до merge последнего PR Epic-а с кодом; Subagent виден на Canvas | `cs.md:6-7`, `:76` |
| Где story нет, Code story строит её; не на Project-е Codex | `cs.md:7-8`, `:77`, `:283`, `:311-312` |
| Code story на карточке Ticket-а (справа от Open PR), на рамке Epic-а, у PR в Pull requests | `cs.md:236`, `:238`, `:239` |
| Один шаг на экран; щелчок по правой половине и → ведут дальше; Esc — назад, туда, откуда открыли | `cs.md:227`, `:249`, `:253`, `:256` |
| Выделенные строки кода открывают вопрос о них | `cs.md:314-316` |
| Check yourself у story с вопросами, необязателен; полоска сверху отмечает прочитанные экраны | `cs.md:251`, `:328-331`, `:333` |
| Шаг 1: implementer пишет PR story последним шагом перед PR, проверяет `story-check`; в Full mode — commit в том же PR | `cs.md:75`, `:86`, `:203` |
| Шаг 2: при включённом `code_stories.pr` `land` не сливает PR Ticket-а без ровно одной его story с зелёным `story-check` в head; PR ждёт | `cs.md:122-124`, `:128-131` |
| Шаг 3: Subagent пишет Epic story по PR story, spec-у и вердиктам и проверяет; `land` копирует её в `story.md` в docs PR | `cs.md:157-160` |
| Шаг 4: по кнопке на рамке Epic-а или на Ticket-е с PR; читает PR или Epic на сегодня; полоса прогресса, Stop; хранится в `stories.json` | `cs.md:236`, `:238`, `:285-292`, `:304` |
| Шаг 5: Story view на всю главную область; код шага с кодом читается из git | `cs.md:226`, `:262` |
| Подписи: PR story `stories/NN-slug.md`, Epic story `story.md`, story по кнопке в `stories.json` | `cs.md:75-77` |
| `land` проверяет story в head перед merge, копирует Epic story в docs PR | `cs.md:122-123`, `:136`, `:160` |
| UTH 1: шапка Kind, Epic, Ticket, PR, Language; шаг с кодом — `Code:` и пять полей; `not recorded`; `story-check` проверяет форму, куски построчно, личные данные; exit 0/2/1 | `cs.md:45-52`, `:99-103`, `:111-112` |
| UTH 2: `code_stories.pr` по умолчанию включён; Code stories for PRs пишет сразу; охрана merge и `exempt_paths`; в Full mode шаг What review found… из вердикта; копия Epic story | `cs.md:114-118`, `:122-124`, `:134`, `:144-150`, `:160` |
| UTH 3: разовый запрос Vendor-а, не Session; своя папка worfy, без transcript, checkout только через Read, Glob и Grep; кончает лишь Stop или выход | `cs.md:296`, `:359-364` |
| UTH 3: worfy не пишет файлов story; собранное, ответы и отметки — в `stories.json` | `cs.md:182-184`, `:370-371` |
| UTH 3: Linked machine: все вызовы Story view на ту Machine; только чтение — открыть и читать, но не строить, не спрашивать, не отмечать | `cs.md:340-344` |
| UTH 4: чего нет | `cs.md:428-440` |
| Limits: вопрос — до 2 000 знаков | `cs.md:322-323`, `src/shared/ipc/stories.ts:172` |
| Limits: последние 20 вердиктов review GitHub-аккаунта Project-а | `cs.md:286-287`, `src/main/stories/by-button.ts:373` |
| Limits: от 760 px код слева, уже — одна колонка, текст первым | `cs.md:258`, `src/renderer/stories/StoryView.tsx:50-51` |
| Limits: вызов по link ждёт 30 с; сборку и ответ окно дожидается на той Machine, не спрашивая заново | `cs.md:346-353` |
| Flow: watcher пропускает `story.md` и `stories/*.md`, reader перечисляет их с Epic-ом; `stories.read` разбирает; `stories.code` из git; `stories.make`, `stories.ask`, `stories.markRead`, `stories.selfCheck` — в `stories.json` | `cs.md:393-398`, `src/main/workflow/watch.ts:163-164`, `src/shared/ipc/stories.ts:105`, `:154`, `:272`, `:322`, `:410`, `:419` |
| Flow: код ищется ближе всего к строкам story; commit story или head PR | `cs.md:264-269` |
| Flow: вопрос тоже идёт разовым запросом | `cs.md:318`, `src/main/stories/ask.ts:3` |
| Flow: разовый запрос — процесс Claude Code | `cs.md:311-312`, `:359`, `src/main/vendors/claude/one-shot.ts:1-2` |

Находок high и med для этого Topic-а в `map.md` нет, кроме самой страницы без Topic-а (`page-code-stories`), её Topic
закрывает. Новых групп цветов нет. Ручной пункт со снимками остаётся владельцу.

Tokens автора: неизвестны (агент не видит своего счётчика).
