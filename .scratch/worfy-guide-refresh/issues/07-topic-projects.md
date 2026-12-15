# 07 — Topic Projects: пауза, перенос между режимами, Project settings, Edit profile, Remove project, Team reviewer

Type: task
Status: done 2026-12-15T19:41Z
PR: #3108
Branch: worfy-guide-refresh/07
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `projects`; находки `projects-*`, `page-human-review` и строка из `page-integrations` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `projects` (`src/renderer/guide/topics/projects/`) сверен с `projects.md` на `59164fed` и с `results.md` на
`dce0e649`. С тех пор у них 52 и 4 commit-а. Про Results текст уже есть (summary, Under the hood, limits).

**Что Topic говорит неверно.**

- `projects-S1`. `step3`: «A click in the Projects list switches the Canvas, the Session view and the Pipeline
  board…». Список теперь — первая секция rail sidebar, Project switcher его не фильтрует (`projects.md:344`). Клик
  оставляет вид на экране: беседа показывает Orchestrator нового Project-а, Canvas — его Canvas (`projects.md:355-356`).
- `projects-S2`. `projectsNote` «the sidebar list», `adrsNote` «sidebar list, panel over the Canvas». Секция ADR
  следует за Project switcher: под «All Projects» — ADR открытого Project-а, потом других (`projects.md:700-702`).
- `projects-S3`. `step1` и `addProjectNote`: «Folder, Mode, Harness, Draft, Review». Перед Folder — шаг аккаунта,
  если у Vendor-а два Vendor account или больше: «Claude account», «Codex account» (`projects.md:98`).
- `projects-S4`. `step2`: «In Silent mode it lies outside». В диалоге Silent mode выбран заранее; режим подключённого
  Project-а меняет только перенос в «Edit profile» (`projects.md:33-35`).
- `projects-S5`. Under the hood: «draft Session has only Read, Glob and Grep». Ещё: нет shell, читает только выбранную
  папку, свою рабочую папку и папку плагина Harness; remotes и ветки ей передаёт скрипт Harness как данные
  (`projects.md:256-260`). Draft не оставляет Session и транскрипта (`:262`).
- `projects-S6`. Flow: «DocsHub — one watch per Project», «fs.watch». Теперь это не рекурсивный watch корня плюс
  рекурсивный каждой папки верхнего уровня; `node_modules`, `.git`, `out` не доходят до main thread
  (`projects.md:765-767`).
- `projects-S7`. Лимит «Connect may take up to 30 minutes» верен. Рядом нужен новый: перенос workflow files — до
  30 минут (`projects.md:79`).

**Чего в Topic-е нет (high).**

- `projects-H1`. Пауза Project-а: одна кнопка в toolbar, метка «Paused». Пока пауза, worfy сам ничего нового не
  запускает; ручной запуск работает. Состояние — файл `pause.json` (`projects.md:367-389`).
- `projects-H2`. «Move to Silent mode…» / «Move to Full mode…» в «Edit profile»: подтверждение, отказ при
  незавершённых изменениях или открытом PR, rollback (`projects.md:39-79`).
- `projects-H3`. «Project settings…»: вкладки General и Integrations (`projects.md:445`). В General — шаблоны
  сообщений (`:394`), Default vendor (`:429`), Claude и Codex account (`:435`), Team reviewer (`:450`), «Code stories
  for PRs» (`:464`), Masking (`:480`), «Edit profile…» (`:493`).
- `projects-H4`. «Edit profile…»: форма со всеми полями Profile, модель и effort каждой роли агента; Save отказывает,
  если Profile изменился, — «The profile changed since you opened it» (`projects.md:493-506`).
- `projects-H5`. «Remove project…»: что удаляется и что остаётся; убирает Project из Harness этой Machine; отказы;
  у Demo project — своё удаление (`projects.md:524-551`).

**Чего нет (med).**

- `projects-M1`. После «Add project» — toast «Build a reviewer in your team's style?» (Build, Later); через 30 дней —
  «Update your team reviewer?» (`projects.md:140`, `:148-151`).
