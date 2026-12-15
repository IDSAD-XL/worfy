# 07 — Topic Projects: пауза, перенос между режимами, Project settings, Edit profile, Remove project, Team reviewer

Type: task
Status: claimed 2026-12-13T13:53Z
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
- [ ] `topic.json` называет три страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `projects`.
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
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
