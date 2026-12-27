# 02: ADR 0127 и 0128, слова в CONTEXT.md, отчёты trial-ов и принятый прототип

Type: task
Status: done 2026-12-27T14:11Z
PR: #3531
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

- [x] Оба ADR приняты по форме проекта: вторая строка «Дата: … Статус: принят.», раздел `## Considered Options`, ссылка на spec.
  - evidence: commit pass · docs(jira): ADR 0127 and 0128, amendments, glossary, trial reports and prototype · - - · b9297f8b3a31b0e35dc633ed6457559d3f532b90
  - evidence: commit pass · docs(jira): review round 1 - sign-in and Masking on a Linked machine, numbers of the trials · - - · fb2dbc571be676edae2fa246b6e1a346e9bb7ddf
  - evidence: review pass · PR #3528 · - - · 9914561f2d3ca62ccf59fdf3826572b94b306505
- [x] ADR 0127 называет пять tools и вариант Г из ADR-0114; ADR 0128 называет таблицу placeholder-ов, её права и удаление.
  - evidence: commit pass · docs(jira): ADR 0127 and 0128, amendments, glossary, trial reports and prototype · - - · b9297f8b3a31b0e35dc633ed6457559d3f532b90
  - evidence: commit pass · docs(jira): review round 1 - sign-in and Masking on a Linked machine, numbers of the trials · - - · fb2dbc571be676edae2fa246b6e1a346e9bb7ddf
  - evidence: review pass · PR #3528 · - - · 9914561f2d3ca62ccf59fdf3826572b94b306505
- [x] ADR-0005, 0111 и 0114 несут датированный Amendment; прежний текст не изменён (`git diff` показывает только добавления).
  - evidence: commit pass · docs(jira): ADR 0127 and 0128, amendments, glossary, trial reports and prototype (numstat: 0 lines removed in the three ADRs) · - - · b9297f8b3a31b0e35dc633ed6457559d3f532b90
  - evidence: commit pass · docs(jira): review round 1 - sign-in and Masking on a Linked machine, numbers of the trials (numstat: 0 lines removed in the three ADRs) · - - · fb2dbc571be676edae2fa246b6e1a346e9bb7ddf
  - evidence: review pass · PR #3528 · - - · 9914561f2d3ca62ccf59fdf3826572b94b306505
- [x] В `CONTEXT.md` шесть терминов и строка _Avoid_.
  - evidence: commit pass · docs(jira): ADR 0127 and 0128, amendments, glossary, trial reports and prototype · - - · b9297f8b3a31b0e35dc633ed6457559d3f532b90
  - evidence: commit pass · docs(jira): review round 1 - sign-in and Masking on a Linked machine, numbers of the trials · - - · fb2dbc571be676edae2fa246b6e1a346e9bb7ddf
  - evidence: review pass · PR #3528 · - - · 9914561f2d3ca62ccf59fdf3826572b94b306505
- [x] Отчёты trial 2 и 3, результат 2026-12-27 и прототип лежат в папке исследования, `README.md` ссылается на каждый; числа таблицы
      в spec-е («Почему Sonnet и почему отдельно») совпадают с отчётом trial 3.
  - evidence: commit pass · docs(jira): ADR 0127 and 0128, amendments, glossary, trial reports and prototype · - - · b9297f8b3a31b0e35dc633ed6457559d3f532b90
  - evidence: commit pass · docs(jira): review round 1 - sign-in and Masking on a Linked machine, numbers of the trials · - - · fb2dbc571be676edae2fa246b6e1a346e9bb7ddf
  - evidence: review pass · PR #3528 · - - · 9914561f2d3ca62ccf59fdf3826572b94b306505
- [x] `node scripts/check-personal.mjs` — exit 0; имён людей и адресов в новых файлах нет.
  - evidence: test-run pass · `node scripts/check-personal.mjs` exit 0 · mac - · b9297f8b3a31b0e35dc633ed6457559d3f532b90
  - evidence: test-run pass · `node scripts/check-personal.mjs` exit 0 · mac - · fb2dbc571be676edae2fa246b6e1a346e9bb7ddf
  - evidence: review pass · PR #3528 · - - · 9914561f2d3ca62ccf59fdf3826572b94b306505
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Документы написаны, кода нет.

- **ADR 0127 и 0128** записывают решения spec-а. В 0127 добавлено, что показал тестовый сайт 2026-12-27: уровень типа и ключ категории статуса приходят
  только в ответе с `view: "full"`.
- **Поправки** к ADR-0005, 0111 и 0114 — только добавленные строки.
- **`CONTEXT.md`** — новый раздел «Jira», шесть терминов. Общая строка _Avoid_ из Ticket-а разложена по терминам, как у остальных.
- **Папка исследования:** `08` — trial 2, `09` — trial 3 с задачами Reader-а и исследователя, `10` — шаг 2026-12-27 с новой схемой, `prototype.html`. Отчёты
  пересказаны по-русски, задачи моделей приведены дословно. Ключи, числа и ссылки на код; текстов epic-ов нет.

**Где spec расходился с отчётами** (исправлен после round 1 review):

1. «Объём»: «в прототипе шкала была суммой» верно для первой версии прототипа. В `prototype.html` шкала — диапазон, который назвала модель, 450–1600 строк.
   Подсказка там говорит, что верхняя граница уже удвоена, но она не удвоена.
2. «Объём»: «сумма диапазонов story сошлась у 5 epic-ов из 8» нет в отчёте trial 3. Число верно для суммы с удвоенным верхом, без удвоения — 1 из 8.
   Пересчитано по ответам trial-а и записано в `09`.
3. «Объём»: «потом добавляли ещё 7–18 story» — это три epic-а из восьми (9, 7 и 18). У остальных добавилось от нуля до шести, а у IMPALA-14800 стало меньше.
4. «Test-ы»: разброс «от 0,3 до 7 раз» — на деле от 0,25 (MINIFICPP-2740) до 7 и по шести epic-ам; у двух строк test-ов не было совсем.

Таблица «Почему Sonnet и почему отдельно» и числа шага 2026-12-27 с отчётами совпадают.

**Round 1 review** — исправлено и два места, где spec, Ticket 14 и ADR расходились с кодом:

- **Вход с Linked machine.** Он уже работает у Integrations: `integrations.signIn` — `project` `write` (`src/shared/ipc/integrations.ts:296`). Поэтому при
  Full access его можно начать с Linked machine, и браузер открывается на Machine Project-а; при Read only нельзя.
- **Masking на Linked machine.** «Всегда с placeholder-ами» неверно: на Off детекторы не работают (`historyMaskers`,
  `src/main/agent/session/masking.ts:1006`). ADR 0128, п. 7, называет правило каждого уровня; пункт 3 этого Ticket-а говорит об этом короче.

Те же числа поправлены в Ticket-ах 05 (сумма, разброс test-ов) и 09 (добавленные story).

`pnpm test` целиком не запускался: по брифу полный набор идёт в CI. Запущены test-файлы о документах.
