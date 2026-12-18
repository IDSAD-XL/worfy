# worfy-adaptive-rules: правила Harness по риску задачи, а не одним списком для всех

Status: черновик — ждёт приёмки владельцем
Source: RFC [#3137](https://github.com/IDSAD-XL/worfy/issues/3137) и комментарий с таблицей решений к нему. Номера
строк в spec-е и в Ticket-ах сверены с main `7d0ffa795`.
Ticket-ы: Epic `worfy-adaptive-rules`, 19 Ticket-ов в 6 Wave-ах, `issues/01`–`issues/19`. Шапка — `Type:` /
`Status:` / `Blocked by:` / `Source:`. Порядок — раздел «Волны».

Таблицу решений по RFC владелец принял 2026-12-18 (раздел «Решения владельца»); нарезку на Ticket-ы — ещё нет.
`worfy:critic` на этот spec не запускался: его запускает Orchestrator перед приёмкой.

Слова:

- **Правила Harness** — тексты, которые получает модель: части `harness/hooks/rules/*.md` (их раздаёт hook
  `inject-rules.mjs` при старте Session и Subagent-а), определения агентов `harness/agents/*.md` и файлы шагов skill-ов
  `harness/skills/*/`. Они не код: их исполняет модель, поэтому ошибка в них — ошибка поведения.
- **Reviewer** — агент `worfy:reviewer`, который читает PR через одну линзу (lens) и пишет verdict. **Verifier** —
  такой же агент с линзой «implementer's report» в gate Wave (`/worfy:epic-wave`, раздел 3).
- **Глубина review** — шкала `low` / `medium` / `high` / `max`: сколько агентов, какие линзы, сколько mutation testing
  и кто опровергает находки (skill `ship-ticket`, шаг 7). **Sceptic** — отдельный агент, которому поручено опровергнуть
  одну находку.
- **Класс риска** — вид последствия ошибки в правке (права доступа, целостность данных, guard / gate / land, удаление,
  деньги). Вводится Ticket-ом 05 в одном файле и читается Ticket-ами 06 и 07.
- **Блок статуса** — четыре строки `— Stage:` / `— Now:` / `— Next:` / `— Waiting:` в конце хода Orchestrator-а
  (`harness/hooks/rules/orchestrator.md:121-145`). Приложение разбирает его (`src/shared/agent/status-block.ts`) и
  показывает в Orchestrator Node.

## Цель

Агент закрывает больше задач за тот же бюджет и то же время владельца, а покрытие проверок не падает. Правило, которое
помогает только в отдельных случаях, срабатывает в этих случаях. Правило, которое держит качество, остаётся там, где
оно есть.

Основание — данные из комментария к #3137. Reviewer отклоняет 42–62 % PR на первом круге. В случайной выборке из 40
отклонённых PR 118 замечаний `high` и `med`: 51 % — ошибки поведения продукта, ложное — одно. 65 % этих PR содержат
настоящую ошибку продукта, 90 % таких ошибок CI не поймал бы. Отсюда правило всего Epic-а: **удешевлять review без
потери покрытия — да; ослаблять проверку — только с доказательством.** Доказательство даёт эксперимент Ticket-ов 01 и
18.

## Таблица решений (RFC #3137)

| Пункт RFC | Решение | Ticket-ы |
|---|---|---|
| A1 «Answering, not exploring» | изменить: правило про вопросы, не про правки; «сначала ответ с уверенностью» остаётся, добавляется «искать опровергающие факты» | 05 |
| A2 роль диспетчера, закрытый список, Quota | отклонить; Quota смягчить | 05 |
| A3 Scout обязателен в незнакомом коде | принять: Scout по выбору, локальный вопрос — прямое чтение | 05 |
| A4 `qmd` перед Scout и перед каждым замечанием | изменить: Reviewer — `qmd` только перед `high` и `med`; Orchestrator — перед работой по Ticket-у, не перед вопросом | 04, 05 |
| A5 review по числу файлов и строк | принять: по последствиям ошибки (класс риска) | 05 |
| B1 правила по получателям | принять, смысл не меняется | 10, 11 |
| B2 `worfy verify --json` | принять | 12, 13 |
| B3 блок статуса в приложение | принять с уточнением владельца (ниже) | 14, 15, 16, 17 |
| B4 сократить постоянную часть до 20–30 % | только экспериментом; не в этом Epic-е | — |
| C1 Reviewer по специализации | принять, смысл не меняется | 02, 03 |
| C2 чистое review как исход | принять | 04 |
| C3 Verifier и повторные запуски | изменить: повторы одной команды убрать через кэш gate; Verifier не ослаблять | 08 |
| C4 согласовать глубины | принять; старые Profile-и без молчаливой смены смысла | 06 |
| C5 ограничить sceptic-ов | принять: спорные находки — одним проходом | 06 |
| C6 дефект, нет доказательства, сбой окружения | принять | 04 |
| D1 red-first по задаче | принять | 09 |
| D2 мутации по риску и глубине | принять | 07 |
| D3 массовые мутации отдельно | уже так: отдельные Epic-и | — |
| D4 независимая приёмка | эксперимент | 19 |

## Решения владельца

2026-12-18, комментарий к #3137:

1. Таблица выше принята как написана.
2. **B3 — уточнение владельца.** Внутри приложения worfy весь блок Stage / Now / Next / Waiting строит приложение из
   состояния проекта и событий; модель его не пишет. Вне приложения (чистый Harness, standalone) — всё как сейчас:
   правило требует блок, hook `stage-lines.mjs` подаёт строки Stage.
3. **Первый эксперимент** — на готовой разметке 40 отклонённых PR. Контроль — текущий Reviewer на снимках PR. Варианты
   по одному: Reviewer по специализации (C1), без `qmd` перед `low` (A4), глубина `low` (C4). Метрики: доля известных
   ошибок продукта, которые вариант нашёл; новые замечания и доля ложных среди них; токены и цена по тарифам API;
   время. Условие остановки: вариант теряет больше одной известной ошибки продукта из каждых десяти — отклоняется без
   дальнейших прогонов. Бюджет: до 160 запусков Reviewer, порядка 150–300 USD по тарифам API, на подписке.
4. Согласованные изменения — отдельный Epic Ticket-ов (этот).

## Что не трогается

- **Guard** (`harness/hooks/guard.mjs`), permissions, изоляция и блокировки worktree, защита от потери exit code.
- **Gate** (`harness/hooks/gate.mjs`): вердикт, кэш по содержимому, коды выхода и строки `[gate] …`. Ticket 12
  только дописывает поля в файл вердикта и метку начала прогона; прежние поля и их смысл остаются.
- **Land** (`harness/bin/land`), **Ticket CLI** (`harness/bin/ticket`), **Evidence** (`harness/bin/evidence-check`,
  строки `- evidence:`).
- **Восстановление после компактации** (`harness/hooks/after-compact.mjs`, часть `compaction`).
- Profile, `profile_propose`, Autopilot, Product Session, Critic, память и её запреты.
- Явное требование владельца, Ticket-а или политики проекта сильнее любой эвристики этого Epic-а. Ни один Ticket не
  разрешает пропустить обязательную проверку, подменить verdict или ослабить Profile автоматически.

## Решено при нарезке

Решения автора spec-а, без владельца. Владелец может отменить любое.

- **Файлы специализаций Reviewer** — `harness/skills/ship-ticket/reviewer-*.md`, рядом с `implementer-*.md`: так уже
  устроен Implementer, который читает свой файл на своём шаге. Папка `harness/agents/` не годится: Claude Code читает
  каждый `.md` там как определение агента.
- **Имя команды B2** — `${CLAUDE_PLUGIN_ROOT}/bin/verify --json`: все команды Harness лежат в `bin/`. В RFC она
  названа `worfy verify --json`.
- **Как Harness знает, что он в приложении.** Общей переменной «Session запущена worfy» сейчас нет:
  `WORFY_SESSION_KIND` ставится только Product Session и Assistant-у (`harness/hooks/inject-rules.mjs:24-30`), а
  `WORFY_UNATTENDED` — только Session без человека (`src/main/vendors/session.ts:25`). Ticket 15 вводит
  `WORFY_STATUS_BY_APP=1`. Приложение ставит её только там, где само строит блок. Нет переменной — standalone,
  правило как сейчас. Переменная называет договор, а не место запуска.
- **Классы риска** — один файл `harness/skills/ship-ticket/risk-classes.md` (Ticket 05). Его читают правило review
  основной Session (A5), шкала глубин (C4) и self-check мутаций (D2).
- **B1: кто получает редакторскую часть.** Основная Session, Reviewer, Critic и любые другие Subagent-ы — да.
  `worfy:implementer` и `worfy:scout` — нет: у них короткий ответ Orchestrator-у. В общей части остаются «Codes carry
  their meaning» и «Which language»: Implementer пишет commit, PR и «Итог» Ticket-а.
- **Quota смягчается, не исчезает.** Оба счётчика остаются. На пятом файле дробится только то, что не связано с
  текущей цепочкой. Связанная цепочка идёт дальше одной строкой в отчёте вместо отдельного объявления.
- **Контроль эксперимента** — Reviewer из `7d0ffa795`, до Ticket-а 02: так C1 сравнивается с текстом до разбиения.
  Один Reviewer на PR, линза «корректность», бриф глубины `medium` без sceptic-ов. Вариант A4 — ветка эксперимента, не
  вливается. Известная ошибка найдена, если находка `high` или `med` называет тот же файл и строку не дальше 15 строк.
- **Отчёты экспериментов** — `evals-history/<имя>-2026-12/`, как у пилота (`evals-history/pilot-2026-12/`).
  Разметка выборки (полный список находок и SHA снимков) живёт вне репозитория у Orchestrator-а. В репозитории — только
  номера PR и `path:line` известных ошибок продукта (Ticket 01).

## Claude Code и Codex

- Правила доходят до обеих Vendor-ов одним `harness/hooks/hooks.json`. Каждый Ticket, который правит часть правил или
  `inject-rules.mjs`, гоняет `test/contract/codex-parity.test.ts`.
- Блок статуса Codex-Orchestrator-а приложение сейчас берёт из того же события `text`
  (`src/main/agent/orchestrator.ts:918-919`). Ticket 14 строит блок одинаково для обеих Vendor-ов. Ticket 15 ставит
  переменную для обеих через `guardVariables` (`src/main/vendors/session.ts:37`; вызовы —
  `src/main/vendors/claude/options.ts:925`, `src/main/vendors/codex/session.ts:980`).
- B1, часть окружения (Ticket 11): раздел про команды shell, которые Claude Code просит подтвердить, Codex не нужен.

## Не в этом Epic-е

- **B4** — сокращение постоянной части до 20–30 %. Владелец: только экспериментом, цель произвольна.
- **D3** — массовые мутации: уже идут отдельными Epic-ами.
- Режимы Native / Assisted / Managed / Autopilot как наборы политик (раздел 7 RFC). Зависят от итогов экспериментов.
- Правка `rules-review-depth.md` Profile-я worfy. Файл лежит вне репозитория; его меняет владелец, когда примет
  итог Ticket-а 18.
- Перевод feature pages в `docs/features/ru/`: по правилам проекта PR с поведением правит только английскую страницу.

## Ticket-ы

1. **Стенд эксперимента Reviewer** (research+task): скрипт гонит вариант Reviewer по снимкам 40 PR и считает
   найденные известные ошибки, новые находки, токены и цену; `--dry-run`, предел бюджета. Blocked by: —.
2. **Reviewer: ядро и специализации, часть 1** (C1): линзы «implementer's report» и «tests and interface» в своих
   файлах. Blocked by: —.
3. **Reviewer: специализации, часть 2** (C1): линзы «documentation», «simplification» и проверка UI в своих файлах.
   Blocked by: 02.
4. **Reviewer: `qmd` перед `high` и `med`, чистое review, дефект против сбоя окружения** (A4, C2, C6). Blocked by: 03,
   18.
5. **Правила основной Session** (A1, A2 — Quota, A3, A4, A5) и файл классов риска. Blocked by: —.
6. **Шкала глубин review для ship-ticket и epic-wave; sceptic-и одним проходом** (C4, C5). Blocked by: 05, 18.
7. **Мутации по классу риска** (D2). Blocked by: 02, 05.
8. **Verifier не повторяет команду, которую gate уже подтвердил** (C3). Blocked by: 02, 12.
9. **Стратегия test-ов по типу задачи** (D1). Blocked by: —.
10. **Правила по получателю: редакторская часть отдельно** (B1). Blocked by: —.
11. **Правила по окружению: раздел shell только для Claude Code** (B1). Blocked by: 10.
12. **`bin/verify --json` над состоянием gate** (B2). Blocked by: —.
13. **Правила ссылаются на `bin/verify`** (B2). Blocked by: 12.
14. **Приложение строит блок статуса** (B3, построитель и Orchestrator Node). Blocked by: —.
15. **Приложение даёт факты блока и ставит `WORFY_STATUS_BY_APP`** (B3). Blocked by: 14.
16. **Harness в приложении не требует блок** (B3). Blocked by: 15.
17. **`stage-lines.mjs` молчит в приложении** (B3). Blocked by: 16.
18. **Платный прогон эксперимента и отчёт** (Orchestrator). Blocked by: 01, 02, 03.
19. **Эксперимент независимой приёмки** (D4). Blocked by: 01.

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `scripts/eval-review.mjs`, `scripts/eval-review/lib.mjs`, `scripts/eval-review/sample.json`, `test/contract/eval-review.test.ts`, `package.json` | no | 1 |
| 02 | `harness/agents/reviewer.md`, `harness/skills/ship-ticket/reviewer-lens-implementer-report.md`, `harness/skills/ship-ticket/reviewer-lens-tests-and-interface.md`, `harness/bin/tests/agents-text.test.sh` | no | 1 |
| 05 | `harness/hooks/rules/orchestrator.md`, `harness/hooks/rules/orchestrator-no-profile.md`, `harness/skills/orchestrator-rules/SKILL.md`, `harness/skills/ship-ticket/risk-classes.md`, `harness/hooks/tests/rules-hooks.test.sh` | no | 1 |
| 09 | `harness/skills/ship-ticket/SKILL.md`, `harness/skills/ship-ticket/implementer-early-review.md`, `harness/skills/epic-wave/step-3-verification-gate.md`, `harness/bin/tests/epic-wave-ship-ticket.test.sh` | no | 1 |
| 12 | `harness/hooks/gate.mjs`, `harness/bin/verify`, `harness/bin/tests/verify.test.sh`, `harness/hooks/tests/gate-verdict.test.sh`, `docs/features/gate-and-github.md` | no | 1 |
| 14 | `src/shared/agent/app-status.ts`, `test/unit/app-status.test.ts`, `src/main/agent/orchestrator.ts`, `test/contract/orchestrator.test.ts` | no | 1 |
| 03 | `harness/agents/reviewer.md`, `harness/skills/ship-ticket/reviewer-lens-documentation.md`, `harness/skills/ship-ticket/reviewer-lens-simplification.md`, `harness/skills/ship-ticket/reviewer-ui-checks.md`, `harness/bin/tests/agents-text.test.sh` | no | 2 |
| 10 | `harness/hooks/rules/common.md`, `harness/hooks/rules/writing.md`, `harness/hooks/inject-rules.mjs`, `harness/hooks/tests/rules-hooks.test.sh`, `docs/features/skills-agents-and-hooks.md` | no | 2 |
| 15 | `src/main/agent/app-orchestrators.ts`, `src/main/vendors/session.ts`, `test/contract/app-orchestrators.test.ts`, `docs/features/sessions.md` | no | 2 |
| 19 | `evals-history/independent-acceptance-2026-12/report.md` | no | 2 |
| 07 | `harness/skills/ship-ticket/implementer-self-check.md`, `harness/skills/ship-ticket/implementer-report.md`, `harness/skills/ship-ticket/reviewer-lens-implementer-report.md`, `harness/bin/tests/agents-text.test.sh` | no | 3 |
| 11 | `harness/hooks/rules/common.md`, `harness/hooks/rules/shell-claude.md`, `harness/hooks/inject-rules.mjs`, `harness/hooks/tests/rules-hooks.test.sh` | no | 3 |
| 18 | `evals-history/review-variants-2026-12/report.md`, `evals-history/review-variants-2026-12/results.json` | no | 3 |
| 04 | `harness/agents/reviewer.md`, `harness/skills/ship-ticket/reviewer-ui-checks.md`, `harness/skills/ship-ticket/reviewer-lens-implementer-report.md`, `harness/skills/ship-ticket/reviewer-lens-documentation.md`, `harness/bin/tests/agents-text.test.sh` | no | 4 |
| 06 | `harness/skills/ship-ticket/step-7-review.md`, `harness/skills/epic-wave/step-3-verification-gate.md`, `harness/profiles/README.md`, `harness/bin/tests/epic-wave-ship-ticket.test.sh` | no | 4 |
| 16 | `harness/hooks/inject-rules.mjs`, `harness/hooks/rules/orchestrator.md`, `harness/hooks/rules/orchestrator-no-profile.md`, `harness/hooks/tests/rules-hooks.test.sh`, `docs/features/skills-agents-and-hooks.md` | no | 4 |
| 13 | `harness/hooks/rules/common.md`, `harness/skills/ship-ticket/step-6-gate-codes.md`, `harness/skills/ship-ticket/implementer-gate-codes.md`, `harness/hooks/tests/rules-hooks.test.sh`, `harness/bin/tests/agents-text.test.sh` | no | 5 |
| 17 | `harness/hooks/stage-lines.mjs`, `harness/hooks/tests/session-hooks.test.sh`, `docs/features/skills-agents-and-hooks.md` | no | 5 |
| 08 | `harness/skills/ship-ticket/reviewer-lens-implementer-report.md`, `harness/skills/epic-wave/step-3-verification-gate.md`, `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh` | no | 6 |

Миграций в проекте нет. Ticket-ы одной Волны общих путей не имеют. Длинные цепочки — это общие файлы test-ов:
`harness/hooks/tests/rules-hooks.test.sh` (05 → 10 → 11 → 16 → 13) и `harness/bin/tests/agents-text.test.sh`
(02 → 03 → 07 → 04 → 13 → 08). Ticket-ы 04 и 06 ждут отчёта Ticket-а 18: его итог решает, какие значения по умолчанию
они ставят.

## Риски

- **Review теряет покрытие.** Мера: правки, которые могут ослабить review (04, 06), ждут эксперимента 18. Его условие
  остановки отклоняет вариант без дальнейших прогонов.
- **Разбиение текста меняет смысл.** Мера: Ticket-ы 02, 03, 10, 11 переносят текст слово в слово. Contract test-ы
  сверяют, что каждая фраза, которую держали прежние проверки, есть в новом файле.
- **Старый зелёный вердикт засчитывается новому прогону.** Мера: Ticket 12 — метка начала прогона и отпечаток дерева;
  прерванный прогон даёт `interrupted`, никогда `green`.
- **Блок статуса пропадает.** Session в приложении без переменной, старый transcript, standalone — блок по-прежнему из
  текста модели. Ticket 14 держит разбор `status-block.ts`, Ticket 16 проверяет оба случая.
- **Эксперимент тратит больше бюджета.** Мера: обязательный предел `--max-cost-usd`, остановка до запуска, который
  его превысит, `--dry-run` перед платным прогоном.

## Готово, когда

Ticket-ы 01–19 закрыты, `ci-ok` зелёный на каждом PR. Отчёт Ticket-а 18 называет для каждого варианта решение
«оставить по умолчанию» или «не менять». Владелец на своём Mac видит блок статуса Orchestrator-а, построенный
приложением, а в standalone-Session — блок от модели (ручной пункт Ticket-а 16).
