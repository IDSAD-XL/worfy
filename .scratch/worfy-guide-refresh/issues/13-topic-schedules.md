# 13 — Новый Topic Schedules: правило запуска и scheduled run

Type: task
Status: done 2026-12-15T19:41Z
PR: #3115
Blocked by: 25
Source: [spec.md](../spec.md), раздел «Аудит», секция `projects-uncovered` («uncovered: schedules.md»); находка `page-schedules` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

`schedules.md` (352 строки) — Schedule: правило, какую Session запустить, в каком Project-е, на каком Vendor-е и
модели, с каким prompt-ом, с повтором или на одну дату. Каждый запуск — scheduled run без человека, в своём git
worktree. Schedule существует только после Accept пользователя (`schedules.md:5`). Topic `sessions` называет Schedules
один раз, как источник Asks.

Что на странице (строки на базовом commit-е):

- Где видно: кнопка вида Schedules с бейджем, Needs you панели Project-а (`schedules.md:14-21`).
- Вид Schedules и состояния: Active, Needs Accept, пауза (`schedules.md:25`, `:38-49`); редактор (`:54`); создание из
  чата Assistant-а (`:78`); правило и часовой пояс (`:86`).
- Согласие: Accept записывает отпечаток, и изменение prompt-а, Project-а, Vendor-а или модели снова требует Accept
  (`schedules.md:98`, `:143`).
- Пороги Limits (`schedules.md:105`); история (`:117`).
- Scheduled run: что делает (`schedules.md:181`); push ждёт владельца (`:203`); время (`:222`); идёт только пока
  worfy открыт и Machine не спит (`:235`); рестарт (`:242`); пауза после трёх неудачных run-ов (`:251`); Linked
  machine (`:287`); Windows (`:296`).

## Что делаем

1. **Папка Topic-а** `src/renderer/guide/topics/schedules/` по образцу `topics/terminal/`: `topic.json`, `en.json`,
   `ru.json`, `Scene.tsx`, `Flow.tsx`, `spec.ts`.
2. **Строка реестра** в `GUIDE_TOPICS` (`src/shared/guide/registry.ts`): в конец, прямо перед `skeleton`:
   `{ id: 'schedules', title: 'Schedules', keys: [...] }`. `title` равен `title` в `en.json`
   (`test/unit/guide-content.test.tsx:43`); ключ не равен слову команды палитры.
3. **Простой уровень.** Schedule → Accept → scheduled run в своём worktree → Needs you. Шаги: создать (редактор или
   чат Assistant-а); Accept и почему изменение требует нового; run и где его видно; пауза после трёх неудач.
4. **Under the hood.** Отпечаток согласия; даты считает worfy, не модель; пороги Limits; run только при открытом worfy
   и бодрствующей Machine; push ждёт владельца; Linked machine.
5. **Scene** — Schedule, Accept, run, worktree, Needs you. **Flow** — планировщик main → запуск Session-а. Цвета —
   существующие группы.
6. **`topic.json`.** Источник `schedules.md` — sha базы PR-а; `files` — из разделов «Implementation» (`schedules.md:154`, `:331`).
7. Блок Map от Ticket-а 25 уже называет `schedules`. Ссылки — только на Topic-и с origin/main. Ссылку на будущий
   `assistant` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречит `schedules.md`: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждый пункт «Что происходит» есть в Topic-е, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет `schedules.md` с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `schedules`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no schedules line · mac - · 37285a23d6e86243914409dadd2320f299e1592c
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx test/unit/guide-window.test.tsx` exit 0 · mac - · 37285a23d6e86243914409dadd2320f299e1592c
- [ ] Строка реестра стоит перед `skeleton`; блок Map открывает Topic (`test/unit/guide-map.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-map.test.tsx test/unit/palette-commands.test.tsx` exit 0 · mac - · 37285a23d6e86243914409dadd2320f299e1592c
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Schedules: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Schedules.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6): реестр подключает Topic ко всем guide
test-ам. Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/schedules/`
- `src/shared/guide/registry.ts`

## Итог

