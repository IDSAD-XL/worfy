# 18 — Новый Topic Pull requests: PR inbox, Review mode и вид Changes Ticket-а

Type: task
Status: done 2026-12-15T22:03Z
PR: #3126
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `workflow` («uncovered: pr-inbox», «uncovered: changes»); находки `page-pr-inbox`, `page-changes` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Две страницы без Topic-а, обе про чтение изменений.

`pr-inbox.md` (510 строк) — PR inbox Project-а, в интерфейсе «Pull requests»: открытые PR пользователя и review
requests к нему, сгруппированные по тому, чей ход, с review threads. Публикует только две вещи и только по клику:
ответ, который набросала Session skill-ом `pr-reply` (на Send), и review чужого PR из Review mode (на Submit review)
(`pr-inbox.md:3-11`).

`changes.md` (456 строк) — Changes: что Ticket изменил в своих репозиториях — файлы, строки, commit-ы, прочитанные из
git; при чтении worfy ничего не пишет в репозиторий (`changes.md:3-5`). Topic `workflow` знает только кнопку Changes.

Что на страницах (строки на базовом commit-е):

- Вид Pull requests: где открывается (`pr-inbox.md:17`), две панели (`:29`), пять групп (`:32`), строка списка
  (`:45`), выбранный PR (`:88`), поиск (`:146`).
- Review mode: экран, черновик, комментарии к строкам, Finish review и Submit, Agent review (`pr-inbox.md:193`, `:200`,
  `:211`, `:219`, `:240`, `:279`).
- Draft replies и Send (`pr-inbox.md:290`, `:298`, `:326`); раздел sidebar и переключатель в Project settings
  (`:392`, `:398`); Linked machine (`:402`).
