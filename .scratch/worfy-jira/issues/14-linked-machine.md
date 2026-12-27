# 14: Вид Jira на Linked machine

Type: task
Status: open
Blocked by: 10
Source: [spec.md](../spec.md), «Вид Jira на Linked machine»; «Данные» («С Machine не уходят»); «Решено владельцем», 14; «Как проверяем»;
«Решения Orchestrator-а»; «Wave-ы», Wave 9 и «До Ticket-а 14»

Кто: агент. Глубина review — `high` (граница между Machine, настоящие значения). Номера строк — по main `225fe6286`.

## Что получает человек

С другого компьютера он видит тот же разбор и, если доступ полный, отвечает на вопросы и запускает план. Работает Machine Project-а.
Секреты из задач закрыты там по тем же правилам Masking, что история Session-а.

## Что строить

### 1. Кто что делает

- **Jira читает только Machine Project-а**, своим входом. Запросы к модели, опрос и файлы — тоже там (ADR-0052, ADR-0066).
- Вход истёк — на Linked machine стоит «Sign in to Jira on <Machine>». Вход — как у Integrations сегодня: при Full access его можно начать с
  Linked machine, и браузер открывается на Machine Project-а; при Read only нельзя. Канал уже есть: `integrations.signIn`, `project` `write`
  (`src/shared/ipc/integrations.ts:296`). Integration, подключённая по token-у, этим каналом не входит, а `integrations.setSecret` — `local`:
  тогда вместо кнопки стоит «Enter the token on <Machine>». Token по связи не идёт.
- «Copy» и «Open in Jira» работают на той Machine, где нажали.
- По связи идёт только то, что на экране. **Не идут** snapshot, основы, `scoping.md`, `placeholders.json`, token и данные входа.

### 2. Права

Каналы `jira.*` меняют пометку `local` на `project`; у каждого — `read` или `write`:

| `read` | `write` |
|---|---|
| список, экран, изменения, события | Start work, Triage, Research, Stop, ответ, выбор story, Plan it, Make Tickets, Accept, New Ticket, Ignore, Unlink, «Answer 2 again», «Research again», список того, что получат агенты |

При Read only кнопки неактивны и говорят почему. Отказ стоит и в main, а не только на экране. Открытие экрана на Linked machine с Read only не
вызывает внеочередного чтения Jira: `read` не меняет состояния. Заглушка Ticket-а 01 «Jira пока открывается только на Machine Project-а» уходит.

### 3. Masking

- Каждый текст Jira и модели идёт по тем же правилам, что история Session-а (`historyMaskers`, `src/main/agent/session/masking.ts:1006`):
  - **Off** (ни одной включённой категории): placeholder-ами становятся только значения, которые уже есть в таблице, остальное идёт как есть;
  - **любой другой уровень**: placeholder-ами становятся значения таблицы и всё, что находят включённые категории;
  - **«Detect only»**: то же, что при Mask, то есть с placeholder-ами, хотя модель получила текст без замены;
  - «Not shown here» вместо текста, если не читаются настройки, если Own words потеряны, а их категория включена, или если не читается таблица
    (тогда и на Off). Сам экран остаётся.
- **Один выход**, `src/main/jira/linked.ts`: через него идут все ответы, события и тексты ошибок вида. Канал, который шлёт текст мимо него, test
  находит сам.
- Свой ответ человека с placeholder-ом возвращается в значение на Machine Project-а. Возвращается только то, что этот экран показывал.
- Текст для команды копируется с placeholder-ами, как и на Machine Project-а (Ticket 09).

### 4. Два экрана сразу

У ответов и выбора story номер версии (Ticket 09). Запись со старым номером не проходит: экран показывает, что изменилось, и человек
решает снова. Чужой ответ молча не затирается. Изменение на одной Machine приходит событием на другую.

### 5. Ask-и и старая версия

- Ask-и вида Jira приходят на обе Machine, тексты — через Masking. Ticket 10 их пока не отправляет: старый worfy разбирает список Ask-ов
  закрытым enum-ом и потерял бы его весь. Отправляй их только той версии, которая их знает; как узнать версию, реши до кода и напиши в
  «Итог».
- То же с полем окна Autopilot-а (Ticket 11).
- На другой стороне старый worfy — вида нет, и строка говорит, какую Machine обновить.

## Чего здесь нет

- Своего входа в Jira у Linked machine, чтения Jira ею самой, копии данных на ней.

## Где в коде

- `src/shared/ipc/jira.ts`, `src/shared/ipc/jira-plan.ts`, `src/shared/ipc/jira-changes.ts` (Ticket-ы 01, 08, 06)
- `src/main/jira/linked.ts` (новый), `src/main/ipc/jira.ts`, `src/renderer/jira/`
- `src/main/asks/linked.ts`, `src/shared/ipc/autopilot-prepare.ts` — снять заслон Ticket-ов 10 и 11
- `docs/features/link.md`
- `test/unit/link-access.test.ts`, `test/e2e/` — образец `test/e2e/linked-read-only.spec.ts`
- Read only: `src/shared/ipc/channels.ts:34` — пометки, `:52` — `read` и `write`; `src/main/agent/client-events.ts` — `picksFromLinked`,
  `errorTextForLinked`; `src/main/agent/session/masking.ts:992` — `settingsForLinked`, `:91` — `NOT_SHOWN`; `src/main/link/caller.ts` — чей это
  вызов; `src/shared/acceptance/linked-build.ts:101` — образец строки «Update worfy on …»

## Готово, когда

Каждый test красный без своего изменения.

- [ ] `link-access.test.ts`: каждый канал `jira.*` помечен `project` и `read` или `write`; таблица прав проверена поимённо.
- [ ] Contract test: при Read only ни один `write` не проходит в main; `read` не вызвал Jira.
- [ ] Contract test: при включённой категории секретов token из описания не приходит ни в одном ответе, событии и тексте ошибки; то же на «Detect
      only». На Off он приходит как есть, а значение, которое уже есть в таблице, — placeholder-ом.
- [ ] Contract test: канал, который отдаёт текст мимо `linked.ts`, делает test красным.
- [ ] Contract test: настройки Masking или таблица не читаются — «Not shown here», экран цел.
- [ ] Contract test: ответ с placeholder-ом стал значением на Machine Project-а; placeholder, которого экран не показывал, остался как есть.
- [ ] Contract test: ответ со старым номером версии отклонён, первый ответ цел; изменение пришло событием на другую Machine.
- [ ] Contract test: за весь путь с Linked machine Jira вызывала только Machine Project-а.
- [ ] Contract test: старая версия с одной и с другой стороны — вида нет, строка называет Machine, список Ask-ов цел.
- [ ] Component test: «Sign in to Jira on <Machine>» при Full access начинает вход, при Read only неактивна; неактивные кнопки с причиной; снимки в обеих темах посмотрены.
- [ ] `docs/features/link.md` говорит о виде Jira; `node scripts/check-feature-docs.mjs` — exit 0.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