Topic `schedules` (`src/renderer/guide/topics/schedules/`): `Scene.tsx` (простой уровень, `viewBox` 976×420, 9 блоков,
8 связей, 5 шагов проигрывателя), `Flow.tsx` (поток данных в Under the hood, 976×480, 10 блоков, 10 связей), обе схемы
в `spec.ts`, как у `terminal/`; `en.json`, `ru.json`, `topic.json` и одна строка `registry.ts` перед `skeleton` (ключи
поиска `needs accept`, `rrule`, `catch-up`, `recurring prompt`). `topic.json` сверен с `docs/features/schedules.md` на
36c5b5da — последний commit страницы на origin/main; `node scripts/guide-lag.mjs` — exit 0, строки `schedules` нет.
Блок Schedule на Map of worfy (Ticket 25) теперь открывает этот Topic.

Решено без владельца:

- Цвета — существующие группы. Schedule и Session run-а — `agents`, как блок Schedule на Map; вид Schedules, Limits,
  History и всё, что main хранит или считает (хранилище, даты, проверки, планировщик), — `machine`; worktree run-а и
  Needs you панели Project-а — `project`. Новая группа не понадобилась.
- Положение означает принадлежность: Session run-а стоит внутри рамки Canvas (`schedules.md:4-5`, `:195`), worktree,
  Limits и History — снаружи.
- Ссылки: Canvas ведёт в Topic `canvas`, Limits — в `sessions` (как на Map и в `terminal`), Needs you — в `sessions` с
  Full page `project-panel.md` (Ticket 01 добавляет эту страницу в Topic `sessions`). Блок чата Assistant-а без ссылки:
  её ставит Ticket 23.
- Где видно Needs you. Needs you панели Project-а показывает Schedule без Accept (Review) и Schedule на паузе после
  трёх неудач (Resume) (`schedules.md:21`, `project-panel.md:107`, `:111`). Итог run-а «Needs you» (запрос в park,
  Vendor без входа, кончились Limits) — другое: Topic говорит о нём только «отдаёт вам Session как есть» (`:208`) и не
  ставит его в блок Needs you. Push на Claude Code ждёт Allow или Deny с Attention item и уведомлением (`:203-205`);
  что он виден в Needs you как Ask Allow, страница прямо не говорит, и Topic этого не утверждает.
- Ключи поиска проверены временным test-ом через `rankItems(buildCommands(…))` (вынесен из `test/` до commit-а): ни одна
  команда палитры не уступает первое место строке Guide: Schedules по своему названию и ключам; `schedules`,
  `scheduled sessions`, `scheduled runs`, `cron`, `timer` первым находят вид Schedules; четыре ключа Topic-а первым
  находят Guide: Schedules.
- Подписи связей не перекрываются (исправлено в раунде 2). Для каждого шага и для hover над каждым блоком обеих схем, на
  EN и RU, рамка каждой горящей подписи посчитана из `edgeShape` (`src/renderer/guide/scene/model.ts`) шириной
  6,2 × символы + 14 и высотой 19 (`LivingScene.tsx:55-56`, `:311-316`). Проверка с допуском 0 px (касание считается):
  горящие подписи не касаются друг друга, ни одного блока, включая два блока своей связи, линий рамки Canvas и края
  `viewBox`; блоки не пересекаются друг с другом. В раунде 1 эта проверка пропускала блоки самой связи, и две подписи
  Flow лежали на углах блоков `worktree` и `session`. Помощник проверки не в commit-е.

Пункты «Что происходит», которых в Topic-е нет: состояние Active названо не по имени, а через Accept; Finished, Delete,
правило RRULE по частям, переход на летнее время, Remove worktree и вид на Linked machine с Read only — подробности
страницы, их Topic не пересказывает, Full page их даёт. Остальное есть: вид и бейдж (шаг 2), редактор и чат (шаг 1),
правило и часовой пояс (Under the hood), согласие и отпечаток (шаг 2, Under the hood), пороги Limits и история
(limits, шаг 4), что делает run (шаг 3), push (Under the hood), время и одна дата в час (limits), только при открытом
worfy и бодрствующей Machine (summary, limits), рестарт (Under the hood), пауза после трёх неудач (шаг 5), Linked
machine (Under the hood), Windows (limits).