- Changes: что читается и от какой базы (`changes.md:11`, `:20`), области (`:34`), ничего не пишется (`:75`); вид
  Changes на всё окно, без View button, ← Canvas и Esc (`:122`, `:126`, `:138-139`, `:145`); комментарии к строкам (`:272`); PR (`:400`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/pull-requests/` по образцу `topics/terminal/`: `topic.json`,
   `en.json`, `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'pull-requests', title: 'Pull requests', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`). Есть View button и команда палитры «Pull requests»: ключ не равен слову
   команды и не отнимает у неё первое место (урок пилота).
3. **Простой уровень.** Группы по тому, чей ход; threads и ответ через `pr-reply` только на Send; Review mode и Submit
   review; вид Changes Ticket-а и комментарии к строкам.
4. **Under the hood.** Только два действия пишут в GitHub и только по клику (ADR-0105, ADR-0112); чтение при открытии;
   база и области Changes; ничего не пишется в репозиторий.
5. **Scene** — GitHub → PR inbox → группы → ответ или review (по клику) → GitHub; Ticket → Changes. **Flow** — gh/GitHub
   → main → вид. Цвета — существующие группы.
6. **`topic.json`.** Источники `pr-inbox.md`, `changes.md` — sha базы PR-а; `files` — из их разделов «Implementation».
7. Блок Map от Ticket-а 25 уже называет `pull-requests`. Ссылки — только на Topic-и с origin/main (`gate-and-github`,
   `workflow`). Ссылку на будущий `code-stories` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат `pr-inbox.md` и `changes.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `pull-requests`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no line for pull-requests · mac - · e9cc5766fc146582c2b2ef528efb544101f69800
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · e9cc5766fc146582c2b2ef528efb544101f69800
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/guide-content.test.tsx` exit 0 · mac - · e9cc5766fc146582c2b2ef528efb544101f69800
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Pull requests: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Pull requests.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/pull-requests/`
- `src/shared/guide/registry.ts`

## Итог

Новый Topic `pull-requests` (папка `src/renderer/guide/topics/pull-requests/` по образцу `terminal/`) и строка реестра
`{ id: 'pull-requests', title: 'Pull requests', … }` прямо перед `skeleton`. Ключи палитры: `review mode`,
`submit review`, `draft replies`, `pr-reply`, `review threads`, `comments on lines`, `merge-base`. Ни один не равен
ключу или слову команды палитры: у View-команды Pull requests ключи `pull requests`, `prs`, `pr inbox`,
`review requests`, `reviews`, `github` (`src/renderer/shell/views.tsx:246`), у Open changes — `changes …`,
`open changes …`, `diff …` (`src/renderer/palette/commands.ts:395`); строка Guide к тому же `yields`
(`src/renderer/find/search-index.ts:101`), так что команда остаётся первой. `topic.json` называет
`docs/features/pr-inbox.md` с sha `f2690540` и `docs/features/changes.md` с sha `d9067e4b` — последние commit-ы
страниц; на базе PR страницы те же, что на origin/main. `node scripts/guide-lag.mjs` — exit 0, строки
`pull-requests` нет. Ветка начата от `origin/worfy-guide-refresh/25` (PR #3103, блок Map `pullRequests`) и после его merge перенесена на
origin/main.

**Scene.** GitHub наверху читается вниз, в вид Pull requests; под видом — chip «Groups by whose move»: main считает
группы при каждом чтении и нигде их не хранит (`pr-inbox.md:42`, `:431`), поэтому это chip, а не Node, и стоит он под
видом без стрелки (положение — принадлежность). Из вида — две кнопки выбранного PR-а (`pr-inbox.md:93-95`, `:292`):
Start review — налево в Review mode, Draft replies — направо в Session; обратно наверх в GitHub каждая ветка
возвращается только кликом — Submit review и Send. Нижний ряд — Ticket → Changes → репозиторий, «reads git».
Пять шагов: открытие и чтение, группы, черновик ответа, review, вид Changes. Блоки GitHub, Session и Ticket ведут на
Topic-и `gate-and-github`, `sessions`, `workflow` (все есть на origin/main); ссылок на новые Topic-и нет.

**Flow.** Каждый блок стоит под подписью того, где он работает: RENDERER (вид Pull requests, Review mode, вид
Changes), MAIN PROCESS (читатель inbox, `pr-reply-send`, `pr-review-submit`, git runner), GITHUB, CLAUDE CODE
(Session skill-а pr-reply), ON DISK (репозиторий). Стрелки начинаются у того, кого называет страница: GitHub → читатель
(«search, details»), читатель → вид (снимок), вид → `pr-reply-send` (`prInbox.send`), Session → `pr-reply-send`
(файл черновиков), Review mode → `pr-review-submit` (`prReview.submit`), обе записи → GitHub («one POST»), вид
Changes → git runner (каналы чтения) → репозиторий («reads, never writes»).

**Группы цветов** — существующие, новой нет (spec, решение 5): вид, группы, черновик ответа, Review mode, вид Changes,
Ticket — `workflow`, как блок `pullRequests` на Map of worfy; GitHub и репозиторий — `project`, как GitHub в Topic-е
`gate-and-github`; Session — `agents`; код main — нейтральная `machine`. Ключи JSON у блоков и подписей стрелок разные
(например, блок `changes` и подпись `changesButton`).

**Подписи стрелок.** Для каждого шага и каждого блока под курсором, EN и RU, рамка подписи посчитана по `edgeShape`
(`scene/model.ts`) и ширине `6.2 × символов + 14` (`LivingScene.tsx:55`), высота 19. Каждая горящая подпись сверена
с каждой другой горящей подписью, с каждым блоком (свои концы тоже, допуск 0 px, углы считаются), с подписями
областей (`8.5 × символов`, высота 14) и с краями viewBox; кривая каждой стрелки проверена на проход через чужой
блок (шаг 0.02). Итог: 0 пересечений (скрипт вне репозитория, `test-results/`).

**Пункты «Что происходит»** — все в Topic-е:

- где открывается — `step1` (View button, палитра); раздел sidebar — Under the hood, абзац 3; уведомления и morning
  digest не взяты: это входы со страницы `notifications.md`, а Topic держит главные два;
- две панели, пять групп, выбранный PR (что делать дальше, CI, approvals, threads) — `step2`; строка списка
  (`pr-inbox.md:45`) не взята: `step2` описывает группы и правую панель, а подробности строки и chip-а approvals —
  мелочь для Topic-а; поиск — абзац 3 и предел 20 сохранённых поисков;
- Review mode: экран, черновик, комментарии, Agent review, Submit — `step4`; Finish review, открывающий диалог Submit
  review, и проверка `review-draft-lint` — абзац 2; Viewed с github.com — предел 3 000 файлов;
- Draft replies и Send — `step3`, абзац 2, предел 80 в минуту; раздел sidebar и переключатель в Project settings —
  абзац 3; Linked machine — абзац 4;
- Changes: что читается и от какой базы, области, ничего не пишется — абзац 5; вид на всё окно, без View button,
  ← Canvas и Esc — `step5`; комментарии к строкам — `step5`; PR — абзац 5.

| Утверждение Topic-а | Источник |
|---|---|
| PR inbox Project-а: открытые PR пользователя и review requests к нему, по группам — чей ход, с review threads | `pr-inbox.md:3-5` |
| В GitHub пишет только по клику: ответ на Send, review на Submit review | `pr-inbox.md:5-9` |
| Changes — что Ticket изменил: файлы, строки, commit-ы из git | `changes.md:3-4` |
| View button Pull requests и строка палитры открывают inbox активного Project-а | `pr-inbox.md:19-21`, `:27` |
| Main читает при открытии вида, не чаще раза в 30 секунд, и ищет каждые 5 минут | `pr-inbox.md:370-377`, `:415`; `src/main/github/inbox.ts:59`, `:62` |
| Пять групп, всегда в этом порядке; показаны только те, где есть PR | `pr-inbox.md:32-40` |
| Слева список, справа выбранный PR: что делать дальше, CI, approvals, threads | `pr-inbox.md:29`, `:88-127` |
| Main считает группы при каждом чтении (chip) | `pr-inbox.md:42`, `:431` |
| Draft replies на выбранном PR запускает Session на Claude Code по шаблону, по умолчанию `/worfy:pr-reply` | `pr-inbox.md:292-293` |
| Skill пишет черновик для каждого thread, который ждёт ответа, и ничего не публикует | `pr-inbox.md:294-295` |
| Черновик под своим thread, правится; Send публикует один раз | `pr-inbox.md:300-305` |
| На PR, где просят review, Start review открывает Review mode: diff с threads GitHub на строках | `pr-inbox.md:93`, `:195`, `:200-205` |
| Комментарии пишут вы или Agent review, в черновик на этой машине; до Submit в GitHub ничего | `pr-inbox.md:211-212`, `:219-220`, `:279-281` |
| Submit review публикует review одним запросом | `pr-inbox.md:251` |
| Changes на карточке Ticket-а с веткой или работой; вид на всю главную область | `changes.md:128-133` |
| От merge-base | `changes.md:22-23` |
| Без View button; ← Canvas и Esc | `changes.md:138-139` |
| Send отдаёт комментарии Session, привязанной к Ticket-у, или Orchestrator-у | `changes.md:316-318`, `:329` |
| Чтение аккаунтом Project-а (gh, если Profile не называет), только репозитории Project-а; поиск, потом подробности сдвинувшихся | `pr-inbox.md:360-361`, `:415-416` |
| Main считает группы и счётчики и шлёт снимок; вид только рисует | `pr-inbox.md:431-432` |
| Что видел пользователь — id, commit, время, не текст | `pr-inbox.md:433-434` |
| Две записи по клику (ADR-0105, ADR-0112); main перечитывает файл черновика и проверяет `review-draft-lint`; находка — ничего не публикуется | `pr-inbox.md:326-331`, `:462-465`, `:248-249` |
| Submit review — в диалоге, который открывает Finish review | `pr-inbox.md:236-240` |
| Группы раскладывает main (описание схемы) | `pr-inbox.md:42`, `:431-432` |
| Никогда не resolve thread, не запрашивает review, не оставляет pending review | `pr-inbox.md:349-350`, `:475` |
| Поиск: любой PR, который видит аккаунт; области This Project, Organizations, All of GitHub; Start review у PR-а коллеги вне inbox | `pr-inbox.md:149`, `:155-157`, `:172-176` |
| Раздел sidebar: группы с PR и счётчики по Project-ам Machine или только активного | `pr-inbox.md:392-394` |
| Переключатель Read pull requests from GitHub, по умолчанию включён | `pr-inbox.md:398` |
| Linked machine: inbox, как его прочла Machine Project-а; черновики, Send, Start review — там; View changes только для чтения | `pr-inbox.md:404`, `:409-411`, `:287-288` |
| База: `worktree.base`, иначе ветка по умолчанию у origin | `changes.md:24-27` |
| Области: All changes, Uncommitted, Commit, Compare against | `changes.md:36-41` |
| Один runner команд чтения; ни index, ни ref, ни object, ни lock; без fetch | `changes.md:77-78`, `:87-88` |
| Diff PR-а: локально, если в checkout-е оба commit-а, иначе `gh api` GET | `changes.md:408-412`, `:435` |
| Предел: Send all — 80 в минуту, первая ошибка GitHub останавливает | `pr-inbox.md:344-345`; `src/main/github/pr-reply-send.ts:36` |
| Предел: Viewed — первые 3 000 файлов; GitHub перечисляет до 3 000 файлов | `pr-inbox.md:213`, `changes.md:413`; `src/main/changes/github.ts:26` |
| Предел: свёртка > 2 000 строк, > 1 MB, lock, generated; Show — до 64 MB | `changes.md:52-55`; `src/main/changes/scopes.ts:26` |
| Предел: 20 сохранённых поисков кроме двух встроенных | `pr-inbox.md:182`; `src/main/github/pr-search.ts:516` |
| Ожидание при открытии: rate limit или неудачное чтение | `pr-inbox.md:375-377` |

Находок high и med у Ticket-а нет: обе страницы — `page-pr-inbox` и `page-changes` в [map.md](../map.md).
Снимки — пункт `(вручную)`, не сняты (spec, решение 2). Tokens автора: не известны.
