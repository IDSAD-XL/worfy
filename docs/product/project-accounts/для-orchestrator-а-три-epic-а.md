# Для Orchestrator-а: черновики `worfy-accounts`, `worfy-mcp-accounts` и `worfy-connector-catalogue` — в Epic-и

Решение владельца 2026-12-08, тема `project-accounts`: «Да, начинай их все, автономно». Эти слова владелец сказал
Orchestrator-у, Orchestrator передал их в Product Session. Перед приёмкой черновики разобрал критик:
[worfy-accounts](../critic/worfy-accounts-2026-12-08.md) — Reorder,
[worfy-mcp-accounts](../critic/worfy-mcp-accounts-2026-12-08.md) — Split. Владелец принял все шесть возражений («все
да»), правки внесены. `worfy-connector-catalogue` вынесен из `worfy-mcp-accounts` по возражению 1 и отдельным критиком
не разбирался.

После приёмки советник дописал в `worfy-accounts` места, которые черновик пропустил. Ticket 7 — проверка входа New
session по паре (Vendor, аккаунт) и `CODEX_HOME` из env login shell. Ticket 8 — личные настройки из папки аккаунта.
Ticket 9 — collection qmd memory по папке аккаунта. Это следствие решений советника 1–4, а не новые решения; владельцу
они названы в отчёте Product Session.

## Что сделать

1. **Сначала — Ticket бага** с `CLAUDE_CONFIG_DIR` в профиле shell, вне трёх Epic-ов:
   [заметка](для-orchestrator-а-claude-config-dir.md). Объём — «один модуль отдаёт список папок Claude Code и Codex на
   Machine, все читатели — через него» (Q31). Начинается с test-а, который воспроизводит стирание id Session
   Orchestrator-а и таблиц Masking.
2. Перенести `drafts/worfy-accounts.md` в `.scratch/worfy-accounts/spec.md` и нарезать 12 Ticket-ов. В черновике
   номера 3a и 3b, а инструментам нужны числа. Предлагаемая нумерация, дальше в заметке номер черновика — в скобках:

   | Ticket | Черновик | Что | Blocked by |
   | --- | --- | --- | --- |
   | 01 | 1 | spike вместе с владельцем | — (`Waits: owner`) |
   | 02 | 2 | папки Vendor account в списке папок | `Status: blocked`, причина — Ticket бага |
   | 03 | 3a | модель Vendor account, хранение, `CONTEXT.md` | — |
   | 04 | 3b | Settings → Vendors, Terminal входа, Copy settings | 03 |
   | 05 | 4 | аккаунт Project-а | 03 |
   | 06 | 5 | аккаунт Session, сверка перед `resume` | 03, 05 |
   | 07 | 6 | Limits по аккаунту | 03 |
   | 08 | 7 | запуск в папке аккаунта, Add account виден | 01, 02, 04, 06 |
   | 09 | 8 | служебные процессы, Terminal, личные настройки | 08 |
   | 10 | 9 | Health check, Harness, guard, qmd | 03 |
   | 11 | 10 | метка в интерфейсе | 06, 08 |
   | 12 | 11 | документ функции и ручная проверка владельца | все |

   Wave-ы по этим строкам: 1 — 01, 02, 03; 2 — 04, 05, 07, 10; 3 — 06; 4 — 08; 5 — 09, 11; 6 — 12. Это порядок из
   альтернативы критика; он следует из принятых владельцем возражений 1–3.
3. Перенести `drafts/worfy-connector-catalogue.md` в `.scratch/worfy-connector-catalogue/spec.md`, 4 Ticket-а с
   номерами черновика. От аккаунтов он не зависит и может идти параллельно с `worfy-accounts`.
4. Перенести `drafts/worfy-mcp-accounts.md` в `.scratch/worfy-mcp-accounts/spec.md`, 4 Ticket-а с номерами черновика.
5. В каждом черновике поставить строку «Moved to» под заголовком.

## Связи с другими Epic-ами