**Утверждения и их источники.** `s.md` = `docs/features/schedules.md` на 36c5b5da. «UTH» — Under the hood.

| Что на схеме или в тексте | Источник |
|---|---|
| Summary: правило — Project, Vendor, модель, точный prompt, повтор или одна дата; scheduled run — Session без человека в своём worktree; только после Accept, только на своей Machine, пока worfy открыт и Machine не спит | `s.md:3-6` |
| Вид Schedules: «New schedule, Edit, Run now» | `s.md:28`, `:45`, `:49` |
| Чат Assistant-а «only proposes, as a card»; шаг 1: сам Schedule не создаёт | `s.md:80-83` |
| Schedule «prompt, Project, Vendor, model, rule» | `s.md:3-4` |
| Needs you «Review and Resume in the Project panel», связь «waits for you» | `s.md:21`, `project-panel.md:107`, `:111` |
| Canvas «of the Schedule's Project»; Session run-а внутри рамки | `s.md:4-5`, `:195` |
| Scheduled run «a Session without a person» | `s.md:4-5`, `:195-196` |
| Worktree «a new branch schedule/…», связь «works in» | `s.md:188-191`, `:196` |
| Limits «checked right before a run», связь «may hold it» | `s.md:107-110` |
| History «the last 50 runs of a card», связь «a line» | `s.md:119` |
| Связи «Accept» и «Accept on its card» | `s.md:73`, `:80-81` |
| Связь «at its date»; «3 failed: pause» | `s.md:183`, `:229-230` |
| Шаг 1: New schedule открывает редактор; поля name, Project, Vendor, точный id модели, prompt, When, Limits | `s.md:28`, `:56-71` |
| Шаг 2: Accept — согласие на каждый run этого prompt-а, Project-а, Vendor-а и модели; изменение любого из четырёх снимает его: Needs Accept, ничего не запускает; Review в Needs you и бейдж кнопки | `s.md:100-102`, `:19`, `:21` |
| Шаг 3: проверка Project-а, модели, согласия и Limits; worktree на новой ветке; Session без человека на Canvas Project-а; prompt — первое сообщение | `s.md:183-184`, `:188-196` |
| Шаг 4: строка History — итог, Open Session, ветка, PR, когда он появится; Needs you отдаёт Session как есть, в её worktree | `s.md:119-123`, `:208` |
| Шаг 5: три run-а подряд с Error или Timed out (2 часа) — пауза; Needs you показывает Resume, он открывает вид Schedules | `s.md:227-230`, `project-panel.md:107`, `:157` |
| Flow: Editor «Accept or Save», `schedules.create` для нового или `schedules.accept` | `s.md:73-75`, `src/renderer/schedules/ScheduleEditor.tsx:243-246` |
| Flow: Store «schedules.json, the fingerprint»; Recurrence «dates in the rule's time zone» | `s.md:143-150`, `:168` |
| Flow: Checks «Project, model, consent, Limits», связь «fingerprint», «go or Skipped» | `s.md:144-146`, `:183`, `src/main/schedules/run.ts:5-9` |
| Flow: Scheduler «one timer, at most an hour», связи «next date», «starts» | `s.md:312-314`, `src/main/schedules/scheduler.ts:5-7` |
| Flow: History file «runs/<id>.json, last 50», связи «outcome», «schedules.history» | `s.md:168-169`, `src/renderer/schedules/ScheduleHistory.tsx:35` |
| Flow: Scheduled run «2 hours at most»; Worktree «no upstream, no git hooks», «worktree add»; Session «Claude Code or Codex, unattended», «prompt first» | `s.md:62`, `:194-196`, `:227`, `src/main/schedules/run.ts:10-17` |
| UTH 1: отпечаток SHA-256 prompt-а, id Project-а, Vendor-а и id модели, время и откуда; пересчёт перед каждым run-ом; правка одного из четырёх руками — Needs Accept; в редакторе или карточке чата такое изменение заканчивается новым Accept; имя, правило, Limits — Save | `s.md:143-146`, `:101`, `:73-75`, `assistant.md:149-153` |
| UTH 2: даты считает worfy одним модулем в поясе правила, редактор, карточка и планировщик берут счёт main; один таймер, без планировщика ОС; catch-up только для последней даты не старше 6 часов, остальные — строка Missed; рестарт меньше часа назад — может продолжиться, иначе Interrupted | `s.md:149-151`, `:312`, `:237-240`, `:244-249` |
| UTH 3: push на Claude Code ждёт Allow или Deny не дольше 60 минут, на Codex отклоняется сразу; Linked machine видит Schedules и History, с Full access только Pause; состояние в папке данных, не в репозитории | `s.md:203-205`, `:289-292`, `:139` |
| Limits 1: собственный порог или Settings → Schedules (5 часов, 80 %), на пороге — Skipped без позднего старта; идущий run не останавливается | `s.md:107-111` |
| Limits 2: run не дольше 2 часов, run-ы одного Schedule не пересекаются, не чаще раза в час | `s.md:225-227`, `:90` |
| Limits 3: 20 Active на Machine, prompt до 20 000 символов, History — 50 run-ов | `s.md:47-48`, `:64-65`, `:119` |
| Limits 4: worfy не будит спящую Machine; на Windows закрытие окна завершает worfy, если переключатель Settings → General не держит его в фоне | `s.md:298-303`, `:307-308` |

