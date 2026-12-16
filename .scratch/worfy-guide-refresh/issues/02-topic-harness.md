# 02 — Topic Harness: Codex, установка без приложения, четыре агента, guard

Type: task
Status: done 2026-12-16T01:29Z
PR: #3102
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `harness`; находки `harness-*` и строка правил из `page-claude-memory` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `harness` (`src/renderer/guide/topics/harness/`) сверен с `harness.md` и `skills-agents-and-hooks.md` на
`1745e4bb`. С тех пор у страниц 44 и 49 commit-ов. Часть текста уже свежая: «version popover of the footer», «never
replaces a newer Harness».

**Что Topic говорит неверно.**

- `harness-S1`. `agentsNote` «the three roles», `subagentNote` «implementer, reviewer or scout», `step3` «three roles:
  implementer, reviewer and scout». Агентов четыре: ещё `worfy:critic`, opus/high. Critic пишет один файл review для
  Product Session (`skills-agents-and-hooks.md:169-180`, `:240-247`; `harness.md:510`).
- `harness-S2`. «Hooks … rules at the start, the Bash guard before a command, and the Gate when a task is completed» —
  неполно. Таблица hooks теперь — старт Session-а, compaction, ввод status line, журнал вызовов, удержание Stop, lock
  worktree (`skills-agents-and-hooks.md:282-305`). Правила делятся на виды: orchestrator, common, product, assistant
  (`skills-agents-and-hooks.md:314`).
- `harness-S3`. Текст называет только Orchestrator и Subagent-ов. Codex работает на том же плагине с тем же
  `hooks/hooks.json` (`harness.md:663-667`).

**Чего в Topic-е нет (high).**

- `harness-H1`. Установка в Codex: после части Claude Code, если на Machine есть Codex home
  (`harness.md:201-205`); пишет `.codex-plugin/plugin.json` (`:213`) и файлы агентов; своя строка Codex в version
  popover (`:238-249`). После каждой установки или обновления hooks в Codex выключены, пока человек не одобрит их в
  `/hooks`; без этого Autopilot отказывает run на Codex (`:251-256`).
- `harness-H2`. Harness без приложения, в терминале: две команды Claude Code (`harness.md:355-362`), затем
  `machine-check`, `qmd-install`, подключение Project-а и Wave-ы. Что остаётся только в приложении: Autopilot и
  Auto-continue, уведомления, Product Session с Mind map, Cards, Browser, Linked machines (`harness.md:437-439`).

**Чего нет (med).**

- `harness-M1`. Harness, установленный руками (с GitHub или из клона): версия — SHA commit-а, считается установленным,
  version chip показывает `Harness <SHA>` и предлагает Replace с подтверждением (`harness.md:130-147`).
- `harness-M2`. С Vendor accounts установка и каждое обновление идут ещё и в папку каждого аккаунта Claude Code
  (`harness.md:21-27`) и Codex (`:220-223`).
- `harness-M3`. Состояния version chip (Installed, Disabled, outdated, error, строка Codex) и цвет точки
  (`harness.md:30-60`); форма «Move old Harness…» (`:178`).
- `harness-M4`. Guard: защищённые области (`.git/hooks`, `.git/config` и другие, `skills-agents-and-hooks.md:412`,
  `:428`), merge только через `land` (`:433-443`), отказ `ticket mark` Subagent-у (`:397`). В Under the hood сейчас
  только «Bash guard».

**Строка из другой страницы.** Правила `orchestrator` говорят, что идёт в auto memory Claude Code и что никогда
(`skills-agents-and-hooks.md:314-317`). Одна строка в Under the hood. Settings → Claude memory описывает Topic
`sessions` (Ticket 01).

**Схема.** `harness-SC`: Codex — вторая цель установки рядом с «Installed plugin»; в ряду агентов — четвёртая роль,
critic, единственная, которую не запускает работа над кодом. На Flow — CLI плагина Codex и Codex home.

## Что делаем

1. **Простой уровень.** Summary: Harness ставится из приложения или в терминале двумя командами, в Claude Code и в
   Codex. Шаги: установка и version chip с его состояниями; Codex и одобрение hooks в `/hooks`; четыре агента;
   hooks и guard.