Строку `Blocked by:` инструменты читают только внутри своего Epic-а (`bin/TICKETS.md`). Зависимость от Ticket-а
другого Epic-а — `Status: blocked` и `Blocked reason:`, где этот Ticket назван. Когда он влит, Status снять.

- `worfy-accounts` 02 (2) — blocked, пока не влит Ticket бага с `CLAUDE_CONFIG_DIR`.
- `worfy-connector-catalogue` 01 и 02 — blocked до приёмки `worfy-integrations` владельцем. Сейчас там 10 из 11, Ticket
  11 (приёмка владельцем) — blocked (`epic-status` на `41f75cbf8`). 03 — Blocked by: 01; 04 — Blocked by: все.
- `worfy-mcp-accounts`, весь Epic — тоже после приёмки `worfy-integrations`. Кроме того:
  - 01 («Accounts» и «On in» у Integration) — blocked до `worfy-accounts` 03 (3a, модель Vendor account);
  - 02 (диалог смены аккаунта) — Blocked by: 01; blocked до `worfy-accounts` 05 (4, аккаунт Project-а) и 09 (8,
    список серверов MCP по аккаунту Project-а);
  - 03 («Add to claude.ai») — blocked до `worfy-accounts` 05 (4);
  - 04 — Blocked by: все.
- Общие экраны. `worfy-connector-catalogue` 03 (поиск в Add integration) и `worfy-mcp-accounts` 01 (Settings →
  Integrations, вкладка Project-а) меняют одни и те же экраны Integrations. Если Wave-ы двух Epic-ов совпадут по
  времени, держать эти два Ticket-а не в одно время.

## Spike вместе с владельцем

`worfy-accounts` 01 (1) — `Waits: owner`, утром. Семь проверок из решения владельца 18 черновика, на macOS и Windows, на
Agent SDK 0.3.337 и 0.3.339. Владелец сам входит в оба своих аккаунта; агенты не входят и паролей не видят. Новые
версии SDK ставятся только в worktree spike-а: main остаётся на 0.3.332, пока spike не ответит
([заметка про SDK](для-orchestrator-а-sdk-hold.md)). Итог — в самом Ticket-е. Его ждёт только 08 (7) и всё после
него. 02–07 и 10 идут без spike-а.

## ADR и Amendment-ы, которые называет бриф

Правило владельца: implementer пишет датированный Amendment к ADR, только если бриф его называет. Ссылки на строки — на
main `032f0636a`.

**До Epic-а, Ticket бага.** Совет: новый ADR «папки Claude Code и Codex на Machine — список из одного модуля». В нём
сказано, что `~/.claude` и `~/.codex` в прежних ADR как место transcript-ов и живых процессов значат каждую папку
списка. Это вместо Amendment-ов к каждому ADR, который так называет `~/.claude`: среди них ADR-0002 (transcript-ы
как источник правды), ADR-0031 (`~/.claude/sessions/`), ADR-0035 (`~/.claude/projects/*/<sessionId>/workflows/`),
ADR-0092 (`~/.claude/projects`). Выбор «список, а не одна папка из env» и есть возражение 2 критика.

**`worfy-accounts`:**

- 03 (3a): Amendment ADR-0005 (собственное состояние worfy) — новое хранилище, список Vendor account в папке данных
  worfy. Слово **Vendor account** в `CONTEXT.md`: определение — решение владельца 4 черновика, _Avoid_ — раздел
  «Модель и хранение».
- 04 (3b) и 05 (4): Amendment не нужен. Читать ADR-0111, п. 8 (каналы `local`) и ADR-0066 (уровни Linked machine):
  смена аккаунта Project-а — канал с Full access, а добавить, удалить аккаунт и войти можно только на самой Machine.
- 06 (5): новый ADR «аккаунт на Project, записан у Session, сверка перед `resume`», дополняющий ADR-0095, и датированный
  Amendment-указатель в ADR-0095 (решение советника 11). Amendment ADR-0108: в `data` Node-а Orchestrator-а теперь ещё
  id аккаунта и отпечаток входа, а ADR говорит «только `sessionId`, `costUsd` и `vendor`» (строка 74). Amendment
  ADR-0092: события `run-started` и `wave-started` получают аккаунт (поля событий перечислены в строках 28–29).
