# 02: ADR 0127 и 0128, слова в CONTEXT.md, отчёты trial-ов и принятый прототип

Type: task
Status: claimed 2026-12-27T09:53Z
Branch: worfy-jira/02
Blocked by: —
Source: [spec.md](../spec.md), «ADR»; «Слова»; «Решено владельцем»; «Wave-ы» («До Ticket-а 01»), Wave 1

Кто: агент. Глубина review — `medium`. Только документы, кода нет.

**Источники передаёт Orchestrator** вместе с брифом: они лежат вне репозитория. Без них пункт 1 не начинается; пункты 2–4 от них не
зависят.

## Что получает человек

Решения этого Epic-а записаны там, где их ищет следующий агент: почему main сам читает Jira, где лежит чужой текст и кто его видит.
Числа trial-ов и принятый прототип можно открыть в репозитории, а не просить у Orchestrator-а.

## Что строить

1. **В `docs/research/2026-12-23-jira-sync/`** — четыре вещи и строка о каждой в `README.md` этой папки:
   - отчёт trial 2 (один агент, восемь законченных публичных epic-ов, 2026-12-25);
   - отчёт trial 3 (Reader отдельно от исследователя кода, те же восемь, 2026-12-25), с задачами Reader-а и исследователя;
   - результат пробного шага 2026-12-27: Research с новой схемой на двух публичных epic-ах — сколько вариантов имели действие и почему в
     списке действий теперь «вывести story», а сдвига в строках нет;
   - прототип экрана, один HTML-файл. У Orchestrator-а их два: принятый владельцем и он же с настоящими ответами модели вместо
     придуманных. Кладём второй, `prototype.html`: он держится на ответах модели по публичному epic-у. Первый — одна строка в `README.md`.

   Перед commit-ом файлы читаются целиком. В них не должно быть домашних путей, имён людей и адресов; полные тексты публичных
   epic-ов не копируются, только ключи и числа.
2. **ADR 0127** — main читает Jira через Integration, закрытым списком tools чтения.
   - Пять имён: `getAccessibleAtlassianResources`, `searchJiraIssuesUsingJql`, `getJiraIssue`, `listJiraIssueComments`,
     `getConfluenceContent`. Другого имени приложение вызвать не может. Async ничего не пишет.
   - Называет вариант «MCP-клиент в main», который ADR-0114 не выбрал (вариант Г, `docs/adr/0114-assistant-app-session.md:175`), и
     что изменилось: появились Integrations с готовым входом.
   - Варианты: REST с token-ом, service account, connector claude.ai, вход «вставить текст».
3. **ADR 0128** — текст Jira.
   - Хранится на Machine Project-а в `<Project data folder>/jira/`, вне репозитория, и удаляется с Jira link-ом и с Project-ом.
   - Reader без tools; исследователь кода не видит текста.
   - Masking вызывает сам вид. Таблица placeholder-ов с настоящими значениями — одна на Jira link, права как у таблиц Session-ов,
     удаляется по «Unlink».
   - На Linked machine идёт только показанное, с placeholder-ами. Token, вход, snapshot и `scoping.md` не идут.
   - Отличие от исследования: оно клало `scoping.md` в папку Epic-а, но в Full mode эта папка лежит в репозитории.
4. **Поправки** — датированный раздел `## Amendments` в конце, прежний текст не меняется:
   - ADR-0005: папка `jira/` в данных Project-а и её файлы; удаление Project-а удаляет её, хотя остальные данные остаются;
   - ADR-0111: вторым потребителем Integration стал main; первый «Start work» переводит Integration в «Read only»;
   - ADR-0114: вариант Г пересмотрен для вида Jira, проверка Assistant-а остаётся на connector-е claude.ai.

   ADR-0002 не меняется: источник правды — файлы, Jira — внешний участник. Поправка понадобится с первой записью в Sync.
5. **`CONTEXT.md`** — шесть терминов, с ссылкой на ADR:
   - **Jira epic** — epic или отдельная задача в Jira; **Epic** — только Epic worfy. Один Jira epic может дать несколько Epic-ов.
   - **Story** — задача внутри Jira epic-а, как бы её тип ни назывался у команды.
   - **Jira snapshot** — то, что worfy прочитал из Jira и сохранил на Machine: Jira epic, его story, комментарии, страницы.
   - **Scoping** — разбор Jira epic-а до плана: **Triage** (до 5 минут) и **Research** (до 15 минут).
   - **Jira link** — связь Jira epic-а с Project-ом: появляется по «Start work», исчезает по «Unlink».
   - **Requirement change** — изменение в Jira после snapshot-а, по которому сделан Scoping: текст, состав story, комментарий,
     страница.

   _Avoid_: estimate, прогноз (Epic forecast — это доля Limits), sync (только режим Sync), check (это проверка Assistant-а).

## Чего здесь нет

- Кода и страницы Feature (Ticket 12). Решений: ADR записывают принятое, спорное место идёт вопросом в отчёт.

## Где в коде

- `docs/adr/0127-*.md`, `docs/adr/0128-*.md` (новые; на `225fe6286` последний занятый номер — 0126, номер проверить через preflight)
- `docs/adr/0005-worfy-own-state-inventory.md`, `docs/adr/0111-integrations-mcp-servers-worfy-runs.md`,
  `docs/adr/0114-assistant-app-session.md`
- `CONTEXT.md`
- `docs/research/2026-12-23-jira-sync/` (README и четыре новых файла)

## Готово, когда

- [ ] Оба ADR приняты по форме проекта: вторая строка «Дата: … Статус: принят.», раздел `## Considered Options`, ссылка на spec.
- [ ] ADR 0127 называет пять tools и вариант Г из ADR-0114; ADR 0128 называет таблицу placeholder-ов, её права и удаление.
- [ ] ADR-0005, 0111 и 0114 несут датированный Amendment; прежний текст не изменён (`git diff` показывает только добавления).
- [ ] В `CONTEXT.md` шесть терминов и строка _Avoid_.
- [ ] Отчёты trial 2 и 3, результат 2026-12-27 и прототип лежат в папке исследования, `README.md` ссылается на каждый; числа таблицы
      в spec-е («Почему Sonnet и почему отдельно») совпадают с отчётом trial 3.
- [ ] `node scripts/check-personal.mjs` — exit 0; имён людей и адресов в новых файлах нет.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