- `projects-M2`. Шаг аккаунта GitHub: gh старше 2.81, `GH_TOKEN` в окружении, GitHub Enterprise Server влияет только на
  этот шаг (`projects.md:165-191`).
- `projects-M3`. Ticket над несколькими репозиториями — один Ticket: чип всех репозиториев, бейджи рядами,
  `1/2 merged`, `waits for release …` (`projects.md:204-218`).
- `projects-M4`. Linked machine с полным доступом ставит и снимает паузу (`projects.md:577`); каналы разделены на
  read, write и local (`:621`).

**Страница без Topic-а.** `page-human-review`: Team reviewer — личный skill review Project-а, построенный по истории
его PR; не Stage Human review (`human-review.md:3-16`). Шаг: предложение после Add project, раздел в «Project
settings…» (Build, Update, Delete).

**Строка из другой страницы.** Integrations включаются для Project-а на вкладке Integrations (`projects.md:445`).
Одна фраза-указатель; функцию описывает будущий Topic `integrations` (Ticket 12).

**Схема.** `projects-SC`: блоки Pause (toolbar → Project), Move (Full ↔ Silent у Workflow folder), Project settings
(General, Integrations, Edit profile), Remove project, шаг аккаунта перед Folder. На Flow — `pause.json`,
`projects.accounts.*`, `profileEdit.*`, перенос workflow files, удаление.

## Что делаем

1. **Простой уровень.** Шаги 1–3 — по `projects-S1..S4`. Новые шаги: пауза; Project settings и Edit profile
   (с переносом между режимами); Remove project; Team reviewer.
2. **Under the hood.** Draft Session; DocsHub; `pause.json`; перенос и его rollback; GitHub account и Enterprise;
   Ticket над несколькими репозиториями; доступ Linked machine; лимит 30 минут переноса.
3. **Scene и Flow** — по `projects-SC`. Цвета — существующие группы.
4. **`topic.json`.** Источники `projects.md`, `results.md`, `human-review.md` — sha базы PR-а.
5. Ссылки на будущие `integrations`, `masking`, `vendors`, `code-stories` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med`, `scene` и `page` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/07: Topic Projects — pause, mode moves, Project settings, Edit profile, Remove project, Team reviewer · - - · 30bff47d85424766ef87c848761d4ad0f8b6957e
- [ ] `topic.json` называет три страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `projects`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no projects line · mac - · 30bff47d85424766ef87c848761d4ad0f8b6957e
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 30bff47d85424766ef87c848761d4ad0f8b6957e
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Projects: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Projects.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/projects/`

## Итог

Topic `projects` (`src/renderer/guide/topics/projects/`): обе схемы вынесены в новый `spec.ts`, как у `terminal/` и
`autopilot/`. `Scene.tsx` — 976×630, 16 блоков, 19 связей, 8 шагов проигрывателя (было 4). `Flow.tsx` — 1048×690,
21 блок, 21 связь. `en.json` и `ru.json` переписаны в одном commit-е. `topic.json` называет `projects.md`,
`results.md` и `human-review.md` на `541566f1` — база PR-а после rebase. `node scripts/guide-lag.mjs` — exit 0, строки
`projects` нет. Общих файлов PR не трогает: ни `registry.ts`, ни `content.ts`, ни `scene-colours.ts`.

Цвета — только существующие группы. Окно и папка данных worfy — `machine`; Harness, Profile, Orchestrator и Team
reviewer (skill в папке Profile-а) — `harness`; репозиторий — `project`; Workflow folder — `workflow`. Новой группы не
понадобилось. Стрелок-украшений нет: у каждой связи есть подпись, и она говорит, что идёт по связи. Положение
означает принадлежность: Orchestrator и HANDOFF лежат внутри рамки Canvas. Геометрию проверил временный скрипт
(`test-results/gr07/check-scenes.mts`, в репозиторий не входит). Он проверяет, что блоки внутри viewBox и не
перекрываются, что кривая связи не проходит через третий блок, что подпись связи не закрывает блок ни в EN, ни в RU,
и что заметка помещается в две строки. Итог проверки — 0 замечаний. Reduced motion схемы наследуют от `LivingScene`,
своего поведения у них нет, поэтому новых test-ов нет (spec, решение 6).