- 07 (6): Amendment ADR-0118, п. 6 — порог Limits считается долей окна аккаунта Project-а. Amendment ADR-0005 — если
  состояние Limits становится новым хранилищем на аккаунт.
- 08 (7): Amendment ADR-0007 (окружение процесса Claude Code): env login shell плюс `CLAUDE_CONFIG_DIR` аккаунта, у
  первого аккаунта переменной нет. Amendment ADR-0009 (проверка входа через `accountInfo()`): при старте вход
  сверяется с отпечатком аккаунта, при несовпадении ничего не уходит; проверка New session — по паре (Vendor,
  аккаунт). Amendment ADR-0094 (seam Vendor-ов): Session получает Vendor account; Codex получает env агента и
  `CODEX_HOME` аккаунта; токены — в папке аккаунта, а строка 44 называет `~/.claude` и `~/.codex`.
- 09 (8): Amendment ADR-0058 — запасной процесс Terminal AI свой на аккаунт, а в ADR он «один на все Terminal-ы».
  Amendment ADR-0114 — Assistant идёт аккаунтом из своих настроек и видит только Project-ы этого аккаунта. Amendment
  ADR-0117 — раздел Claude memory читает и пишет папку аккаунта Project-а. Amendment ADR-0084 — `enabledPlugins` и
  skills для списка Profile-а читаются из папки аккаунта Project-а (п. 4 называет `~/.claude/settings.json` и
  `~/.claude/skills`).
- 10 (9): Amendment ADR-0098 — protected areas (области, куда guard не пускает запись агентов) включают папки
  аккаунтов, как `~/.claude` и `~/.codex` в строке 39, с теми же открытыми местами memory и plans. Amendment ADR-0109 —
  строка входа на каждый Vendor account, critical, если им пользуется открытый Project. Amendment ADR-0094 — агенты
  worfy для Codex ставятся в каждую `CODEX_HOME`, а строка 65 называет только `~/.codex/agents/`. Amendment ADR-0122 —
  marketplace Harness и plugin регистрируются в `settings.json` каждой папки аккаунта; папка данных Harness
  `~/.claude/worfy-harness` остаётся одна. Читать и ADR-0040.
- 11 (10) и 12 (11): ADR нет. 12 пишет документ функции в `docs/features/` (en и ru).

**`worfy-mcp-accounts`:** 04 — дополнение к ADR-0111, как в черновике. Брифам 01 и 02 читать ADR-0111 и ADR-0021:
довод о цене tools в каждом ходе касается «On in: all».

**`worfy-connector-catalogue`:** 04 — дополнение к ADR-0111, п. 5 (каталог не только свой). 01 — атрибуция в файле
сторонних лицензий, ADR не нужен.

## Что учесть при нарезке

- Таблицы Wave-ов в черновиках пустые: их заполнит `worfy:to-tickets` по строкам `Blocked by:`.
- Ничего наполовину на main (решение советника 10): Add account виден только с 08 (7). Ticket-ы 03 и 04 делают модель
  и Settings → Vendors, но кнопку держат скрытой.
- Репозиторий публичный. В fixture-ах, test-ах, логах и снимках экрана — вымышленные email и организация (домен
  `example.com`), никаких настоящих аккаунтов.
- Seam-ы test-ов — решение владельца Q21 (раздел «Решения по test-ам» черновика `worfy-accounts`). Брифу каждого
  Ticket-а, который трогает модуль, — все unit и contract test-ы этого модуля.
- Открытый вопрос, не входит в принятый объём. Снимает ли смена аккаунта Project-а согласие (Accept) его Schedule-ов?
  Отпечаток согласия по ADR-0118, п. 3 — текст, Project, Vendor и модель, аккаунта в нём нет. Совет советника — да,
  ответа владельца пока нет. До ответа 05 (4) согласие Schedule-ов не трогает.
- На карте темы не решено ещё одно: что видит новый пользователь при первом запуске, если у него уже несколько входов.
  Это не входит ни в один из трёх Epic-ов.
