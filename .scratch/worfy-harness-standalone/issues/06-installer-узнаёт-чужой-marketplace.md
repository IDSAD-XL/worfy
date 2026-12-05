# 06 — Installer приложения узнаёт чужой marketplace `worfy-harness`

Type: task
Status: claimed 2026-12-05T14:46Z
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», строка 06; «Решения по реализации» («Одно имя marketplace», «Версии в
источнике нет» — случай «версия не из сборки приложения»); «Решения по test-ам» (unit test-ы на чужой marketplace);
«Риски» (имя `worfy-harness` занято); истории 16, 18; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `src/main/harness/install.ts` вызывает `marketplace list --json` только чтобы найти marketplace зависимостей
  `claude-plugins-official`. Откуда добавлен `worfy-harness`, он не проверяет и ставит свой локальный marketplace
  поверх.
- Ticket 01 даёт второй источник того же имени — канал GitHub; разработчик worfy может поставить и из клона. Два
  включённых plugin-а с одним именем из разных marketplace ломают hooks одного из них.
- Ticket-ы, которые пишут в `~/.claude`, проверяются в песочнице: `HOME` и `CLAUDE_CONFIG_DIR` во временной папке.

## Что строить

1. Installer, найдя marketplace `worfy-harness` с другим источником (GitHub или клон), **не перезаписывает молча**:
   строка Harness в First run показывает выбор (заменить на версию приложения или оставить ручную установку) и пишет его
   в log.
2. Plugin, версия которого не из сборки приложения (SHA коммита канала GitHub), не считается сломанной установкой.
3. Свой локальный marketplace installer ставит как раньше.

## Где в коде

- `src/main/harness/install.ts` — проверка источника `worfy-harness`
- `src/main/first-run/harness-claude.ts`, `src/main/first-run/harness-row.ts` — строка Harness с выбором
- `src/main/ipc/harness.ts` — канал выбора
- `test/contract/harness-install.test.ts` — случаи чужого marketplace

## Готово, когда

- [ ] Contract test в песочнице: marketplace `worfy-harness` из источника GitHub или из клона не перезаписан; строка
      Harness показывает выбор; запись в log есть.
- [ ] Contract test: выбор «заменить» ставит локальный marketplace приложения; «оставить» ничего не меняет.
- [ ] Unit test: версия-SHA канала GitHub не даёт строке Harness состояния сломанной установки.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