После rebase на `541566f1` (PR #3098) в `projects.md:496-499` появился раздел Merge в «Edit profile…». Под капотом о
нём одна фраза: поля, которые агент менять не может; guard Harness отказывает агенту в их записи.

**Находки map.md.** Все `stale`, `high`, `med`, `scene` и `page` покрыты:

| Находка | Где в Topic-е |
|---|---|
| projects-S1 | `step3` |
| projects-S2 | `projectsNote`, `adrsNote`, `step4` |
| projects-S3 | блок `account`, `step1` |
| projects-S4 | `step2` |
| projects-S5 | Under the hood, абзац 1 |
| projects-S6 | `docsHubNote`, подпись `watch`; Under the hood, абзац 7 |
| projects-S7 | `limits[1]` |
| projects-H1 | блок `pause`, `step5`, summary; Flow: `pauseButton`, `dataFolder`, `starters`; Under the hood, абзац 4 |
| projects-H2 | связь `editProfile → workflowFolder`, `step2`, `step6`; Flow: `profileSet → folder`; Under the hood, абзац 5 |
| projects-H3 | блок `settings`, `step6` |
| projects-H4 | блок `editProfile`, `step6`; Under the hood, абзац 6 |
| projects-H5 | блок `remove`, `step8` (что уходит и остаётся, отказ с Show in Finder, своё удаление Demo project); Flow: `removeDialog → remover → connect`; Under the hood, абзац 6 |
| projects-M1 | `step7`, `limits[2]` |
| projects-M2 | Under the hood, абзац 2 |
| projects-M3 | Under the hood, абзац 3 |
| projects-M4 | Under the hood, абзац 4 |
| projects-SC | `spec.ts`: обе схемы |
| page-human-review | summary, абзац 2; блок `teamReviewer`; `step7` |
| page-integrations (строка) | `step6`, `settingsNote` |

Low-находки (projects-L1 — ссылки в HANDOFF и ADR, projects-L2 — watch тем Product Session, projects-L3 — поле Epic в
Library) не взяты: они необязательны, а текст Topic-а и так длинный.

**Утверждения и их источники.** `p.md` = `docs/features/projects.md`, `hr.md` = `docs/features/human-review.md`,
`r.md` = `docs/features/results.md`, все на `541566f1`.

| Что на схеме или в тексте | Источник |
|---|---|
| Секция Projects — первая в rail, Project switcher её не фильтрует | `p.md:344` |
| Щелчок переключает Canvas, Session view, Pipeline board и оставляет вид на экране; все окна Machine следуют | `p.md:354-356`, `:360` |
| Шаг аккаунта перед Folder при двух Vendor account и больше | `p.md:97-102` |
| Шаги Folder, Mode, Harness, Draft, Review; черновик пишет Session Claude Code; Connect пишет Profile | `p.md:94-95`, `:125`, `:133` |
| Silent mode выбран заранее; режим подключённого Project-а меняет только перенос в «Edit profile», ещё — форма миграции Profile-а схемы 1 | `p.md:33-37` |
| Guard Silent mode отказывает commit-ам, именам веток, текстам PR со следом workflow | `p.md:28-30` |
| Session черновика: Read, Glob, Grep, без shell, только три папки, remotes и ветки как данные; без Session и транскрипта | `p.md:256-264` |
| Шаг аккаунта GitHub: finish по праву записи, gh старше 2.81, `GH_TOKEN`, GitHub Enterprise только на этом шаге | `p.md:160-183` |
| Ticket над несколькими репозиториями: chip, ряды бейджей, карточка, `1/2 merged`, `waits for release …` | `p.md:204-219` |
| Pause: кнопка в toolbar, «Paused», chip строки; что не запускается само; ручной запуск работает | `p.md:369-386`, `src/renderer/shell/toolbar/ProjectPause.tsx:45-53` |
| `pause.json` в папке данных; пауза — пока файл есть; читается в момент запуска | `p.md:383`, `:388-390`, `src/main/projects/pause.ts:18` |
| `projects.pause` — write: Linked machine с полным доступом ставит паузу; удаление и запись Profile-а — local | `p.md:580`, `:620`, `:624-625`, `:641-642` |
| Project settings…: вкладки General и Integrations; поля General | `p.md:394`, `:429`, `:435`, `:445-450`, `:464`, `:480`, `:493`; `src/renderer/shell/ProjectSettings.tsx:277-281` |
| Edit profile…: поля Profile-а, модель и effort ролей; раздел Merge; проверка Harness; отказ «The profile changed since you opened it» | `p.md:493-509`, `src/shared/ipc/profile-edit.ts:167` |
| Move to Silent mode… / Move to Full mode…, `profile-set --move`, отказы, commit-ы, откат, маркер | `p.md:39-79`, `src/renderer/projects/MoveWorkflow.tsx:49` |
| Перенос — до 30 минут | `p.md:79`, `src/main/ipc/profile-edit.ts:155` |
| Remove project…: что уходит, что остаётся, уход из Harness этой Machine, `project-connect --remove`; Remove from list оставляет Profile | `p.md:522-536` |
| Отказ при файлах в Workflow folder по умолчанию у Silent mode, Show in Finder; своё удаление Demo project | `p.md:537-542` |
| app-orchestrators следует `onChange` ProjectStore и открывает Orchestrator нового Project-а | `p.md:633`, `:648-650` |
| Team reviewer: личный skill review по истории PR; не Stage Human review | `hr.md:3-16` |
| Предложение после Add project: 30 комментариев за 12 месяцев, 2 минуты, toast, Build; Update через 30 дней; Build, Update, Delete в настройках | `p.md:137-151`, `:450-459`, `src/renderer/projects/review-offer.ts:25`, `:53` |
| HANDOFF и ADR из Workflow folder; секция ADR под All Projects; правка видна в пределах секунды | `p.md:681-688`, `:703-706`, `:230` |
| DocsHub: не рекурсивный watch корня плюс рекурсивный папок верхнего уровня; `node_modules`, `.git`, `out` не доходят | `p.md:767-772`, `src/main/docs/watch.ts:315-318` |
| Results и Library (без изменений) | `r.md:13-35`, `:85`, `:132-148`, `:192-204`, `:230` |

### Раунд 2

Review раунда 1 — REJECTED: две находки med и три low. Исправлено в EN и RU:

- med: подпись `editProfileNote` «every field of the Profile» была неверна. Форма показывает не все поля Profile-а (`p.md:493-503`). Теперь подпись — «the Profile's fields, the move».
- med: `step8` теперь называет отказ, пока в Workflow folder по умолчанию у Profile-а Silent mode лежат тикеты. При этом отказе диалог предлагает Show in Finder. Ещё шаг называет собственное удаление Demo project (`p.md:537-542`). Остальные отказы (нет Profile-а, старая папка Harness, Profile над другими репозиториями) — в одной фразе страницы. Шаг их не перечисляет: подпись и так длинная.
- low: `step2` называет форму миграции Harness для старого Profile-а схемы 1 (`p.md:35-37`).
- low: блок `app-orchestrators` и связь `onChange` от ProjectStore вернулись на Flow. Блок стоит под ProjectStore. Кнопка Pause и поле аккаунта поменялись строками. Связь аккаунта идёт сбоку, её подпись — «settings».
- low: `underTheHood.flow.description` разбит по путям. Это по-прежнему одна строка для screen reader, но предложения идут по путям: Remove project, Add project, переключение, пауза, Vendor account, Edit profile, документы.

Геометрию снова проверил тот же временный скрипт: блоки, кривые связей и рамка подписи каждой связи (edgeShape, 6,2 × символы + 14) в EN и RU. Итог — 0 замечаний.

Tokens автора: не известны агенту.
