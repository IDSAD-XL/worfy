# 06: Check copy — worfy открывает второй экземпляр себя на выдуманных данных

Type: task
Status: open
Blocked by: 05
Source: [spec.md](../spec.md), «Как открывается место», `app`; «Ответ "Something is wrong"»; «Риски»; «Решения Orchestrator-а», 1 и 4

**Строится, только если Ticket 01 насчитал не меньше десяти пунктов с исходом «Глаза».** Меньше — Orchestrator закрывает этот Ticket без кода, с числом в
«Итоге», а пункты остаются в сегодняшнем виде.

**Ticket 01, 2026-12-28: «Глаза» — 13, Ticket строится.** Целиком в копии без Codex и без Linked machine видны восемь из них ([«Итог»](01-сверка-и-trial.md#итог), раздел 2).

Кто: агент. Глубина review — `max`: вторая копия работает рядом с настоящими данными владельца. Номера строк — по main `71e350647`.

## Что получает человек

Для пункта об экране worfy открывается второе окно worfy с полосой «Check copy», уже на нужном месте. Панель с шагами — в нём же. Ответ сразу виден в подходе, и
окно открывает следующую проверку. В конце подхода оно закрывается само.

## Что строить

### 1. Запуск

- `src/main/acceptance/check-copy.ts` запускает `process.execPath` ещё раз. Одна копия на подход; следующая проверка с другими данными запускает её заново, а
  готовится, пока человек смотрит текущую.
- Папка копии — `<Project data folder>/check-copy/<id>/`. Там её `WORFY_DATA_DIR`, `WORFY_CLAUDE_HOME`, `CODEX_HOME` и Project из `data` recipe-а. `git init` и
  первый commit делает worfy своим git; из репозитория ничего не запускается.
- `data/<имя>/`: `project/` — файлы Project-а, `agent/*.jsonl` — сценарии stub-а, `sessions.json` — какие Session открыть, с заголовком и сценарием.
- Окружение копии собирается **с нуля, перечнем**: системные переменные и строки таблицы. Ни токенов, ни `CLAUDE*`, ни `ANTHROPIC*`, ни прокси.

### 2. Что в копии выключено

| Что | Как |
|---|---|
| Update | новый признак `WORFY_CHECK_COPY`: `updateEnabled` отвечает «нет» раньше остальных правил (`src/main/update/stable-copy.ts:59`), `runsFromStableCopy` — тоже: иначе копия писала бы историю Ticket-а 08 |
| Harness после Update | уходит с `updateEnabled` (`src/main/index.ts:549`) |
| Claude Code | `WORFY_AGENT=fake`, `WORFY_AGENT_SCRIPTS` (`src/main/vendors/claude/query.ts:587`, `:612`). Нет папки сценариев — копия не стартует |
| Codex | `WORFY_CODEX=absent` (`src/main/vendors/codex/launch.ts:28`) |
| GitHub | `WORFY_GH` — путь к файлу, которого нет; PR inbox и трекер не стартуют (`src/main/index.ts:258`) |
| Link, Bonjour, Tailscale | служба не стартует (`src/main/index.ts:406`) |
| Уведомления | нет (`src/main/notify.ts:970`) |
| Schedules, Assistant, Autopilot, проверки Jira и Slack | не стартуют |
| Terminal | открывается в папке копии, но с настоящим shell: в `not_real` recipe-а это сказано |

Признак читает одна функция `src/main/check-copy-mode.ts`. Сам по себе, без `WORFY_DATA_DIR` и `WORFY_AGENT=fake`, он — отказ старта, а не обычная worfy.
Для одного нужного пункту раздела исключений нет: такой пункт — `cannot: live`.

### 3. Разговор двух копий

Два файла в папке копии, пишутся через `src/main/storage/json-file.ts`: `ask.json` (проверка, вид, шаги) и `answer.json` (`ready`, `yes`, `wrong` со словами и
именем снимка, `skip`, `error`). Файлы, а не порт: порт открыл бы копию другим процессам. Каждая сторона следит за файлом и сверяет номер
проверки.

- Окно копии открывает `open.view` через `setView` (`src/renderer/session/navigation.ts:78`) и говорит `ready`, когда вид нарисован. Не сказало за 60 с —
  «Could not be prepared» с последними 20 строками её stderr, без путей домашней папки.
- Панель с шагами и полосу рисует копия. Заголовок окна — «worfy — check copy».
- Окно закрыли — ответа нет, подход стоит на той же проверке с кнопкой **Open it again**.
- Первая worfy закрылась — копия видит это по pid и завершается за 10 с. Осталась после сбоя — следующий старт завершает её и удаляет папку. pid сверяется с
  путём программы, чтобы не убить чужой процесс. Завершение — `killTree` (`src/main/workflow/profile.ts:312`).

### 4. Снимок при «Something is wrong»

- Копия снимает своё окно `capturePage` в момент нажатия. Не screenshot системы: разрешение Screen Recording не нужно.
- `<Project data folder>/acceptance-pictures/<id>.png`; галочка «Attach this picture» снята — файла нет. Агент получает путь в сообщении, в Ticket идёт только имя.
- Удаляется, когда у rework-а есть Pass, или через 30 дней. Поправка к ADR-0005: оба места и срок.

### 5. Доказательство и recipe-ы

- «Yes» — `owner-check pass`, `copy` — той сборки, что запущена. Слова: `yes (prepared data: session-half-full)`. Правило «Check copy закрывает `needs: mac
  stable`» — в `harness/bin/TICKETS.md`: только вид и поведение экрана.
- Recipe-ы `app` для пунктов с исходом «Глаза». Данные общие, где можно: цель — не больше четырёх папок `data`.

## Чего здесь нет

- Живой модели, аккаунтов, второй машины. Сайтов, CLI и чужих приложений — часть 2. Окна Linked machine.

## Где в коде

- `src/main/acceptance/check-copy.ts`, `src/main/check-copy-mode.ts`, `src/renderer/check-copy/` (новые); `.scratch/<epic>/checks/`
- `src/main/index.ts`, `src/main/update/stable-copy.ts`, `src/main/notify.ts`, `src/main/acceptance/sitting.ts`, `src/renderer/acceptance/Sitting.tsx`
- `harness/bin/check-recipe`, `src/shared/acceptance/recipe.ts` — папка `data`; `docs/features/acceptance.md`, `updates.md` и `ru/`; ADR-0005

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Unit test: окружение копии — ровно перечень; токен, `CLAUDE_CONFIG_DIR` и `ANTHROPIC_BASE_URL` родителя в него не попали.
- [ ] Contract test: с признаком `updateEnabled` и `runsFromStableCopy` — «нет» даже по пути Stable copy и при `WORFY_UPDATE=1`.
- [ ] Contract test: каждая служба таблицы не стартовала; новая служба без строки в таблице делает test красным.
- [ ] e2e на упакованной сборке: рядом работает «настоящая» worfy; за всю проверку её папка данных, её Claude home и файл рядом со Stable copy не изменились.
- [ ] e2e: копия открыла вид, ответ дошёл, папка удалена, процессов не осталось — на macOS и на Windows.
- [ ] Contract test: `ready` не пришёл; окно закрыто; родитель убит; pid занят чужой программой.
- [ ] Contract test: снимок удалён после Pass и через 30 дней; в Ticket-е нет пути.
- [ ] Каждый recipe `app` открыт агентом; `check-recipe` — exit 0; снимки обеих тем посмотрены.
- [ ] (вручную) Сделай: в Stable worfy пройди один пункт об экране → Должно быть: открылось второе окно с полосой «Check copy», после ответа твоя worfy
      показывает его в подходе, в конце второе окно закрылось само; macOS ничего не спросила.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
