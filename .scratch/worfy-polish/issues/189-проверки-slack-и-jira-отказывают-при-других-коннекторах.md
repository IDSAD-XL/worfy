# 189 — Проверки Assistant для Slack и Jira отказывают, когда у пользователя есть другие коннекторы claude.ai

Type: bug
Status: claimed 2026-12-02T22:21Z
Branch: worfy-polish/189
Blocked by: None — can start immediately
Source: вопрос владельца 2026-12-01 по экрану Settings → Assistant → Checks: «Slack: 2 failures in a row…»,
«Jira: 2 failures in a row…» — «В чем может быть проблема?». У владельца в claude.ai восемь коннекторов: Atlassian MCP,
Claude in Chrome, ClickHouse, Datadog, Figma, GitHub, LaunchDarkly, Slack. Разбор оркестратора 2026-12-01 (данные Stable
только читались).

Кто: агент. Глубина review — `medium` (меняется изоляция вызова через чужой коннектор).

## Что происходит

- Проверка источника (`src/main/assistant/sources/connector-check.ts`, около `:86-121`) находит коннектор claude.ai
  своего источника и делает один вызов модели через него (`src/main/vendors/claude/connector-check.ts`).
- Вызов изолирован: управляемые настройки `allowManagedMcpServersOnly: true` и `allowedMcpServers` с одним `serverUrl`
  — адресом своего коннектора (`src/main/vendors/claude/connector-check.ts:177-178`).
- Перед вызовом модели `limitOf` (`:261-266`) отказывает, если Claude Code запустил ещё какой-то сервер, кроме своего,
  со статусом не `disabled` и не `failed`: «Claude Code started <list> next to <connector>».
- Признаки, что проверка каждый раз отказывает до модели: в `assistant-check-marks.json` у `slack` и `jira`
  `failures: 2` и нет `succeededAt`; в `assistant/usage.json` 43 вызова, из них 0 от slack и jira.
- Причина отказа пишется только в console главного процесса (`deps.log`, `connector-check.ts:90-92`): ни в Settings, ни
  в файле её нет, поэтому пользователь видит только «2 failures in a row».
- **Гипотеза, не проверена:** при `allowManagedMcpServersOnly` остальные коннекторы claude.ai Claude Code показывает не
  как `disabled`, а с другим статусом (`pending`, `needs-auth` или похожим), и фильтр `:265` считает их запущенными.
  Какой статус они получают на самом деле — неизвестно: это первый шаг работы.

## Что строить

1. **Сначала диагноз на fixture-е, без настоящего Claude Code.** По документации и типам SDK выяснить, какой статус
   получают серверы, запрещённые `allowedMcpServers`, и записать вывод в «Итог». Если по документации не понять —
   временный лог статусов в отказе (без имён коннекторов пользователя в репозитории) и вопрос в «Итог»: подтверждает
   владелец на своей машине.
2. **Чужие серверы не мешают проверке.** Либо они выключаются в сессии проверки (изоляция остаётся: модель видит только
   инструменты чтения своего коннектора — проверка `usage.mcpTools` в `limitOf` не ослабляется), либо отказ считает
   только серверы, которые действительно отдают инструменты в контекст. Выбор и причина — в «Итог».
3. **Причина отказа видна в Settings.** Последняя причина неудачной проверки сохраняется рядом с отметкой проверки и
   показывается в Settings → Assistant → Checks под строкой «N failures in a row». Без имён других коннекторов
   пользователя в тексте, если они не нужны для понимания.
4. Contract test: пользователь с несколькими коннекторами claude.ai (Slack, Atlassian и ещё два) — проверка Slack и
   проверка Jira доходят до вызова модели; контекст по-прежнему содержит только инструменты своего коннектора.

## Где в коде

- `src/main/vendors/claude/connector-check.ts` — опции сессии (`:170-180`), `limitOf` (`:261-280`).
- `src/main/assistant/sources/connector-check.ts` — запуск проверки и запись неудачи.
- `src/main/assistant/schedule/scheduler.ts` — отметки проверок (`assistant-check-marks.json`).
- Экран Settings → Assistant → Checks (поиск: `grep -rln "failures in a row" src/renderer`).
- Test-ы: `test/unit/connector-check-options.test.ts`, `test/unit/assistant-source-check.test.ts`,
  `test/unit/assistant-slack-recipe.test.ts`, `test/unit/assistant-jira-recipe.test.ts`.
- Страница `docs/features/` об Assistant, если она описывает проверки.

## Готово, когда

- [ ] Вывод шага 1 (какой статус у запрещённых серверов и откуда это известно) — в «Итог».
- [ ] Сначала красный test: несколько коннекторов claude.ai — проверка Slack отказывает до модели; после правки доходит
      до вызова.
- [ ] Test: в контексте проверки только инструменты чтения своего коннектора — как раньше.
- [ ] Причина последней неудачи видна в Settings → Assistant → Checks; test на это.
- [ ] (вручную) Сделай: на Stable после обновления открой Settings → Assistant → Checks и подожди проверку Slack и
      Jira → Должно быть: у обеих есть успешная проверка, нет «failures in a row».
  - needs: mac stable
- [ ] Все unit- и contract-test-ы модуля assistant зелёные — exit code в «Итог».
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.

## Итог
