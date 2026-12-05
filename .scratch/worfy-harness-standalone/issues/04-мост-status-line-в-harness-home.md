# 04 — Мост status line в Harness home

Type: task
Status: claimed 2026-12-05T02:43Z
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 04; «Проблема» (status line ломается после удаления приложения);
«Решения по реализации» («Status line без bundle»); «Решения по test-ам» (unit test-ы на мост status line); история 17;
«Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Мост, который `statusLine` Claude Code запускает перед командой пользователя, лежит в `Resources` приложения:
  `bridgeFile(platform, resourcesPath)` в `src/main/harness/status-line.ts:10-28`, сами скрипты —
  `scripts/statusline-bridge.sh` и `scripts/statusline-bridge.mjs`. После удаления приложения путь в `statusLine` не
  существует, и status line терминала ломается.
- Ticket-ы, которые пишут в `~/.claude`, проверяются в песочнице: `HOME` и `CLAUDE_CONFIG_DIR` во временной папке.

## Что строить

1. **Мост лежит в Harness home** (`~/.claude/worfy-harness`), а не внутри приложения: installer кладёт его туда, а
   `statusLine` указывает на него.
2. **Без приложения** мост отдаёт строку предыдущей команды пользователя — той, что стояла в `statusLine` до worfy.
3. Миграция: у машины, где `statusLine` уже указывает на мост внутри приложения, путь переписывается на мост в Harness
   home.
4. Строка «Limits from terminal» First run видит новый путь.

## Где в коде

- `src/main/harness/status-line.ts` — путь моста
- `scripts/statusline-bridge.sh`, `scripts/statusline-bridge.mjs` — мост
- `src/main/harness/migrate/plan.ts`, `src/main/harness/migrate/apply.ts` — перенос пути
- `src/main/first-run/checks.ts` — строка «Limits from terminal»
- `test/contract/statusline-bridge.test.ts` — test моста

## Готово, когда

- [ ] Contract test в песочнице (`HOME` и `CLAUDE_CONFIG_DIR` во временной папке): после установки `statusLine`
      указывает на мост в Harness home; мост без папки приложения печатает строку предыдущей команды пользователя.
- [ ] Unit test-ы: прежний путь внутри приложения переписывается на мост в Harness home; чужая команда `statusLine`
      без моста не трогается.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
