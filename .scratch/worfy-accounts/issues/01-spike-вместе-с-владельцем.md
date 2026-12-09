# 01: Spike вместе с владельцем — два входа Claude Code и Codex на Agent SDK 0.3.337 и 0.3.339

Type: task
Status: blocked 2026-12-08T21:09Z
Blocked reason: spike вместе с владельцем — его два аккаунта, macOS и Windows; Agent SDK 0.3.337 и 0.3.339 ставятся только в worktree spike-а, main остаётся на 0.3.332
Waits: owner
Action: Сесть со spike-ом на Mac и на PC и самому войти в оба своих аккаунта Claude Code и Codex в Terminal-е, который откроет Orchestrator
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 1; «Решения владельца», 16 и 18; «Риски» («Поведение Agent SDK неизвестно»,
«Keychain по строке пути»); «Волны», Wave 1; [что должен доказать spike](../../../docs/product/project-accounts/issues/10-что-должен-доказать-spike.md);
[заметка про SDK](../../../docs/product/project-accounts/для-orchestrator-а-sdk-hold.md)

Кто: агент вместе с владельцем. Глубина review — `medium`. Платформенный: macOS и Windows.

## Что происходит

- worfy держит Agent SDK на 0.3.332 (Claude Code 2.1.332). По словам автора issue anthropics/claude-code#113656 (не
  Anthropic), с 2.1.333 идущая Session при смене входа останавливается диалогом «This session belongs to another
  account», а текущий turn обрывается. `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` есть только с 2.1.339. Что диалог делает в
  режиме SDK, по коду не узнать: CLI — native-бинарник.
- dist-tags на 2026-12-08: Agent SDK `latest` 0.3.337, `next` 0.3.339.
- Запись Keychain входа строится из строки пути `CLAUDE_CONFIG_DIR` ровно как её передали
  (`scripts/e3-sandbox.sh:475-482` — по binary SDK 0.3.289); формула в native CLI 2.1.113+ не проверена.
- Ждёт итога только Ticket 08 (Session в папке аккаунта) и всё после него; 02–07 и 10 идут без spike-а.

## Что строить

Spike — короткий эксперимент; код spike-а выбрасывается, остаются ответы в «Итог». Владелец сам входит в оба своих
аккаунта; агенты не входят и паролей не видят. Новые версии SDK ставятся только в worktree spike-а: в `main` версия не
меняется.

Семь проверок (решение владельца 18), каждая на macOS и Windows, на Agent SDK 0.3.337 и 0.3.339:

1. оба входа живут одновременно и обновляются сами;
2. `resume` в своей папке работает;
3. вход внутри папки сменили — что при `resume` и в идущей Session: продолжение, ошибка или зависание;
4. можно ли спросить `accountInfo()` до первого сообщения;
5. что `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` делает в SDK (worfy её не ставит — решение владельца 16; проверка — чтобы
   знать цену);
6. Harness из marketplace во второй папке;
7. Codex — две `CODEX_HOME` и отдельный вход в MCP-серверы в каждой.

Плюс — формула имени записи Keychain по строке пути в native CLI. Итог — таблица «проверка × платформа × версия SDK»
и предложение о bump Agent SDK; решение о bump принимает владелец. ADR этот Ticket не пишет.

## Где в коде

- `package.json`, `pnpm-lock.yaml` — версии SDK меняются только в ветке spike-а, в `main` не попадают
- `scripts/e3-sandbox.sh` — образец проверки имени записи Keychain (только чтение)
- `.scratch/worfy-accounts/issues/01-spike-вместе-с-владельцем.md` — «Итог»

## Test-ы

Spike без постоянных test-ов: каждая проверка записывается командой с кодом выхода или словами владельца в «Итог».
В «Итог», log-ах и снимках — только метки аккаунтов («Personal», «Work»), без email и организаций.

## Готово, когда

- [ ] В «Итог» — таблица семи проверок на macOS и Windows, на SDK 0.3.337 и 0.3.339, и формула записи Keychain.
- [ ] В «Итог» — предложение о bump Agent SDK с ценой; ветка spike-а не меняет версию SDK в `main`: PR несёт только
      «Итог».
- [ ] (вручную) Владелец вошёл в оба аккаунта на Mac и прошёл проверки вместе с агентом.
  - needs: mac
- [ ] (вручную) Владелец вошёл в оба аккаунта на Windows и прошёл проверки вместе с агентом.
  - needs: windows
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

- **Подготовка** — скрипты проверок 1–7 и формулы Keychain, инструкция владельца и шаблон этой таблицы: папка `spike/`
  ветки `worfy-accounts/01` (`spike/README.ru.md`, `spike/results-template.md`). Spike ещё не проводился.