2. **Under the hood.** Установка руками (SHA, Replace); папки Vendor accounts; виды правил; guard: защищённые
   области, `land`, отказ `ticket mark` Subagent-у; одна строка о Claude memory из правил. Чисел skills и скриптов
   Topic не называет: страницы расходятся (`harness.md:511` против `skills-agents-and-hooks.md:13`).
3. **Scene и Flow** — по `harness-SC`. Цвета — существующие группы: Codex и Claude Code — `agents`, плагин — `harness`.
4. **`topic.json`.** Источники `harness.md`, `skills-agents-and-hooks.md` — sha базы PR-а.
5. Ссылки только на Topic-и с origin/main. Ссылку на `vendors` ставит Ticket 23.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `stale`, `high`, `med` и `scene` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
- [ ] `topic.json` называет обе страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `harness`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no harness line · mac - · 3bdb3a0ca4302f0150aac5fe27e10f95fe3a4d63
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · 3bdb3a0ca4302f0150aac5fe27e10f95fe3a4d63
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Снимки Topic-а Harness: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Harness.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/harness/`

## Итог

Topic `harness` переписан в своей папке: `en.json`, `ru.json`, `spec.ts`, комментарии `Scene.tsx` и `Flow.tsx`,
`topic.json`. Общих файлов PR не трогает. Обе страницы сверены на базе PR `0ca05c7a`, и `topic.json` называет их с этим
sha; `node scripts/guide-lag.mjs` — exit 0, строк `harness` нет.

**Схемы.** Scene (976×520): слева Codex и под подписью HARNESS HOME установленный plugin и Profile — два места, куда
ставит worfy; в середине worfy и под подписью SESSIONS Orchestrator, Subagent и новый блок Critic; справа части plugin
(skills, hooks, scripts, qmd, agents) в порядке, при котором связи не пересекаются. Шесть шагов: установка и точка version
chip, Codex и `/hooks`, копия inline и `epic-wave`, четыре агента, hooks, скрипты и qmd. Flow (976×532): справа сверху
CODEX (`codex plugin`, Codex home), ниже CLAUDE CODE; от установщика к Codex две связи (команды и файлы агентов), и
`codex plugin` пишет в Codex home. Пересечения связей и наложения блоков проверены временным vitest-файлом в `test-results/`
(в репозиторий не входит): кривые `edgeShape` обеих схем без пересечений; его мутант (связь `agents → subagent` сдвинута
выше) дал три пересечения, то есть проверка их видит.

Решено без владельца: цвета — существующие группы. Codex и `codex plugin` — `agents`, как Claude Code; Codex home —
нейтральный `machine`, как Claude home на той же схеме (папка на Machine, а не агент). Critic — `agents`, ссылки на
Topic не получает: Topic-а Product Session на origin/main нет, ссылки ставит Ticket 23. Отличие от текста Ticket-а
(`harness-M1`): Ticket пишет, что version chip «предлагает Replace с подтверждением», а страница — что chip кнопки не
даёт, Replace есть в строке First run (`harness.md:141-142`); Topic следует странице.

**Находки.**

| Находка | Где закрыта |
|---|---|
| `harness-S1` три роли | `agentsNote` «the four roles», шаг 4 и блок Critic |
| `harness-S2` hooks и правила | шаг 5; Under the hood: четыре части правил, состояние после compaction, строки Stage, журнал вызовов, lock worktree |
| `harness-S3` только Orchestrator и Subagent-ы | summary, шаги 2 и 5: тот же plugin и тот же `hooks.json` в Codex |
| `harness-H1` установка в Codex | шаг 2, блок Codex, Flow (`codex plugin`, Codex home, файлы агентов), limit о hash и `/hooks` |
| `harness-H2` без приложения | summary и первый абзац Under the hood; что остаётся только в приложении |
| `harness-M1` установка руками | второй абзац Under the hood |
| `harness-M2` папки Vendor accounts | второй абзац Under the hood |
| `harness-M3` состояния chip, «Move old Harness…» | шаг 1 (красная и янтарная точка), четвёртый абзац Under the hood. Таблицу всех строк Topic не пересказывает: смысл точки сказан, строки есть на странице |
| `harness-M4` guard | шестой абзац Under the hood, файл `harness/hooks/guard.mjs`, limit о лексической проверке |
| `page-claude-memory`, строка правил | пятый абзац Under the hood |
| `harness-SC` схема | Scene и Flow, см. выше |

Low-находки `harness-L1`–`L4` не взяты: они необязательны, а числа skills Topic не называет (`harness-L4`).

**Утверждения и их источники.** `h.md` = `docs/features/harness.md`, `s.md` = `docs/features/skills-agents-and-hooks.md`,
обе на `0ca05c7a`. UTH — Under the hood.

| Что в тексте или на схеме | Источник |
|---|---|
| plugin worfy для Claude Code и Codex; ставится в Codex, если на Machine есть Codex home | `h.md:13-14`, `:203-205` |
| ставится из popover-а версии; Install, Update, Replace сначала называют команды в диалоге | `h.md:16-18`, `:70-71`, `:84` |
| без приложения — две команды `claude plugin`, версия — SHA commit-а | `h.md:355-367` |
| `machine-check`, `qmd-install` с ответом человека, `/worfy:connect-project`, `/worfy:epic-wave` | `h.md:373`, `:384-397`, `:399`, `:406-407` |
| что остаётся только в приложении | `h.md:437-439` |
| красная точка — нужен человек, янтарная — ждёт обновление (в том числе `Codex: approve hooks`) | `h.md:33-35` |
| старая сборка не заменяет более новый Harness | `h.md:116`, `:125` |
| в Codex: implementer, reviewer, scout как агенты Codex; critic Codex не получает | `h.md:218`, `s.md:250-251` |
| hooks в Codex выключены до одобрения в `/hooks`; Autopilot отказывает run; доверие по hash папки | `h.md:225-227`, `:251-253` |
| копия inline Session-у Claude Code, кроме случая старого Harness в `~/.claude` | `h.md:519-522` |
| четыре агента; Subagent-ы implementer, reviewer, scout; каждый сначала запускает `profile` | `s.md:173-180`, `h.md:510` |
| critic ищет возражения к spec или плану и пишет один файл review | `s.md:240-247`, `harness/agents/critic.md:3` |
| hooks из одного `hooks.json` для Claude Code и Codex | `h.md:665` |
| правила на старте; guard перед командой или правкой файла; Gate держит ход, пока красный | `s.md:288-296`, `:299`, `:302` |
| четыре части правил: orchestrator, common, product, assistant | `s.md:288-291`, `:296`, `:311` |
| auto memory: что идёт и что никогда | `s.md:314-317` |
| после compaction — состояние работы; строки Stage; журнал вызовов; lock worktree | `s.md:293`, `:298`, `:300`, `:295`, `:376` |
| установка руками: SHA, состояние installed, chip `Harness <SHA>`, Replace в строке First run спрашивает | `h.md:132-145` |
| Vendor accounts: папка каждого аккаунта Claude Code и Codex, одна копия в Harness home | `h.md:21-24`, `:220-221` |
| worfy пишет только папку plugin и файлы агентов Codex; агента Codex нельзя поставить в plugin; зависимость первой | `h.md:290-292`, `:294`, `:306-311` |
| какой Harness стоит, проверяется при каждом вызове; старый главнее, Session-ы без plugin | `h.md:300-302`, `:522` |
| Move old Harness…: перенос после backup, одна команда восстанавливает | `h.md:176-178`, `:195-198` |
| guard в любом режиме: защищённые области, ручная Session Claude Code спрашивает | `h.md:553-562`, `s.md:405-412`, `:425-427` |
| merge только через `land`; `ticket mark` Subagent-а — отказ | `h.md:563-566`, `s.md:397`, `:433-435` |
| задержать ход или вызов могут только Gate, hook Stop и guard; сломанный hook не ломает Session | `s.md:307-309`, `:300` |
| guard читает команду по словам | `h.md:592-594` |
| только собранное приложение или `WORFY_CLAUDE_HOME`; 120 s и 600 s; предел 10 000 символов | `h.md:66-68`, `:86-87`, `s.md:326-327` |
| Profile не в репозитории, агент сначала запускает `profile` | `h.md:600-602` |
| Flow: `codex plugin` — бинарник Codex этой сборки; `marketplace add`, `plugin add`; `CODEX_HOME`, папка agents | `h.md:204-205`, `:211-212`, `:218` |
| Flow: строки Harness и Codex в popover-е; `codex-install.ts`; `guard.mjs` | `h.md:321`, `:329`, `:722` |

Tokens автора: точного счёта у агента нет.