Находки high и med из `map.md` для этой страницы: одна, `page-schedules` («страница без Topic-а»), закрыта этим Topic-ом.

Проверки: guide unit test-ы, `test/unit/palette-commands.test.tsx`, `test/unit/feature-pages-line-ends.test.ts` и
`test/contract/feature-pages-in-build.test.ts` (13 файлов, 279 test-ов) — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0.
Мутанты (каждый красный, файл восстановлен): заголовок реестра «Scheduled runs» вместо «Schedules» — красный
`guide-content.test.tsx` «each title of the registry is the title of en.json»; путь `src/main/schedules/limit.ts` в
Under the hood — красный «Under the hood describes exactly the files topic.json names»; в `ru.json` нет `step5` — красный
«every string has its English and its Russian version». Gate по брифу не запускался. Tokens автора агенту не известны.

### Раунд 2

Ревью раунда 1 — REJECTED: две med-находки и две low.

- med: подписи Flow «git worktree add» и «the prompt, first» лежали на углах блоков `worktree` и `session` на несколько
  px при hover. Подписи сокращены до «worktree add» и «prompt first» (RU «worktree add», «prompt первым»). Теперь рамки
  стоят между x 700 и 800, блоки не касаются.
- Проверка подписей исправлена: она сверяет каждую горящую подпись с каждым блоком, включая блоки самой связи, с допуском
  0 px, и с линиями рамки Canvas. До исправления новая проверка была красной на head раунда 1 (24 случая: две находки
  Flow и подписи на линиях рамки), после — `problems: 0`, EN и RU.
- low: подписи Scene «at its date», «3 failed: pause» и «works in» стояли на линиях рамки Canvas (x 510 и 750). Рамка
  сужена до x 535–725, Schedule и Needs you сдвинуты влево (x 230), run — на x 555. History встал справа от run (связь
  «a line» поперёк промежутка 715–800), worktree — справа внизу (x 800, y 340), связь «works in» идёт из низа run под
  рамкой. RU «3 неудачи: пауза» стала «3 сбоя: пауза», чтобы подпись не доставала до рамки.
- low: `underTheHood.text[0]` читался так, будто правка в редакторе всегда кончается Needs Accept. Теперь там сказано:
  правка одного из четырёх полей в файле руками оставляет Needs Accept, а в редакторе или карточке чата такое изменение
  заканчивается новым Accept (`s.md:73-75`, `:101`, `assistant.md:149-153`). EN и RU.

Проверки раунда 2 на 37285a23: guide test-ы по именам, `test/unit/map-of-worfy-svg.test.tsx`,
`test/unit/palette-commands.test.tsx`, `test/unit/feature-pages-line-ends.test.ts`,
`test/contract/feature-pages-in-build.test.ts` (14 файлов, 290 test-ов) — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0;
`node scripts/guide-lag.mjs` — exit 0, строки `schedules` нет.
