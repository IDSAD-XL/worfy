# Несколько аккаунтов Claude, аккаунт на Project — карта

Тема Product Session `project-accounts`, начата 2026-12-08. Запрос владельца 2026-12-08 пришёл через Orchestrator
([копия брифа](brief.md)): пользователь вошёл сразу в несколько аккаунтов Claude (личный, рабочий Team или
Enterprise) и привязывает аккаунт к Project-у. Каждая Session, Orchestrator, Autopilot и Terminal Project-а идут
через его аккаунт; личные prompt-ы не попадают в организацию рабочего аккаунта, и наоборот.

## Destination

Владелец принял черновик Epic-а `worfy-accounts` (`drafts/worfy-accounts.md`, первая строка под заголовком —
`Advisor draft`) после разбора критиком. Первый Ticket Epic-а — spike, совместно с владельцем на двух его аккаунтах.
С 2026-12-08 (Q27) рядом — второй черновик, `drafts/worfy-mcp-accounts.md`: MCP при нескольких аккаунтах, отдельным
Epic-ом после `worfy-accounts`. По возражению критика (Q33) каталог коннекторов вынесен в третий черновик,
`drafts/worfy-connector-catalogue.md`: он не зависит от аккаунтов и идёт сразу после приёмки `worfy-integrations`.

Состояние 2026-12-08: все 14 Ticket-ов карты закрыты, владелец ответил на Q1–Q35. Критик: `worfy-accounts` — Reorder,
`worfy-mcp-accounts` — Split; все шесть возражений приняты владельцем («все да») и внесены в черновики.

Владелец принял все три черновика 2026-12-08: «Да, начинай их все, автономно». Эти слова владелец сказал
Orchestrator-у, Orchestrator передал их в Product Session. После приёмки советник дописал в `worfy-accounts` места,
которые Ticket-ы 7–9 пропустили (Status черновика). Порядок Epic-ов, блокеры между ними, spike и ADR для брифов — в
[заметке для Orchestrator-а](для-orchestrator-а-три-epic-а.md).

## Notes

- Skills темы: `worfy:grilling` и `worfy:domain-modeling` для вопросов, `worfy:research` для фактов (заметки — в этой
  папке), `worfy:prototype` если слов не хватит, `worfy:to-spec` для черновика, `worfy:critic` перед приёмкой.
- Репозиторий публичный. В файлы этой папки не попадают email-ы, названия организаций, имена людей и других
  Project-ов.
- Уже решено раньше:
  - API key любого Vendor-а worfy не принимает: решение владельца по multi-vendor 2026-11-02, глоссарий `CONTEXT.md`,
    «Vendor»;
  - Vendor (Claude Code или Codex) выбирается у Session, у Project-а есть Vendor по умолчанию (там же);
  - всё, что Linked machine (другой компьютер пользователя, связанный кодом) делает с Project-ом, выполняется на
    Machine Project-а (`CONTEXT.md`, «Linked machine»; ADR-0052);
  - вход в Claude Code делает человек сам, агенты и worfy не входят (бриф).
- Решение Orchestrator-а 2026-12-08: Agent SDK не обновлять выше Claude Code 2.1.338, пока spike не ответит, что
  делает `resume` под чужим аккаунтом. Сейчас worfy на Agent SDK 0.3.332 (`package.json`, main `3efd012f3`).
- Аналитики нет. Сколько пользователей worfy держат несколько аккаунтов Claude — неизвестно. Известен один случай:
  тестер 2026-12-08 увидел диалог «This session belongs to another account».

## Decisions so far

- [Зачем несколько аккаунтов и что входит в первую версию](issues/04-зачем-и-объём-первой-версии.md): только
  разделение, не запас Limits; аккаунт на Project, свой на каждого Vendor-а, у Session выбора нет; Codex в этом же
  Epic-е, если его папка входа разделяет входы так же; термин Vendor account; Epic `worfy-accounts`.
- [Claude Code: своя папка входа и продолжение Session под другим аккаунтом](issues/01-claude-code-своя-папка-входа.md):
  папка на аккаунт — официальный способ, в ней вход, settings, transcript-ы, plugins и `.claude.json`; имя записи
  Keychain строится из строки пути как она есть, без переменной — без суффикса; `accountInfo()` даёт email и
  организацию, без uuid; что делает `resume` под чужим аккаунтом в Agent SDK — неизвестно, ответит spike; по словам
  автора issue #113656, диалог останавливает Session уже с 2.1.333.
- [Где worfy считает, что папка Claude Code одна](issues/02-где-worfy-считает-папку-одной.md): аккаунт Session нигде
  не записан, а env строится на каждом процессе; своя папка на Session реальна, Harness приходит из самого worfy;
  все читатели transcript-ов смотрят только в `~/.claude`, и после промаха Orchestrator и Masking стирают данные;
  процессы вне Session и Limits — на аккаунте по умолчанию.
