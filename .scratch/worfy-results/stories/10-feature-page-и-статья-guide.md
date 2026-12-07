# Code story — worfy-results 10: Feature page EN и RU, статья Guide

Kind: pr · Epic: worfy-results · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Страницы о Results и Library не было. Ticket-ы 05–13 дописывали поведение в один длинный абзац `docs/features/sessions.md`,
а `docs/features/project-panel.md` отсылал туда. Страницы Evidence, Cards и Code stories о Results молчали, и в Guide
статьи о них не было.

- Требование: [Что происходит](../issues/10-feature-page-и-статья-guide.md#что-происходит)

## 2. Права страницы снимка — таблицей рядом с правами Card на Canvas

Code: `docs/features/results.md:207-223` · key lines: 213, 216, 220, 222

```md
#### The rights of the page a picture is taken from

That page has less than a Card on the Canvas, and a prototype's page has less still:

| | Card on the Canvas | Card's picture page | Prototype's picture page |
|---|---|---|---|
| Network | `connect-src https:` | None, even after the Card goes to another of its pages | None |
| `data.get`, `workflow.get` | Answer | Answer | No Card API at all |
| `data.set` | Writes | Answers success and writes nothing | — |
| `ask` | Asks you | Answers "canceled", with no dialog | — |
| localStorage, IndexedDB | The Card's own | Its own, in memory, wiped before and after every picture; the Card on the Canvas never sees it | None |
| Mouse and keys | Yes (the mouse once its Node is active) | No | No |
| Windows, dialogs, downloads, permissions | No | No | No |
| Files served | The Card's files | The Card's files | Only the `.html` files of its own topic folder: no other file, no path out of the folder, no link to a file elsewhere |

One known limit: a `<link rel="dns-prefetch">` with a name the Card chose still makes an ordinary DNS request for that
name. The page gets no answer from it ([ADR-0121](../adr/0121-card-and-prototype-picture.md), Amendments).
```

- Что делает: сводит права трёх страниц в одну таблицу и называет известное ограничение права «сети нет».
- Почему здесь: Ticket требует, чтобы страница называла права страницы при снимке; сами права — раздел «Права страницы
  снимка» ADR-0121, ограничение DNS — его Amendment от 2026-12-05. Каждая строка сверена с кодом:
  `SNAPSHOT_CARD_CSP` и `snapshotCardRuntime` в `src/main/cards/protocol.ts`, `PROTOTYPE_CSP` в
  `src/main/results/prototype-pages.ts`, `CARD_CSP` для Card на Canvas.
- Без него: права были бы только в ADR и в середине абзаца `sessions.md`, без сравнения с Card на Canvas.
- Требование: [Готово, когда](../issues/10-feature-page-и-статья-guide.md#готово-когда)
- Риски и пробелы test-ов: страницу с кодом сверяет только человек и линза `documentation`; `check-feature-docs`
  проверяет лишь, что пути существуют.

## 3. `sessions.md` отсылает на новую страницу, а не повторяет её

Code: `docs/features/sessions.md:491-492` · key lines: 491, 492

```md
the Asks, and every answer in them is inactive with the reason as its tooltip. The next section is **Results**: what
the work of the Project made, as tiles, with the Library of every Result behind "View all" ([Results and Library](results.md)). The last section is **In work**: the Tickets on a Stage of the Pipeline other than Queued and
```

- Что делает: заменяет больше 50 строк о плитках, Library, картинках, просмотрщике и Linked machine одной ссылкой; так же
  заменён абзац о «+» и Pinned Card, а семь строк таблицы файлов ушли в `results.md`.
- Почему здесь: бриф просит держать `sessions.md` и `link.md` в согласии с новой страницей и не дублировать текст; почему
  выбран перенос, а не копия, — не записано, это выбор Ticket-а: две копии расходились бы при каждой правке.
- Без него: одно поведение описывали бы две страницы, и правка одной оставляла бы вторую неверной.
- Требование: [Что строить](../issues/10-feature-page-и-статья-guide.md#что-строить)
- Риски и пробелы test-ов: русский `ru/sessions.md` отстаёт от английского на 52 commit-а и этого абзаца не содержит; он
  не правился.

## 4. Статья Guide — раздел Topic-а Projects

Code: `src/renderer/guide/topics/projects/en.json:107-108` · key lines: 107, 108

```json
      "Results shows four tiles, or two while more than one Ask waits, and none when nothing with a picture came in 7 days. The Library shows 300 Results, and Show older 300 more.",
      "A picture is taken after 1.5\u00a0s of quiet, 6\u00a0s at most. After two failures in a row the tile stays drawn until the files change."
```

- Что делает: добавляет к Topic-у Projects пределы Results и Library; там же — абзац summary, абзац Under the hood и три
  файла (`hub.ts`, `card-pictures.ts`, `Library.tsx`), в `ru.json` — то же по-русски, а `topic.json` называет
  `docs/features/results.md` вторым источником.
- Почему здесь: Ticket разрешает новый Topic или раздел Topic-а `cards` или `projects`. Новый Topic потребовал бы блок на
  Map of worfy (`test/unit/guide-map.test.tsx` требует блок для каждого Topic-а реестра) и две новые схемы; Results — то,
  что сделала работа Project-а всех видов, а не только Card-ы, поэтому выбран Projects. Числа — `RESULTS_QUIET_MS`,
  `TILES_OF`, `LIBRARY_PAGE`, `SNAPSHOT_SETTLE_MS`, `SNAPSHOT_LIMIT_MS`, `SNAPSHOT_FAILURES`.
- Без него: в Guide не было бы ни слова о Results и Library.
- Требование: [Что строить](../issues/10-feature-page-и-статья-guide.md#что-строить)
- Риски и пробелы test-ов: схема Topic-а Projects не менялась, Results на ней нет. `guide-lag` будет показывать
  `results.md` на 1 commit впереди: commit, на котором Topic сверен, после squash в main не попадёт.

## 5. Что сознательно не меняли

`ru/sessions.md` и `ru/link.md` отстают от английских страниц давно и обновляются пакетом (ADR-0088). `ru/code-stories.md`
отстаёт на 6 commit-ов; в нём переведена только новая строка, а `same-pr` в шапке заменён на `f21b3ad7`, чтобы отставание
оставалось видно.

## 6. Как проверено

`node scripts/check-feature-docs.mjs` — exit 0; test-ы Guide и feature pages по имени (16 файлов, 301 test) — exit 0;
`pnpm typecheck` и `pnpm lint` — exit 0.

## Проверить себя

1. Чем страница прототипа при снимке отличается от страницы Card-а при снимке?
   - Ответ: у прототипа нет ни Card API, ни хранилища, и ему отдаются только `.html` его папки темы.
   - Строки: `docs/features/results.md:213`, `docs/features/results.md:216`, `docs/features/results.md:220`
2. Почему статья Guide — раздел Topic-а Projects, а не новый Topic?
   - Ответ: новый Topic требует блок на Map of worfy и свои схемы, а Results показывает работу Project-а всех видов.
   - Строки: `src/renderer/guide/topics/projects/en.json:107-108`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> worfy-results/10 — feature page Results + Library (en/ru), Evidence/Cards/Project panel pages, Guide section. Head c07f674c4 (rebased on main), round 2, narrow delta checked by the orchestrator against r1 head 67e75d21e.
>
> - r1 med 1 fixed: the screenshot-copy paragraph (Quick Look on macOS for PNG, a hidden worfy page otherwise, main makes a copy not made within 2 s and logs why) is back in «How it works» of results.md and ru/results.md.
> - r1 med 2 fixed: ru/cards.md now has the autopilot_start row and the vendors/claude, vendors/codex, http-server.ts rows, and no longer names the non-existent src/main/agent/options.ts; ru/evidence.md has `--repo R` / `Repo:`. `same-pr` holds.
> - Lows fixed: a prototype over 8 MB is `missing` (pictures and Evidence over 8 MB are `too-large`); «at most half a second later» and «nearby pictures do not wait for the clip» restored, en and ru.
> - Three stale comments after ticket 13 (Results.tsx, Library.tsx, results-tiles.ts) now say what the code does; comment-only.
> - Implementer: check-feature-docs, feature-docs-lag, guide-lag exit 0; 320 Guide/feature-pages/Results/Library tests exit 0; typecheck, lint, evidence-check --changed, story-check exit 0. The merge waits for ci-ok on this head.
>
> Review depth: medium — ticket 10 header; round 2 narrow delta checked by the orchestrator
> Review tokens: not measured
