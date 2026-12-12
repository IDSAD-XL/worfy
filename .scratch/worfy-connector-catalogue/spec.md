# worfy-connector-catalogue: коннекторы из marketplace plugin-ов Claude Code в Add integration

Status: принят владельцем 2026-12-08 из черновика советника
[docs/product/project-accounts/drafts/worfy-connector-catalogue.md](../../docs/product/project-accounts/drafts/worfy-connector-catalogue.md):
«Да, начинай их все, автономно» — слова владельца Orchestrator-у, переданы Orchestrator-ом в Product Session; принят
вместе с разделом «Решения советника без владельца». Перенос —
[заметка для Orchestrator-а](../../docs/product/project-accounts/для-orchestrator-а-три-epic-а.md).
Critic: отдельным критиком не разбирался. Вынесен из черновика `worfy-mcp-accounts` по возражению 1 критика
[docs/product/critic/worfy-mcp-accounts-2026-12-08.md](../../docs/product/critic/worfy-mcp-accounts-2026-12-08.md) —
Split; владелец 2026-12-08, Q33: «все да».
Source: карта [project-accounts](../../docs/product/project-accounts/map.md), Ticket-ы 12 и 14; заметка
[каталоги коннекторов](../../docs/product/project-accounts/research-каталоги-коннекторов.md); ADR-0111 (Integrations),
п. 4 и 5. Строки кода в Ticket-ах сверены с main `faaa3e28f`.
Ticket-ы: Epic `worfy-connector-catalogue`, 4 Ticket-а в 3 Wave-ах, `issues/01`–`issues/04`, номера черновика. Шапка —
`Type:` / `Status:` / `Blocked by:` / `Source:`. От Vendor account не зависит и может идти параллельно с
`worfy-accounts`. Ticket-ы 01 и 02 стоят `Status: blocked` до приёмки `worfy-integrations` владельцем (его Ticket 11);
03 и 04 ждут их по `Blocked by:`. Ticket 03 и `worfy-mcp-accounts/01` меняют одни и те же экраны Integrations: в одно
время их не держать.

## Проблема

Окно Add integration знает короткий проверенный список: Jira and Confluence, Linear, Notion, Sentry, GitHub, Figma и
Custom server для любого адреса (`CONTEXT.md`, Integration; ADR-0111, п. 5). Владелец 2026-12-08: «нужна интеграция
claude marketplace что бы добавлять коннекторы можно было прямо из worfy».

Что есть вокруг ([заметка Ticket-а 12](../../docs/product/project-accounts/research-каталоги-коннекторов.md)):

- «Claude Marketplace» — официальное имя страницы claude.com/marketplace; её connector-ы — каталог claude.ai. API нет,
  Consumer Terms запрещают scraping, а «Add» там кладёт connector в аккаунт claude.ai — вход держит Anthropic, до Codex
  он не доходит. Как Integration его не взять.
- Официальный marketplace plugin-ов Claude Code `anthropics/claude-plugins-official` — открытый JSON в Git, лицензия
  репозитория Apache-2.0 (GitHub API, проверено 2026-12-08). 316 plugin-ов, у 170 есть серверы MCP, примерно у 107 —
  постоянный https-адрес удалённого сервера. Из такой строки worfy может сделать Integration: вход держит worfy,
  работает для Claude Code и Codex.
- Официальный MCP Registry — в preview и «not intended to be directly consumed by host applications»; владелец
  отложил его (Q29).

## Решение

В окне Add integration — поиск по каталогу. Сверху строки проверенного списка worfy, ниже — строки «from Claude
plugins», взятые из `claude-plugins-official` на закреплённом commit-е. Add создаёт Integration, как сейчас. Если у
строки не сказано, как входить, worfy сначала пробует OAuth самого сервера, а не вышло — просит token.

## Решения владельца

1. **Каталог** (Q28): проверенный список worfy плюс строки `anthropics/claude-plugins-official`, закреплённые на
   commit-е и обновляемые с релизами worfy; Add создаёт Integration.
2. **MCP Registry — не в первой версии** (Q29).
3. **Отдельный Epic, сразу после приёмки `worfy-integrations`** (Q33). Строка без способа входа: Add пробует OAuth
   сервера (ответ 401 с metadata, регистрация клиента на лету), не вышло — просит token.

## Решения советника без владельца

Их владелец принимает вместе с черновиком.

1. **Каталог — данные в коде, а не живой запрос.** Скрипт достаёт строки из `marketplace.json` на закреплённом
   commit-е; результат — файл данных рядом с проверенным списком. Смена commit-а — PR с ревью, как любая правка
   каталога. Так строки не меняются у человека сами, без проверки.
2. **Что пропускается.** Строки с адресом-шаблоном (подставить свой адрес), серверы только stdio и plugin-ы с OAuth
   client ID чужого приложения: Integration из них не сделать.
3. **Источник виден.** Строка помечена «from Claude plugins»; у проверенных строк пометки нет. Если строка с тем же
   host-ом есть в проверенном списке, показывается только проверенная.
4. **Атрибуция.** Apache-2.0 требует указать источник: `anthropics/claude-plugins-official` и его лицензия попадают в
   файл сторонних лицензий worfy. Покрывает ли лицензия репозитория описания, которые написали авторы plugin-ов, не
   проверено юристом; поэтому строка показывает имя, адрес и описание из `marketplace.json` без правок, со ссылкой на
   plugin.
5. **Вход по OAuth — тем же путём, что сейчас.** worfy уже входит по OAuth 2.1 с PKCE и регистрацией клиента на лету в
   окне worfy (ADR-0111, п. 4). Новое — только порядок для строки без способа входа: сначала OAuth, потом token; если
   сервер принимает лишь известных ему клиентов, это видно сразу, как сейчас у Figma («may refuse worfy»).