- [Codex: своя папка входа на аккаунт](issues/03-codex-своя-папка-входа.md): образец работает — `CODEX_HOME` разделяет
  вход, transcript-ы и настройки, keyring — тоже по папке; вход в MCP-серверы по OAuth на macOS общий для всех папок;
  своя проверка аккаунта у Codex worfy не защищает. По решению Ticket-а 04 Codex идёт в этом же Epic-е.
- [Transcript-ы, Limits, limits ledger, Eco, Harness plugin и Health check по аккаунтам](issues/09-что-читает-и-пишет-папку-claude.md):
  Limits и всё, что от них зависит, — по Vendor account, Eco mode — у Project-а; строка Health check на аккаунт;
  читатели worfy знают все папки; баг с `CLAUDE_CONFIG_DIR` в shell — отдельным Ticket-ом
  ([для Orchestrator-а](для-orchestrator-а-claude-config-dir.md)).
- [Аккаунт нового Project-а и Project-ы без аккаунта](issues/06-аккаунт-нового-project-а.md): с одним аккаунтом ничего
  нового; с двумя Add project просит выбрать, заранее ничего не выбрано; Project-ы, которые уже есть, привязываются к
  первому; Assistant видит только Project-ы своего аккаунта.
- [Смена аккаунта Project-а и уже начатые Session-ы](issues/07-смена-аккаунта-и-начатые-session-ы.md): Session помнит
  свой аккаунт и не продолжается под другим; после смены старые Session-ы только читаются, Orchestrator и Autopilot
  начинают новые; другой вход в папке аккаунта останавливает всё под ним до решения человека; диалог Claude Code не
  выключаем.
- [Где человек видит аккаунт](issues/08-где-человек-видит-аккаунт.md): chip в шапке Session, настройки Project-а и
  Project panel, Limits, Health check, Needs you; не на Canvas и не в sidebar.
- [Что должен доказать spike](issues/10-что-должен-доказать-spike.md): семь проверок вместе с владельцем на macOS и
  Windows, на SDK 0.3.337 и 0.3.339; до итога SDK на 0.3.332
  ([для Orchestrator-а](для-orchestrator-а-sdk-hold.md)).
- [Где живут аккаунты, как они называются и как в них входят](issues/05-где-живут-аккаунты-и-как-входят.md): первый
  аккаунт — нынешняя папка без переменной, новые — `~/.claude-<метка>` и `~/.codex-<метка>`; Add account в Settings →
  Vendors, человек входит сам в Terminal-е worfy; новая папка получает копию настроек, но не MCP-серверы.
- [MCP и аккаунты сегодня](issues/11-mcp-и-аккаунты-сегодня.md): Integration уже даёт две Jira в одной Session и
  переживает смену аккаунта; вход серверов Claude Code лежит в записи Keychain аккаунта и не переносится; connector-ы
  claude.ai — у аккаунта claude.ai; у Codex вход MCP на macOS общий для всех папок; Slack без своего приложения нельзя.
- [Каталоги коннекторов](issues/12-каталоги-коннекторов.md): «Claude Marketplace» — страница claude.com/marketplace
  без API; открыты marketplace plugin-ов Claude Code (JSON в Git) и MCP Registry (preview, без отбора).
- [MCP при нескольких аккаунтах](issues/13-mcp-при-нескольких-аккаунтах.md): вход, который переживает смену, — у
  Integration; «Add as integration» при смене аккаунта; настройки Accounts и On in; два Slack не делаем; Codex — вход
  MCP файлом в папке; отдельный Epic `worfy-mcp-accounts`.
- [Добавлять коннекторы из worfy](issues/14-коннекторы-из-worfy.md): поиск в Add integration по списку worfy и
  marketplace plugin-ов Claude Code; «Add to claude.ai» для сервисов только из claude.ai; MCP Registry — не в первой
  версии.

## Not yet specified

- Что увидит новый пользователь при первом запуске, если у него уже несколько входов: зависит от того, где живут
  аккаунты и что с Project-ами без аккаунта.
- Снимает ли смена аккаунта Project-а согласие (Accept) его Schedule-ов. Отпечаток согласия — текст, Project, Vendor
  и модель (ADR-0118, п. 3), аккаунта в нём нет. Совет советника — да, ответа владельца пока нет; до ответа Ticket 4
  `worfy-accounts` согласие не трогает.

## Out of scope

- API key на Project или на аккаунт: решение владельца 2026-11-02, «API keys never».
- Запас Limits из нескольких аккаунтов — продолжить работу под другим аккаунтом, когда окна одного кончились:
  владелец 2026-12-08, «все да» ([Зачем несколько аккаунтов](issues/04-зачем-и-объём-первой-версии.md)).
- Выбор аккаунта у отдельной Session: аккаунт задаётся только на Project (там же).
- Два Slack в одной Session: сервер Slack пускает только зарегистрированное приложение Slack, решение владельца
  2026-11-20 в силе ([MCP при нескольких аккаунтах](issues/13-mcp-при-нескольких-аккаунтах.md), Q24).
- Официальный MCP Registry в первой версии ([Добавлять коннекторы из worfy](issues/14-коннекторы-из-worfy.md), Q29).