6. **Codex.** Integration из каталога доходит до Session Codex, как любая Integration (адрес на `127.0.0.1`). Список
   plugin-ов OpenAI (`openai/plugins`: 65 plugin-ов, 22 с http-адресом) — не в этом Epic-е: он маленький, а остальные
   строки указывают на приложения ChatGPT, которыми worfy пользоваться не может.

## Истории пользователя

1. Как пользователь, я хочу искать в Add integration по названию сервиса, чтобы найти коннектор, которого нет в
   коротком списке.
2. Как пользователь, я хочу видеть, откуда строка — проверенный список worfy или «from Claude plugins», — чтобы
   понимать, насколько ей доверять.
3. Как пользователь, я хочу, чтобы Add из каталога сразу открывал вход в сервис в окне worfy, чтобы не настраивать
   адрес руками.
4. Как пользователь, я хочу, чтобы worfy сам понял, что сервер входит по OAuth, а если нет — попросил token, чтобы не
   выбирать способ входа вслепую.
5. Как пользователь с двумя аккаунтами одного сервиса, я хочу добавить из каталога вторую Integration с другой меткой,
   чтобы обе были в одной Session.
6. Как пользователь Codex, я хочу, чтобы Integration из каталога работала и в Session Codex.
7. Как пользователь, я хочу, чтобы каталог не менялся у меня сам между релизами, чтобы строка не указывала вдруг на
   другой адрес.
8. Как пользователь, я хочу, чтобы поиск работал без сети, чтобы окно открывалось сразу.

## Решения по реализации

- Скрипт импорта: читает `marketplace.json` закреплённого commit-а, берёт plugin-ы с удалённым сервером MCP, пишет
  файл данных каталога (имя, описание, адрес, транспорт, ссылка на plugin, commit источника).
- Строка каталога получает источник (`worfy` или `claude-plugins`); способ входа у импортированной строки — «узнать у
  сервера».
- Add для такой строки: запрос к серверу без token-а; ответ 401 с metadata ресурса → вход по OAuth тем же путём, что
  сейчас; иначе — поле token-а (Bearer) со ссылкой на plugin как подсказкой.
- Окно Add integration: поле поиска по имени и описанию, локально; группы «worfy» и «from Claude plugins»; Custom
  server — как сейчас.

## Решения по test-ам

- Хороший test проверяет внешнее поведение: что попало в файл данных, что нашёл поиск, каким способом пошёл вход.
- **Seam 1 — скрипт импорта.** Unit test на fixture `marketplace.json`: адрес-шаблон, только stdio и чужой client ID
  пропущены; строка с host-ом из проверенного списка не дублируется.
- **Seam 2 — вход для строки без способа входа.** Contract test с fake-сервером: ответ 401 с metadata и регистрацией
  клиента — вход по OAuth; сервер без OAuth — поле token-а.
- **Seam 3 — окно.** e2e test: поиск находит строку «from Claude plugins», Add открывает вход.
- Prior art: test-ы каталога и входа Integration-ов Epic-а `worfy-integrations`.

## Не в этом Epic-е

- Каталог claude.ai (claude.com/marketplace): API нет, scraping запрещён.
- Официальный MCP Registry и GitHub MCP Registry (Q29).
- Список plugin-ов OpenAI для Codex.
- «Add to claude.ai», «Accounts» и «On in» у Integration — Epic [worfy-mcp-accounts](../worfy-mcp-accounts/spec.md).
- Установка plugin-ов Claude Code в папку аккаунта: worfy не пишет конфигурацию Claude Code (ADR-0111, п. 9).

## Ticket-ы (черновая нарезка)

1. Скрипт импорта, файл данных на закреплённом commit-е, правила пропуска, атрибуция в файле сторонних лицензий.
2. Вход для строки без способа входа: OAuth сервера, затем token.
3. Поиск в Add integration и пометка источника. Blocked by: 1.
4. Документ функции `docs/features/` (en и ru), дополнение к ADR-0111 (п. 5 — каталог не только свой) и ручная
   проверка владельца. Blocked by: все.

## Волны

Порядок по строкам `Blocked by:`: Wave 1 — 1, 2; Wave 2 — 3; Wave 3 — 4. Wave 1 начинается после приёмки
`worfy-integrations` владельцем.

| Wave | Tickets | Why |
| --- | --- | --- |
| 1 | 01, 02 | файл данных каталога на закреплённом commit-е; вход для строки без способа входа |
| 2 | 03 | поиск в Add integration и пометка источника |
| 3 | 04 | документ функции, дополнение к ADR-0111 и ручная проверка владельца |

## Риски

- **Строки marketplace меняются.** Адрес сервера в plugin-е может смениться между commit-ами. Против — закреплённый
  commit и ревью при обновлении.
- **Чужие описания.** Покрывает ли Apache-2.0 репозитория описания авторов plugin-ов, не проверено юристом. Против —
  описания без правок, со ссылкой на источник и атрибуцией; при сомнении — только имя и адрес.
- **Сервер принимает только своих клиентов.** Как Figma сейчас. Против — это видно при входе, строка остаётся, Custom
  server и token — запасной путь.

## Как поймём, что работает

Аналитики нет. Ручная проверка владельца: найти поиском сервис из `claude-plugins-official`, добавить, войти по OAuth,
увидеть его tools в Session Claude и в Session Codex.

## Готово, когда

- Все Ticket-ы закрыты, ручная проверка владельца пройдена.
- Документ функции, дополнение к ADR-0111 и атрибуция влиты.
